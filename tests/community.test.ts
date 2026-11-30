import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CommunityService, type Context, type Input } from '../src/community/service.js';
import { CommunityStore, recruitmentBoard } from '../src/community/store.js';

const password = 'Strong-Test-42';
const secondPassword = 'Rotate-Test-42';
const idempotency = 'request-with-a-stable-id';
type Row = Record<string, any>;
const signupData = (loginId: string, nickname = loginId) => ({ loginId, nickname, password });

function useWorld(start = Date.parse('2026-11-26T23:59:50+09:00'), path = ':memory:') {
  const store = new CommunityStore(path);
  let now = start;
  const service = new CommunityService(store, undefined, () => now);
  const guest = (): Context => ({ source: 'tui', ...service.connect({ source: 'tui' }) });
  const call = (actor: Context, action: string, args: Input = {}, requestId?: string) => service.execute(action, args, { ...actor, requestId }) as Promise<Row>;
  async function two() {
    const ari = guest(), bom = guest();
    const first = await call(ari, 'signup', signupData('ari_world', '아리'));
    const second = await call(bom, 'signup', signupData('bom_world', '봄이'));
    return { ari, bom, first, second };
  }
  return { store, service, guest, call, two, advance: (ms: number) => { now += ms; }, time: () => now };
}

test('개인 공간은 계정과 함께 저장되고 게스트 공개 및 회원 권한이 공통으로 적용된다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'terminal-world-'));
  const path = join(dir, 'community.sqlite');
  let world = useWorld(undefined, path);
  try {
    const { ari, bom, first } = await world.two();
    const guest = world.guest();
    await assert.rejects(world.call(guest, 'chat'), { code: 'LOGIN_REQUIRED' });
    await assert.rejects(world.call(guest, 'signup', signupData('ARI_WORLD', '아리새')), { code: 'DUPLICATE_NAME' });
    const preview = await world.call(ari, 'profile_preview', { status: '작업 중', theme: 'green' });
    assert.equal(preview.status, '작업 중');
    assert.equal((await world.call(guest, 'profile', { target: first.id })).status, '');
    await world.call(ari, 'profile_update', { status: '작업 중', theme: 'green', projectUrl: 'https://example.org/app' });
    const entry = await world.call(bom, 'guestbook_add', { target: first.id, body: '방문했습니다 🌱' });
    await assert.rejects(world.call(ari, 'content_edit', { id: entry.id, body: '타인 글 수정' }), { code: 'FORBIDDEN' });
    await assert.rejects(world.call(ari, 'guestbook_add', { target: first.id, body: '내 방명록' }), { code: 'FORBIDDEN' });
    world.store.close();
    world = useWorld(undefined, path);
    const visiting = await world.call(world.guest(), 'profile', { target: first.id });
    assert.equal(visiting.status, '작업 중');
    assert.equal(visiting.guestbook.items[0].body, '방문했습니다 🌱');
    const signed = world.guest();
    assert.equal((await world.call(signed, 'login', { loginId: 'ARI_WORLD', password })).id, first.id);
    await world.call(signed, 'withdraw', { password, confirm: '확인' });
    const archived = await world.call(world.guest(), 'archive');
    assert.equal(archived.items[0].id, entry.id);
    await assert.rejects(world.call(world.guest(), 'signup', signupData('ari_world', '아리')), { code: 'DUPLICATE_NAME' });
  } finally { world.store.close(); rmSync(dir, { force: true, recursive: true }); }
});

test('옥상 재시도는 중복 저장되지 않고 게시글 삭제는 댓글·신고에 반영된다', async () => {
  const world = useWorld();
  try {
    const { ari, bom } = await world.two();
    const chat = await world.call(ari, 'chat_send', { body: '안녕 👋' }, idempotency);
    const repeated = await world.call(ari, 'chat_send', { body: '안녕 👋' }, idempotency);
    assert.equal(repeated.id, chat.id);
    assert.equal((await world.call(bom, 'chat')).items.length, 1);
    const post = await world.call(ari, 'post_add', { board: '정보 공유', title: '팀 도구', body: '프로젝트 문서' });
    const comment = await world.call(bom, 'comment_add', { target: post.id, body: '고마워요' });
    await world.call(ari, 'report_add', { target: comment.id, reason: '검토 요청' });
    await assert.rejects(world.call(bom, 'content_delete', { id: post.id, confirm: '확인' }), { code: 'FORBIDDEN' });
    await world.call(ari, 'content_delete', { id: post.id, confirm: '확인' });
    assert.equal(world.store.read().content[comment.id], undefined);
    assert.equal((await world.call(ari, 'my_reports')).items[0].outcome, 'dismissed');
    world.advance(14 * 86_400_000);
    const relog = world.guest();
    await world.call(relog, 'login', { loginId: 'ari_world', password });
    assert.equal((await world.call(relog, 'chat')).items.length, 0);
  } finally { world.store.close(); }
});

test('두 연결의 접속 상태와 집중 기록을 합산하고 KST 자정과 단절을 적용한다', async () => {
  const world = useWorld();
  try {
    const { ari, bom } = await world.two();
    const second = world.guest();
    await world.call(second, 'login', { loginId: 'ari_world', password });
    await world.call(ari, 'visit', { target: 'living' });
    assert.equal((await world.call(bom, 'lobby')).members.find((item: Row) => item.nickname === '아리').away, false);
    await world.call(second, 'visit', { target: 'living' });
    assert.equal((await world.call(bom, 'lobby')).members.find((item: Row) => item.nickname === '아리').away, true);
    await world.call(ari, 'focus_start');
    await assert.rejects(world.call(second, 'focus_start'), { code: 'ALREADY_ACTIVE' });
    world.advance(18_000);
    world.service.heartbeat(ari.session!);
    world.service.disconnect(second.session!, true);
    assert.ok((await world.call(ari, 'focus')).active);
    world.advance(2_000);
    world.service.disconnect(ari.session!, true);
    const relog = world.guest();
    await world.call(relog, 'login', { loginId: 'ari_world', password });
    assert.equal((await world.call(relog, 'focus')).items[0].seconds, 18);
    assert.equal((await world.call(bom, 'ranking', { date: '2026-11-26' })).items[0].seconds, 10);
    assert.equal((await world.call(bom, 'ranking', { date: '2026-11-27' })).items[0].seconds, 8);
  } finally { world.store.close(); }
});

test('자격은 인터페이스와 MCP 대상에 묶이며 복구·관리자 권한 회수가 즉시 반영된다', async () => {
  const world = useWorld();
  try {
    const { ari, bom, first } = await world.two();
    world.service.setAdministrator('ari_world', true);
    const grant = await world.call(ari, 'integration_create', { password, confirm: '확인', label: 'Model', interface: 'mcp', scopes: 'write', action: 'profile_update', target: first.id });
    const mcp: Context = { source: 'mcp', token: grant.token };
    await assert.rejects(world.call(mcp, 'post_add', { board: '자유', title: 'Title', body: '내용' }), { code: 'FORBIDDEN' });
    await assert.rejects(world.call({ source: 'cli', token: grant.token }, 'me'), { code: 'UNAUTHORIZED' });
    await world.call(mcp, 'profile_update', { status: '공부하고 있어요' });
    const boardGrant = await world.call(ari, 'integration_create', { password, confirm: '확인', label: 'Board', interface: 'mcp', scopes: 'write', action: 'post_add', target: '자유' });
    const writer: Context = { source: 'mcp', token: boardGrant.token };
    await assert.rejects(world.call(writer, 'post_add', { id: '자유', board: '정보 공유', title: 'Title', body: '내용' }), { code: 'FORBIDDEN' });
    assert.equal((await world.call(writer, 'post_add', { board: '자유', title: 'Title', body: '내용' })).board, '자유');
    assert.equal((await world.call(bom, 'profile', { target: first.id })).status, '공부하고 있어요');
    world.service.setAdministrator('ari_world', false);
    await assert.rejects(world.call(ari, 'notice_add', { title: '공지', body: '내용' }), { code: 'FORBIDDEN' });
    const fresh = world.guest();
    await world.call(fresh, 'recover', { loginId: 'ari_world', code: first.code, newPassword: secondPassword });
    await assert.rejects(world.call(ari, 'me'), { code: 'UNAUTHORIZED' });
    await assert.rejects(world.call(mcp, 'me'), { code: 'UNAUTHORIZED' });
    await assert.rejects(world.call(world.guest(), 'recover', { loginId: 'ari_world', code: first.code, newPassword: password }), { code: 'AUTHENTICATION_FAILED' });
  } finally { world.store.close(); }
});

test('모집은 비공개 관심 저장과 자동 마감을 적용한다', async () => {
  const world = useWorld();
  try {
    const { ari, bom } = await world.two();
    const recruit = await world.call(ari, 'recruit_add', {
      title: 'Ink 프로젝트', body: '터미널 앱을 같이 만듭니다.', type: '프로젝트', progress: '초기',
      role: '프론트엔드', skills: 'TypeScript', period: '4주', weeklyHours: '5시간', format: '온라인', contact: 'https://example.org',
      deadline: '2026-11-27 00:00', confirm: '확인',
    });
    assert.equal(recruit.board, recruitmentBoard);
    await world.call(bom, 'recruit_save', { id: recruit.id });
    assert.equal((await world.call(ari, 'saved')).items.length, 0);
    assert.equal((await world.call(bom, 'saved')).items.length, 1);
    assert.equal((await world.call(world.guest(), 'recruits', { skills: 'typescript', status: 'open' })).items.length, 1);
    world.advance(15_000);
    assert.equal((await world.call(world.guest(), 'recruits', { status: 'closed' })).items.length, 1);
    await world.call(ari, 'content_delete', { id: recruit.id, confirm: '확인' });
    assert.equal((await world.call(bom, 'saved')).items.length, 0);
  } finally { world.store.close(); }
});

test('백업 복구는 삭제한 콘텐츠와 탈퇴 계정 및 연동 자격을 되살리지 않는다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'terminal-world-backup-'));
  const world = useWorld(Date.now(), join(dir, 'world.sqlite'));
  try {
    const { ari, bom, first } = await world.two();
    const post = await world.call(ari, 'post_add', { board: '자유', title: '삭제할 글', body: '백업 이후 지웁니다.' });
    const comment = await world.call(bom, 'comment_add', { target: post.id, body: '삭제될 댓글' });
    const kept = await world.call(ari, 'post_add', { board: '정보 공유', title: '공개 글', body: '작성자를 익명 처리합니다.' });
    await world.call(ari, 'integration_create', { password, confirm: '확인', label: 'CLI', interface: 'cli' });
    const snapshot = join(dir, 'snapshot.sqlite');
    await world.store.snapshot(snapshot);
    world.advance(2_000);
    await world.call(ari, 'content_delete', { id: post.id, confirm: '확인' });
    await world.call(ari, 'withdraw', { password, confirm: '확인' });
    world.store.restore(snapshot, world.time());
    const data = world.store.read();
    assert.equal(data.accounts[first.id], undefined);
    assert.equal(data.content[post.id], undefined);
    assert.equal(data.content[comment.id], undefined);
    assert.equal(data.content[kept.id].author, null);
    assert.equal(Object.keys(data.grants).length, 0);
    assert.ok(data.reserved.some(item => item.login === 'ari_world'));
  } finally { world.store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('지도는 중복 연결을 합산하고 공간별 접속, 집중, 게시판 및 채팅 활동을 구분한다', async () => {
  const world = useWorld();
  try {
    const { ari, bom, first, second } = await world.two();
    const visitor = world.guest();
    const extra = world.guest();
    await world.call(extra, 'login', { loginId: 'ari_world', password });
    await world.call(ari, 'visit', { target: 'focus' });
    await world.call(extra, 'visit', { target: 'focus' });
    await world.call(visitor, 'visit', { target: 'focus' });
    await world.call(ari, 'focus_start');
    await world.call(bom, 'visit', { target: 'roof' });
    await world.call(bom, 'chat_send', { body: '첫 글' }, idempotency);
    await world.call(bom, 'chat_send', { body: '두 번째 글' }, idempotency + '-second');
    const post = await world.call(bom, 'post_add', { board: '자유', title: '활동', body: '새 글' });
    await world.call(ari, 'comment_add', { target: post.id, body: '새 댓글' });

    const snapshot = async () => (await world.call(visitor, 'lobby')).activity;
    assert.deepEqual((await snapshot()).rooms.focus, { members: 1, guests: 1 });
    assert.equal((await snapshot()).focusing, 1);
    assert.equal((await snapshot()).chatting, 1);
    assert.equal((await snapshot()).cafeUpdates, 2);
    await world.call(bom, 'visit', { target: 'cafe' });
    assert.equal((await snapshot()).chatting, 0);
    await world.call(ari, 'visit', { target: first.id });
    await world.call(extra, 'visit', { target: second.id });
    await world.call(visitor, 'visit', { target: first.id });
    assert.deepEqual((await snapshot()).rooms.personal, { members: 1, guests: 1 });
    assert.equal((await snapshot()).focusing, 1);
    world.service.disconnect(ari.session!);
    assert.equal((await snapshot()).focusing, 0);
    world.advance(15 * 60_000);
    assert.equal((await world.call(world.guest(), 'lobby')).activity.cafeUpdates, 0);
  } finally { world.store.close(); }
});

test('도움 요청은 공개 프로필과 목록에 연결되고 열린 요청마다 회원 전용 채팅이 분리된다', async () => {
  const world = useWorld();
  try {
    const { ari, bom, first, second } = await world.two();
    const visitor = world.guest();
    await assert.rejects(world.call(visitor, 'help_publish', { topic: '게스트 요청' }), { code: 'LOGIN_REQUIRED' });
    await assert.rejects(world.call(ari, 'help_publish', { topic: '   ' }), { code: 'INVALID_INPUT' });
    await assert.rejects(world.call(ari, 'help_publish', { topic: '가'.repeat(81) }), { code: 'INVALID_INPUT' });
    const help = await world.call(ari, 'help_publish', { topic: 'React 상태 관리', description: '렌더링과 상태 흐름 질문' });
    const args = { target: first.id, helpId: help.id };
    assert.equal((await world.call(visitor, 'profile', { target: first.id })).help.topic, help.topic);
    assert.equal((await world.call(visitor, 'help_list')).items[0].owner, first.id);
    assert.equal((await world.call(visitor, 'lobby')).activity.openHelp, 1);
    await assert.rejects(world.call(ari, 'help_publish', { topic: '두 번째 글' }), { code: 'ALREADY_ACTIVE' });
    await assert.rejects(world.call(bom, 'help_publish', { helpId: help.id, topic: '타인 수정' }), { code: 'NOT_FOUND' });
    await assert.rejects(world.call(bom, 'help_close', { helpId: help.id, confirm: '확인' }), { code: 'NOT_FOUND' });
    await assert.rejects(world.call(visitor, 'help_chat', args), { code: 'LOGIN_REQUIRED' });
    await assert.rejects(world.call(visitor, 'help_chat_send', { ...args, body: '게스트' }, idempotency), { code: 'LOGIN_REQUIRED' });

    const firstMessage = await world.call(bom, 'help_chat_send', { ...args, body: '의존성 배열을 확인해 봐요.' }, idempotency);
    assert.equal((await world.call(bom, 'help_chat_send', { ...args, body: '중복' }, idempotency)).id, firstMessage.id);
    const other = await world.call(bom, 'help_publish', { topic: 'TypeScript 빌드' });
    const otherMessage = await world.call(bom, 'help_chat_send', { target: second.id, helpId: other.id, body: '다른 공간' }, idempotency);
    assert.notEqual(otherMessage.id, firstMessage.id);
    assert.deepEqual((await world.call(ari, 'chat')).items, []);
    assert.deepEqual((await world.call(ari, 'help_chat', args)).items.map((entry: Row) => entry.id), [firstMessage.id]);
    await world.call(ari, 'help_publish', { helpId: help.id, topic: '수정한 주제' });
    assert.equal((await world.call(bom, 'help_chat', args)).request.topic, '수정한 주제');
    const reported = await world.call(ari, 'report_add', { target: firstMessage.id, reason: '메시지 관련 신고' });
    await world.call(ari, 'help_close', { helpId: help.id, confirm: '확인' });
    assert.equal((await world.call(visitor, 'profile', { target: first.id })).help, null);
    assert.equal((await world.call(ari, 'my_reports')).items.find((entry: Row) => entry.id === reported.id).outcome, 'dismissed');
    await assert.rejects(world.call(bom, 'help_chat', args), { code: 'NOT_FOUND' });
    const reopened = await world.call(ari, 'help_publish', { topic: '새 요청' });
    assert.equal((await world.call(bom, 'help_chat', { target: first.id, helpId: reopened.id })).items.length, 0);
    await assert.rejects(world.call(bom, 'help_chat_send', { ...args, body: '지연된 전송' }, idempotency + 'late'), { code: 'NOT_FOUND' });
  } finally { world.store.close(); }
});

test('도움 요청은 재시작 후 유지되며 닫힌 채팅은 백업으로 되살아나지 않는다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'terminal-world-help-'));
  const path = join(dir, 'world.sqlite');
  let world = useWorld(Date.now(), path);
  try {
    const { ari, bom, first } = await world.two();
    const help = await world.call(ari, 'help_publish', { topic: '공개 요청' });
    const args = { target: first.id, helpId: help.id };
    const message = await world.call(bom, 'help_chat_send', { ...args, body: '채팅 기록' }, idempotency);
    const snapshot = join(dir, 'snapshot.sqlite');
    await world.store.snapshot(snapshot);
    world.store.close();
    world = useWorld(Date.now() + 1_000, path);
    assert.equal((await world.call(world.guest(), 'help_list')).items[0].presence, 'offline');
    const signed = world.guest();
    await world.call(signed, 'login', { loginId: 'ari_world', password });
    assert.equal((await world.call(signed, 'help_chat', args)).items[0].id, message.id);
    await world.call(signed, 'help_close', { helpId: help.id, confirm: '확인' });
    world.store.restore(snapshot, world.time());
    assert.equal((await world.call(world.guest(), 'help_list')).items.length, 0);
    assert.equal(world.store.read().content[message.id], undefined);
  } finally { world.store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('게시 전에 로그 공개를 승인하고 게스트도 로그로 질문을 검색할 수 있다', async () => {
  const world = useWorld();
  try {
    const { ari } = await world.two();
    const guest = world.guest();
    const input = { topic: 'Node 실행 실패', description: '로컬 실행 중 포트 충돌', command: 'npm start', environment: 'Node.js 24', log: '\x1b[31mEADDRINUSE\x1b[0m\r\n\tport 3000' };
    await assert.rejects(world.call(ari, 'help_publish', input), { code: 'CONFIRMATION_REQUIRED' });
    assert.equal((await world.call(guest, 'help_list')).items.length, 0);
    await assert.rejects(world.call(ari, 'help_publish', { ...input, log: 'x'.repeat(4_001), publishLogs: '공개' }), { code: 'INVALID_INPUT' });
    const question = await world.call(ari, 'help_publish', { ...input, publishLogs: '공개' });
    const detail = await world.call(guest, 'help_thread', { helpId: question.id });
    assert.equal(detail.log, 'EADDRINUSE\n    port 3000');
    assert.equal((await world.call(guest, 'help_search', { query: 'eaddrinuse 3000 npm start Node.js', status: 'open' })).items[0].id, question.id);
    assert.equal((await world.call(guest, 'help_search', { query: 'EADDRINUSE', status: 'resolved' })).items.length, 0);
    await world.call(ari, 'help_publish', { helpId: question.id, topic: 'Node 포트 충돌' });
    assert.equal((await world.call(guest, 'help_thread', { helpId: question.id })).log, detail.log);
  } finally { world.store.close(); }
});

test('비동기 답변과 읽음 알림을 저장하고 질문자가 채택·해결을 기록하면 검색 결과에 남긴다', async () => {
  const world = useWorld();
  try {
    const { ari, bom, first } = await world.two();
    const visitor = world.guest();
    const { id } = await world.call(ari, 'help_publish', { topic: '포트 충돌' });
    const args = { helpId: id };
    await assert.rejects(world.call(visitor, 'help_answer_add', { ...args, body: '게스트' }), { code: 'LOGIN_REQUIRED' });
    await assert.rejects(world.call(bom, 'help_mark_read', args), { code: 'FORBIDDEN' });
    await world.call(ari, 'help_answer_add', { ...args, body: '자체 진행 기록' });
    assert.equal((await world.call(ari, 'help_unread')).count, 0);
    const answer = await world.call(bom, 'help_answer_add', { ...args, body: '다른 개발 서버가 포트를 쓰는지 확인해 보세요.' }, idempotency);
    const duplicate = await world.call(bom, 'help_answer_add', { ...args, body: '중복 제출' }, idempotency);
    assert.equal(duplicate.id, answer.id);
    assert.equal((await world.call(ari, 'me')).helpUnread, 1);
    assert.equal((await world.call(bom, 'help_unread')).count, 0);
    const publicAnswers = (await world.call(visitor, 'help_thread', args)).answers.items;
    assert.equal(publicAnswers.length, 2);
    assert.ok(!('readByOwner' in publicAnswers[0]));
    await world.call(ari, 'help_mark_read', args);
    assert.equal((await world.call(ari, 'help_unread')).count, 0);

    const result = { ...args, acceptedAnswerId: answer.id, cause: '다른 서버가 3000번을 사용', solution: '개발 서버의 포트를 3001번으로 변경', confirm: '확인' };
    await assert.rejects(world.call(bom, 'help_resolve', result), { code: 'NOT_FOUND' });
    await world.call(bom, 'help_chat_send', { ...args, target: first.id, body: '이 메시지는 공개 해결 사례와 분리됩니다.' }, idempotency);
    await world.call(ari, 'help_resolve', result);
    const detail = await world.call(visitor, 'help_thread', args);
    assert.equal(detail.status, 'resolved');
    assert.equal(detail.acceptedAnswerId, answer.id);
    assert.equal(detail.answers.items.length, 2);
    assert.equal(detail.cause, result.cause);
    assert.equal((await world.call(visitor, 'help_search', { query: '3001번', status: 'resolved' })).items[0].id, id);
    assert.equal((await world.call(visitor, 'help_search', { query: '개발 서버', status: 'resolved' })).items[0].id, id);
    assert.equal((await world.call(visitor, 'help_list')).items.length, 0);
    await assert.rejects(world.call(bom, 'help_chat', { ...args, target: first.id }), { code: 'NOT_FOUND' });
    await assert.rejects(world.call(bom, 'help_answer_add', { ...args, body: '해결 뒤 새 답변' }), { code: 'FORBIDDEN' });
    await world.call(bom, 'content_delete', { id: answer.id, confirm: '확인' });
    assert.equal((await world.call(visitor, 'help_thread', args)).acceptedAnswerId, undefined);
    assert.equal((await world.call(visitor, 'help_thread', args)).solution, result.solution);
  } finally { world.store.close(); }
});

test('공개 로그 제거와 해결 사례는 백업 복구 후에도 반영된다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'terminal-world-resolution-'));
  const world = useWorld(Date.now(), join(dir, 'world.sqlite'));
  try {
    const { ari, bom } = await world.two();
    const { id } = await world.call(ari, 'help_publish', { topic: '개발 서버 시작 오류', log: 'ERRO_LOG_CHAVE', publishLogs: '공개' });
    const helpId = id;
    await world.call(bom, 'help_answer_add', { helpId, body: '포트를 변경해 보세요.' });
    await world.call(ari, 'help_resolve', { helpId, cause: '포트 충돌', solution: '포트 변경', confirm: '확인' });
    const snapshot = join(dir, 'snapshot.sqlite');
    await world.store.snapshot(snapshot);
    world.advance(2_000);
    await assert.rejects(world.call(bom, 'help_remove_log', { helpId, confirm: '확인' }), { code: 'FORBIDDEN' });
    await world.call(ari, 'help_remove_log', { helpId, confirm: '확인' });
    world.store.restore(snapshot, world.time());
    const guest = world.guest();
    const detail = await world.call(guest, 'help_thread', { helpId });
    assert.equal(detail.log, undefined);
    assert.equal(detail.status, 'resolved');
    assert.equal(detail.answers.items.length, 1);
    assert.equal((await world.call(guest, 'help_search', { query: 'ERRO_LOG_CHAVE' })).items.length, 0);
  } finally { world.store.close(); rmSync(dir, { recursive: true, force: true }); }
});
