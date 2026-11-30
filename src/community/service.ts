import { createHash, randomBytes, randomInt, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { actions, isAction, rooms, type Action, type RoomId } from './actions.js';
import { boards, emptyProfile, recruitmentBoard, type Account, type Board, type Content, type ContentKind, type Focus, type Grant, type HelpRequest, type Profile, type Recruitment, type ResolvedHelp, type State, CommunityStore } from './store.js';
import { parseAccountName, parseAsciiArt, parseHelpLog, parsePassword, parseProjectUrl, parseRecoveryCode, parseTechnologyStack, parseText, parseTheme } from '../service/validation.js';

export type Input = Record<string, unknown>;
export type Source = 'tui' | 'cli' | 'mcp';
export type Context = { source: Source; token?: string; session?: string; requestId?: string; ip?: string };
type Session = { account?: string; grant?: string; room: string; seen: number; persistent: boolean; grantExpires?: number };
type Actor = { account?: Account; grant?: Grant; session?: Session; sessionId?: string };
type PresentMember = { id: string; nickname: string; status: string; away: boolean; rooms: string[] };
type RoomCounts = { members: number; guests: number };
export type WorldActivity = {
  rooms: Record<RoomId | 'personal', RoomCounts>;
  focusing: number;
  chatting: number;
  cafeUpdates: number;
  openHelp: number;
};
export class CommunityError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

const day = 86_400_000;
const minute = 60_000;
const sharedRooms = [...Object.keys(rooms) as RoomId[], 'personal'] as const;
export const sessionTimeout = 35_000;
const koreaOffset = 9 * 3_600_000;
const recoveryAlphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const defaultFailure = '아이디 또는 비밀번호를 확인해 주세요.';
const recoveryFailure = '아이디 또는 복구 코드를 확인해 주세요.';
const removedAuthor = '탈퇴한 사용자';

function reject(code: string, message: string): never { throw new CommunityError(code, message); }
function required<T>(value: T | undefined, message = '항목을 찾을 수 없어요.'): T {
  return value ?? reject('NOT_FOUND', message);
}
const randomToken = () => randomBytes(32).toString('base64url');
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const key = (value: string) => value.normalize('NFC').toLowerCase();
function passwordHash(password: string) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + scryptSync(password, salt, 64).toString('hex');
}
const dummy = passwordHash(randomToken());
function comparePassword(password: unknown, hash = dummy) {
  const valid = typeof password === 'string' && /^[\x21-\x7e]{10,24}$/.test(password);
  const [salt, expected] = hash.split(':');
  const result = timingSafeEqual(scryptSync(valid ? password : 'invalid', salt, 64), Buffer.from(expected, 'hex'));
  return valid && result;
}
function generateRecovery() {
  const value = Array.from({ length: 32 }, () => recoveryAlphabet[randomInt(recoveryAlphabet.length)]).join('');
  return { code: value.match(/.{4}/g)!.join('-'), hash: digest(value) };
}
function confirm(input: Input) {
  if (input.confirm !== '확인') reject('CONFIRMATION_REQUIRED', '이 작업을 진행하려면 ‘확인’을 선택해 주세요.');
}
function string(value: unknown): string { return typeof value === 'string' ? value : ''; }
function choice<T extends string>(value: unknown, choices: readonly T[], label: string): T {
  const result = choices.find(option => option === value);
  return result ?? reject('INVALID_INPUT', label + ' 항목을 확인해 주세요.');
}
function uuid(value: unknown) {
  if (typeof value !== 'string' || !/^[a-f0-9-]{36}$/.test(value)) reject('INVALID_INPUT', '항목 ID를 확인해 주세요.');
  return value;
}
function page<T>(items: T[], cursor?: unknown) {
  const offset = cursor === '' || cursor === undefined ? 0 : Number(cursor);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > items.length) reject('INVALID_INPUT', '다음 페이지 커서를 확인해 주세요.');
  return { items: items.slice(offset, offset + 12), nextCursor: offset + 12 < items.length ? String(offset + 12) : null };
}
const byNewest = <T extends { createdAt: number }>(left: T, right: T) => right.createdAt - left.createdAt;
const isoDay = (now: number) => new Date(now + koreaOffset).toISOString().slice(0, 10);
function dayStart(input: unknown, now: number) {
  const date = string(input) || isoDay(now);
  const time = Date.parse(date + 'T00:00:00+09:00');
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(time) || isoDay(time) !== date) reject('INVALID_INPUT', 'YYYY-MM-DD 형식의 실제 날짜를 입력해 주세요.');
  return time;
}
function duration(focus: Focus, now: number, dayFrom = -Infinity) {
  return Math.floor(Math.max(0, Math.min(focus.end ?? now, dayFrom === -Infinity ? Infinity : dayFrom + day) - Math.max(focus.start, dayFrom)) / 1_000);
}
function publicAccount(account: Account) {
  return { id: account.id, nickname: account.nickname, ...account.profile };
}
function profileInput(input: Input): Profile {
  return {
    introduction: parseText('introduction', input.introduction ?? ''),
    status: parseText('status', input.status ?? ''),
    technologyStack: parseTechnologyStack(typeof input.technologyStack === 'string' ? input.technologyStack.split(',').map(value => value.trim()).filter(Boolean) : input.technologyStack ?? []),
    projectUrl: parseProjectUrl(input.projectUrl ?? ''),
    asciiArt: parseAsciiArt(input.asciiArt ?? ''),
    theme: parseTheme(input.theme),
  };
}
function recruitment(input: Input, closed: boolean): Recruitment {
  confirm(input);
  const format = choice(input.format, ['온라인', '오프라인', '혼합'] as const, '참여 방식');
  const dateTime = string(input.deadline);
  let deadline = null;
  if (dateTime) {
    const parts = /^(\d{4}-\d\d-\d\d)[T ]([01]\d|2[0-3]):([0-5]\d)$/.exec(dateTime);
    if (!parts) reject('INVALID_INPUT', '마감은 YYYY-MM-DD HH:mm 형식으로 입력해 주세요.');
    deadline = dayStart(parts[1], 0) + (Number(parts[2]) * 60 + Number(parts[3])) * 60_000;
  }
  const value = {
    type: choice(input.type, ['프로젝트', '공모전', '해커톤'] as const, '모집 유형'),
    progress: parseText('body', input.progress), role: parseText('body', input.role),
    skills: parseText('body', input.skills), period: parseText('body', input.period),
    weeklyHours: parseText('body', input.weeklyHours), format,
    region: format === '온라인' && !input.region ? '' : parseText('body', input.region),
    contact: parseText('body', input.contact),
    deadline, closed,
  };
  parseText('body', [input.body, value.progress, value.role, value.skills, value.period, value.weeklyHours, value.region, value.contact].join('\n'));
  return value;
}

type Discovery = { search: (input: Input) => Promise<unknown>; issue: (input: Input) => Promise<unknown> };

export class CommunityService {
  readonly events = new EventEmitter();
  private readonly sessions = new Map<string, Session>();
  private lastSweep = -Infinity;

  constructor(readonly store: CommunityStore, readonly discovery?: Discovery, readonly clock = Date.now) {
    this.events.setMaxListeners(0);
    const now = clock();
    store.change(state => {
      for (const focus of state.focus) focus.end ??= focus.lastSeen;
      this.prune(state, now);
    });
  }

  private log(input: Parameters<CommunityStore['operation']>[0]) {
    try { this.store.operation(input); }
    catch { process.stderr.write('Terminal World · 운영 로그를 저장하지 못했어요.\n'); }
  }

  private prune(state: State, now: number) {
    for (const item of Object.values(state.content)) {
      if (item.kind === 'chat' && item.createdAt + 14 * day <= now) this.remove(state, item, now);
      if (item.recruitment?.deadline && item.recruitment.deadline <= now) item.recruitment.closed = true;
    }
    for (const report of Object.values(state.reports)) {
      if (report.reviewedAt !== undefined && report.reviewedAt + 90 * day <= now) delete state.reports[report.id];
    }
    for (const grant of Object.values(state.grants)) if (grant.expiresAt <= now) delete state.grants[grant.id];
    for (const [id, request] of Object.entries(state.requests)) if (request.at + 14 * day <= now) delete state.requests[id];
    state.deletions = state.deletions.filter(item => item.at + 90 * day > now);
    state.reserved = state.reserved.filter(item => item.until > now);
  }

  tick() {
    const now = this.clock();
    for (const [id, session] of this.sessions) {
      if (session.seen + (session.persistent ? sessionTimeout : 15 * 60_000) <= now || (session.grantExpires ?? Infinity) <= now) this.disconnect(id, true);
    }
    if (now - this.lastSweep < 1_000) return;
    const operationsDue = now - this.lastSweep >= 60_000 || Math.floor(now / 60_000) !== Math.floor(this.lastSweep / 60_000);
    this.lastSweep = now;
    this.store.change(state => this.prune(state, now), now);
    if (operationsDue) this.store.pruneOperations(now);
  }

  connect(context: Context) {
    this.tick();
    const actor = this.actor(this.store.read(), context, this.clock());
    const id = randomToken();
    this.sessions.set(id, { account: actor.account?.id, grant: actor.grant?.id, grantExpires: actor.grant?.expiresAt, room: 'lobby', seen: this.clock(), persistent: true });
    this.changed();
    return { session: id };
  }

  sessionAction(context: Context, operation: 'heartbeat' | 'disconnect') {
    this.tick();
    const actor = this.actor(this.store.read(), context, this.clock());
    const id = required(actor.sessionId);
    if (operation === 'heartbeat') this.heartbeat(id);
    else this.disconnect(id);
    return { ok: true };
  }

  heartbeat(id: string) {
    const session = required(this.sessions.get(id), '연결이 종료됐어요. 다시 접속해 주세요.');
    const now = this.clock();
    session.seen = now;
    const current = this.store.read().focus.some(focus => focus.session === id && focus.end === undefined);
    if (current) this.store.change(state => {
      const focus = state.focus.find(item => item.session === id && item.end === undefined);
      if (focus) focus.lastSeen = now;
    });
  }

  disconnect(id: string, expired = false) {
    const session = this.sessions.get(id);
    if (!session) return;
    this.sessions.delete(id);
    const end = expired ? session.seen : this.clock();
    this.store.change(state => this.endFocus(state, id, end));
    this.changed();
  }

  private changed() { this.events.emit('change'); }
  private endFocus(state: State, session: string, end: number) {
    const focus = state.focus.find(item => item.session === session && item.end === undefined);
    if (focus) focus.end = Math.max(focus.start, end);
  }
  private invalidate(state: State, account: string, except?: string) {
    for (const grant of Object.values(state.grants)) if (grant.account === account) delete state.grants[grant.id];
    return [...this.sessions.entries()].filter(([id, session]) => session.account === account && id !== except).map(([id]) => {
      this.endFocus(state, id, this.clock());
      return id;
    });
  }

  setAdministrator(loginId: string, enabled: boolean) {
    const { lookupKey } = parseAccountName('loginId', loginId);
    this.store.change(state => {
      const account = required(Object.values(state.accounts).find(candidate => key(candidate.loginId) === lookupKey));
      account.admin = enabled;
    });
    this.changed();
  }

  private actor(state: State, context: Context, now: number): Actor {
    let sessionId = context.session || undefined;
    let session = sessionId ? this.sessions.get(sessionId) : undefined;
    let grant: Grant | undefined;
    if (context.token) {
      const hash = digest(context.token);
      grant = Object.values(state.grants).find(item => item.digest === hash && item.expiresAt > now && item.interface === context.source);
      if (!grant && context.source === 'cli' && !sessionId) {
        sessionId = context.token;
        session = this.sessions.get(sessionId);
        if (session?.persistent) session = undefined;
      }
      if (!grant && !session) reject('UNAUTHORIZED', '유효한 로그인 또는 연동 자격이 필요해요.');
    }
    if (context.session && (!session || (!session.persistent && context.source !== 'tui'))) reject('UNAUTHORIZED', '지속 연결이 종료됐어요.');
    if (context.source !== 'tui' && session?.persistent && session.grant !== grant?.id) reject('UNAUTHORIZED', '이 연결을 사용할 권한이 없어요.');
    if (context.source !== 'tui' && context.session && !grant && session?.account) reject('UNAUTHORIZED', '연동 자격이 필요해요.');
    const accountId = grant?.account ?? session?.account;
    const account = accountId ? state.accounts[accountId] : undefined;
    if (accountId && !account) reject('UNAUTHORIZED', '다시 로그인해 주세요.');
    return { account, grant, session, sessionId };
  }

  private authorize(actor: Actor, context: Context, action: Action, input: Input) {
    const definition = actions[action];
    const scope = definition.scope;
    if ((('member' in definition && definition.member) || scope === 'admin') && !actor.account) reject('LOGIN_REQUIRED', '로그인 후 이용할 수 있어요.');
    if (scope === 'admin' && !actor.account?.admin) reject('FORBIDDEN', '관리자만 이용할 수 있어요.');
    if (scope === 'direct' && (actor.grant || context.source === 'mcp')) reject('DIRECT_REQUIRED', 'SSH 화면 또는 직접 입력 CLI에서 인증을 완료해 주세요.');
    if (actor.grant && scope !== 'direct') {
      if (!actor.grant.scopes.includes(scope)) reject('FORBIDDEN', '승인된 연동 권한이 필요해요.');
      if (context.source === 'mcp' && scope !== 'read') {
        const target = this.integrationTarget(action, input, actor.account?.id);
        if (actor.grant.action !== action || actor.grant.target !== target) reject('FORBIDDEN', '사용자가 승인한 작업과 대상만 호출할 수 있어요.');
      }
    }
  }

  private integrationTarget(action: Action, input: Input, account?: string) {
    if (['profile_update', 'focus_start', 'focus_stop', 'chat_send', 'help_publish', 'help_close', 'help_resolve', 'help_remove_log', 'help_mark_read'].includes(action)) return account;
    if (action === 'recruit_add') return recruitmentBoard;
    if (action === 'notice_add') return 'lobby';
    if (action === 'reports' || action === 'deletions') return 'community';
    if (action === 'post_add') return input.board;
    if (action === 'help_answer_add') return input.helpId;
    if (['guestbook_add', 'comment_add', 'report_add', 'help_chat_send'].includes(action)) return input.target;
    return input.id;
  }

  async execute(raw: unknown, input: Input, context: Context): Promise<unknown> {
    if (!isAction(raw)) reject('UNKNOWN_ACTION', '사용할 수 있는 명령 목록을 확인해 주세요.');
    const action = raw;
    const now = this.clock();
    this.tick();
    const current = this.store.read();
    const actor = this.actor(current, context, now);
    this.authorize(actor, context, action, input);
    if (action === 'discovery' || action === 'issue') {
      return action === 'discovery' ? required(this.discovery).search(input) : required(this.discovery).issue(input);
    }
    if (action === 'signup' || action === 'login' || action === 'recover') {
      try {
        const result = this.authenticate(action, input, context, actor, now);
        this.log({ at: now, action, account: this.store.read().accounts[result.id], ip: context.ip });
        return result;
      } catch (error) {
        const loginId = key(string(input.loginId));
        const account = Object.values(current.accounts).find(value => key(value.loginId) === loginId);
        this.log({ at: now, action, account, code: error instanceof CommunityError ? error.code : 'INVALID_INPUT', ip: context.ip });
        throw error;
      }
    }
    if (action === 'visit') {
      const target = string(input.target);
      if (!Object.hasOwn(rooms, target) && !Object.hasOwn(current.accounts, target)) reject('NOT_FOUND', '공간을 찾을 수 없어요.');
      if (actor.session?.persistent) {
        actor.session.room = target;
        this.changed();
      }
      return { target, persistent: Boolean(actor.session?.persistent), room: Object.hasOwn(rooms, target) ? rooms[target as keyof typeof rooms].name : current.accounts[target].nickname };
    }
    const scope = actions[action].scope;
    if (scope === 'read' || action === 'reports' || action === 'deletions') return this.read(current, actor, action, input, now);
    const requestId = context.requestId;
    if (requestId !== undefined && !/^[a-zA-Z0-9_-]{16,72}$/.test(requestId)) reject('INVALID_INPUT', '요청 ID를 확인해 주세요.');
    if ((action === 'chat_send' || action === 'help_chat_send') && !requestId) reject('REQUEST_ID_REQUIRED', '채팅을 보낼 때 재시도용 요청 ID가 필요해요.');
    const actorId = required(actor.account?.id);
    const postCommit: (() => void)[] = [];
    const output = this.store.change(state => {
      const updated = this.actor(state, context, now);
      this.authorize(updated, context, action, input);
      const requestParts = [actorId, action, requestId];
      if (action === 'help_chat_send') requestParts.push(uuid(input.target), uuid(input.helpId));
      if (action === 'help_close' || action === 'help_resolve' || action === 'help_remove_log' || action === 'help_answer_add' || (action === 'help_publish' && input.helpId)) requestParts.push(uuid(input.helpId));
      const requestKey = requestId ? digest(requestParts.join(':')) : undefined;
      const previous = requestKey && state.requests[requestKey];
      if (previous) return { id: previous.id, duplicate: true };
      const result = this.write(state, updated, action, input, now, postCommit);
      if (requestKey && typeof result.id === 'string' && !('code' in result) && !('token' in result)) {
        state.requests[requestKey] = { id: result.id, at: now, actor: actorId, action };
      }
      return result;
    }, now);
    for (const effect of postCommit) effect();
    if (['withdraw', 'password_change', 'integration_create', 'integration_revoke', 'moderation_delete', 'report_review'].includes(action)) {
      this.log({ at: now, action, account: action === 'withdraw' ? undefined : actor.account, ip: context.ip });
    }
    this.changed();
    return output;
  }

  private authenticate(action: 'signup' | 'login' | 'recover', input: Input, context: Context, actor: Actor, now: number) {
    if (actor.account) reject('ALREADY_SIGNED_IN', '먼저 현재 세션에서 로그아웃해 주세요.');
    const login = (() => {
      try { return parseAccountName('loginId', input.loginId); }
      catch {
        if (action === 'signup') return parseAccountName('loginId', input.loginId);
        return { value: '', lookupKey: '' };
      }
    })();
    const result = this.store.change(state => {
      let account = Object.values(state.accounts).find(candidate => key(candidate.loginId) === login.lookupKey);
      let code: string | undefined;
      let invalidated: string[] = [];
      if (action === 'signup') {
        const nickname = parseAccountName('nickname', input.nickname);
        const password = parsePassword(input.password);
        this.ensureNames(state, now, login.lookupKey, nickname.lookupKey);
        const recovery = generateRecovery();
        code = recovery.code;
        account = {
          id: randomUUID(), loginId: login.value, nickname: nickname.value,
          password: passwordHash(password), recovery: recovery.hash, profile: { ...emptyProfile }, admin: false, attempts: {},
        };
        state.accounts[account.id] = account;
      } else {
        const attempt = account?.attempts[action];
        const until = attempt?.until ?? 0;
        if (until > now) return { error: action === 'login' ? defaultFailure : recoveryFailure };
        const valid = action === 'login'
          ? comparePassword(input.password, account?.password)
          : this.matchesRecovery(input.code, account?.recovery);
        if (!account || !valid) {
          if (account) {
            const count = (until ? 0 : (attempt?.count ?? 0)) + 1;
            account.attempts[action] = { count, until: count >= 5 ? now + (action === 'login' ? 5 : 30) * 60_000 : 0 };
          }
          return { error: action === 'login' ? defaultFailure : recoveryFailure };
        }
        if (action === 'recover') {
          const password = parsePassword(input.newPassword);
          const recovery = generateRecovery();
          account.password = passwordHash(password);
          account.recovery = recovery.hash;
          account.attempts = {};
          code = recovery.code;
          invalidated = this.invalidate(state, account.id);
        }
        delete account.attempts[action];
      }
      return { account, invalidated, code };
    });
    if (!result.account) reject('AUTHENTICATION_FAILED', result.error!);
    for (const id of result.invalidated) this.sessions.delete(id);
    let token: string | undefined;
    if (actor.session && context.source === 'tui') actor.session.account = result.account.id;
    else {
      token = randomToken();
      this.sessions.set(token, { account: result.account.id, room: 'lobby', seen: now, persistent: false });
    }
    this.changed();
    return { ...publicAccount(result.account), admin: result.account.admin, code: result.code, token };
  }

  private matchesRecovery(input: unknown, expected?: string) {
    let value = '';
    try { value = parseRecoveryCode(input); } catch { /* Compare a dummy value too. */ }
    return timingSafeEqual(Buffer.from(digest(value), 'hex'), Buffer.from(expected ?? '0'.repeat(64), 'hex')) && Boolean(value);
  }

  private ensureNames(state: State, now: number, login: string, name: string, except?: string) {
    const others = Object.values(state.accounts).filter(account => account.id !== except);
    if (others.some(account => key(account.loginId) === login || key(account.nickname) === name)
      || state.reserved.some(entry => entry.until > now && (entry.login === login || entry.name === name))) {
      reject('DUPLICATE_NAME', '이미 사용 중이거나 재사용할 수 없는 아이디 또는 닉네임이에요.');
    }
  }

  private presence(state: State) {
    const people = new Map<string, PresentMember>();
    const counts = Object.fromEntries(sharedRooms.map(id => [id, { members: 0, guests: 0 }])) as WorldActivity['rooms'];
    let guests = 0;
    for (const session of this.sessions.values()) {
      if (!session.persistent) continue;
      const known = Object.hasOwn(rooms, session.room);
      const group = known ? session.room as RoomId : Object.hasOwn(state.accounts, session.room) ? 'personal' : 'lobby';
      const room = group === 'personal' || known ? session.room : 'lobby';
      if (!session.account) { counts[group].guests++; guests++; continue; }
      const account = state.accounts[session.account];
      if (!account || (session.grant && !state.grants[session.grant])) continue;
      const active = people.get(account.id);
      if (!active) {
        people.set(account.id, { id: account.id, nickname: account.nickname, status: account.profile.status, away: room === 'living', rooms: [room] });
      } else {
        active.away &&= room === 'living';
        if (!active.rooms.includes(room)) active.rooms.push(room);
      }
    }
    for (const member of people.values()) {
      const groups = new Set(member.rooms.map(room => Object.hasOwn(rooms, room) ? room as RoomId : 'personal'));
      for (const group of groups) counts[group].members++;
    }
    return { members: [...people.values()], guests, counts };
  }

  private activity(state: State, presence: ReturnType<CommunityService['presence']>, now: number): WorldActivity {
    const roof = new Set(presence.members.filter(member => member.rooms.includes('roof')).map(member => member.id));
    const participants = new Set<string>();
    let cafeUpdates = 0;
    for (const item of Object.values(state.content)) {
      if (item.kind === 'chat' && !item.target && item.author && item.createdAt > now - 5 * minute && roof.has(item.author))
        participants.add(item.author);
      if ((item.kind === 'post' || item.kind === 'comment') && item.createdAt > now - 15 * minute) cafeUpdates++;
    }
    return {
      rooms: presence.counts,
      focusing: state.focus.filter(focus => focus.end === undefined).length,
      chatting: participants.size,
      cafeUpdates,
      openHelp: Object.values(state.accounts).filter(account => account.help).length,
    };
  }

  private helpRequest(state: State, input: Input) {
    const owner = state.accounts[uuid(input.target)];
    const helpId = uuid(input.helpId);
    const request = owner?.help;
    if (!request || request.id !== helpId) reject('NOT_FOUND', '이미 종료됐거나 존재하지 않는 도움 요청이에요.');
    return { owner, request };
  }

  private questions(state: State) {
    return [
      ...Object.values(state.accounts).flatMap(account => account.help
        ? [{ ...account.help, owner: account.id, status: 'open' as const }] : []),
      ...Object.values(state.resolvedHelp).map(request => ({ ...request, status: 'resolved' as const })),
    ];
  }

  private question(state: State, input: Input) {
    const id = uuid(input.helpId);
    return required(this.questions(state).find(question => question.id === id), '질문을 찾을 수 없어요.');
  }

  private publicQuestion(state: State, question: ReturnType<CommunityService['question']>) {
    return { ...question, nickname: question.owner ? state.accounts[question.owner]?.nickname ?? removedAuthor : removedAuthor };
  }

  private unreadAnswers(state: State, account: Account) {
    const questions = new Map(this.questions(state).filter(question => question.owner === account.id).map(question => [question.id, question]));
    const counts = new Map<string, { count: number; latest: number }>();
    for (const answer of Object.values(state.content)) {
      if (answer.kind !== 'answer' || !answer.target || !questions.has(answer.target) || answer.author === account.id || answer.readByOwner) continue;
      const previous = counts.get(answer.target) ?? { count: 0, latest: 0 };
      counts.set(answer.target, { count: previous.count + 1, latest: Math.max(previous.latest, answer.createdAt) });
    }
    return [...counts.entries()].map(([id, stats]) => ({ ...this.publicQuestion(state, questions.get(id)!), ...stats })).sort((a, b) => b.latest - a.latest);
  }

  private closeHelp(state: State, account: Account, request: HelpRequest, now: number, keepAnswers = false) {
    delete account.help;
    for (const message of Object.values(state.content)) {
      if (message.target === request.id && (message.kind === 'chat' || (!keepAnswers && message.kind === 'answer'))) this.remove(state, message, now);
    }
  }

  private chatHistory(state: State, now: number, target?: string) {
    return Object.values(state.content).filter(item => item.kind === 'chat' && item.target === target && item.createdAt + 14 * day > now)
      .sort((a, b) => a.createdAt - b.createdAt).slice(-100).map(item => this.visible(state, item));
  }

  private visible(state: State, item: Content) {
    const { readByOwner: _readByOwner, ...content } = item;
    return { ...content, authorName: item.author ? state.accounts[item.author]?.nickname ?? removedAuthor : removedAuthor };
  }

  private listing(state: State, predicate: (item: Content) => boolean, cursor?: unknown) {
    return page(Object.values(state.content).filter(predicate).sort(byNewest).map(item => this.visible(state, item)), cursor);
  }

  private read(state: State, actor: Actor, action: Action, input: Input, now: number): unknown {
    const account = actor.account;
    const memberId = account?.id;
    switch (action) {
      case 'lobby': {
        const presence = this.presence(state);
        return { members: presence.members, guests: presence.guests, activity: this.activity(state, presence, now),
          notices: this.listing(state, item => item.kind === 'notice' && !item.closed).items, room: actor.session?.room ?? 'lobby' };
      }
      case 'spaces': return page([
        ...Object.entries(rooms).map(([id, room]) => ({ id, ...room, type: 'public' })),
        ...Object.values(state.accounts).map(user => ({ id: user.id, name: user.nickname, hint: user.profile.status, type: 'personal' })),
      ], input.cursor);
      case 'profile': {
        const target = uuid(input.target);
        const user = required(state.accounts[target], '개인 공간을 찾을 수 없어요.');
        return { ...publicAccount(user), help: user.help ?? null, guestbook: this.listing(state, item => item.kind === 'guestbook' && item.target === target) };
      }
      case 'me': return { ...publicAccount(required(account)), help: account?.help ?? null, helpUnread: account ? this.unreadAnswers(state, account).reduce((count, row) => count + row.count, 0) : 0, admin: account?.admin, loginId: account?.loginId };
      case 'profile_preview': return { ...publicAccount(required(account)), nickname: input.nickname === undefined ? account?.nickname : parseAccountName('nickname', input.nickname).value, ...profileInput({ ...account?.profile, ...input }) };
      case 'help_list': {
        const online = new Map(this.presence(state).members.map(member => [member.id, member.away ? 'away' : 'online']));
        const open = Object.values(state.accounts).flatMap(user => user.help ? [{
          ...user.help, owner: user.id, nickname: user.nickname, presence: online.get(user.id) ?? 'offline',
        }] : []);
        return page(open.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id)), input.cursor);
      }
      case 'help_thread': {
        const question = this.question(state, input);
        return { ...this.publicQuestion(state, question), answers: this.listing(state, answer => answer.kind === 'answer' && answer.target === question.id, input.cursor) };
      }
      case 'help_search': {
        const tokens = key(parseText('helpSearch', input.query ?? '')).trim().split(/\s+/u).filter(Boolean);
        const status = choice(input.status || 'all', ['all', 'open', 'resolved'] as const, '질문 상태');
        const answerText = new Map<string, string[]>();
        if (tokens.length) for (const answer of Object.values(state.content)) {
          if (answer.kind !== 'answer' || !answer.target) continue;
          const accumulated = answerText.get(answer.target) ?? [];
          accumulated.push(answer.body);
          answerText.set(answer.target, accumulated);
        }
        const matches = this.questions(state).filter(question => {
          if (status !== 'all' && status !== question.status) return false;
          if (!tokens.length) return true;
          const summary = 'cause' in question ? [question.cause, question.solution] : [];
          const haystack = key([question.topic, question.description, question.command, question.environment, question.log, ...summary, ...(answerText.get(question.id) ?? [])].join(' '));
          return tokens.every(token => haystack.includes(token));
        });
        return page(matches.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id)).map(question => {
          const { id, topic, status, nickname, updatedAt } = this.publicQuestion(state, question);
          return { id, topic, status, nickname, updatedAt };
        }), input.cursor);
      }
      case 'help_unread': {
        const unread = this.unreadAnswers(state, required(account));
        return { count: unread.reduce((sum, row) => sum + row.count, 0), ...page(unread, input.cursor) };
      }
      case 'help_chat': {
        const { owner, request } = this.helpRequest(state, input);
        return { request, owner: owner.id, nickname: owner.nickname, items: this.chatHistory(state, now, request.id) };
      }
      case 'guestbook_list': {
        const target = uuid(input.target);
        if (!state.accounts[target] && !state.archivedSpaces.includes(target)) reject('NOT_FOUND', '개인 공간을 찾을 수 없어요.');
        return this.listing(state, item => item.kind === 'guestbook' && item.target === target, input.cursor);
      }
      case 'archive': return this.listing(state, item => item.kind === 'guestbook' && state.archivedSpaces.includes(item.target ?? ''), input.cursor);
      case 'boards': return { items: boards.map(board => ({ board, count: Object.values(state.content).filter(item => item.board === board).length })) };
      case 'posts': {
        const board = choice(input.board, boards, '게시판');
        return this.listing(state, item => item.kind === 'post' && item.board === board, input.cursor);
      }
      case 'post': {
        const post = this.findContent(state, input.id, 'post');
        return { ...this.visible(state, post), comments: this.listing(state, item => item.kind === 'comment' && item.target === post.id, input.cursor) };
      }
      case 'chat': return { items: this.chatHistory(state, now) };
      case 'focus': {
        const all = state.focus.filter(item => item.account === memberId);
        const active = all.find(item => item.end === undefined);
        const start = dayStart(undefined, now);
        const days = new Map<string, number>();
        for (const item of all) {
          for (let first = dayStart(undefined, item.start); first <= (item.end ?? now); first += day) {
            const seconds = duration(item, now, first);
            if (seconds) days.set(isoDay(first), (days.get(isoDay(first)) ?? 0) + seconds);
          }
        }
        return { active: active ? { start: active.start, seconds: duration(active, now) } : null, today: all.reduce((sum, item) => sum + duration(item, now, start), 0),
          daily: [...days.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([date, seconds]) => ({ date, seconds })),
          ...page(all.slice().reverse().map(item => ({ start: item.start, end: item.end, seconds: duration(item, now) })), input.cursor) };
      }
      case 'ranking': {
        const start = dayStart(input.date, now);
        const totals = new Map<string, number>();
        for (const item of state.focus) totals.set(item.account, (totals.get(item.account) ?? 0) + duration(item, now, start));
        const order = Object.values(state.accounts).map(user => ({ nickname: user.nickname, seconds: totals.get(user.id) ?? 0 })).filter(item => item.seconds > 0).sort((a, b) => b.seconds - a.seconds || a.nickname.localeCompare(b.nickname));
        let rank = 0;
        return { date: isoDay(start), ...page(order.map((item, index) => {
          if (item.seconds !== order[index - 1]?.seconds) rank = index + 1;
          return { rank, ...item };
        }), input.cursor) };
      }
      case 'notices': return this.listing(state, item => item.kind === 'notice' && !item.closed, input.cursor);
      case 'my_reports': return page(Object.values(state.reports).filter(report => report.reporter === memberId).sort(byNewest).map(({ reporter: _reporter, ...report }) => report), input.cursor);
      case 'reports': return page(Object.values(state.reports).sort(byNewest), input.cursor);
      case 'deletions': return page(state.deletions.slice().reverse(), input.cursor);
      case 'recruits': return this.listing(state, item => {
        const info = item.recruitment;
        if (!info) return false;
        const status = info.closed || (info.deadline !== null && info.deadline <= now) ? 'closed' : 'open';
        return ['type', 'role', 'skills', 'format', 'status'].every(field => {
          const filter = key(string(input[field]));
          const value = field === 'status' ? status : String(info[field as keyof Recruitment]);
          return !filter || key(value).includes(filter);
        });
      }, input.cursor);
      case 'saved': return this.listing(state, item => Boolean(state.saved[memberId ?? '']?.includes(item.id)), input.cursor);
      case 'integrations': return page(Object.values(state.grants).filter(grant => grant.account === memberId && grant.expiresAt > now)
        .map(({ digest: _digest, account: _account, ...grant }) => grant), input.cursor);
      default: reject('UNKNOWN_ACTION', '조회할 수 없는 작업이에요.');
    }
  }

  private findContent(state: State, id: unknown, kind?: ContentKind) {
    const content = required(state.content[uuid(id)]);
    if (kind && content.kind !== kind) reject('NOT_FOUND', '항목을 찾을 수 없어요.');
    return content;
  }

  private remove(state: State, item: Content, now: number, operator?: string, reason?: string) {
    const children = item.kind === 'post' ? Object.values(state.content).filter(content => content.target === item.id && content.kind === 'comment') : [];
    const ids = new Set([item.id, ...children.map(child => child.id)]);
    const resolved = item.kind === 'answer' && item.target ? state.resolvedHelp[item.target] : undefined;
    if (resolved?.acceptedAnswerId === item.id && resolved) delete resolved.acceptedAnswerId;
    for (const id of ids) {
      delete state.content[id];
      for (const marker of Object.keys(state.reportKeys)) if (marker.endsWith(':' + id)) delete state.reportKeys[marker];
    }
    for (const [id, saved] of Object.entries(state.saved)) state.saved[id] = saved.filter(value => !ids.has(value));
    for (const report of Object.values(state.reports)) if (!report.outcome && ids.has(report.target)) {
      report.outcome = 'dismissed';
      report.decision = '대상 삭제됨';
      report.reviewedAt = now;
    }
    if (operator && reason) state.deletions.push({ id: item.id, kind: item.kind, operator, at: now, reason });
  }

  private write(state: State, actor: Actor, action: Action, input: Input, now: number, postCommit: (() => void)[]): Record<string, unknown> {
    const account = required(actor.account);
    const id = account.id;
    const add = (item: Omit<Content, 'id' | 'author' | 'createdAt'>) => {
      const content = { ...item, id: randomUUID(), author: id, createdAt: now };
      state.content[content.id] = content;
      return this.visible(state, content);
    };
    switch (action) {
      case 'logout': {
        const sessionId = required(actor.sessionId);
        this.endFocus(state, sessionId, now);
        postCommit.push(() => {
          if (actor.session?.persistent) {
            delete actor.session.account;
            actor.session.room = 'lobby';
          } else this.sessions.delete(sessionId);
        });
        return { ok: true };
      }
      case 'profile_update': {
        const nickname = parseAccountName('nickname', input.nickname ?? account.nickname);
        this.ensureNames(state, now, key(account.loginId), nickname.lookupKey, id);
        account.profile = profileInput({ ...account.profile, ...input });
        account.nickname = nickname.value;
        return publicAccount(account);
      }
      case 'help_publish': {
        const current = account.help;
        const editing = input.helpId !== undefined && input.helpId !== '';
        if (editing && uuid(input.helpId) !== current?.id) reject('NOT_FOUND', '수정할 도움 요청이 없어요.');
        if (current && !editing) reject('ALREADY_ACTIVE', '이미 열린 도움 요청이 있어요. 기존 요청을 수정해 주세요.');
        const log = parseHelpLog(input.log === undefined ? current?.log ?? '' : input.log);
        const command = parseText('helpCommand', input.command ?? current?.command ?? '');
        const environment = parseText('helpEnvironment', input.environment ?? current?.environment ?? '');
        if (input.publishLogs !== '공개' && ((log && log !== current?.log) || (command && command !== current?.command) || (environment && environment !== current?.environment)))
          reject('CONFIRMATION_REQUIRED', '실행 정보와 로그를 확인한 뒤 공개를 승인해 주세요.');
        account.help = { log, command, environment, id: current?.id ?? randomUUID(), createdAt: current?.createdAt ?? now, updatedAt: now,
          topic: parseText('helpTopic', input.topic), description: parseText('helpDescription', input.description ?? '') };
        return { ...account.help };
      }
      case 'help_answer_add': {
        const question = this.question(state, input);
        if (question.status !== 'open') reject('FORBIDDEN', '해결된 질문에는 새 답변을 달 수 없어요.');
        return add({ kind: 'answer', target: question.id, body: parseText('comment', input.body), readByOwner: question.owner === id });
      }
      case 'help_remove_log': {
        confirm(input);
        const question = this.question(state, input);
        if (question.owner !== id) reject('FORBIDDEN', '내 질문에서만 공개 로그를 제거할 수 있어요.');
        const original = state.resolvedHelp[question.id] ?? required(account.help);
        delete original.log;
        delete original.command;
        delete original.environment;
        original.updatedAt = now;
        return { id: original.id, removed: true };
      }
      case 'help_mark_read': {
        const question = this.question(state, input);
        if (question.owner !== id) reject('FORBIDDEN', '내 질문의 답변만 읽음 처리할 수 있어요.');
        for (const answer of Object.values(state.content)) {
          if (answer.kind === 'answer' && answer.target === question.id) answer.readByOwner = true;
        }
        return { ok: true };
      }
      case 'help_resolve': {
        confirm(input);
        const request = account.help;
        if (!request || request.id !== uuid(input.helpId)) reject('NOT_FOUND', '해결을 기록할 내 질문이 없어요.');
        let acceptedAnswerId: string | undefined;
        if (input.acceptedAnswerId !== undefined && input.acceptedAnswerId !== '') {
          const accepted = this.findContent(state, input.acceptedAnswerId, 'answer');
          if (accepted.target !== request.id) reject('INVALID_INPUT', '이 질문에 달린 답변을 선택해 주세요.');
          acceptedAnswerId = accepted.id;
        }
        const resolved: ResolvedHelp = { ...request, owner: id, acceptedAnswerId, resolvedAt: now, updatedAt: now,
          cause: parseText('helpCause', input.cause), solution: parseText('helpSolution', input.solution) };
        state.resolvedHelp[request.id] = resolved;
        this.closeHelp(state, account, request, now, true);
        return resolved;
      }
      case 'help_close': {
        confirm(input);
        const request = account.help;
        if (!request || request.id !== uuid(input.helpId)) reject('NOT_FOUND', '종료할 도움 요청이 없어요.');
        this.closeHelp(state, account, request, now);
        return { id: request.id, closed: true };
      }
      case 'help_chat_send': {
        const { request } = this.helpRequest(state, input);
        return add({ kind: 'chat', target: request.id, body: parseText('chat', input.body) });
      }
      case 'guestbook_add': {
        const target = uuid(input.target);
        if (target === id) reject('FORBIDDEN', '다른 회원의 공간에 방명록을 남길 수 있어요.');
        required(state.accounts[target], '새 방명록을 받을 수 없는 공간이에요.');
        return add({ kind: 'guestbook', target, body: parseText('guestbook', input.body) });
      }
      case 'post_add': {
        const board = choice(input.board, boards, '게시판');
        if (board === recruitmentBoard) reject('INVALID_INPUT', '모집 작성에서 참여 조건과 연락 방법을 함께 입력해 주세요.');
        return add({ kind: 'post', board, title: parseText('title', input.title), body: parseText('body', input.body) });
      }
      case 'recruit_add': return add({
        kind: 'post', board: recruitmentBoard, title: parseText('title', input.title),
        body: parseText('body', input.body), recruitment: recruitment(input, false),
      });
      case 'comment_add': {
        const parent = this.findContent(state, input.target, 'post');
        return add({ kind: 'comment', target: parent.id, body: parseText('comment', input.body) });
      }
      case 'content_edit':
      case 'recruit_edit': {
        const item = this.findContent(state, input.id);
        if (item.author !== id || item.kind === 'notice' || item.kind === 'chat') reject('FORBIDDEN', '내가 작성한 편집 가능한 글만 수정할 수 있어요.');
        if (Boolean(item.recruitment) !== (action === 'recruit_edit')) reject('INVALID_INPUT', '해당 글 종류의 편집 화면을 이용해 주세요.');
        const kind = item.kind === 'post' ? 'body' : item.kind === 'answer' ? 'comment' : item.kind;
        item.body = parseText(kind, input.body);
        if (item.kind === 'post') item.title = parseText('title', input.title || item.title);
        if (item.recruitment) item.recruitment = recruitment(input, item.recruitment.closed || Boolean(item.recruitment.deadline && item.recruitment.deadline <= now));
        item.editedAt = now;
        return this.visible(state, item);
      }
      case 'content_delete':
      case 'moderation_delete': {
        confirm(input);
        const item = this.findContent(state, input.id);
        if (item.kind === 'notice') reject('FORBIDDEN', '공지는 게시 종료를 이용해 주세요.');
        if (action === 'moderation_delete') this.remove(state, item, now, id, parseText('reason', input.reason));
        else {
          if (item.kind === 'chat' || (item.author !== id && (item.kind !== 'guestbook' || item.target !== id))) reject('FORBIDDEN', '이 글을 삭제할 수 없어요.');
          this.remove(state, item, now);
        }
        return { id: item.id, deleted: true };
      }
      case 'chat_send': return add({ kind: 'chat', body: parseText('chat', input.body) });
      case 'focus_start': {
        if (!actor.session?.persistent || !actor.sessionId) reject('CONNECTION_REQUIRED', '먼저 지속 연결을 열어 주세요.');
        if (state.focus.some(item => item.account === id && item.end === undefined)) reject('ALREADY_ACTIVE', '이미 집중 시간을 추적 중이에요.');
        state.focus.push({ account: id, session: actor.sessionId, start: now, lastSeen: now });
        return { id: randomUUID(), start: now };
      }
      case 'focus_stop': {
        const active = required(state.focus.find(item => item.account === id && item.end === undefined), '진행 중인 집중 구간이 없어요.');
        active.end = now;
        return { id: randomUUID(), start: active.start, end: now, seconds: duration(active, now) };
      }
      case 'notice_add': return add({ kind: 'notice', title: parseText('title', input.title), body: parseText('body', input.body) });
      case 'notice_edit':
      case 'notice_close': {
        const notice = this.findContent(state, input.id, 'notice');
        if (action === 'notice_close') { confirm(input); notice.closed = true; }
        else {
          notice.title = parseText('title', input.title);
          notice.body = parseText('body', input.body);
          notice.editedAt = now;
        }
        return this.visible(state, notice);
      }
      case 'report_add': {
        const target = this.findContent(state, input.target);
        if (target.kind === 'notice') reject('INVALID_INPUT', '이 콘텐츠는 신고할 수 없어요.');
        const marker = id + ':' + target.id;
        const existing = state.reportKeys[marker] ?? Object.values(state.reports).find(item => item.target === target.id && item.reporter === id)?.id;
        if (existing) return { id: existing, duplicate: true, outcome: state.reports[existing]?.outcome };
        const recent = Object.values(state.reports).filter(item => item.reporter === id).sort(byNewest);
        const start = recent.findIndex((item, index) => (recent[index - 1]?.createdAt ?? now) - item.createdAt >= 180_000);
        if ((start === -1 ? recent.length : start) >= 30) reject('RATE_LIMITED', '마지막 신고 접수 3분 후에 다시 시도해 주세요.');
        const report = { id: randomUUID(), reporter: id, target: target.id, reason: parseText('reason', input.reason), createdAt: now };
        state.reports[report.id] = report;
        state.reportKeys[marker] = report.id;
        return { id: report.id, received: true };
      }
      case 'report_review': {
        const report = required(state.reports[uuid(input.id)]);
        if (report.outcome) reject('ALREADY_REVIEWED', '이미 검토한 신고예요.');
        const outcome = choice(input.outcome, ['deleted', 'dismissed'] as const, '처리 결과');
        const reason = parseText('reason', input.reason);
        if (outcome === 'deleted') this.remove(state, required(state.content[report.target]), now, id, reason);
        report.outcome = outcome;
        report.decision = reason;
        report.reviewedAt = now;
        return { id: report.id, outcome };
      }
      case 'recruit_close':
      case 'recruit_save':
      case 'recruit_unsave': {
        const item = this.findContent(state, input.id, 'post');
        const details = required(item.recruitment);
        if (action === 'recruit_close') {
          confirm(input);
          if (item.author !== id) reject('FORBIDDEN', '작성자만 모집을 마감할 수 있어요.');
          details.closed = true;
        } else {
          const saved = new Set(state.saved[id] ?? []);
          if (action === 'recruit_save') saved.add(item.id);
          else saved.delete(item.id);
          state.saved[id] = [...saved];
        }
        return { id: item.id, ok: true };
      }
      case 'withdraw':
      case 'password_change':
      case 'recovery_rotate': {
        if (!comparePassword(input.password, account.password)) reject('AUTHENTICATION_FAILED', '현재 비밀번호를 확인해 주세요.');
        if (action === 'recovery_rotate') {
          const recovery = generateRecovery();
          account.recovery = recovery.hash;
          delete account.attempts.recover;
          return { code: recovery.code };
        }
        if (action === 'password_change') account.password = passwordHash(parsePassword(input.newPassword));
        else confirm(input);
        const invalidated = this.invalidate(state, id, action === 'password_change' ? actor.sessionId : undefined);
        postCommit.push(() => {
          for (const session of invalidated) {
            if (action === 'withdraw' && session === actor.sessionId && actor.session?.persistent) {
              delete actor.session.account;
              actor.session.room = 'lobby';
            } else this.sessions.delete(session);
          }
        });
        if (action === 'withdraw') {
          if (account.help) this.closeHelp(state, account, account.help, now);
          for (const question of Object.values(state.resolvedHelp)) if (question.owner === id) question.owner = null;
          state.reserved.push({ login: key(account.loginId), name: key(account.nickname), until: now + 90 * day });
          delete state.accounts[id];
          delete state.saved[id];
          state.focus = state.focus.filter(item => item.account !== id);
          for (const item of Object.values(state.content)) {
            if (item.author === id) {
              item.author = null;
              if (item.recruitment) item.recruitment.closed = true;
            }
          }
          if (Object.values(state.content).some(item => item.kind === 'guestbook' && item.target === id)) state.archivedSpaces.push(id);
          for (const report of Object.values(state.reports)) if (report.reporter === id) report.reporter = null;
          for (const marker of Object.keys(state.reportKeys)) if (marker.startsWith(id + ':')) delete state.reportKeys[marker];
          for (const deletion of state.deletions) if (deletion.operator === id) deletion.operator = null;
          for (const [requestKey, request] of Object.entries(state.requests)) if (request.actor === id) delete state.requests[requestKey];
        }
        return { ok: true };
      }
      case 'integration_create': {
        confirm(input);
        if (!comparePassword(input.password, account.password)) reject('AUTHENTICATION_FAILED', '현재 비밀번호를 확인해 주세요.');
        const type = choice(input.interface, ['cli', 'mcp'] as const, '인터페이스');
        const scopes = [...new Set(('read,' + string(input.scopes)).split(',').map(value => value.trim()).filter(Boolean))];
        if (scopes.some(scope => !['read', 'write', 'delete', 'admin'].includes(scope))) reject('INVALID_INPUT', '연동 권한을 확인해 주세요.');
        if (scopes.includes('admin') && !account.admin) reject('FORBIDDEN', '관리자 권한을 부여할 수 없어요.');
        const actionName = string(input.action);
        const target = string(input.target);
        if (type === 'mcp' && scopes.length > 1 && (!isAction(actionName) || !scopes.includes(actions[actionName].scope) || actions[actionName].scope === 'read' || !target))
          reject('INVALID_INPUT', 'MCP 쓰기·삭제·관리에는 단일 작업과 정확한 대상 ID를 지정해 주세요.');
        const token = randomToken();
        const grant: Grant = {
          id: randomUUID(), account: id, digest: digest(token), label: parseText('title', input.label), interface: type,
          scopes, action: actionName || undefined, target: target || undefined, expiresAt: now + day,
        };
        state.grants[grant.id] = grant;
        return { id: grant.id, token, expiresAt: grant.expiresAt, scopes };
      }
      case 'integration_revoke': {
        confirm(input);
        const grant = required(state.grants[uuid(input.id)]);
        if (grant.account !== id) reject('FORBIDDEN', '본인의 연동 자격만 회수할 수 있어요.');
        delete state.grants[grant.id];
        for (const [sessionId, session] of this.sessions) if (session.grant === grant.id) {
          this.endFocus(state, sessionId, now);
          postCommit.push(() => this.sessions.delete(sessionId));
        }
        return { id: grant.id, revoked: true };
      }
      default: reject('UNKNOWN_ACTION', '실행할 수 없는 작업이에요.');
    }
  }
}
