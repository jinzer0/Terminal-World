import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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
    'systemctl --user enable --now terminal-world-server.service',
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
