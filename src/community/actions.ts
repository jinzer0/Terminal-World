export type Field = { key: string; label: string; optional?: boolean; secret?: boolean; multiline?: boolean; options?: readonly string[] };
const field = (key: string, label: string, options?: Omit<Field, 'key' | 'label'>): Field => ({ key, label, ...options });
const id = field('id', '항목 ID');
const target = field('target', '대상 ID');
const helpId = field('helpId', '도움 요청 ID');
const title = field('title', '제목');
const body = field('body', '본문', { multiline: true });
const reason = field('reason', '사유', { multiline: true });
const login = field('loginId', '아이디');
const nickname = field('nickname', '닉네임');
const password = field('password', '비밀번호', { secret: true });
const nextPassword = field('newPassword', '새 비밀번호', { secret: true });
const confirm = field('confirm', '최종 확인', { options: ['확인'] });
const cursor = field('cursor', '다음 페이지 커서', { optional: true });
const date = field('date', '날짜 (YYYY-MM-DD)', { optional: true });

export type Scope = 'read' | 'write' | 'delete' | 'admin' | 'direct';
type ActionDefinition = { label: string; scope: Scope; fields: Field[]; member?: boolean };
export const actions = {
  lobby: { label: '로비 현황', scope: 'read', fields: [] },
  spaces: { label: '공간 목록', scope: 'read', fields: [cursor] },
  visit: { label: '공간 이동', scope: 'read', fields: [target] },
  profile: { label: '개인 공간 방문', scope: 'read', fields: [target] },
  me: { label: '내 계정과 개인 공간', scope: 'read', member: true, fields: [] },
  signup: { label: '회원가입', scope: 'direct', fields: [login, nickname, password] },
  login: { label: '로그인', scope: 'direct', fields: [login, password] },
  logout: { label: '로그아웃', scope: 'direct', member: true, fields: [] },
  recover: { label: '계정 복구', scope: 'direct', fields: [login, field('code', '복구 코드', { secret: true }), nextPassword] },
  recovery_rotate: { label: '복구 코드 재발급', scope: 'direct', member: true, fields: [password] },
  password_change: { label: '비밀번호 변경', scope: 'direct', member: true, fields: [password, nextPassword] },
  withdraw: { label: '회원 탈퇴', scope: 'direct', member: true, fields: [password, confirm] },
  profile_update: { label: '개인 공간 편집', scope: 'write', member: true, fields: [
    nickname, field('introduction', '자기소개', { multiline: true, optional: true }),
    field('technologyStack', '기술 스택 (쉼표 구분)', { optional: true }), field('status', '상태 문구', { optional: true }),
    field('projectUrl', '프로젝트 HTTPS URL', { optional: true }), field('asciiArt', 'ASCII 아트', { multiline: true, optional: true }),
    field('theme', '컬러 테마', { options: ['dark', 'light', 'green', 'amber'] }),
  ] },
  profile_preview: { label: '개인 공간 구성 미리보기', scope: 'read', member: true, fields: [] },
  help_list: { label: '도움 요청 목록', scope: 'read', fields: [cursor] },
  help_publish: { label: '도움 요청 게시·수정', scope: 'write', member: true, fields: [
    { ...helpId, optional: true }, field('topic', '도움이 필요한 주제'),
    field('description', '상황 설명', { multiline: true, optional: true }),
    field('log', '에러 로그', { multiline: true, optional: true }),
    field('command', '실행한 명령', { optional: true }),
    field('environment', '실행 환경 (OS·도구·버전)', { optional: true }),
    field('publishLogs', '로그 공개 승인', { optional: true, options: ['공개'] }),
  ] },
  help_thread: { label: '질문과 답변', scope: 'read', fields: [helpId, cursor] },
  help_search: { label: '질문·해결 사례 검색', scope: 'read', fields: [
    field('query', '검색어 (예: EADDRINUSE)', { optional: true }),
    field('status', '질문 상태', { optional: true, options: ['all', 'open', 'resolved'] }), cursor,
  ] },
  help_answer_add: { label: '답변 남기기', scope: 'write', member: true, fields: [helpId, body] },
  help_resolve: { label: '원인과 해결 방법 공개', scope: 'write', member: true, fields: [
    helpId, field('acceptedAnswerId', '채택할 답변 ID', { optional: true }),
    field('cause', '원인', { multiline: true }), field('solution', '해결 방법', { multiline: true }), confirm,
  ] },
  help_remove_log: { label: '공개 로그 제거', scope: 'delete', member: true, fields: [helpId, confirm] },
  help_unread: { label: '내 질문의 새 답변', scope: 'read', member: true, fields: [cursor] },
  help_mark_read: { label: '질문의 답변 읽음 처리', scope: 'write', member: true, fields: [helpId] },
  help_close: { label: '도움 요청 종료', scope: 'delete', member: true, fields: [helpId, confirm] },
  help_chat: { label: '개인 공간의 도움 채팅', scope: 'read', member: true, fields: [target, helpId] },
  help_chat_send: { label: '도움 채팅 보내기', scope: 'write', member: true, fields: [target, helpId, field('body', '메시지')] },
  guestbook_list: { label: '공간 방명록', scope: 'read', fields: [target, cursor] },
  archive: { label: '탈퇴 공간 방명록 보관함', scope: 'read', fields: [cursor] },
  guestbook_add: { label: '방명록 남기기', scope: 'write', member: true, fields: [target, body] },
  boards: { label: '카페 게시판', scope: 'read', fields: [] },
  posts: { label: '게시글 목록', scope: 'read', fields: [field('board', '게시판'), cursor] },
  post: { label: '게시글과 댓글', scope: 'read', fields: [id, cursor] },
  post_add: { label: '게시글 작성', scope: 'write', member: true, fields: [field('board', '게시판'), title, body] },
  comment_add: { label: '댓글 쓰기', scope: 'write', member: true, fields: [target, body] },
  content_edit: { label: '게시글·댓글·방명록 수정', scope: 'write', member: true, fields: [id, { ...title, optional: true }, body] },
  content_delete: { label: '내 글 또는 내 공간 방명록 삭제', scope: 'delete', member: true, fields: [id, confirm] },
  chat: { label: '옥상 채팅', scope: 'read', member: true, fields: [] },
  chat_send: { label: '채팅 보내기', scope: 'write', member: true, fields: [field('body', '메시지')] },
  focus: { label: '내 집중 현황', scope: 'read', member: true, fields: [cursor] },
  focus_start: { label: '집중 시작', scope: 'write', member: true, fields: [] },
  focus_stop: { label: '집중 종료', scope: 'write', member: true, fields: [] },
  ranking: { label: '일별 집중 랭킹', scope: 'read', fields: [date, cursor] },
  notices: { label: '공지사항', scope: 'read', fields: [cursor] },
  notice_add: { label: '공지 작성', scope: 'admin', fields: [title, body] },
  notice_edit: { label: '공지 수정', scope: 'admin', fields: [id, title, body] },
  notice_close: { label: '공지 게시 종료', scope: 'admin', fields: [id, confirm] },
  report_add: { label: '콘텐츠 신고', scope: 'write', member: true, fields: [target, reason] },
  my_reports: { label: '내 신고 내역', scope: 'read', member: true, fields: [cursor] },
  reports: { label: '관리자 신고 검토', scope: 'admin', fields: [cursor] },
  report_review: { label: '신고 처리', scope: 'admin', fields: [id, field('outcome', '결과', { options: ['deleted', 'dismissed'] }), reason] },
  moderation_delete: { label: '관리자 콘텐츠 삭제', scope: 'admin', fields: [id, reason, confirm] },
  deletions: { label: '관리자 삭제 이력', scope: 'admin', fields: [cursor] },
  recruits: { label: '팀원 모집 검색', scope: 'read', fields: [
    field('type', '유형', { optional: true, options: ['프로젝트', '공모전', '해커톤'] }),
    field('role', '역할', { optional: true }), field('skills', '기술', { optional: true }),
    field('format', '참여 방식', { optional: true, options: ['온라인', '오프라인', '혼합'] }),
    field('status', '상태', { optional: true, options: ['open', 'closed'] }), cursor,
  ] },
  recruit_add: { label: '팀원 모집 작성', scope: 'write', member: true, fields: [] },
  recruit_edit: { label: '팀원 모집 수정', scope: 'write', member: true, fields: [] },
  recruit_close: { label: '모집 마감', scope: 'write', member: true, fields: [id, confirm] },
  recruit_save: { label: '관심 모집 저장', scope: 'write', member: true, fields: [id] },
  recruit_unsave: { label: '관심 모집 해제', scope: 'write', member: true, fields: [id] },
  saved: { label: '내 관심 모집', scope: 'read', member: true, fields: [cursor] },
  integrations: { label: '내 연동 자격', scope: 'read', member: true, fields: [cursor] },
  integration_create: { label: 'CLI/MCP 연동 승인', scope: 'direct', member: true, fields: [
    password, field('label', '연동 이름'), field('interface', '인터페이스', { options: ['cli', 'mcp'] }),
    field('scopes', '권한 (read,write,delete,admin)', { optional: true }),
    field('action', 'MCP에 허용할 단일 작업', { optional: true }), field('target', 'MCP 쓰기 대상 ID', { optional: true }), confirm,
  ] },
  integration_revoke: { label: '연동 자격 회수', scope: 'direct', member: true, fields: [id, confirm] },
  discovery: { label: '공개 GitHub 저장소·이슈 탐색', scope: 'read', fields: [
    field('language', '언어', { optional: true }), field('topic', '분야', { optional: true }), field('query', '키워드', { optional: true }),
    field('view', '조회 종류', { optional: true, options: ['issues', 'popular'] }),
  ] },
  issue: { label: 'GitHub 이슈 및 데모 설명', scope: 'read', fields: [field('repository', '소유자/저장소'), field('number', '이슈 번호')] },
} satisfies Record<string, ActionDefinition>;

export type Action = keyof typeof actions;
export const recruitFields = [
  title, body, field('type', '유형', { options: ['프로젝트', '공모전', '해커톤'] }),
  field('progress', '현재 진행 상태'), field('role', '모집 역할'), field('skills', '필요 기술 또는 없음'),
  field('period', '참여 기간'), field('weeklyHours', '예상 주당 시간'),
  field('format', '참여 방식', { options: ['온라인', '오프라인', '혼합'] }),
  field('region', '지역 (오프라인·혼합 필수)', { optional: true }), field('contact', '공개 지원·연락 방법'),
  field('deadline', '마감 (YYYY-MM-DD HH:mm, 한국 시간)', { optional: true }), confirm,
];

export function actionFields(action: Action): Field[] {
  if (action === 'recruit_add') return recruitFields;
  if (action === 'recruit_edit') return [id, ...recruitFields];
  if (action === 'profile_preview') return actions.profile_update.fields.map(field => ({ ...field, optional: true }));
  return actions[action].fields;
}

export function isAction(value: unknown): value is Action {
  return typeof value === 'string' && Object.hasOwn(actions, value);
}

export const rooms = {
  lobby: { name: 'Lobby', hint: '접속자 · 공지사항' },
  cafe: { name: 'Cafe', hint: '게시판 · 팀원 모집' },
  focus: { name: 'Focus Room', hint: '집중 타이머 · 랭킹' },
  roof: { name: 'RoofTop', hint: '실시간 채팅' },
  living: { name: 'Living Room', hint: '자리 비움' },
} as const;

export type RoomId = keyof typeof rooms;
