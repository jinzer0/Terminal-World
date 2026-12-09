import { buildMcpHelpText } from '../mcp/config.js';

const RESOURCE_HELP: Record<string, string> = {
  auth: [
    'terminal-world auth — 계정·인증·연동 승인 관리',
    '',
    '명령:',
    '  auth signup --login-id <id> --nickname <nick> [--password-fd <fd>]',
    '  auth login --login-id <id> [--scopes read,write] [--ttl <sec>] [--label <name>] [--password-fd <fd>]',
    '  auth logout',
    '  auth approve <6자리코드> --login-id <id> [--ttl <sec>] [--password-fd <fd>]',
    '  auth deny <6자리코드>',
    '  auth grants list',
    '  auth grants revoke <grantId> [--reason <text>]',
    '  auth refresh',
    '  auth change-password [--password-fd <fd>] [--new-password-fd <fd>]',
    '  auth recover --login-id <id> [--recovery-code-fd <fd>] [--new-password-fd <fd>]',
    '  auth recovery-code reissue [--password-fd <fd>]',
    '  auth withdraw --confirm [--password-fd <fd>]',
    '',
    '주의: --password 등 평문 비밀 플래그는 금지됩니다. TTY 프롬프트 또는 --*-fd 를 사용하세요.',
  ].join('\n'),

  world: [
    'terminal-world world — 공간·로비·접속 현황 조회',
    '',
    '명령:',
    '  world spaces',
    '  world lobby',
    '  world presence',
    '  world enter <spaceId> [--session-id <id>]',
  ].join('\n'),

  profile: [
    'terminal-world profile — 개인 터미널 프로필 조회 및 편집',
    '',
    '명령:',
    '  profile get <nickname>',
    '  profile edit [--intro <text> | --intro-file <path|->] [--stack a,b] [--status <text>]',
    '               [--url <https://...>] [--ascii <text> | --ascii-file <path|->] [--theme dark|light|green|amber] [--preview]',
  ].join('\n'),

  guestbook: [
    'terminal-world guestbook — 개인 공간 방명록 및 보관 방명록',
    '',
    '명령:',
    '  guestbook list <nickname>',
    '  guestbook archived',
    '  guestbook create <nickname> [--body <text> | --body-file <path|->]  (stdin 파이프 지원)',
    '  guestbook update <entryId> [--body <text> | --body-file <path|->]   (stdin 파이프 지원)',
    '  guestbook delete <entryId> [--reason <text>]',
  ].join('\n'),

  board: [
    'terminal-world board — Cafe 7개 게시판·게시글·댓글',
    '',
    '명령:',
    '  board list',
    '  board posts <boardId> [--cursor <token>] [--limit <n>]',
    '  board post get <postId>',
    '  board post create <boardId> --title <title> [--body <text> | --body-file <path|->]  (stdin 파이프 지원)',
    '  board post update <postId> [--title <title>] [--body <text> | --body-file <path|->]',
    '  board post delete <postId> [--reason <text>]',
    '  board comment create <postId> [--body <text> | --body-file <path|->]                (stdin 파이프 지원)',
    '  board comment update <commentId> [--body <text> | --body-file <path|->]             (stdin 파이프 지원)',
    '  board comment delete <commentId> [--reason <text>]',
    '',
    '게시판 ID: free | dev-qna | info | mcp | skills | opensource | recruitment',
    '예시:',
    '  echo "안녕하세요!" | terminal-world board post create free --title "첫 글"',
  ].join('\n'),

  recruit: [
    'terminal-world recruit — 프로젝트·공모전 모집 및 북마크',
    '',
    '명령:',
    '  recruit list [--type ...] [--role ...] [--skill ...] [--mode ...] [--state open|closed]',
    '  recruit get <postId>',
    '  recruit create --title <t> --type <type> --progress <p> --roles <a,b> [--skills <a,b> | --no-skill-required]',
    '                 --period <p> --weekly-time <w> --mode <online|offline|hybrid> [--region <r>]',
    '                 --contact <c> --deadline <ISO> --ack-public [--body <text> | --body-file <path|->]',
    '  recruit update <postId> [필드 옵션]',
    '  recruit close <postId>',
    '  recruit bookmark list | add <postId> | remove <postId>',
  ].join('\n'),

  notice: [
    'terminal-world notice — Lobby 공지사항',
    '',
    '명령:',
    '  notice list [--include-ended] [--state published|ended]',
    '  notice get <noticeId>',
    '  notice create --title <title> [--body <text> | --body-file <path|->]   (관리자)',
    '  notice update <noticeId> [--title <title>] [--body <text> | --body-file <path|->] (관리자)',
    '  notice end <noticeId>                                                   (관리자)',
  ].join('\n'),

  chat: [
    'terminal-world chat — RoofTop 실시간 채팅',
    '',
    '명령:',
    '  chat history [--limit <n>]',
    '  chat send --text <msg> | --body <msg> | --body-file <path|->  (stdin 파이프 지원)',
    '  chat watch [--json]',
  ].join('\n'),

  focus: [
    'terminal-world focus — Focus Room 집중 타이머 및 랭킹',
    '',
    '명령:',
    '  focus status',
    '  focus start --attach | --session-id <id>',
    '  focus stop',
    '  focus history [--limit <n>]',
    '  focus ranking [--date YYYY-MM-DD]',
  ].join('\n'),

  report: [
    'terminal-world report — 콘텐츠 신고',
    '',
    '명령:',
    '  report create <post|comment|guestbook|chat> <targetId> --reason <text>',
    '  report mine',
  ].join('\n'),

  admin: [
    'terminal-world admin — 관리자 신고 검토·삭제·백업/복구',
    '',
    '명령:',
    '  admin reports list [--state received|reviewed]',
    '  admin reports review <reportId> --outcome deleted|no_action --reason <text>',
    '  admin deletions list',
    '  admin delete <post|comment|guestbook|chat> <targetId> --reason <text>',
    '  admin backup [--dir <path>]',
    '  admin restore <backupFile> [--data-dir <path>]',
  ].join('\n'),

  oss: [
    'terminal-world oss — 공개 GitHub 저장소·이슈·PR·README 탐색',
    '',
    '명령:',
    '  oss popular [--lang <lang>] [--topic <topic>] [--q <query>] [--limit <n>]',
    '  oss issues [--lang <lang>] [--topic <topic>] [--q <query>] [--limit <n>]',
    '  oss issue get <owner/repo#number>',
    '  oss issue explain <owner/repo#number>',
    '  oss readme <owner/repo>',
    '  oss prs [--repo <owner/repo>] [--lang <lang>] [--topic <topic>] [--q <query>] [--state open|closed|all] [--limit <n>]',
    '  oss pr get <owner/repo#number>',
  ].join('\n'),

  serve: [
    'terminal-world serve — 다중 사용자 통합 서버 기동',
    '',
    '명령:',
    '  serve [--ssh-host 127.0.0.1] [--ssh-port 2222] [--no-ssh]',
    '        [--bridge-host 127.0.0.1] [--bridge-port 4310]',
    '        [--mcp-http] [--mcp-port 4311] [--data-dir ./.terminal-world-data]',
  ].join('\n'),

  tui: [
    'terminal-world tui — 로컬 단독 프로토타입 TUI 실행',
    '',
    '명령:',
    '  tui [--no-mouse]',
  ].join('\n'),
};

export function buildCliHelpText(resource?: string): string {
  if (resource === 'mcp') {
    return buildMcpHelpText();
  }
  if (resource && RESOURCE_HELP[resource]) {
    return `${RESOURCE_HELP[resource]}\n`;
  }
  return [
    'Terminal-World 업무 CLI',
    '사용법: terminal-world [전역 옵션] <resource> <action> [옵션]',
    '',
    '전역 옵션:',
    '  --server <url>            브릿지 서버 주소 (기본 http://127.0.0.1:4310)',
    '  --credentials <path>      자격 파일 경로 (기본 ~/.config/terminal-world/credentials.json)',
    '  --json                    JSON 봉투 출력 (stdout 순수 JSON, stderr 진단 분리)',
    '  --cursor <token>          페이지 커서',
    '  --limit <n>               조회 개수',
    '  --idempotency-key <key>   쓰기 중복 방지 키',
    '  --help, -h                도움말 (서브커맨드별 상세 도움말: terminal-world <resource> --help)',
    '',
    '리소스:',
    '  serve | tui | mcp | auth | world | profile | guestbook | board | recruit | notice | chat | focus | report | admin | oss',
    '',
    '민감 입력 주의:',
    '  --password 등 평문 비밀번호 플래그는 금지되며 TTY 프롬프트 또는 --password-fd 를 사용합니다.',
    '',
  ].join('\n');
}
