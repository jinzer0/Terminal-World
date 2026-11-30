import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { CommunityError, type CommunityService, type Context, type Input, type Source } from './service.js';
import { ValidationError } from '../service/validation.js';

const maxBody = 128 * 1024;
export const defaultUrl = 'http://127.0.0.1:4317';

export function errorResult(error: unknown) {
  return error instanceof CommunityError || error instanceof ValidationError
    ? { code: error.code, message: error.message, ...(error instanceof ValidationError ? { field: error.field } : {}) }
    : { code: 'SERVER_ERROR', message: '서비스가 요청을 완료하지 못했어요.' };
}

function send(response: ServerResponse, status: number, payload: unknown) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(payload));
}

async function readJson(request: IncomingMessage): Promise<Input> {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? ''))
    throw new CommunityError('INVALID_INPUT', 'JSON 요청만 지원해요.');
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of request) {
    size += part.length;
    if (size > maxBody) throw new CommunityError('INVALID_INPUT', '요청 본문이 너무 커요.');
    parts.push(part);
  }
  let input: unknown;
  try { input = JSON.parse(Buffer.concat(parts).toString('utf8')); }
  catch { throw new CommunityError('INVALID_INPUT', 'JSON 형식을 확인해 주세요.'); }
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new CommunityError('INVALID_INPUT', 'JSON 객체를 입력해 주세요.');
  return input as Input;
}

export function createApi(service: CommunityService) {
  return createServer({ requestTimeout: 20_000, headersTimeout: 10_000 }, async (request, response) => {
    if (request.method !== 'POST' || request.url !== '/v1/action') return send(response, 404, { ok: false, error: { code: 'NOT_FOUND', message: '경로를 찾을 수 없어요.' } });
    try {
      const payload = await readJson(request);
      const auth = request.headers.authorization;
      if (auth && !/^Bearer [A-Za-z0-9_-]{43}$/.test(auth)) throw new CommunityError('UNAUTHORIZED', '연동 자격 형식을 확인해 주세요.');
      const context: Context = { source: payload.source === 'mcp' ? 'mcp' : 'cli', token: auth?.slice(7),
        ip: request.socket.remoteAddress, session: typeof payload.session === 'string' ? payload.session : undefined,
        requestId: typeof payload.requestId === 'string' ? payload.requestId : undefined,
      };
      const input = payload.input === undefined ? {} : payload.input;
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new CommunityError('INVALID_INPUT', '입력은 JSON 객체여야 해요.');
      const result = payload.action === 'session_open' ? service.connect(context)
        : payload.action === 'heartbeat' || payload.action === 'disconnect' ? service.sessionAction(context, payload.action)
        : await service.execute(payload.action, input as Input, context);
      send(response, 200, { ok: true, result });
    } catch (error) {
      const value = errorResult(error);
      const status = value.code === 'SERVER_ERROR' ? 500 : value.code === 'UNAUTHORIZED' ? 401 : value.code === 'NOT_FOUND' ? 404 : value.code === 'FORBIDDEN' ? 403 : 400;
      if (!response.destroyed) send(response, status, { ok: false, error: value });
    }
  });
}

export class CommunityClient {
  session?: string;
  readonly endpoint: URL;

  constructor(readonly source: Exclude<Source, 'tui'>, url = process.env.TERMINAL_WORLD_URL ?? defaultUrl, readonly token?: string) {
    this.endpoint = new URL('/v1/action', url);
    if (this.endpoint.protocol !== 'https:' && !(this.endpoint.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(this.endpoint.hostname)))
      throw new CommunityError('INVALID_URL', '서버 접속에는 HTTPS 또는 로컬 HTTP 주소를 사용해 주세요.');
    if (this.endpoint.username || this.endpoint.password) throw new CommunityError('INVALID_URL', '서버 주소에 사용자 정보를 넣을 수 없어요.');
  }

  async call(action: string, input: Input = {}, requestId?: string): Promise<unknown> {
    let result: Response;
    try {
      result = await fetch(this.endpoint, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
        headers: { 'Content-Type': 'application/json', ...(this.token ? { Authorization: 'Bearer ' + this.token } : {}) },
        body: JSON.stringify({ action, input, requestId, session: this.session, source: this.source }),
      });
    } catch {
      throw new CommunityError('UNCONFIRMED', '서버 응답을 확인하지 못했어요. 쓰기를 재시도할 때는 같은 요청 ID를 사용해 주세요.');
    }
    const value = await result.json() as { ok: true; result: unknown } | { ok: false; error: { code: string; message: string } };
    if (!value.ok) throw new CommunityError(value.error.code, value.error.message);
    return value.result;
  }

  async open() {
    if (this.session) return this.session;
    const { session } = await this.call('session_open') as { session: string };
    this.session = session;
    return session;
  }

  async close() {
    if (!this.session) return;
    try { await this.call('disconnect'); } finally { this.session = undefined; }
  }
}
