import { createHash, generateKeyPairSync, timingSafeEqual } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { chmod, mkdir, readFile, readdir, stat, unlink, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import type { ReadStream, WriteStream } from 'node:tty';
import { render } from 'ink';
import ssh2, { type Connection, type ServerChannel } from 'ssh2';
import { CommunityApp } from './tui.js';
import { createApi } from './api.js';
import { CommunityService } from './service.js';
import { CommunityStore } from './store.js';
import { GitHubDiscovery } from './discovery.js';
import { MouseRoot } from '../ui/mouse.js';
import { createTerminalInput } from '../ui/terminal-input.js';

export type ServerOptions = { data: string; host: string; sshPort: number; apiPort: number; sshInviteFile?: string; newerDays?: number; trend?: { days: number; minimum: number } };

const inviteDigest = (code: string) => createHash('sha256').update(code).digest();

async function readInvite(file: string) {
  const metadata = await stat(file);
  if (!metadata.isFile() || metadata.size > 81 || (process.platform !== 'win32' && (metadata.mode & 0o077) !== 0)) {
    throw new Error('접속 코드 파일은 소유자만 읽을 수 있는 일반 파일이어야 해요.');
  }
  const code = (await readFile(file, 'utf8')).trim();
  if (!/^[A-Za-z0-9_-]{12,80}$/.test(code)) throw new Error('SSH 접속 코드는 영문·숫자·밑줄·대시 12~80자로 입력해 주세요.');
  return inviteDigest(code);
}

async function hostKey(directory: string) {
  const file = join(directory, 'ssh-host.pem');
  try { return await readFile(file); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 3072, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'pkcs1', format: 'pem' } });
    try { await writeFile(file, privateKey, { mode: 0o600, flag: 'wx' }); }
    catch (writeError) { if ((writeError as NodeJS.ErrnoException).code !== 'EEXIST') throw writeError; }
    return readFile(file);
  }
}

function terminal(channel: ServerChannel, cols: number, rows: number) {
  const input = Object.assign(new PassThrough(), {
    isTTY: true, isRaw: false,
    setRawMode(this: { isRaw: boolean }, value: boolean) { this.isRaw = value; return this; },
    ref() {}, unref() {},
  });
  type WriteCallback = (error?: Error | null) => void;
  const send = (text: string, callback: WriteCallback) => {
    if (channel.destroyed || channel.writableEnded) { callback(); return; }
    // The SSH channel bypasses the PTY output processing that normally supplies CRLF.
    channel.write(text.replace(/(?<!\r)\n/g, '\r\n'), callback);
  };
  const output = Object.assign(new Writable({
    decodeStrings: false,
    write(chunk: Buffer | string, _encoding, callback) { send(chunk.toString(), callback); },
    writev(chunks, callback) { send(chunks.map(({ chunk }) => chunk.toString()).join(''), callback); },
  }), {
    isTTY: true, columns: Math.min(cols || 80, 320), rows: Math.min(rows || 24, 120),
    getColorDepth() { return 8; }, hasColors(count = 16) { return count <= 256; },
  });
  const write = output.write.bind(output) as typeof output.write;
  output.write = (chunk: unknown, encoding?: BufferEncoding | WriteCallback, callback?: WriteCallback) => {
    // Ink writes the synchronization markers and the screen change separately.
    if (!output.writableCorked) {
      output.cork();
      queueMicrotask(() => output.uncork());
    }
    return typeof encoding === 'string' ? write(chunk, encoding, callback) : write(chunk, encoding);
  };
  channel.pipe(input);
  return {
    input: input as unknown as ReadStream, output: output as unknown as WriteStream,
    resize(columns: number, rows: number, clear?: () => void) {
      const nextColumns = Math.min(columns || output.columns, 320);
      const nextRows = Math.min(rows || output.rows, 120);
      if (nextColumns === output.columns && nextRows === output.rows) return;
      output.columns = nextColumns;
      output.rows = nextRows;
      if (clear) {
        clear();
        output.write('\x1b[H\x1b[J');
      }
      output.emit('resize');
    },
  };
}

function sshConnection(client: Connection, service: CommunityService, ip: string, invite?: Buffer) {
  const authDeadline = setTimeout(() => client.end(), 20_000).unref();
  const clearDeadline = () => clearTimeout(authDeadline);
  client.once('ready', clearDeadline);
  client.once('close', clearDeadline);
  let failed = 0;
  client.on('authentication', context => {
    if (context.username === 'world' && ((!invite && context.method === 'none') ||
        (invite && context.method === 'password' && timingSafeEqual(invite, inviteDigest(context.password))))) {
      context.accept();
      return;
    }
    context.reject(invite ? ['password'] : []);
    if (context.method !== 'none' && ++failed >= 3) client.end();
  });
  let opened = false;
  client.on('session', (accept, reject) => {
    if (opened) { reject(); return; }
    opened = true;
    const sshSession = accept();
    let size: { cols: number; rows: number; term: string } | undefined;
    let tty: ReturnType<typeof terminal> | undefined;
    let renderer: ReturnType<typeof render> | undefined;
    let shell = false;
    sshSession.on('pty', (accept, _reject, info) => { size = info; accept?.(); });
    sshSession.on('window-change', (accept, _reject, info) => {
      if (size) size = { ...size, cols: info.cols || size.cols, rows: info.rows || size.rows };
      tty?.resize(info.cols, info.rows, renderer?.clear);
      accept?.();
    });
    sshSession.on('shell', (accept, reject) => {
      if (!size || shell) { reject?.(); return; }
      shell = true;
      const channel = accept();
      channel.on('error', () => {});
      const renderTerminal = tty = terminal(channel, size.cols, size.rows);
      const { session } = service.connect({ source: 'tui' });
      const mouse = size.term !== 'dumb';
      const input = createTerminalInput(tty.input, {
        mouse,
        onEnd: () => release(true),
        onError: () => release(true),
      });
      const started = renderer = render(<MouseRoot input={input.mouse} enabled={mouse}>
        <CommunityApp service={service} session={session} ip={ip} />
      </MouseRoot>, {
        stdin: input.stdin, stdout: tty.output, stderr: tty.output, exitOnCtrlC: false,
        alternateScreen: true, interactive: true, patchConsole: false,
        incrementalRendering: true, maxFps: 60,
      });
      let closed = false;
      const release = (lost: boolean) => {
        if (closed) return;
        closed = true;
        clearInterval(pulse);
        started.unmount();
        input.dispose();
        service.disconnect(session, lost);
        renderTerminal.output.end(() => {
          if (!channel.destroyed && !channel.writableEnded) { channel.exit(0); channel.end(); }
        });
      };
      // ssh2 sends transport keepalives and closes abandoned sockets.
      const pulse = setInterval(() => {
        try { service.heartbeat(session); } catch { release(true); }
      }, 8_000);
      channel.once('close', () => release(true));
      client.once('close', () => release(true));
      void started.waitUntilExit().then(() => release(false), () => release(true));
    });
  });
}

async function dailyBackup(store: CommunityStore, directory: string) {
  const backups = join(directory, 'backups');
  await mkdir(backups, { mode: 0o700, recursive: true });
  const now = Date.now();
  const name = new Date(now + 9 * 3_600_000).toISOString().slice(0, 10) + '.sqlite';
  for (const entry of await readdir(backups)) {
    if (!/^\d{4}-\d\d-\d\d\.sqlite$/.test(entry)) continue;
    const path = join(backups, entry);
    if ((await stat(path)).mtimeMs + 7 * 86_400_000 <= now) await unlink(path);
  }
  const output = join(backups, name);
  const existed = await stat(output).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; });
  if (existed) return;
  await new Promise<void>((resolve, reject) => {
    const file = createWriteStream(output, { mode: 0o600, flags: 'wx' });
    file.on('error', reject).on('close', resolve);
    file.end();
  });
  try { await store.snapshot(output); await chmod(output, 0o600); }
  catch (error) { await unlink(output); throw error; }
}

export async function startCommunityServer(options: ServerOptions) {
  const directory = resolve(options.data);
  const invite = options.sshInviteFile ? await readInvite(options.sshInviteFile) : undefined;
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const key = await hostKey(directory);
  const lock = join(directory, 'server.pid');
  try { await writeFile(lock, String(process.pid), { flag: 'wx', mode: 0o600 }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const pid = Number(await readFile(lock, 'utf8'));
    let active = Number.isSafeInteger(pid) && pid > 0;
    if (active) {
      try { process.kill(pid, 0); } catch (probeError) { if ((probeError as NodeJS.ErrnoException).code === 'ESRCH') active = false; else throw probeError; }
    }
    if (active) throw new Error('이 데이터 폴더에 서버가 이미 실행 중이에요.');
    await unlink(lock);
    await writeFile(lock, String(process.pid), { flag: 'wx', mode: 0o600 });
  }
  const store = new CommunityStore(join(directory, 'world.sqlite'));
  const trend = options.trend && { ...options.trend, observe: store.observeStars.bind(store) };
  const service = new CommunityService(store, new GitHubDiscovery(fetch, Date.now, options.newerDays, trend));
  const clients = new Set<Connection>();
  const attempts = new Map<string, { count: number; until: number }>();
  const ssh = new ssh2.Server({ hostKeys: [key], keepaliveInterval: 5_000, keepaliveCountMax: 2 }, (client, info) => {
    client.on('error', () => {});
    const now = Date.now();
    const recent = attempts.get(info.ip);
    const window = recent && recent.until > now ? recent : { count: 0, until: now + 60_000 };
    if (clients.size >= 32 || window.count >= 30) { client.end(); return; }
    window.count++;
    attempts.set(info.ip, window);
    // The server connection in ssh2 exposes this method even though its type omits it.
    if ('setNoDelay' in client && typeof client.setNoDelay === 'function') client.setNoDelay(true);
    clients.add(client);
    client.once('close', () => clients.delete(client));
    sshConnection(client, service, info.ip, invite);
  });
  const api = createApi(service);
  const maintain = setInterval(() => {
    const now = Date.now();
    for (const [ip, window] of attempts) if (window.until <= now) attempts.delete(ip);
    service.tick();
  }, 1_000).unref();
  let backup: Promise<void> | undefined;
  const schedule = () => {
    backup ??= dailyBackup(store, directory).catch(() => {
      process.stderr.write('Terminal World · 백업에 실패했어요. 데이터 디렉터리 권한을 확인해 주세요.\n');
    }).finally(() => { backup = undefined; });
  };
  const backups = setInterval(schedule, 15 * 60_000).unref();
  let stopping: Promise<void> | undefined;
  const close = () => stopping ??= (async () => {
    clearInterval(maintain);
    clearInterval(backups);
    for (const client of clients) client.end();
    await Promise.all([
      new Promise<void>(resolve => ssh.close(() => resolve())),
      new Promise<void>(resolve => { api.closeAllConnections(); api.close(() => resolve()); }),
    ]);
    await backup;
    store.close();
    await unlink(lock);
  })();
  try {
    await new Promise<void>((resolve, reject) => { ssh.once('error', reject); ssh.listen(options.sshPort, options.host, resolve); });
    await new Promise<void>((resolve, reject) => { api.once('error', reject); api.listen(options.apiPort, '127.0.0.1', resolve); });
    schedule();
    return { service, ssh, api, close };
  } catch (error) {
    await close();
    throw error;
  }
}
