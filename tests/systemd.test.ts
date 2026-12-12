import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'tw-systemd-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const log = join(dir, 'commands');
  writeFileSync(log, '');
  for (const name of ['systemctl', 'loginctl', 'git', 'npm']) {
    writeFileSync(join(dir, name), `#!/bin/sh
echo "${name} $*" >> "$LOG"
[ "$FAIL" != "${name}" ]
`, { mode: 0o755 });
  }
  const env = {
    PATH: `${dir}:${process.env.PATH}`, LOG: log, HOME: dir, FAIL: '',
    TW_APP_DIR: dir, TW_UNIT_DIR: dir, TW_NODE_BIN: process.execPath,
  };
  function run(script: string, ...args: string[]) {
    return execFileSync('bash', [resolve('scripts/ops', script), ...args], { env, stdio: 'pipe' });
  }
  return {
    env,
    commands: () => readFileSync(log, 'utf8'),
    unit: (name: string) => readFileSync(join(dir, `terminal-world-${name}.service`), 'utf8'),
    install: (...args: string[]) => run('install-systemd-user.sh', ...args),
    status: (...args: string[]) => run('status.sh', ...args).toString(),
    deploy: () => run('deploy.sh'),
  };
}

test('dry run renders the server and reverse tunnel without touching the user manager', (t) => {
  const f = fixture(t);
  f.install('--dry-run', '--enable-linger', '--with-tunnel', '--oci-host', 'relay.example',
    '--remote-port', '5001', '--remote-bind-host', '127.0.0.1', '--ssh-port', '2223');
  assert.equal(f.commands(), '');
  assert.match(f.unit('server'), /^MemoryMax=512M$/m);
  assert.match(f.unit('server'), /^RestartSec=3$/m);
  assert.match(f.unit('oci-tunnel'), /-R 127\.0\.0\.1:5001:127\.0\.0\.1:2223 /);
  for (const unit of [f.unit('server'), f.unit('oci-tunnel')]) {
    assert.match(unit, /^StandardOutput=journal$/m);
    assert.match(unit, /^StandardError=journal$/m);
  }
  assert.throws(() => f.install('--memory-max', '0'), /--memory-max must be/);
  assert.equal(f.commands(), '');
});

test('installer enables linger on request before starting services', (t) => {
  const f = fixture(t);
  f.install('--enable-linger', '--memory-max=1G');
  assert.match(f.unit('server'), /^MemoryMax=1G$/m);
  assert.equal(f.commands(), [
    `loginctl enable-linger ${execFileSync('id', ['-un'], { encoding: 'utf8' }).trim()}`,
    'systemctl --user daemon-reload',
    'systemctl --user enable terminal-world-server.service',
    'systemctl --user restart terminal-world-server.service',
    '',
  ].join('\n'));
});

test('deploy restarts only after a successful pull and build', (t) => {
  const f = fixture(t);
  f.env.FAIL = 'npm';
  assert.throws(f.deploy);
  const build = 'git pull --ff-only\nnpm run build\n';
  assert.equal(f.commands(), build);
  f.env.FAIL = '';
  f.deploy();
  assert.equal(f.commands(), build + build +
    'systemctl --user restart terminal-world-server.service\n' +
    'systemctl --user is-active terminal-world-server.service\n');
});

test('MCP HTTP is opt-in and reinstallation applies changed bind settings', (t) => {
  const f = fixture(t);
  f.install('--mcp-port', '4567');
  assert.doesNotMatch(f.unit('server'), /--mcp-/);
  assert.doesNotMatch(f.status(), /MCP HTTP/);
  f.install('--mcp-http');
  assert.match(f.unit('server'), /--mcp-http --mcp-host 127\.0\.0\.1 --mcp-port 4311$/m);
  Object.assign(f.env, { TW_MCP_HTTP: '1', TW_MCP_HOST: '::1', TW_MCP_PORT: '4789' });
  f.install();
  assert.match(f.unit('server'), /--mcp-http --mcp-host ::1 --mcp-port 4789$/m);
  f.install('--mcp-host=localhost', '--mcp-port', '4567');
  assert.match(f.unit('server'), /--mcp-http --mcp-host localhost --mcp-port 4567$/m);
  assert.equal(f.commands().match(/restart terminal-world-server.service/g)?.length, 4);
  assert.throws(() => f.install('--mcp-host', 'localhost --no-ssh'), /--mcp-host must/);
  assert.throws(() => f.install('--mcp-port=65536'), /--mcp-port must/);
});

test('status distinguishes the serve MCP endpoint from the bridge', { timeout: 15000 }, async (t) => {
  const f = fixture(t);
  const server = spawn(process.execPath, [
    resolve(import.meta.dirname, '../src/cli.js'), 'serve', '--data-dir', f.env.HOME,
    '--no-ssh', '--bridge-port', '0', '--mcp-http', '--mcp-host', 'localhost', '--mcp-port', '0',
  ], { env: f.env, timeout: 12000 });
  t.after(() => { server.kill(); });
  let output = '';
  let errors = '';
  server.stderr.on('data', data => { errors += data; });
  for await (const chunk of server.stdout) {
    output += chunk;
    if (output.includes('/mcp')) break;
  }
  const port = output.match(/MCP HTTP: http:\/\/localhost:(\d+)\/mcp/)?.[1];
  const bridge = output.match(/Bridge +: http:\/\/127\.0\.0\.1:(\d+)/)?.[1];
  assert.ok(port && bridge, output + errors);
  assert.match(f.status('--mcp-http', '--mcp-host', 'localhost', '--mcp-port=' + port), /MCP HTTP .*: HEALTHY/);
  assert.throws(() => f.status('--mcp-http', '--mcp-port', bridge), /MCP HTTP .*: UNHEALTHY/);
});
