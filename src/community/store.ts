import { chmodSync, mkdirSync, statSync } from 'node:fs';
import { chmod, mkdtemp, rename, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import * as sqlite from 'node:sqlite';
import type { ServiceTheme } from '../service/validation.js';

export type Profile = {
  introduction: string;
  status: string;
  technologyStack: string[];
  projectUrl: string;
  asciiArt: string;
  theme: ServiceTheme;
};

export const emptyProfile: Profile = {
  introduction: '', status: '', technologyStack: [], projectUrl: '',
  asciiArt: '   .--------.\n   | >_     |\n   \x27--------\x27\n      |__|', theme: 'dark',
};

export type HelpRequest = { id: string; topic: string; description: string; log?: string; command?: string; environment?: string; createdAt: number; updatedAt: number };
export type ResolvedHelp = HelpRequest & {
  owner: string | null;
  resolvedAt: number;
  cause: string;
  solution: string;
  acceptedAnswerId?: string;
};

export type Account = {
  id: string;
  loginId: string;
  nickname: string;
  password: string;
  recovery: string;
  admin: boolean;
  profile: Profile;
  help?: HelpRequest;
  attempts: Partial<Record<'login' | 'recover', { count: number; until: number }>>;
};

export const boards = ['자유', '개발 질문', '정보 공유', 'MCP', 'Skills', 'opensource', '프로젝트/공모전 모집'] as const;
export const recruitmentBoard = boards[6];
export type Board = typeof boards[number];
export type Recruitment = {
  type: string;
  progress: string;
  role: string;
  skills: string;
  period: string;
  weeklyHours: string;
  format: string;
  region: string;
  contact: string;
  deadline: number | null;
  closed: boolean;
};

export type ContentKind = 'post' | 'comment' | 'guestbook' | 'chat' | 'notice' | 'answer';
export type Content = {
  id: string;
  kind: ContentKind;
  author: string | null;
  target?: string;
  board?: Board;
  title?: string;
  recruitment?: Recruitment;
  body: string;
  createdAt: number;
  editedAt?: number;
  readByOwner?: boolean;
  closed?: boolean;
};

export type Report = {
  id: string;
  reporter: string | null;
  target: string;
  reason: string;
  createdAt: number;
  outcome?: 'deleted' | 'dismissed';
  decision?: string;
  reviewedAt?: number;
};

export type Grant = {
  id: string;
  digest: string;
  account: string;
  label: string;
  scopes: string[];
  action?: string;
  target?: string;
  expiresAt: number;
  interface: 'cli' | 'mcp';
};

export type Focus = { account: string; session: string; start: number; lastSeen: number; end?: number };
export type State = {
  accounts: Record<string, Account>;
  resolvedHelp: Record<string, ResolvedHelp>;
  content: Record<string, Content>;
  archivedSpaces: string[];
  reserved: { login: string; name: string; until: number }[];
  focus: Focus[];
  reports: Record<string, Report>;
  deletions: { id: string; kind: ContentKind; operator: string | null; at: number; reason: string }[];
  saved: Record<string, string[]>;
  grants: Record<string, Grant>;
  requests: Record<string, { id: string; at: number; actor: string; action: string }>;
  reportKeys: Record<string, string>;
};

function emptyState(): State {
  return {
    accounts: {}, resolvedHelp: {}, content: {}, archivedSpaces: [], reserved: [], focus: [], reports: {},
    deletions: [], saved: {}, grants: {}, requests: {}, reportKeys: {},
  };
}

const day = 86_400_000;

export class CommunityStore {
  private readonly database: sqlite.DatabaseSync;

  constructor(file: string) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    this.database = new sqlite.DatabaseSync(file);
    if (file !== ':memory:') chmodSync(file, 0o600);
    const guardFile = file === ':memory:' ? ':memory:' : join(dirname(file), 'restore-guard.sqlite');
    this.database.prepare('ATTACH DATABASE ? AS guard').run(guardFile);
    if (guardFile !== ':memory:') chmodSync(guardFile, 0o600);
    this.database.exec(`
      PRAGMA busy_timeout=3000;
      PRAGMA journal_mode=DELETE;
      PRAGMA guard.journal_mode=DELETE;
      CREATE TABLE IF NOT EXISTS community (
        key INTEGER PRIMARY KEY CHECK(key=1),
        payload TEXT NOT NULL CHECK(json_valid(payload))
      );
      CREATE TABLE IF NOT EXISTS guard.invalidated (kind TEXT, identity TEXT, at INTEGER, reservation TEXT, PRIMARY KEY(kind, identity));
      CREATE TABLE IF NOT EXISTS guard.credentials (identity TEXT PRIMARY KEY, password TEXT NOT NULL, recovery TEXT NOT NULL, admin INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS guard.snapshots (file TEXT PRIMARY KEY, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS guard.privacy (id TEXT PRIMARY KEY, target TEXT NOT NULL, verification TEXT NOT NULL, state TEXT NOT NULL, reason TEXT NOT NULL, at INTEGER NOT NULL, completed INTEGER);
      CREATE TABLE IF NOT EXISTS guard.stars (repo TEXT, bucket INTEGER, at INTEGER, stars INTEGER NOT NULL, PRIMARY KEY(repo, bucket));
      CREATE TABLE IF NOT EXISTS guard.operations (at INTEGER, action TEXT, state TEXT, code TEXT, account TEXT, login TEXT, nickname TEXT, ip TEXT);
    `);
    this.database.prepare('INSERT OR IGNORE INTO community VALUES (1, ?)').run(JSON.stringify(emptyState()));
  }

  read(): State {
    const row = this.database.prepare('SELECT payload FROM community WHERE key=1').get();
    const state = JSON.parse(String(row?.payload)) as State;
    state.reportKeys ??= {};
    state.resolvedHelp ??= {};
    return state;
  }

  change<T>(update: (state: State) => T, now = Date.now()): T {
    this.database.exec('BEGIN IMMEDIATE');
    try {
      const state = this.read();
      const accounts = Object.values(state.accounts);
      const keys = new Map(accounts.map(account => [account.id, [account.password, account.recovery, account.admin] as const]));
      const loggedQuestions = Object.values(state.resolvedHelp)
        .filter(question => question.log || question.command || question.environment).map(question => question.id);
      const contents = Object.keys(state.content);
      const result = update(state);
      const invalidation = this.database.prepare('INSERT OR IGNORE INTO guard.invalidated VALUES (?, ?, ?, ?)');
      for (const id of loggedQuestions) {
        const question = state.resolvedHelp[id];
        if (!question?.log && !question?.command && !question?.environment) invalidation.run('help_log', id, now, null);
      }
      for (const id of contents) if (!state.content[id]) invalidation.run('content', id, now, null);
      const saveCredential = this.database.prepare('INSERT OR REPLACE INTO guard.credentials VALUES (?, ?, ?, ?)');
      for (const account of Object.values(state.accounts)) {
        const previous = keys.get(account.id);
        if (!previous || previous[0] !== account.password || previous[1] !== account.recovery || previous[2] !== account.admin)
          saveCredential.run(account.id, account.password, account.recovery, Number(account.admin));
      }
      for (const account of accounts) if (!state.accounts[account.id]) {
        this.database.prepare('DELETE FROM guard.credentials WHERE identity=?').run(account.id);
        const reserved = state.reserved.find(item => item.login === account.loginId.toLowerCase());
        invalidation.run('account', account.id, now, reserved ? JSON.stringify(reserved) : null);
        this.database.prepare('UPDATE guard.operations SET account=NULL, login=NULL, nickname=NULL WHERE account=?').run(account.id);
      }
      this.database.prepare('UPDATE community SET payload=? WHERE key=1').run(JSON.stringify(state));
      this.database.exec('COMMIT');
      return result;
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
  }

  async snapshot(path: string) {
    const started = Date.now();
    if (typeof sqlite.backup === 'function') {
      await sqlite.backup(this.database, path);
    } else {
      const staging = await mkdtemp(join(dirname(resolve(path)), '.terminal-world-backup-'));
      try {
        const copy = join(staging, 'snapshot.sqlite');
        this.database.prepare('VACUUM main INTO ?').run(copy);
        await chmod(copy, 0o600);
        await rename(copy, path);
      } finally {
        await rm(staging, { recursive: true, force: true });
      }
    }
    this.database.prepare('INSERT OR REPLACE INTO guard.snapshots VALUES (?, ?)').run(path, started);
  }

  pruneOperations(now: number) {
    this.database.prepare('DELETE FROM guard.stars WHERE at<=?').run(now - 731 * day);
    this.database.prepare('DELETE FROM guard.operations WHERE at<=?').run(now - 14 * day);
    this.database.prepare('DELETE FROM guard.privacy WHERE completed<=?').run(now - 90 * day);
    this.database.prepare('DELETE FROM guard.snapshots WHERE at<=?').run(now - 7 * day);
    this.database.prepare('DELETE FROM guard.invalidated WHERE at<=?').run(now - 8 * day);
  }

  operation(input: { at: number; action: string; code?: string; account?: Account; ip?: string }) {
    this.database.prepare('INSERT INTO guard.operations VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      input.at, input.action, input.code ? 'failure' : 'success', input.code ?? null,
      input.account?.id ?? null, input.account?.loginId ?? null, input.account?.nickname ?? null, input.ip ?? null,
    );
  }

  observeStars(repo: string, stars: number, at: number, window: number) {
    const previous = this.database.prepare('SELECT stars FROM guard.stars WHERE repo=? AND at BETWEEN ? AND ? ORDER BY at DESC LIMIT 1')
      .get(repo, at - 2 * window, at - window);
    this.database.prepare('INSERT OR IGNORE INTO guard.stars VALUES (?, ?, ?, ?)').run(repo, Math.floor(at / day), at, stars);
    return previous ? Number(previous.stars) : null;
  }

  operatorList(kind: 'privacy' | 'operations') {
    return kind === 'privacy'
      ? this.database.prepare('SELECT * FROM guard.privacy ORDER BY at DESC LIMIT 100').all()
      : this.database.prepare('SELECT at, action, state, code, login, nickname, ip FROM guard.operations ORDER BY at DESC LIMIT 100').all();
  }

  openPrivacyRequest(id: string, target: string, verification: string, reason: string, now: number) {
    this.database.prepare('INSERT INTO guard.privacy VALUES (?, ?, ?, ?, ?, ?, NULL)').run(id, target, verification, '접수', reason, now);
  }

  resolvePrivacyRequest(id: string, reason: string, remove: boolean, now: number) {
    return this.change(state => {
      const request = this.database.prepare('SELECT target, completed FROM guard.privacy WHERE id=?').get(id);
      if (!request || request.completed !== null) throw new Error('검토할 개인정보 삭제 요청을 찾을 수 없어요.');
      const target = String(request.target);
      if (remove && state.content[target]) {
        const content = state.content[target];
        const deletedIds = new Set([target]);
        if (content.kind === 'post') for (const item of Object.values(state.content)) {
          if (item.kind === 'comment' && item.target === target) deletedIds.add(item.id);
        }
        for (const deletedId of deletedIds) delete state.content[deletedId];
        for (const saved of Object.keys(state.saved)) state.saved[saved] = state.saved[saved].filter(item => !deletedIds.has(item));
        for (const report of Object.values(state.reports)) if (!report.outcome && deletedIds.has(report.target)) {
          report.outcome = 'dismissed';
          report.decision = '대상 삭제됨';
          report.reviewedAt = now;
        }
        state.deletions.push({ id: target, kind: content.kind, operator: null, at: now, reason });
      }
      this.database.prepare('UPDATE guard.privacy SET state=?, reason=?, completed=? WHERE id=?').run(remove ? '삭제' : '조치 없음', reason, now, id);
      return { id, target, removed: remove };
    }, now);
  }

  restore(path: string, now = Date.now()) {
    const record = this.database.prepare('SELECT at FROM guard.snapshots WHERE file=?').get(path);
    if (!record || Number(record.at) + 7 * day <= now || statSync(path).mtimeMs + 7 * day <= now)
      throw new Error('이 운영 폴더에서 생성한 7일 이내 백업만 복구할 수 있어요.');
    const source = new sqlite.DatabaseSync(path, { readOnly: true });
    let recovered: State;
    try {
      const row = source.prepare('SELECT payload FROM community WHERE key=1').get();
      recovered = JSON.parse(String(row?.payload)) as State;
    } finally { source.close(); }
    const invalidations = this.database.prepare('SELECT * FROM guard.invalidated WHERE at>=?').all(Number(record.at));
    this.change(current => {
      const deniedAccounts = new Set(invalidations.filter(row => row.kind === 'account').map(row => String(row.identity)));
      const deniedContent = new Set(invalidations.filter(row => row.kind === 'content').map(row => String(row.identity)));
      for (const row of invalidations) {
        if (row.kind !== 'account' || !row.reservation) continue;
        const reservation = JSON.parse(String(row.reservation)) as State['reserved'][number];
        if (reservation.until > now && !recovered.reserved.some(item => item.login === reservation.login)) recovered.reserved.push(reservation);
      }
      for (const id of deniedAccounts) {
        delete recovered.accounts[id];
        delete recovered.saved[id];
        if (!recovered.archivedSpaces.includes(id) && Object.values(recovered.content).some(item => item.kind === 'guestbook' && item.target === id)) recovered.archivedSpaces.push(id);
      }
      const credential = this.database.prepare('SELECT password, recovery, admin FROM guard.credentials WHERE identity=?');
      for (const account of Object.values(recovered.accounts)) {
        const latest = credential.get(account.id);
        const active = current.accounts[account.id];
        if (!latest && !active) throw new Error('백업의 현재 계정 인증 기록을 확인할 수 없어요.');
        account.password = latest ? String(latest.password) : active.password;
        account.recovery = latest ? String(latest.recovery) : active.recovery;
        account.admin = latest ? Number(latest.admin) === 1 : active.admin;
        account.attempts = active?.attempts ?? {};
        account.help = active?.help;
      }
      // Use the current public knowledge state when restoring so cleared logs or withdrawn authors cannot reappear.
      recovered.resolvedHelp = { ...recovered.resolvedHelp, ...current.resolvedHelp };
      for (const row of invalidations) {
        const question = recovered.resolvedHelp[String(row.identity)];
        if (row.kind === 'help_log' && question) {
          delete question.log;
          delete question.command;
          delete question.environment;
        }
      }
      for (const question of Object.values(recovered.resolvedHelp)) {
        if (question.owner && deniedAccounts.has(question.owner)) question.owner = null;
      }
      const openHelp = new Set(Object.values(recovered.accounts).flatMap(account => account.help ? [account.help.id] : []));
      for (const [id, content] of Object.entries(recovered.content)) {
        if (content.kind === 'answer' && !openHelp.has(content.target ?? '') && !recovered.resolvedHelp[content.target ?? '']) delete recovered.content[id];
        if ((content.kind === 'chat' && content.target && !openHelp.has(content.target)) || deniedContent.has(id) || (content.kind === 'chat' && content.createdAt + 14 * day <= now)) delete recovered.content[id];
        if (content.author && deniedAccounts.has(content.author)) {
          content.author = null;
          if (content.recruitment) content.recruitment.closed = true;
        }
      }
      // A newly indexed solution can retain its current answers even when it was published after this snapshot.
      for (const answer of Object.values(current.content)) {
        if (answer.kind === 'answer' && answer.target && recovered.resolvedHelp[answer.target] && !deniedContent.has(answer.id)) {
          recovered.content[answer.id] = answer;
          if (answer.author && !recovered.accounts[answer.author]) answer.author = null;
        }
      }
      for (const value of Object.values(recovered.reports)) {
        if (value.reporter && deniedAccounts.has(value.reporter)) value.reporter = null;
        if (!value.outcome && !recovered.content[value.target]) {
          value.outcome = 'dismissed';
          value.decision = '대상 삭제됨';
          value.reviewedAt = now;
        }
      }
      recovered.focus = recovered.focus.filter(value => !deniedAccounts.has(value.account)).map(value => ({ ...value, end: value.end ?? value.lastSeen }));
      recovered.deletions = recovered.deletions.map(value => ({ ...value, operator: value.operator && deniedAccounts.has(value.operator) ? null : value.operator }));
      recovered.grants = {};
      recovered.requests = {};
      recovered.reportKeys = Object.fromEntries(Object.entries({ ...recovered.reportKeys, ...current.reportKeys }).filter(([marker]) => {
        const [author, target] = marker.split(':');
        return recovered.accounts[author] && recovered.content[target];
      }));
      for (const id of Object.keys(recovered.saved)) recovered.saved[id] = recovered.saved[id].filter(target => recovered.content[target]);
      Object.assign(current, recovered);
    }, now);
  }
  close() { this.database.close(); }
}
