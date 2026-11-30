import { randomUUID } from 'node:crypto';
import { mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { actionFields, actions, isAction, type Action } from './actions.js';
import { CommunityClient, errorResult } from './api.js';
import { CommunityError, type Input } from './service.js';

const help = [
  'Terminal World · SSH 커뮤니티',
  '  terminal-world serve [--data ./terminal-world-data] [--ssh-port 2222] [--api-port 4317] [--ssh-invite-file PATH]',
  '  terminal-world community                         로컬 터미널에서 SSH 커뮤니티 접속',
  '  terminal-world call <작업> [--input JSON | --file PATH | --stdin] [--json]',
  '  terminal-world call help_publish --input JSON --log-file PATH|- --publish-log',
  '  terminal-world call help [작업]                  작업 목록 또는 입력 규격',
  '  terminal-world auth --interface cli|mcp [--token-file PATH]',
  '  terminal-world watch chat|focus|lobby [--start]   지속 연결 및 구독',
  '  terminal-world mcp [--token-file PATH]            MCP stdio',
  '  terminal-world admin <아이디> <grant|revoke> [--data PATH]',
  '  terminal-world ops logs|privacy-list|privacy-open|privacy-resolve|restore [--data PATH] [--file PATH]',
  '',
  'API 주소는 TERMINAL_WORLD_URL로 설정합니다.',
  '쓰기 요청을 재시도하려면 --request-id로 같은 ID를 지정하세요.',
].join('\n');

function option(args: string[], name: string, fallback?: string) {
  const index = args.indexOf(name);
  if (index < 0) return fallback;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new CommunityError('INVALID_INPUT', name + ' 값을 입력해 주세요.');
  return value;
}
function dataDirectory(args: string[]) {
  return resolve(option(args, '--data', process.env.TERMINAL_WORLD_DATA ?? './terminal-world-data')!);
}
function port(args: string[], flag: string, fallback: string) {
  const value = Number(option(args, flag, fallback));
  if (!Number.isInteger(value) || value < 0 || value > 65535) throw new CommunityError('INVALID_INPUT', flag + ' 포트를 확인해 주세요.');
  return value;
}
function tokenPath(args: string[], source: 'cli' | 'mcp') {
  return resolve(option(args, '--token-file', join(homedir(), '.config', 'terminal-world', source + '.token'))!);
}

async function readToken(args: string[], source: 'cli' | 'mcp') {
  const path = tokenPath(args, source);
  try {
    const permission = await stat(path);
    if (!permission.isFile() || (process.platform !== 'win32' && (permission.mode & 0o077) !== 0)) throw new CommunityError('UNSAFE_TOKEN_FILE', '연동 자격 파일은 소유자만 읽을 수 있어야 해요.');
    const token = (await readFile(path, 'utf8')).trim();
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new CommunityError('UNAUTHORIZED', '연동 자격 파일 형식을 확인해 주세요.');
    return token;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' && !args.includes('--token-file')) return undefined;
    throw error;
  }
}

async function fromStdin() {
  const parts: Buffer[] = [];
  let bytes = 0;
  for await (const part of process.stdin) {
    bytes += part.length;
    if (bytes > 128 * 1024) throw new CommunityError('INVALID_INPUT', '입력은 128 KiB까지 지원해요.');
    parts.push(part);
  }
  return Buffer.concat(parts).toString('utf8');
}

async function inputData(args: string[]): Promise<Input> {
  const file = option(args, '--file');
  if ([args.includes('--stdin'), Boolean(file), args.includes('--input')].filter(Boolean).length > 1)
    throw new CommunityError('INVALID_INPUT', '--file, --stdin, --input 중 하나를 선택해 주세요.');
  if (file && (await stat(file)).size > 128 * 1024) throw new CommunityError('INVALID_INPUT', '입력은 128 KiB까지 지원해요.');
  const raw = file ? await readFile(file, 'utf8') : args.includes('--stdin') ? await fromStdin() : option(args, '--input', '{}');
  let parsed: unknown;
  try { parsed = JSON.parse(raw!); } catch { throw new CommunityError('INVALID_INPUT', '입력 JSON 형식을 확인해 주세요.'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new CommunityError('INVALID_INPUT', '입력은 JSON 객체여야 해요.');
  return parsed as Input;
}

async function prompt(label: string, secret = false) {
  if (!process.stdin.isTTY || !process.stderr.isTTY) throw new CommunityError('DIRECT_REQUIRED', '직접 입력에는 대화형 터미널이 필요해요.');
  const output = secret ? new Writable({ write(_chunk, _encoding, done) { done(); } }) : process.stderr;
  const interface_ = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  try {
    if (secret) process.stderr.write(label + ': ');
    return await interface_.question(secret ? '' : label + ': ');
  } finally {
    interface_.close();
    if (secret) process.stderr.write('\n');
  }
}

async function protectedInput(action: Action, input: Input) {
  for (const field of actionFields(action)) {
    if (!field.secret) continue;
    if (Object.hasOwn(input, field.key)) throw new CommunityError('DIRECT_REQUIRED', '비밀번호와 복구 코드는 대화형 터미널에서 직접 입력해 주세요.');
    input[field.key] = await prompt(field.label, true);
  }
  return input;
}

function printResult(result: unknown, json: boolean) {
  if (json) { process.stdout.write(JSON.stringify({ ok: true, result }) + '\n'); return; }
  if (result && typeof result === 'object' && 'items' in result && Array.isArray(result.items)) {
    for (const item of result.items) process.stdout.write(JSON.stringify(item) + '\n');
    if (result.items.length === 0) process.stdout.write('표시할 결과가 없어요.\n');
    if ('nextCursor' in result && result.nextCursor) process.stdout.write('다음 페이지: ' + result.nextCursor + '\n');
  } else process.stdout.write(JSON.stringify(result, null, 2) + '\n');
}

async function operator(args: string[]) {
  const { CommunityStore } = await import('./store.js');
  const { parseText } = await import('../service/validation.js');
  const data = dataDirectory(args);
  const file = join(data, 'world.sqlite');
  await stat(file);
  const operation = args[0];
  const lock = join(data, 'server.pid');
  let exclusive = false;
  if (operation === 'restore') {
    try { await writeFile(lock, String(process.pid), { mode: 0o600, flag: 'wx' }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new CommunityError('SERVER_RUNNING', '서버를 종료한 뒤 복구를 실행해 주세요.');
      throw error;
    }
    exclusive = true;
  }
  try {
    const store = new CommunityStore(file);
    try {
      store.pruneOperations(Date.now());
      if (operation === 'logs' || operation === 'privacy-list') return printResult({ items: store.operatorList(operation === 'logs' ? 'operations' : 'privacy') }, args.includes('--json'));
      if (operation === 'restore') {
        const backup = option(args, '--backup');
        if (!backup || !/^\d{4}-\d\d-\d\d\.sqlite$/.test(backup))
          throw new CommunityError('INVALID_INPUT', '--backup YYYY-MM-DD.sqlite을 입력해 주세요.');
        const confirm = await prompt('백업 이후 데이터를 대체합니다. 계속하려면 확인 입력');
        if (confirm !== '확인') throw new CommunityError('CONFIRMATION_REQUIRED', '복구가 취소됐어요.');
        store.restore(join(data, 'backups', backup));
        return printResult({ restored: backup }, args.includes('--json'));
      }
      if (operation === 'privacy-open' || operation === 'privacy-resolve') {
        const payload = await inputData(args);
        const reason = parseText('reason', payload.reason);
        if (operation === 'privacy-open') {
          if (typeof payload.target !== 'string' || !/^[a-f0-9-]{36}$/.test(payload.target) || !store.read().content[payload.target]) throw new CommunityError('NOT_FOUND', '콘텐츠 ID를 확인해 주세요.');
          const verification = parseText('title', payload.verification);
          const id = randomUUID();
          store.openPrivacyRequest(id, payload.target, verification, reason, Date.now());
          return printResult({ id, state: '접수' }, args.includes('--json'));
        }
        if (typeof payload.id !== 'string' || !['deleted', 'dismissed'].includes(String(payload.outcome)) || payload.confirm !== '확인')
          throw new CommunityError('CONFIRMATION_REQUIRED', '요청 ID, 처리 결과(deleted/dismissed), 최종 확인을 입력해 주세요.');
        return printResult(store.resolvePrivacyRequest(payload.id, reason, payload.outcome === 'deleted', Date.now()), args.includes('--json'));
      }
      throw new CommunityError('UNKNOWN_ACTION', '운영 명령을 확인해 주세요.');
    } finally { store.close(); }
  } finally { if (exclusive) await unlink(lock); }
}

async function direct(action: Action, input: Input) {
  let client = new CommunityClient('cli');
  if ('member' in actions[action]) {
    const loginId = await prompt('현재 아이디');
    const password = await prompt('현재 비밀번호', true);
    const response = await client.call('login', { loginId, password }) as { token: string };
    client = new CommunityClient('cli', undefined, response.token);
    if ('password' in input) throw new CommunityError('DIRECT_REQUIRED', '현재 비밀번호는 직접 입력해 주세요.');
    if (actionFields(action).some(field => field.key === 'password')) input.password = password;
  }
  if (!('member' in actions[action])) await protectedInput(action, input);
  else {
    for (const field of actionFields(action)) {
      if (!field.secret || field.key === 'password') continue;
      if (Object.hasOwn(input, field.key)) throw new CommunityError('DIRECT_REQUIRED', '새 비밀번호는 직접 입력해 주세요.');
      input[field.key] = await prompt(field.label, true);
    }
  }
  if (action === 'withdraw') {
    process.stderr.write('계정과 개인 공간·집중 기록을 삭제합니다. 남는 글과 메시지는 탈퇴한 사용자로 표시합니다.\n');
    input.confirm = await prompt('계속하려면 확인 입력');
  }
  const result = await client.call(action, input) as Record<string, unknown>;
  if (typeof result.code === 'string') {
    process.stderr.write('복구 코드: ' + result.code + '\n');
    await prompt('아이디와 함께 안전하게 보관한 뒤 Enter');
  }
  if (typeof result.token === 'string' && action === 'integration_create') {
    process.stderr.write('연동 자격: ' + result.token + '\n');
    await prompt('안전한 곳에 보관한 뒤 Enter');
  }
  if (typeof result.token === 'string' && action !== 'integration_create') {
    await new CommunityClient('cli', undefined, result.token).call('logout').catch(() => {});
  } else if ('member' in actions[action] && action !== 'logout' && action !== 'withdraw') await client.call('logout').catch(() => {});
  const { code: _code, token: _token, ...publicResult } = result;
  return publicResult;
}

async function auth(args: string[]) {
  const source = option(args, '--interface', 'cli');
  if (source !== 'cli' && source !== 'mcp') throw new CommunityError('INVALID_INPUT', '연동 방식은 cli 또는 mcp예요.');
  const destination = tokenPath(args, source);
  const exists = await stat(destination).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; });
  if (exists) throw new CommunityError('TOKEN_FILE_EXISTS', '연동 자격 파일이 있어요. 기존 자격을 회수하거나 새 파일 경로를 지정해 주세요.');
  const loginId = await prompt('아이디');
  const password = await prompt('비밀번호', true);
  const anonymous = new CommunityClient('cli');
  const login = await anonymous.call('login', { loginId, password }) as { token: string; id: string };
  const current = new CommunityClient('cli', undefined, login.token);
  const scopes = option(args, '--scopes', 'read');
  const action = option(args, '--action');
  const target = option(args, '--target');
  try {
    process.stderr.write(source.toUpperCase() + ' · ' + scopes + ' · 24시간\n계정 ID: ' + login.id + '\n');
    if (action || target) process.stderr.write('승인 작업: ' + (action ?? '') + ' · 대상: ' + (target ?? '') + '\n');
    const confirm = await prompt('이 연동을 승인하려면 확인 입력');
    const result = await current.call('integration_create', { password, confirm, interface: source, label: option(args, '--label', source.toUpperCase()), scopes, action, target }) as { id: string; token: string };
    try {
      await mkdir(dirname(destination), { mode: 0o700, recursive: true });
      await writeFile(destination, result.token + '\n', { mode: 0o600, flag: 'wx' });
    } catch (error) {
      await current.call('integration_revoke', { id: result.id, confirm: '확인' }).catch(() => {});
      throw error;
    }
    process.stdout.write('연동 자격 저장: ' + destination + '\n');
  } finally { await current.call('logout').catch(() => {}); }
}

async function watch(args: string[]) {
  const action = args[0] ?? 'lobby';
  if (!['chat', 'focus', 'lobby'].includes(action)) throw new CommunityError('INVALID_INPUT', '구독은 chat, focus, lobby를 지원해요.');
  const client = new CommunityClient('cli', undefined, await readToken(args, 'cli'));
  const session = await client.open();
  process.stderr.write('지속 연결 ID: ' + session + '\n');
  const controller = new AbortController();
  const halt = () => controller.abort();
  process.once('SIGINT', halt);
  process.once('SIGTERM', halt);
  let previous = '';
  try {
    if (args.includes('--start')) {
      if (action !== 'focus') throw new CommunityError('INVALID_INPUT', '--start는 focus 구독에서 사용할 수 있어요.');
      await client.call('focus_start', {}, randomUUID());
    }
    while (!controller.signal.aborted) {
      await client.call('heartbeat');
      const result = await client.call(action);
      const encoded = JSON.stringify(result);
      if (encoded !== previous) { printResult(result, true); previous = encoded; }
      await sleep(1_000, undefined, { signal: controller.signal }).catch(error => { if (!controller.signal.aborted) throw error; });
    }
  } finally {
    await client.close().catch(() => {});
    process.off('SIGINT', halt);
    process.off('SIGTERM', halt);
  }
}

export async function communityCommands(command: string, args: string[]) {
  try {
    if (command === 'serve') {
      if (args.includes('--help')) { process.stdout.write(help + '\n'); return; }
      // Ink/Chalk infer color from the hosting process, while SSH has its own TTY.
      const chalk = (await import('chalk')).default;
      chalk.level = 2;
      const { startCommunityServer } = await import('./server.js');
      const value = option(args, '--newer-days');
      const newerDays = value === undefined ? undefined : Number(value);
      if (newerDays !== undefined && (!Number.isSafeInteger(newerDays) || newerDays < 1)) throw new CommunityError('INVALID_INPUT', '신생 기준은 양의 일수로 입력해 주세요.');
      const days = option(args, '--trend-days');
      const minimum = option(args, '--trend-min-stars');
      const trend = days || minimum ? { days: Number(days), minimum: Number(minimum) } : undefined;
      if (trend && (!Number.isSafeInteger(trend.days) || trend.days < 1 || trend.days > 365 || !Number.isSafeInteger(trend.minimum) || trend.minimum < 1))
        throw new CommunityError('INVALID_INPUT', '추세 관찰 기간(1~365일)과 최소 증가 스타 수를 함께 입력해 주세요.');
      const server = await startCommunityServer({ data: dataDirectory(args), host: option(args, '--host', '127.0.0.1')!,
        sshPort: port(args, '--ssh-port', '2222'), apiPort: port(args, '--api-port', '4317'),
        sshInviteFile: option(args, '--ssh-invite-file'), newerDays, trend });
      const ssh = server.ssh.address();
      const api = server.api.address();
      process.stdout.write('SSH  ssh -p ' + (typeof ssh === 'object' && ssh?.port) + ' world@localhost\n');
      process.stdout.write('API  http://127.0.0.1:' + (typeof api === 'object' && api?.port) + '\n');
      const stop = () => { void server.close().catch(() => { process.exitCode = 1; }); };
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
      return;
    }
    if (command === 'community') {
      if (!process.stdin.isTTY || !process.stdout.isTTY) throw new CommunityError('TTY_REQUIRED', '대화형 TTY에서 실행해 주세요.');
      const { spawn } = await import('node:child_process');
      const child = spawn('ssh', ['-p', String(port(args, '--ssh-port', '2222')), '-t', 'world@' + option(args, '--host', '127.0.0.1')!], { stdio: 'inherit' });
      await new Promise<void>((resolve, reject) => { child.once('error', reject); child.once('exit', code => { process.exitCode = code ?? 1; resolve(); }); });
      return;
    }
    if (command === 'mcp') {
      const { startMcp } = await import('./mcp.js');
      await startMcp(new CommunityClient('mcp', undefined, await readToken(args, 'mcp')));
      return;
    }
    if (command === 'ops') { await operator(args); return; }
    if (command === 'auth') { await auth(args); return; }
    if (command === 'watch') { await watch(args); return; }
    if (command === 'admin') {
      const { CommunityStore } = await import('./store.js');
      const { parseAccountName } = await import('../service/validation.js');
      const { lookupKey } = parseAccountName('loginId', args[0]);
      if (args[1] !== 'grant' && args[1] !== 'revoke') throw new CommunityError('INVALID_INPUT', 'grant 또는 revoke를 입력해 주세요.');
      const path = join(dataDirectory(args), 'world.sqlite');
      await stat(path);
      const store = new CommunityStore(path);
      try {
        store.change(state => {
          const account = Object.values(state.accounts).find(account => account.loginId.toLowerCase() === lookupKey);
          if (!account) throw new CommunityError('NOT_FOUND', '계정을 찾을 수 없어요.');
          account.admin = args[1] === 'grant';
        });
        process.stdout.write('관리자 권한을 반영했어요.\n');
      } finally { store.close(); }
      return;
    }
    const action = args[0];
    if (!action || action === 'help' || args.includes('--help')) {
      const match = action === 'help' ? args[1] : action;
      process.stdout.write(help + '\n');
      if (isAction(match)) process.stdout.write(match + ' · ' + actions[match].label + '\n' + actionFields(match).map(field => '  ' + field.key + '  ' + field.label + (field.optional ? ' (선택)' : '')).join('\n') + '\n');
      else process.stdout.write(Object.entries(actions).map(([name, info]) => name + '  ' + info.label).join('\n') + '\n');
      return;
    }
    if (!isAction(action)) throw new CommunityError('UNKNOWN_ACTION', 'terminal-world call help에서 작업 목록을 확인해 주세요.');
    const logFile = option(args, '--log-file');
    if ((logFile || args.includes('--publish-log')) && action !== 'help_publish')
      throw new CommunityError('INVALID_INPUT', '로그 첨부 옵션은 help_publish에서 사용할 수 있어요.');
    if (logFile === '-' && args.includes('--stdin'))
      throw new CommunityError('INVALID_INPUT', '표준 입력에는 로그 또는 JSON 중 하나만 넣어 주세요.');
    const input = await inputData(args);
    if (logFile) {
      if (Object.hasOwn(input, 'log')) throw new CommunityError('INVALID_INPUT', 'JSON의 log와 --log-file 중 하나를 사용하세요.');
      if (!args.includes('--publish-log')) throw new CommunityError('CONFIRMATION_REQUIRED', '로그를 읽고 공개하려면 --publish-log를 추가해 주세요.');
      if (logFile === '-') input.log = await fromStdin();
      else {
        const logInfo = await stat(logFile);
        if (!logInfo.isFile() || logInfo.size > 128 * 1024)
          throw new CommunityError('INVALID_INPUT', '128 KiB 이하 일반 로그 파일을 지정해 주세요.');
        input.log = await readFile(logFile, 'utf8');
      }
    }
    if (args.includes('--publish-log')) input.publishLogs = '공개';
    const scope = actions[action].scope;
    if (scope === 'direct') { printResult(await direct(action, input), args.includes('--json')); return; }
    const client = new CommunityClient('cli', undefined, await readToken(args, 'cli'));
    client.session = option(args, '--session');
    const requestId = option(args, '--request-id') ?? randomUUID();
    try { printResult(await client.call(action, input, requestId), args.includes('--json')); }
    catch (error) {
      if (error instanceof CommunityError && error.code === 'UNCONFIRMED' && scope !== 'read')
        throw new CommunityError(error.code, error.message + ' 요청 ID: ' + requestId);
      throw error;
    }
  } catch (error) {
    const value = errorResult(error);
    const detail = error instanceof Error && ['ENOENT', 'EACCES', 'EPERM', 'EADDRINUSE'].includes((error as NodeJS.ErrnoException).code ?? '') ? (error as NodeJS.ErrnoException).code : undefined;
    process.stderr.write((args.includes('--json') ? JSON.stringify({ ok: false, error: value }) : value.message + (detail ? ' (' + detail + ')' : '')) + '\n');
    process.exitCode = 1;
  }
}
