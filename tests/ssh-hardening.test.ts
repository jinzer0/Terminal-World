import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createElement } from 'react';
import { Text } from 'ink';
import ssh2, { type ClientChannel } from 'ssh2';
import { AuthService } from '../src/core/auth-service.js';
import { FakeClock } from '../src/core/clock.js';
import { GuestbookService } from '../src/core/guestbook-service.js';
import { ProfileService } from '../src/core/profile-service.js';
import {
  DEFAULT_CONNECTION_RATE_LIMIT_PER_MINUTE,
  DEFAULT_MAX_CONCURRENT_SESSIONS,
  DEFAULT_MAX_SESSIONS_PER_IP,
  startSshServer,
  type SshRejectionEvent,
} from '../src/ssh/ssh-server.js';
import { WorldDatabase } from '../src/store/sqlite/database.js';

const { Client: SshClient } = ssh2;

function createServerFixture(dir: string, clock = new FakeClock('2026-11-28T03:00:00.000Z')) {
  const worldDb = new WorldDatabase({ dataDir: dir });
  const authService = new AuthService(worldDb, clock);
  const profileService = new ProfileService(worldDb, clock);
  const guestbookService = new GuestbookService(worldDb, clock);
  return { worldDb, authService, profileService, guestbookService, clock };
}

interface OpenShellHandle {
  client: InstanceType<typeof SshClient>;
  stream: ClientChannel;
  output: () => string;
  close: () => Promise<void>;
  destroySocket: () => void;
}

async function openShellSession(port: number, username = 'tester'): Promise<OpenShellHandle> {
  const client = new SshClient();
  let captured = '';

  const stream = await new Promise<ClientChannel>((resolveStream, rejectStream) => {
    let settled = false;
    client.on('error', err => {
      if (!settled) {
        settled = true;
        rejectStream(err);
      }
    });
    client.on('close', () => {
      if (!settled) {
        settled = true;
        rejectStream(new Error('SSH connection closed before shell opened'));
      }
    });
    client.on('ready', () => {
      client.shell({ cols: 100, rows: 30, term: 'xterm-256color' }, (err, ch) => {
        if (err) {
          if (!settled) {
            settled = true;
            rejectStream(err);
          }
          return;
        }
        ch.on('data', (chunk: Buffer) => {
          captured += chunk.toString('utf8');
        });
        if (!settled) {
          settled = true;
          resolveStream(ch);
        }
      });
    });
    client.connect({
      host: '127.0.0.1',
      port,
      username,
      readyTimeout: 5000,
    });
  });

  await delay(60);

  return {
    client,
    stream,
    output: () => captured,
    close: async () => {
      await new Promise<void>(resolveClose => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolveClose();
        };
        client.once('close', finish);
        try {
          stream.end();
        } catch {
          // ignore
        }
        try {
          client.end();
        } catch {
          finish();
        }
        setTimeout(finish, 300).unref();
      });
      await delay(30);
    },
    destroySocket: () => {
      const sock = (client as unknown as { _sock?: { destroy?: () => void } })._sock;
      if (sock?.destroy) {
        sock.destroy();
      } else {
        client.destroy();
      }
    },
  };
}

async function attemptRejectedShell(port: number): Promise<{ output: string; exitCode: number | null }> {
  const client = new SshClient();
  let output = '';
  let exitCode: number | null = null;

  await new Promise<void>((resolveAttempt, rejectAttempt) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolveAttempt();
    };

    client.on('error', err => {
      if (!done) {
        done = true;
        rejectAttempt(err);
      }
    });
    client.on('close', finish);
    client.on('ready', () => {
      client.shell({ cols: 80, rows: 24, term: 'xterm-256color' }, (err, stream) => {
        if (err) {
          if (!done) {
            done = true;
            rejectAttempt(err);
          }
          return;
        }
        stream.on('data', (chunk: Buffer) => {
          output += chunk.toString('utf8');
        });
        stream.on('exit', (code: number | null) => {
          exitCode = code;
        });
        stream.on('close', () => {
          client.end();
          finish();
        });
      });
    });
    client.connect({
      host: '127.0.0.1',
      port,
      username: 'rejected',
      readyTimeout: 5000,
    });
  });

  return { output, exitCode };
}

async function attemptRateLimitedConnection(port: number): Promise<void> {
  const client = new SshClient();
  await new Promise<void>((resolveRejected, rejectUnexpected) => {
    let settled = false;
    const markRejected = () => {
      if (settled) return;
      settled = true;
      client.destroy();
      resolveRejected();
    };
    client.on('error', markRejected);
    client.on('close', markRejected);
    client.on('end', markRejected);
    client.on('ready', () => {
      if (!settled) {
        settled = true;
        client.end();
        rejectUnexpected(new Error('Expected connection to be rate-limited, but SSH ready fired'));
      }
    });
    client.connect({
      host: '127.0.0.1',
      port,
      username: 'ratelimited',
      readyTimeout: 3000,
    });
  });
}

test('SSH server exposes hardening defaults and validates positive integer limits', async () => {
  assert.equal(DEFAULT_MAX_CONCURRENT_SESSIONS, 50);
  assert.equal(DEFAULT_MAX_SESSIONS_PER_IP, 5);
  assert.equal(DEFAULT_CONNECTION_RATE_LIMIT_PER_MINUTE, 30);

  const dir = mkdtempSync(join(tmpdir(), 'tw-ssh-opt-'));
  const fixture = createServerFixture(dir);
  try {
    await assert.rejects(
      () =>
        startSshServer({
          dataDir: dir,
          port: 0,
          authService: fixture.authService,
          profileService: fixture.profileService,
          guestbookService: fixture.guestbookService,
          maxConcurrentSessions: 0,
        }),
      RangeError,
    );
    await assert.rejects(
      () =>
        startSshServer({
          dataDir: dir,
          port: 0,
          authService: fixture.authService,
          profileService: fixture.profileService,
          guestbookService: fixture.guestbookService,
          maxSessionsPerIp: -2,
        }),
      RangeError,
    );
    await assert.rejects(
      () =>
        startSshServer({
          dataDir: dir,
          port: 0,
          authService: fixture.authService,
          profileService: fixture.profileService,
          guestbookService: fixture.guestbookService,
          connectionRateLimitPerMinute: 0,
        }),
      RangeError,
    );
  } finally {
    fixture.worldDb.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('SSH server enforces maxConcurrentSessions and cleans up counters without leaks', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tw-ssh-max-'));
  const fixture = createServerFixture(dir);
  const rejections: SshRejectionEvent[] = [];

  const server = await startSshServer({
    dataDir: dir,
    host: '127.0.0.1',
    port: 0,
    authService: fixture.authService,
    profileService: fixture.profileService,
    guestbookService: fixture.guestbookService,
    maxConcurrentSessions: 2,
    maxSessionsPerIp: 5,
    connectionRateLimitPerMinute: 30,
    clock: fixture.clock,
    onConnectionRejected: event => rejections.push(event),
    renderSession: () => createElement(Text, null, 'hello-hardening'),
  });

  try {
    const s1 = await openShellSession(server.port, 'u1');
    const s2 = await openShellSession(server.port, 'u2');

    assert.match(s1.output(), /hello-hardening/);
    assert.match(s2.output(), /hello-hardening/);
    assert.equal(server.activeSessions(), 2);
    assert.equal(server.activeSessionsByIp('127.0.0.1'), 2);

    const rejected = await attemptRejectedShell(server.port);
    assert.match(rejected.output, /현재 접속 가능 세션 한도를 초과했습니다/);
    assert.equal(rejected.exitCode, 1);
    assert.equal(server.stats().rejectedMaxSessions, 1);
    assert.equal(server.stats().activeSessions, 2);
    assert.equal(rejections.length, 1);
    assert.deepEqual(rejections[0], {
      reason: 'max_sessions',
      remoteIp: '127.0.0.1',
      activeSessions: 2,
      ipSessions: 2,
    });

    await s1.close();
    assert.equal(server.activeSessions(), 1);
    assert.equal(server.activeSessionsByIp('127.0.0.1'), 1);

    const s3 = await openShellSession(server.port, 'u3');
    assert.match(s3.output(), /hello-hardening/);
    assert.equal(server.activeSessions(), 2);
    assert.equal(server.activeSessionsByIp('127.0.0.1'), 2);

    await s2.close();
    await s3.close();

    assert.equal(server.activeSessions(), 0);
    assert.equal(server.activeSessionsByIp('127.0.0.1'), 0);
    assert.deepEqual(server.stats(), {
      activeSessions: 0,
      rejectedRateLimit: 0,
      rejectedMaxSessions: 1,
      rejectedMaxSessionsPerIp: 0,
    });
  } finally {
    await server.close();
    fixture.worldDb.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('SSH server enforces maxSessionsPerIp and recovers slots on abrupt disconnect', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tw-ssh-ip-'));
  const fixture = createServerFixture(dir);
  const rejections: SshRejectionEvent[] = [];

  const server = await startSshServer({
    dataDir: dir,
    host: '127.0.0.1',
    port: 0,
    authService: fixture.authService,
    profileService: fixture.profileService,
    guestbookService: fixture.guestbookService,
    maxConcurrentSessions: 10,
    maxSessionsPerIp: 2,
    connectionRateLimitPerMinute: 30,
    clock: fixture.clock,
    onConnectionRejected: event => rejections.push(event),
    renderSession: () => createElement(Text, null, 'ip-limit-ok'),
  });

  try {
    const s1 = await openShellSession(server.port, 'ip1');
    const s2 = await openShellSession(server.port, 'ip2');
    assert.equal(server.activeSessions(), 2);
    assert.equal(server.activeSessionsByIp('127.0.0.1'), 2);

    const rejected = await attemptRejectedShell(server.port);
    assert.match(rejected.output, /현재 접속 가능 세션 한도를 초과했습니다/);
    assert.equal(rejected.exitCode, 1);
    assert.equal(server.stats().rejectedMaxSessionsPerIp, 1);
    assert.equal(rejections.length, 1);
    assert.equal(rejections[0]!.reason, 'max_sessions_per_ip');

    // Abruptly destroy s1 socket without clean SSH channel end
    s1.destroySocket();
    await delay(100);
    assert.equal(server.activeSessions(), 1);
    assert.equal(server.activeSessionsByIp('127.0.0.1'), 1);

    const s3 = await openShellSession(server.port, 'ip3');
    assert.match(s3.output(), /ip-limit-ok/);
    assert.equal(server.activeSessions(), 2);

    await s2.close();
    await s3.close();
    assert.equal(server.activeSessions(), 0);
    assert.equal(server.activeSessionsByIp('127.0.0.1'), 0);
  } finally {
    await server.close();
    fixture.worldDb.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('SSH server enforces 1-minute sliding connectionRateLimitPerMinute using FakeClock', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tw-ssh-rate-'));
  const fixture = createServerFixture(dir, new FakeClock('2026-11-28T03:00:00.000Z'));
  const rejections: SshRejectionEvent[] = [];

  const server = await startSshServer({
    dataDir: dir,
    host: '127.0.0.1',
    port: 0,
    authService: fixture.authService,
    profileService: fixture.profileService,
    guestbookService: fixture.guestbookService,
    maxConcurrentSessions: 10,
    maxSessionsPerIp: 5,
    connectionRateLimitPerMinute: 3,
    clock: fixture.clock,
    onConnectionRejected: event => rejections.push(event),
    renderSession: () => createElement(Text, null, 'rate-ok'),
  });

  try {
    for (let i = 0; i < 3; i += 1) {
      const session = await openShellSession(server.port, `rate-${i}`);
      assert.match(session.output(), /rate-ok/);
      await session.close();
    }

    // 4th connection within the 60s window must be rejected at connection level
    await attemptRateLimitedConnection(server.port);
    assert.equal(server.stats().rejectedRateLimit, 1);
    assert.equal(rejections.length, 1);
    assert.deepEqual(rejections[0], {
      reason: 'rate_limit',
      remoteIp: '127.0.0.1',
      activeSessions: 0,
      ipSessions: 0,
    });

    // Advance FakeClock past 60s sliding window
    fixture.clock.advanceSeconds(61);

    const allowedAfterWindow = await openShellSession(server.port, 'rate-after');
    assert.match(allowedAfterWindow.output(), /rate-ok/);
    await allowedAfterWindow.close();
    assert.equal(server.activeSessions(), 0);
    assert.equal(server.activeSessionsByIp('127.0.0.1'), 0);
  } finally {
    await server.close();
    fixture.worldDb.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('systemd --user templates and ops scripts pass syntax checks and dry-run rendering', () => {
  const repoRoot = resolve(import.meta.dirname, '..', '..');
  const opsDir = join(repoRoot, 'scripts', 'ops');
  const serverTemplate = readFileSync(join(opsDir, 'terminal-world-server.service'), 'utf8');
  const tunnelTemplate = readFileSync(join(opsDir, 'terminal-world-oci-tunnel.service'), 'utf8');
  const installScript = join(opsDir, 'install-systemd-user.sh');
  const statusScript = join(opsDir, 'status.sh');

  assert.match(serverTemplate, /Restart=always/);
  assert.match(serverTemplate, /dist\/cli\.js" serve/);
  assert.match(serverTemplate, /NoNewPrivileges=true/);

  assert.match(tunnelTemplate, /Restart=always/);
  assert.match(tunnelTemplate, /ServerAliveInterval=15/);
  assert.match(tunnelTemplate, /ExitOnForwardFailure=yes/);

  execFileSync('bash', ['-n', installScript], { encoding: 'utf8' });
  execFileSync('bash', ['-n', statusScript], { encoding: 'utf8' });

  const renderDir = mkdtempSync(join(tmpdir(), 'tw-ops-render-'));
  try {
    const out = execFileSync(
      'bash',
      [
        installScript,
        '--dry-run',
        '--unit-dir',
        renderDir,
        '--app-dir',
        '/opt/terminal-world',
        '--data-dir',
        '/var/lib/terminal-world',
        '--node-bin',
        '/usr/local/bin/node',
        '--ssh-host',
        '127.0.0.1',
        '--ssh-port',
        '2222',
        '--bridge-host',
        '127.0.0.1',
        '--bridge-port',
        '4310',
        '--with-tunnel',
        '--oci-host',
        '203.0.113.42',
        '--oci-user',
        'opc',
        '--oci-key',
        '/home/tw/.ssh/oci_ed25519',
        '--remote-bind-host',
        '0.0.0.0',
        '--remote-port',
        '2222',
      ],
      { encoding: 'utf8' },
    );
    assert.match(out, /dry-run/);

    const renderedServer = readFileSync(join(renderDir, 'terminal-world-server.service'), 'utf8');
    const renderedTunnel = readFileSync(join(renderDir, 'terminal-world-oci-tunnel.service'), 'utf8');

    assert.equal(/__TW_[A-Z0-9_]+__/.test(renderedServer), false);
    assert.equal(/__TW_[A-Z0-9_]+__/.test(renderedTunnel), false);

    assert.match(renderedServer, /WorkingDirectory=\/opt\/terminal-world/);
    assert.match(
      renderedServer,
      /ExecStart="\/usr\/local\/bin\/node" "\/opt\/terminal-world\/dist\/cli\.js" serve --data-dir "\/var\/lib\/terminal-world" --ssh-host 127\.0\.0\.1 --ssh-port 2222 --bridge-host 127\.0\.0\.1 --bridge-port 4310/,
    );
    assert.match(
      renderedTunnel,
      /-i \/home\/tw\/\.ssh\/oci_ed25519 -R 0\.0\.0\.0:2222:127\.0\.0\.1:2222 opc@203\.0\.113\.42/,
    );

    // status.sh runs cleanly even without systemd or open ports
    const statusOut = execFileSync('bash', [statusScript, '--local-port', '65531', '--bridge-port', '65532'], {
      encoding: 'utf8',
    });
    assert.match(statusOut, /Terminal-World Status/);
  } finally {
    rmSync(renderDir, { recursive: true, force: true });
  }
});
