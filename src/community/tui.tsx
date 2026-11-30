import { randomUUID } from 'node:crypto';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Box, Text, useApp, useInput, usePaste, useWindowSize } from 'ink';
import { actionFields, actions, rooms, type Action } from './actions.js';
import { errorResult } from './api.js';
import { parseHelpLog } from '../service/validation.js';
import type { CommunityService, Input, WorldActivity } from './service.js';
import { boards, recruitmentBoard } from './store.js';
import { graphemes, textWidth } from '../model.js';
import { wrapLines } from '../ui/layout.js';
import { PointerBox } from '../ui/mouse.js';

type Item = Record<string, unknown>;
type Room = keyof typeof rooms;
type Entry = { label: string; hint?: string; open: () => void };
type Control = { label: string; activate?: () => void };
type World = { type: 'world' };
type Account = { type: 'account'; back: Screen };
type RoomView = { type: 'room'; id: Room; back: Screen };
type View = { type: 'view'; action: Action; args: Input; data: Item; back: Screen };
type Form = { type: 'form'; action: Action; args: Input; values: Record<string, string>; requestId: string; back: Screen };
type Preview = { type: 'preview'; data: Item; form: Form; input: Input };
type Secret = { type: 'secret'; title: string; value: string; back: Screen };
type Screen = World | Account | RoomView | View | Form | Preview | Secret;

const world: World = { type: 'world' };
const palette = {
  text: 'ansi256(255)', muted: 'ansi256(247)', quiet: 'ansi256(244)', line: 'ansi256(60)',
  violet: 'ansi256(183)', mint: 'ansi256(85)', blue: 'ansi256(117)', amber: 'ansi256(221)', red: 'ansi256(210)',
  ink: 'ansi256(234)', selected: 'ansi256(189)',
};
const accents: Record<string, string> = {
  lobby: palette.mint, cafe: palette.amber, focus: palette.violet, roof: palette.blue, living: 'ansi256(147)',
};
const glyphs: Record<string, string[]> = {
  lobby: ['   ╭──◇──╮   ', '   ╰─┬─┬─╯   ', '     └─┘     '],
  cafe: ['   ╭────╮╮   ', '   ╰────╯╯   ', '   ═══════   '],
  focus: ['   ╭──┬──╮   ', '   │  ╰╴ │   ', '   ╰─────╯   '],
  roof: ['      ╱╲     ', '    ╱─✦─╲    ', '    ══════    '],
  living: ['   ╭─────╮   ', '   ╞═════╡   ', '   ╵     ╵   '],
  personal: ['   ┌─────┐   ', '   │ >_  │   ', '   └──┬──┘   '],
};
const profileThemes: Record<string, { title: string; fore: string; background?: string }> = {
  dark: { title: 'Dark', fore: palette.violet },
  light: { title: 'Light', fore: 'ansi256(234)', background: 'ansi256(255)' },
  green: { title: 'Green', fore: palette.mint },
  amber: { title: 'Amber', fore: palette.amber },
};
const presets = [
  '   .--------.\n   | >_     |\n   \x27--------\x27\n      |__|',
  '      /\\_/\\  \n     ( o.o ) \n      > ^ <  ',
  '       /\\\n      /  \\\n  ___/____\\___\n     | || |',
];
const clean = (value: string) => value.replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/gu, '');
const text = (value: unknown) => value === undefined || value === null ? '' : clean(String(value));
const item = (value: unknown): Item => value && typeof value === 'object' && !Array.isArray(value) ? value as Item : {};
const items = (value: unknown): Item[] => Array.isArray(value) ? value.map(item) : [];
const pad = (value: string, size: number) => value + ' '.repeat(Math.max(0, size - textWidth(value)));
const clip = (value: string, size: number) => {
  if (textWidth(value) <= size) return value;
  let result = '';
  for (const part of graphemes(value)) {
    if (textWidth(result + part + '…') > size) break;
    result += part;
  }
  return result + '…';
};
const clock = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const stamp = (value: unknown) => typeof value === 'number' ? clock.format(value) : '';
const shortTime = (value: unknown) => {
  const seconds = Number(value) || 0;
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(value => String(value).padStart(2, '0')).join(':');
};

function Menu({ entries, cursor, height, width, enabled, onMove }: {
  entries: Entry[]; cursor: number; height: number; width: number; enabled: boolean; onMove: (direction: -1 | 1) => void;
}) {
  const start = Math.max(0, Math.min(cursor - height + 1, entries.length - height));
  return <PointerBox flexDirection="column" width={width} enabled={enabled} onWheel={onMove}>
    {entries.length === 0 && <Text color={palette.muted}>표시할 항목이 없어요.</Text>}
    {entries.slice(start, start + height).map((entry, offset) => {
      const selected = start + offset === cursor;
      const nameWidth = Math.min(Math.floor(width * 0.44), 34);
      const name = clip(entry.label.replaceAll('\n', ' '), entry.hint ? nameWidth : width - 5);
      return <PointerBox key={start + offset} width={width} height={1} enabled={enabled} onClick={entry.open} aria-role="button">
        <Text color={selected ? palette.ink : palette.text} backgroundColor={selected ? palette.selected : undefined} bold={selected} wrap="truncate-end">
          {selected ? ' ▸ ' : '   '}{entry.hint ? pad(name, nameWidth) : name}
          {entry.hint && <Text color={selected ? palette.ink : palette.muted}>  {clip(entry.hint.replaceAll('\n', ' '), width - nameWidth - 7)}</Text>}
        </Text>
      </PointerBox>;
    })}
  </PointerBox>;
}

function Controls({ items, width, enabled }: { items: Control[]; width: number; enabled: boolean }) {
  let remaining = width;
  return <Box flexDirection="row" gap={2} height={1}>
    {items.map(({ label, activate }) => {
      const cells = textWidth(label);
      if (cells > remaining) return null;
      remaining -= cells + 2;
      if (!activate) return <Text color={palette.muted} key={label}>{label}</Text>;
      return <PointerBox key={label} width={cells} height={1} enabled={enabled} onClick={activate} aria-role="button">
        <Text color={palette.blue}>{label}</Text>
      </PointerBox>;
    })}
  </Box>;
}

function roomActivity(activity: WorldActivity | undefined, room: keyof WorldActivity['rooms']) {
  const counts = activity?.rooms?.[room];
  const attendance = counts ? '접속 ' + (counts.members + counts.guests) + '명' : '접속 확인 중';
  const highlight = room === 'focus' && activity?.focusing ? activity.focusing + '명 집중 중'
    : room === 'roof' && activity?.chatting ? activity.chatting + '명 대화 중'
      : room === 'cafe' && activity?.cafeUpdates ? '새 글·댓글 ' + activity.cafeUpdates
        : room === 'personal' && activity?.openHelp ? '도움 요청 ' + activity.openHelp + '건' : '';
  return { attendance, highlight };
}

function WorldMap({ selected, width, compact, activity, enabled, onOpen }: {
  selected: number; width: number; compact: boolean; activity?: WorldActivity; enabled: boolean; onOpen: (index: number) => void;
}) {
  const tiles = [...Object.entries(rooms) as [Room, typeof rooms[Room]][], ['personal', { name: 'Personal Spaces', hint: '회원 공간 탐색' }]] as const;
  const tileWidth = Math.max(17, Math.min(29, Math.floor((width - 12) / 3)));
  return <Box flexDirection="column" paddingTop={compact ? 0 : 1} paddingLeft={1}>
    {!compact && <Text color={palette.quiet}>{'·  '.repeat(tileWidth)}</Text>}
    {[0, 1].map(row => <Box key={row} flexDirection="row" gap={2} marginLeft={row * 4}>
      {tiles.slice(row * 3, row * 3 + 3).map(([id, label], col) => {
        const active = row * 3 + col === selected;
        const tint = accents[id] ?? palette.violet;
        const { attendance, highlight } = roomActivity(activity, id);
        const status = [attendance, highlight].filter(Boolean).join(' · ');
        const fits = textWidth(status) <= tileWidth - 2;
        return <PointerBox width={tileWidth} key={id} enabled={enabled} onClick={() => onOpen(row * 3 + col)} aria-role="button"
          borderStyle={active ? 'round' : 'single'} borderColor={active ? tint : palette.line} alignItems="center">
          {glyphs[id].map(line => <Text key={line} color={active ? tint : palette.muted}>{line}</Text>)}
          <Text color={active ? palette.ink : palette.text} backgroundColor={active ? tint : undefined} bold>{clip(' ' + label.name + ' ', tileWidth - 2)}</Text>
          <Text color={highlight ? tint : palette.muted}>{clip(fits ? status : highlight, tileWidth - 2)}</Text>
          <Text color={fits ? palette.quiet : palette.muted}>{!fits ? attendance : ' '}</Text>
        </PointerBox>;
      })}
    </Box>)}
  </Box>;
}

function ProfileCard({ data, width, rows }: { data: Item; width: number; rows: number }) {
  const style = profileThemes[text(data.theme)] ?? profileThemes.dark;
  const content = [text(data.status), text(data.introduction), (Array.isArray(data.technologyStack) ? data.technologyStack : []).map(text).join(' · '), text(data.projectUrl)].filter(Boolean);
  const art = text(data.asciiArt).split('\n').slice(0, Math.min(12, Math.max(3, rows - 4)));
  const textRows = Math.max(2, rows - 3);
  return <Box borderStyle="round" borderColor={style.background ? palette.muted : style.fore} paddingX={1} flexDirection={width >= 88 ? 'row' : 'column'} gap={width >= 88 ? 2 : 0}>
    <Box flexDirection="column" width={width >= 88 ? 42 : width - 6} flexShrink={0}>
      {art.map((line, index) => <Text key={index} color={style.fore} backgroundColor={style.background}>{line || ' '}</Text>)}
    </Box>
    <Box flexDirection="column" flexGrow={1} minWidth={10}>
      <Text bold color={palette.text}>{text(data.nickname)}  <Text color={palette.muted}>{style.title}</Text></Text>
      {wrapLines(content, width >= 88 ? width - 49 : width - 6).slice(0, width >= 88 ? textRows : 2).map((line, index) => <Text key={index} color={index === 0 ? palette.mint : palette.muted}>{line}</Text>)}
    </Box>
  </Box>;
}

function itemHeading(value: Item) {
  if (value.rank !== undefined) return String(value.rank) + '위  ' + text(value.nickname);
  return clip(text(value.title ?? value.name ?? value.nickname ?? value.label ?? value.board ?? value.body ?? value.reason ?? value.date ?? value.id), 76);
}
function itemHint(value: Item) {
  if (value.seconds !== undefined) return shortTime(value.seconds);
  if (value.expiresAt !== undefined) return text(value.interface) + '  ·  ' + stamp(value.expiresAt);
  if ('outcome' in value || value.reporter || Boolean(value.reason) && value.target !== undefined) return text(value.outcome === 'deleted' ? '삭제' : value.outcome === 'dismissed' ? '조치 없음' : '접수') + '  ' + stamp(value.createdAt);
  if (value.stars) return '★ ' + text(value.stars) + '   ' + text(value.language);
  if (value.recruitment) return (item(value.recruitment).closed ? '마감  ' : '모집 중  ') + text(item(value.recruitment).role);
  return [text(value.authorName), stamp(value.createdAt), text(value.hint)].filter(Boolean).join('  ·  ');
}

export function CommunityApp({ service, session, ip }: { service: CommunityService; session: string; ip?: string }) {
  const { exit } = useApp();
  const size = useWindowSize();
  const tooSmall = size.columns < 48 || size.rows < 16;
  const width = Math.max(1, size.columns - 2);
  const height = Math.max(1, size.rows - 5);
  const [screen, setScreen] = useState<Screen>(world);
  const [selected, select] = useState(0);
  const [detailScroll, scroll] = useState(0);
  const [map, setMap] = useState(true);
  const [me, setMe] = useState<Item>({});
  const [lobby, setLobby] = useState<Item>({});
  const [chat, setChat] = useState<Item>({});
  const [focus, setFocus] = useState<Item>({});
  const [message, setMessage] = useState('');
  const [problem, setProblem] = useState(false);
  const [caret, setCaret] = useState(0);
  const editor = useRef<{ form: Form; index: number; caret: number } | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const identity = text(me.id);
  const activity = lobby.activity as WorldActivity | undefined;
  const admin = me.admin === true;
  const context = { source: 'tui' as const, session, ip };
  const screenRef = useRef(screen);
  screenRef.current = screen;

  function open(next: Screen) {
    setScreen(next);
    select(0);
    scroll(0);
    const cursor = next.type === 'form' ? graphemes(next.values[actionFields(next.action).find(field => !Object.hasOwn(next.args, field.key) && field.key !== 'cursor')?.key ?? ''] ?? '').length : 0;
    editor.current = next.type === 'form' ? { form: next, index: 0, caret: cursor } : undefined;
    setCaret(cursor);
    setMessage('');
    setProblem(false);
  }

  function tell(value: string, error = false) { setMessage(value); setProblem(error); }

  useEffect(() => {
    const doRefresh = () => {
      void service.execute('lobby', {}, { source: 'tui', session }).then(value => setLobby(item(value)), () => {});
      void service.execute('me', {}, { source: 'tui', session }).then(value => setMe(item(value)), () => setMe({}));
      const view = screenRef.current;
      if (view.type === 'room' && view.id === 'roof') void service.execute('chat', {}, { source: 'tui', session }).then(value => setChat(item(value)), () => setChat({}));
      if (view.type === 'room' && view.id === 'focus') void service.execute('focus', {}, { source: 'tui', session }).then(value => setFocus(item(value)), () => setFocus({}));
      if (view.type === 'view' && view.args._local !== true && ['profile', 'help_list', 'help_chat', 'help_thread', 'help_unread'].includes(view.action)) {
        const refresh = (data: Item) => setScreen(previous => previous === view ? { ...view, data } : previous);
        void service.execute(view.action, view.args, { source: 'tui', session }).then(value => refresh(item(value)), error => {
          if ((view.action === 'help_chat' || view.action === 'help_thread') && errorResult(error).code === 'NOT_FOUND') refresh({ closed: true });
        });
      }
    };
    doRefresh();
    service.events.on('change', doRefresh);
    const timer = setInterval(doRefresh, 1_000);
    return () => { service.events.off('change', doRefresh); clearInterval(timer); };
  }, [service, session]);

  async function running(callback: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage('');
    try { await callback(); }
    catch (error) { tell(errorResult(error).message, true); }
    finally { pending.current = false; setBusy(false); }
  }

  function view(action: Action, args: Input = {}, back: Screen = screen) {
    void running(async () => {
      const response = item(await service.execute(action, args, context));
      if (action === 'help_thread' && identity && response.owner === identity) {
        await service.execute('help_mark_read', { helpId: response.id }, context);
      }
      open({ type: 'view', action, args, data: response, back });
    });
  }

  function form(action: Action, args: Input = {}, values: Record<string, string> = {}, back: Screen = screen) {
    open({ type: 'form', action, args, values, requestId: randomUUID(), back });
  }

  function beginRoom(id: Room) {
    void running(async () => {
      await service.execute('visit', { target: id }, context);
      if (id === 'roof') setChat(identity ? item(await service.execute('chat', {}, context)) : {});
      if (id === 'focus') setFocus(identity ? item(await service.execute('focus', {}, context)) : {});
      open({ type: 'room', id, back: world });
    });
  }

  function memberEntry(label: string, callback: () => void, hint?: string): Entry {
    return {
      label, hint: hint ?? (identity ? undefined : '로그인 필요'),
      open: () => identity ? callback() : form('login', {}, {}, screen),
    };
  }
  const query = (label: string, action: Action, args: Input = {}, hint?: string): Entry => ({ label, hint, open: () => view(action, args) });
  const write = (label: string, action: Action, args: Input = {}, values: Record<string, string> = {}): Entry => memberEntry(label, () => form(action, args, values));
  const quick = (label: string, action: Action, args: Input = {}): Entry => memberEntry(label, () => {
    void running(async () => {
      await service.execute(action, args, { ...context, requestId: randomUUID() });
      tell(label + ' 완료');
    });
  });
  const profileForm = () => form('profile_update', {}, {
    nickname: text(me.nickname), introduction: text(me.introduction), status: text(me.status),
    technologyStack: Array.isArray(me.technologyStack) ? me.technologyStack.map(text).join(', ') : '',
    projectUrl: text(me.projectUrl), asciiArt: text(me.asciiArt), theme: text(me.theme) || 'dark',
  });
  const editHelp = (help: Item) => form('help_publish', { helpId: text(help.id), publishLogs: '공개' }, {
    topic: text(help.topic), description: text(help.description), log: text(help.log),
    command: text(help.command), environment: text(help.environment),
  });
  const helpEditor = (help: Item): Entry => memberEntry(help.id ? '도움 요청 수정' : '도움 요청 올리기',
    () => editHelp(help), help.id ? text(help.topic) : '내 개인 공간에 공개');

  const personal = (target: string) => {
    void running(async () => {
      const args = { target };
      const response = item(await service.execute('profile', args, context));
      await service.execute('visit', args, context);
      open({ type: 'view', action: 'profile', args, data: response, back: screen });
    });
  };
  const accountEntries = (): Entry[] => !identity ? [
    { label: '로그인', hint: '기존 계정으로 입장', open: () => form('login') },
    { label: '회원가입', hint: '계정과 개인 터미널 만들기', open: () => form('signup') },
    { label: '계정 복구', hint: '복구 코드로 비밀번호 재설정', open: () => form('recover') },
  ] : [
    { label: '내 개인 공간', hint: text(me.nickname), open: () => personal(identity) },
    { label: '내 프로필 편집', hint: 'ASCII 아트 · 소개 · 테마', open: profileForm },
    helpEditor(item(me.help)),
    ...(item(me.help).id ? [write('도움 요청 종료', 'help_close', { helpId: item(me.help).id })] : []),
    query('내 질문의 새 답변', 'help_unread', {}, me.helpUnread ? '새 답변 ' + text(me.helpUnread) + '개' : undefined),
    query('도움 요청 둘러보기', 'help_list'), query('관심 모집', 'saved'), query('내 신고 내역', 'my_reports'),
    query('연동 자격', 'integrations'), write('CLI/MCP 연동 승인', 'integration_create'),
    write('비밀번호 변경', 'password_change'), write('복구 코드 재발급', 'recovery_rotate'),
    write('회원 탈퇴', 'withdraw'), quick('이 세션 로그아웃', 'logout'),
    ...(admin ? [query('신고 검토', 'reports'), query('관리 삭제 이력', 'deletions'), write('공지 작성', 'notice_add')] : []),
  ];

  function roomEntries(id: Room): Entry[] {
    if (id === 'lobby') return [
      query('공지사항', 'notices'), query('현재 접속자', 'lobby'), query('개인 공간 탐색', 'spaces'), query('도움 요청 둘러보기', 'help_list'), query('탈퇴 공간 방명록 보관함', 'archive'),
      ...(admin ? [write('공지 작성', 'notice_add')] : []),
    ];
    if (id === 'cafe') return [
      ...boards.map(board => query(board, board === recruitmentBoard ? 'recruits' : 'posts', { board })),
      { label: '모집 조건 검색', hint: '유형 · 역할 · 기술 · 참여 방식', open: () => form('recruits') },
      { label: 'GitHub 이슈 탐색', hint: '공개 이슈 · 오픈소스 라이선스', open: () => form('discovery', { view: 'issues' }) },
      { label: 'GitHub 인기 저장소', hint: '누적 스타 기준', open: () => form('discovery', { view: 'popular' }) },
    ];
    if (id === 'focus') return [
      item(focus.active).start ? quick('집중 종료', 'focus_stop') : quick('집중 시작', 'focus_start'),
      memberEntry('내 집중 기록', () => view('focus')), { label: '날짜별 집중 랭킹', open: () => form('ranking') },
    ];
    if (id === 'roof') return [
      write('메시지 보내기', 'chat_send'),
      memberEntry('최근 100개 채팅 보기', () => view('chat')),
    ];
    return [{ label: '자리 비움 해제 · 로비 이동', open: () => beginRoom('lobby') }];
  }

  function manage(content: Item, targetView: Screen): Entry[] {
    const id = text(content.id);
    if (!content.kind) return [];
    const same = content.author === identity && Boolean(identity);
    const type = text(content.kind);
    const result: Entry[] = [];
    if (same && ['post', 'comment', 'guestbook', 'answer'].includes(type)) {
      const recruit = item(content.recruitment);
      const values = { title: text(content.title), body: text(content.body), ...Object.fromEntries(
        Object.entries(recruit).filter(([key]) => key !== 'closed').map(([key, value]) => {
          if (key === 'deadline' && typeof value === 'number') return [key, new Date(value + 9 * 3_600_000).toISOString().slice(0, 16).replace('T', ' ')];
          return [key, text(value)];
        }),
      ) };
      result.push(write('수정', content.recruitment ? 'recruit_edit' : 'content_edit', { id }, values));
    }
    if ((same || (type === 'guestbook' && content.target === identity)) && ['post', 'comment', 'guestbook', 'answer'].includes(type))
      result.push(write('삭제', 'content_delete', { id }));
    if (type !== 'notice') {
      result.push(write('신고', 'report_add', { target: id }));
      if (admin) result.push(write('운영자 삭제', 'moderation_delete', { id }));
    } else if (admin) {
      result.push(write('공지 수정', 'notice_edit', { id }, { title: text(content.title), body: text(content.body) }), write('공지 게시 종료', 'notice_close', { id }));
    }
    if (type === 'answer' && targetView.type === 'view' && targetView.back.type === 'view' &&
        targetView.back.action === 'help_thread' && targetView.back.data.owner === identity && targetView.back.data.status === 'open') {
      result.unshift(write('이 답변으로 해결 기록', 'help_resolve', { helpId: content.target, acceptedAnswerId: id }, { solution: text(content.body) }));
    }
    if (type === 'post') {
      result.unshift(write('댓글 쓰기', 'comment_add', { target: id }));
      if (content.recruitment) {
        result.unshift(quick('관심 모집 저장', 'recruit_save', { id }), quick('관심 모집 해제', 'recruit_unsave', { id }));
        if (same) result.push(write('모집 마감', 'recruit_close', { id }));
      }
    }
    return result.map(entry => ({ ...entry, open: () => { screenRef.current = targetView; entry.open(); } }));
  }

  function viewEntries(viewScreen: View): Entry[] {
    const { action, args, data } = viewScreen;
    if (args._local === true) return manage(data, viewScreen);
    if (action === 'profile' || action === 'guestbook_list') {
      const target = text(args.target);
      const book = action === 'profile' ? item(data.guestbook) : data;
      const help = item(data.help);
      const own = target === identity;
      return [
        ...(help.id ? [memberEntry('도움 채팅 열기', () => view('help_chat', { target, helpId: help.id })),
          query('질문·로그와 답변 보기', 'help_thread', { helpId: help.id })] : []),
        ...(action === 'profile' && own ? [
          helpEditor(help), ...(help.id ? [write('도움 요청 종료', 'help_close', { helpId: help.id })] : []),
        ] : []),
        ...(action === 'profile' ? [{ label: '프로필 전체 보기', open: () => open({ type: 'view', action: 'profile', args: { _local: true }, back: viewScreen, data: { ...data, title: text(data.nickname), body: [data.asciiArt, data.status, data.introduction, Array.isArray(data.technologyStack) ? data.technologyStack.join(' · ') : '', data.projectUrl, help.id ? '도움 요청 · ' + text(help.topic) : '', help.description].map(text).filter(Boolean).join('\n\n') } }) }] : []),
        ...(target === identity ? [{ label: '내 프로필 편집', open: profileForm }] : [write('방명록 남기기', 'guestbook_add', { target })]),
        ...items(book.items).map(value => localItem(value, viewScreen)),
        ...(book.nextCursor ? [query('다음 방명록', 'guestbook_list', { target, cursor: book.nextCursor })] : []),
      ];
    }
    if (action === 'help_thread') {
      if (data.closed) return [];
      const helpId = data.id;
      const answers = item(data.answers);
      return [
        ...(data.status === 'open' ? [write('답변 남기기', 'help_answer_add', { helpId })] : []),
        ...(data.status === 'open' && data.owner === identity
          ? [write('해결 방법 기록', 'help_resolve', { helpId, acceptedAnswerId: '' })] : []),
        ...(data.status === 'open' ? [memberEntry('도움 채팅 열기', () => {
          void running(async () => {
            const chatArgs = { target: data.owner, helpId };
            const chat = item(await service.execute('help_chat', chatArgs, context));
            await service.execute('visit', { target: data.owner }, context);
            open({ type: 'view', action: 'help_chat', args: chatArgs, data: chat, back: viewScreen });
          });
        })] : []),
        ...((data.log || data.command || data.environment) && data.owner === identity ? [write('공개 로그 제거', 'help_remove_log', { helpId })] : []),
        ...items(answers.items).map(value => {
          const entry = localItem(value, viewScreen);
          return { ...entry, label: (value.id === data.acceptedAnswerId ? '채택 · ' : '') + entry.label };
        }),
        ...(answers.nextCursor ? [query('다음 답변', 'help_thread', { helpId, cursor: answers.nextCursor })] : []),
      ];
    }
    if (action === 'help_chat') {
      if (data.closed) return [];
      return [write('도움 메시지 보내기', 'help_chat_send', { target: args.target, helpId: args.helpId }),
        ...items(data.items).slice().reverse().map(value => localItem(value, viewScreen))];
    }
    if (action === 'lobby') return items(data.members).map(person => ({
      label: text(person.nickname), hint: [person.away ? '자리 비움' : '온라인', text(person.status)].filter(Boolean).join(' · '),
      open: () => personal(text(person.id)),
    }));
    if (action === 'post') return [
      ...manage(data, viewScreen), ...items(item(data.comments).items).map(value => localItem(value, viewScreen)),
      ...(item(data.comments).nextCursor ? [query('다음 댓글', 'post', { id: data.id, cursor: item(data.comments).nextCursor })] : []),
    ];
    const entries: Entry[] = [];
    if (action === 'help_list' && !args.cursor) {
      if (identity) entries.push(helpEditor(item(me.help)));
      entries.push(query('해결 사례 보기', 'help_search', { status: 'resolved' }));
    }
    if (action === 'posts') entries.push(write('게시글 작성', 'post_add', { board: args.board }));
    if (action === 'recruits') entries.push(write('모집글 작성', 'recruit_add'));
    if (action === 'focus') {
      for (const record of items(data.daily).slice(0, 12)) entries.push({ label: text(record.date), hint: shortTime(record.seconds), open: () => tell('일별 누적 집중 시간') });
    }
    for (const value of items(data.items)) {
      if (action === 'spaces') {
        entries.push({ label: text(value.name), hint: text(value.hint), open: () => value.type === 'public' ? beginRoom(text(value.id) as Room) : personal(text(value.id)) });
      } else if (action === 'help_list') {
        const presence = value.presence === 'online' ? '온라인' : value.presence === 'away' ? '자리 비움' : '오프라인';
        entries.push({ label: text(value.topic), hint: text(value.nickname) + ' · ' + presence, open: () => personal(text(value.owner)) });
      } else if (action === 'help_search' || action === 'help_unread') {
        const hint = action === 'help_unread' ? '새 답변 ' + text(value.count) + '개' : value.status === 'resolved' ? '해결 완료' : '답변 대기·진행';
        entries.push(query(text(value.topic), 'help_thread', { helpId: value.id }, hint + ' · ' + text(value.nickname)));
      } else if (action === 'recruits' || action === 'saved' || action === 'posts') entries.push(query(itemHeading(value), 'post', { id: value.id }, itemHint(value)));
      else if (action === 'reports' && !value.outcome) entries.push(write(itemHeading(value), 'report_review', { id: value.id }));
      else if (action === 'integrations') entries.push(write(itemHeading(value) + ' · 회수', 'integration_revoke', { id: value.id }));
      else if (action === 'discovery' && value.number) entries.push(query(itemHeading(value), 'issue', { repository: value.repository, number: value.number }, text(value.repository)));
      else entries.push(localItem(value, viewScreen));
    }
    if (data.nextCursor) entries.push(query('다음 페이지', action, { ...args, cursor: data.nextCursor }));
    return entries;
  }

  function localItem(value: Item, back: View): Entry {
    return {
      label: itemHeading(value) || stamp(value.start),
      hint: itemHint(value),
      open: () => open({ type: 'view', action: back.action, args: { _local: true }, data: value, back }),
    };
  }
  const mapFits = width >= 64 && height >= 19;
  const effectiveMap = map && mapFits;
  const worldEntries: Entry[] = [
    ...Object.entries(rooms).map(([id, row]) => {
      const { attendance, highlight } = roomActivity(activity, id as Room);
      return { label: row.name, hint: [attendance, highlight, row.hint].filter(Boolean).join(' · '), open: () => beginRoom(id as Room) };
    }),
    query('Personal Spaces', 'spaces', {}, [roomActivity(activity, 'personal').attendance, roomActivity(activity, 'personal').highlight,
      '회원 프로필 · 개인 터미널 · 방명록'].filter(Boolean).join(' · ')),
  ];
  const entries = screen.type === 'world' ? worldEntries : screen.type === 'room' ? roomEntries(screen.id)
    : screen.type === 'account' ? accountEntries() : screen.type === 'view' ? viewEntries(screen) : [];
  const fields = screen.type === 'form' ? actionFields(screen.action).filter(field => !Object.hasOwn(screen.args, field.key) && field.key !== 'cursor') : [];
  const activeIndex = Math.max(0, Math.min(selected, entries.length - 1));
  const activeField = fields[selected];

  function fieldList(form: Form) {
    return actionFields(form.action).filter(field => !Object.hasOwn(form.args, field.key) && field.key !== 'cursor');
  }

  function edit(form: Form, index: number, position: number) {
    editor.current = { form, index, caret: position };
    setScreen(form);
    select(index);
    setCaret(position);
  }

  function insert(characters: string) {
    const draft = editor.current;
    if (!draft || pending.current || tooSmall) return;
    const field = fieldList(draft.form)[draft.index];
    if (!field || field.options) return;
    const before = graphemes(draft.form.values[field.key] ?? '');
    let value = characters.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
    if (field.key === 'log') {
      try { value = parseHelpLog(value); }
      catch (error) { tell(errorResult(error).message, true); return; }
    }
    if (clean(value) !== value || (!field.multiline && value.includes('\n'))) {
      tell('이 항목에는 해당 줄바꿈 또는 제어문자를 입력할 수 없어요.', true);
      return;
    }
    const updated = before.slice(0, draft.caret).join('') + value + before.slice(draft.caret).join('');
    if (updated.length > 35_000) { tell('입력 한도를 초과했어요.', true); return; }
    edit({ ...draft.form, values: { ...draft.form.values, [field.key]: updated } }, draft.index, draft.caret + graphemes(value).length);
    setMessage('');
  }

  async function submit(current: Form, values: Input, previewed = false) {
    const action = current.action;
    if (action === 'profile_update' && !previewed) {
      const preview = item(await service.execute('profile_preview', values, context));
      open({ type: 'preview', data: preview, form: current, input: values });
      return;
    }
    if (action === 'help_publish' && !previewed && [values.log, values.command, values.environment].some(value => text(value).trim())) {
      const log = parseHelpLog(values.log ?? '');
      open({ type: 'preview', data: { log, command: values.command, environment: values.environment }, form: current, input: { ...values, log } });
      return;
    }
    const response = item(await service.execute(action, values, { ...context, requestId: current.requestId }));
    const secret = text(response.code ?? response.token);
    const returnTo = current.back;
    if (secret) {
      open({ type: 'secret', title: response.code ? '복구 코드' : '연동 자격', value: secret, back: returnTo });
      return;
    }
    if (actions[action].scope === 'read' || action === 'reports' || action === 'deletions') {
      open({ type: 'view', action, args: values, data: response, back: returnTo });
      return;
    }
    if (action === 'help_resolve') {
      const args = { helpId: response.id };
      const data = item(await service.execute('help_thread', args, context));
      open({ type: 'view', action: 'help_thread', args, data, back: returnTo.type === 'view' ? returnTo.back : returnTo });
      tell('해결 사례를 공개했어요.');
      return;
    }
    if (returnTo.type === 'view' && returnTo.args._local !== true) {
      try {
        const data = item(await service.execute(returnTo.action, returnTo.args, context));
        open({ ...returnTo, data });
      } catch { open(returnTo.back); }
    } else if (returnTo.type === 'view') {
      open(returnTo.back);
    } else open(returnTo);
    tell(actions[action].label + ' 완료');
  }

  function formInput(current: Form): Input {
    const visible = actionFields(current.action).filter(field => !Object.hasOwn(current.args, field.key) && field.key !== 'cursor');
    return { ...current.args, ...Object.fromEntries(visible.map(field => [field.key, current.values[field.key] || ((field.optional || field.key === 'confirm') ? '' : field.options?.[0] ?? '')])) };
  }

  function moveMenu(direction: -1 | 1) {
    if (entries.length) select((activeIndex + direction + entries.length) % entries.length);
  }

  function leaveScreen(toWorld = false) {
    if (screen.type === 'world' || screen.type === 'secret' || screen.type === 'preview') return;
    open(toWorld ? world : screen.back);
    if (toWorld || screen.type === 'room' || (screen.type === 'view' && screen.action === 'profile' && screen.args._local !== true))
      void service.execute('visit', { target: 'lobby' }, context).catch(() => {});
  }

  function openHelpList() {
    if (!(screen.type === 'view' && screen.action === 'help_list' && screen.args._local !== true)) view('help_list');
  }

  function openUnread() {
    if (identity) view('help_unread');
    else form('login');
  }

  function openAccountMenu() {
    if (screen.type !== 'account') open({ type: 'account', back: screen });
  }

  function toggleMap() {
    if (mapFits) setMap(value => !value);
  }

  function selectField(index: number) {
    const draft = editor.current;
    if (!draft) return;
    const field = fields[index];
    const value = draft.form.values[field.key] ?? '';
    if (!field.options || draft.index !== index) {
      edit(draft.form, index, graphemes(value).length);
      return;
    }
    const options = [...(field.optional || field.key === 'confirm' ? [''] : []), ...field.options];
    const option = options[(Math.max(0, options.indexOf(value)) + 1) % options.length];
    edit({ ...draft.form, values: { ...draft.form.values, [field.key]: option } }, index, 0);
  }

  usePaste(insert);
  useInput((input, key) => {
    if (key.eventType === 'release') return;
    const enter = key.return || input === '\n';
    if (key.ctrl && input === 'c') { exit(); return; }
    if (pending.current || tooSmall) return;
    if (screen.type === 'secret') {
      if (enter) open(screen.back);
      return;
    }
    if (screen.type === 'preview') {
      if (enter || (key.ctrl && input === 's')) void running(() => submit(screen.form, screen.input, true));
      else if (key.escape) open(screen.form);
      else if (key.pageDown) scroll(value => value + 4);
      else if (key.pageUp) scroll(value => Math.max(0, value - 4));
      return;
    }
    if (key.escape || (screen.type !== 'form' && input === 'm')) {
      leaveScreen(!key.escape);
      return;
    }
    if (screen.type === 'form' || editor.current) {
      if (!editor.current) return;
      const { form: draft, index: selected, caret } = editor.current;
      const fields = fieldList(draft);
      const activeField = fields[selected];
      const updateValue = (value: string, next: number) => {
        if (activeField) edit({ ...draft, values: { ...draft.values, [activeField.key]: value } }, selected, next);
      };
      if (!key.ctrl && !key.meta && input.length > 1 && /[\t\r\n]/u.test(input)) {
        const values = { ...draft.values };
        let index = selected;
        let position = caret;
        let submitNow = false;
        for (const piece of input.replaceAll('\r\n', '\n').split(/([\t\r\n])/u).filter(Boolean)) {
          const field = fields[index];
          if (!field) break;
          if (piece === '\t' || ((piece === '\r' || piece === '\n') && !field.multiline)) {
            if (index === fields.length - 1 && piece !== '\t') { submitNow = true; break; }
            index = (index + 1) % fields.length;
            position = graphemes(values[fields[index].key] ?? '').length;
          } else if (!field.options && clean(piece) === piece) {
            const characters = graphemes(values[field.key] ?? '');
            const value = characters.slice(0, position).join('') + piece + characters.slice(position).join('');
            if (value.length > 35_000) { tell('입력 한도를 초과했어요.', true); return; }
            values[field.key] = value;
            position += graphemes(piece).length;
          }
        }
        const updated = { ...draft, values };
        edit(updated, index, position);
        if (submitNow) void running(() => submit(updated, formInput(updated)));
        return;
      }
      if ((key.ctrl && input === 's') || (enter && (!activeField || selected === fields.length - 1) && !activeField?.multiline)) {
        void running(() => submit(draft, formInput(draft)));
        return;
      }
      if (!activeField) return;
      const value = draft.values[activeField.key] ?? '';
      const parts = graphemes(value);
      if (key.tab || key.upArrow || key.downArrow || (enter && !activeField.multiline)) {
        const delta = key.upArrow || (key.tab && key.shift) ? -1 : 1;
        const next = (selected + delta + fields.length) % fields.length;
        edit(draft, next, graphemes(draft.values[fields[next].key] ?? '').length);
        return;
      }
      if (key.ctrl && input === 'p' && activeField.key === 'asciiArt') {
        const preset = presets[(presets.indexOf(value) + 1) % presets.length];
        updateValue(preset, graphemes(preset).length);
        return;
      }
      if (activeField.options) {
        if (key.leftArrow || key.rightArrow || input === ' ') {
          const options = [...(activeField.optional || activeField.key === 'confirm' ? [''] : []), ...activeField.options];
          const index = options.indexOf(value);
          const next = options[(Math.max(0, index) + (key.leftArrow ? options.length - 1 : 1)) % options.length];
          updateValue(next, 0);
        }
        return;
      }
      if (enter) insert('\n');
      else if (key.leftArrow) edit(draft, selected, Math.max(0, caret - 1));
      else if (key.rightArrow) edit(draft, selected, Math.min(parts.length, caret + 1));
      else if (key.home) edit(draft, selected, 0);
      else if (key.end) edit(draft, selected, parts.length);
      else if (key.backspace && caret > 0) updateValue(parts.slice(0, caret - 1).concat(parts.slice(caret)).join(''), caret - 1);
      else if (key.delete && caret < parts.length) updateValue(parts.slice(0, caret).concat(parts.slice(caret + 1)).join(''), caret);
      else if (!key.ctrl && !key.meta) insert(input);
      return;
    }
    if (input === '/') { form('help_search'); return; }
    if (input.toLowerCase() === 'n') { openUnread(); return; }
    if (input.toLowerCase() === 'h') { openHelpList(); return; }
    if (input === 'a') { openAccountMenu(); return; }
    if (input === 'l' && screen.type === 'world') { toggleMap(); return; }
    if (key.pageDown) { scroll(value => value + 4); return; }
    if (key.pageUp) { scroll(value => Math.max(0, value - 4)); return; }
    if (enter) { entries[activeIndex]?.open(); return; }
    if (!entries.length) return;
    if (screen.type === 'world' && effectiveMap) {
      if (key.downArrow || key.upArrow) select((selected + 3) % 6);
      else if (key.leftArrow || key.rightArrow) select((selected + (key.leftArrow ? 5 : 1)) % 6);
    } else if (key.upArrow || key.downArrow || key.tab) moveMenu(key.upArrow ? -1 : 1);
  });

  // Explicit confirmation fields begin unselected even when there is only one option.
  function visibleForm(form: Form): ReactNode {
    const sliceStart = Math.max(0, selected - Math.max(2, height - 8));
    const shown = fields.slice(sliceStart, sliceStart + Math.max(3, height - 6));
    const note = form.action === 'help_publish' ? '주제와 설명이 도움 목록과 개인 공간에 공개돼요.'
      : form.action === 'help_close' ? '요청과 답변, 도움 채팅을 모두 삭제해요. 해결 사례를 남기려면 해결 방법 기록을 이용하세요.'
      : form.action === 'help_resolve' ? '질문·로그·답변과 작성한 해결 방법이 공개돼요. 도움 채팅은 종료돼요.'
      : form.action === 'help_remove_log' ? '첨부 로그와 실행 명령·환경을 공개 화면과 검색에서 제거해요.'
      : form.action === 'withdraw' ? '계정과 개인 공간·집중 기록이 삭제되고 남는 작성물은 익명 처리돼요.'
      : form.action === 'recruit_add' || form.action === 'recruit_edit' ? '모집글에는 지원·연락 방법까지 공개됩니다.'
        : form.action === 'integration_create' ? '24시간 유효합니다. MCP 쓰기에는 단일 작업과 정확한 대상 ID가 필요해요.' : '';
    return <Box flexDirection="column" paddingX={1}>
      {note && <Text color={palette.amber} wrap="truncate-end">{note}</Text>}
      {shown.map((field, index) => {
        const active = index + sliceStart === selected;
        const raw = form.values[field.key] ?? '';
        const value = field.secret ? '•'.repeat(graphemes(raw).length) : raw.replaceAll('\n', ' ↵ ');
        const symbol = active ? '▸ ' : '  ';
        const option = raw || (field.key === 'confirm' || field.optional ? '선택 안 함' : field.options?.[0]);
        return <PointerBox key={field.key} flexDirection="row" gap={1} width={width - 6} height={1}
          enabled={!busy} onClick={() => selectField(index + sliceStart)} aria-role="button">
          <Box width={Math.min(27, Math.floor(width / 2))}><Text color={active ? palette.mint : palette.muted} wrap="truncate-end">{symbol}{field.label}</Text></Box>
          <Text color={active ? palette.text : palette.muted} wrap="truncate-end">
            {field.options ? (active ? '‹ ' + text(option) + ' ›' : text(option)) : active
              ? <>{clip(field.secret ? value : value.slice(Math.max(0, caret - 28)), width - 31)}<Text inverse> </Text></>
              : clip(value || '—', width - 32)}
          </Text>
        </PointerBox>;
      })}
      {activeField?.key === 'asciiArt' && <Text color={palette.violet}>Ctrl+P 프리셋   최대 40열 × 12줄</Text>}
      {activeField?.multiline && <Text color={palette.quiet}>Enter 줄바꿈 · 여러 줄 붙여넣기 가능</Text>}
    </Box>;
  }

  if (tooSmall) return <Box width={Math.max(1, size.columns - 1)} flexDirection="column">
    <Text color={palette.mint} wrap="truncate-end">◆ TERMINAL WORLD</Text>
    {size.rows > 1 && <Text color={palette.amber} wrap="truncate-end">창을 늘려 주세요 · 48×16 이상</Text>}
    {size.rows > 2 && <Text color={palette.muted} wrap="truncate-end">{size.columns}×{size.rows} · Ctrl+C 종료</Text>}
  </Box>;

  let heading = 'World map';
  let subtitle = '방향키로 공간을 선택하세요.';
  let lead: ReactNode;
  let menuRows = height - 5;
  if (screen.type === 'world') {
    if (effectiveMap) {
      const wide = width >= 106;
      lead = <Box flexDirection="row" gap={1}>
        <WorldMap selected={selected} width={width - (wide ? 29 : 4)} compact={height < 21}
          activity={activity} enabled={!busy} onOpen={index => worldEntries[index]?.open()} />
        {wide && <Box flexDirection="column" marginTop={2} borderStyle="round" borderColor={palette.line} paddingX={1} width={25} flexShrink={0}>
          <Text bold color={palette.mint}>지금 접속</Text>
          <Text color={palette.text}>회원 {items(lobby.members).length}  ·  게스트 {text(lobby.guests || '0')}</Text>
          <Text color={palette.quiet}>─────────────────────</Text>
          <Text bold color={palette.violet}>{selected === 5 ? 'Personal Spaces' : Object.values(rooms)[selected].name}</Text>
          <Text color={palette.muted}>{selected === 5 ? '회원 공간 탐색' : Object.values(rooms)[selected].hint}</Text>
          <Text color={palette.quiet}>Enter · 열기</Text>
          <Text color={palette.mint}>H  도움 요청 {activity?.openHelp ?? 0}건</Text>
        </Box>}
      </Box>;
    }
    subtitle = effectiveMap ? '커뮤니티의 공용 공간과 개인 터미널' : '공용 공간과 개인 터미널';
  } else if (screen.type === 'account') {
    heading = 'Account';
    subtitle = identity ? text(me.nickname) + ' · 개인 공간 및 계정' : '게스트 · 로그인하거나 새 계정을 만드세요.';
  } else if (screen.type === 'room') {
    heading = rooms[screen.id].name;
    subtitle = rooms[screen.id].hint;
    if (screen.id === 'lobby') lead = <Box flexDirection="column" paddingX={1}>
      <Text color={palette.mint}>● 온라인 {items(lobby.members).length}명  <Text color={palette.muted}>게스트 {text(lobby.guests)}명</Text></Text>
      {items(lobby.notices).slice(0, 2).map(notice => <Text key={text(notice.id)} color={palette.amber} wrap="truncate-end">◇ {text(notice.title)}</Text>)}
    </Box>;
    if (screen.id === 'focus') lead = <Box paddingX={1} gap={3}>
      <Text color={palette.violet} bold>◷ {shortTime(item(focus.active).seconds)}</Text>
      <Text color={palette.muted}>오늘 {shortTime(focus.today)}  ·  한국 시간</Text>
    </Box>;
    if (screen.id === 'living') lead = <Box paddingX={1}><Text color={palette.amber}>☾  이 세션은 자리 비움 상태예요.</Text></Box>;
    if (screen.id === 'roof') lead = <Box flexDirection="column" paddingX={1}>
      {!identity && <Text color={palette.muted}>회원에게만 채팅이 표시돼요.</Text>}
      {identity && !items(chat.items).length && <Text color={palette.muted}>아직 메시지가 없어요. 먼저 인사해 보세요.</Text>}
      {items(chat.items).slice(-Math.max(2, height - 10)).map(message => <Text key={text(message.id)} wrap="truncate-end" color={palette.text}>
        <Text color={palette.quiet}>{stamp(message.createdAt)}  </Text><Text color={palette.blue} bold>{text(message.authorName)}</Text>  {text(message.body)}
      </Text>)}
    </Box>;
    menuRows = screen.id === 'roof' ? 3 : height - 8;
  } else if (screen.type === 'form') {
    heading = actions[screen.action].label;
    subtitle = 'Tab 항목 이동 · ←→ 선택 · Ctrl+S 제출';
    lead = visibleForm(screen);
  } else if (screen.type === 'preview') {
    if (screen.form.action === 'help_publish') {
      heading = '에러 로그 공개 미리보기';
      subtitle = 'Enter 공개 · Esc 편집 · PgUp/PgDn 스크롤';
      const summary = [screen.data.command ? '실행 명령 · ' + text(screen.data.command) : '',
        screen.data.environment ? '실행 환경 · ' + text(screen.data.environment) : '', text(screen.data.log)].filter(Boolean);
      const lines = wrapLines(summary.flatMap(section => section.split('\n')), width - 8);
      const limit = height - 6;
      const offset = Math.min(detailScroll, Math.max(0, lines.length - limit));
      lead = <Box paddingX={1} flexDirection="column">
        <Text color={palette.amber}>토큰, 비밀번호, 내부 경로가 남았는지 확인하세요.</Text>
        {lines.slice(offset, offset + limit).map((line, index) => <Text color={palette.text} key={index}>{line || ' '}</Text>)}
        <Text color={palette.muted}>{offset + 1}–{Math.min(offset + limit, lines.length)}/{lines.length}줄</Text>
      </Box>;
    } else {
      heading = 'Personal Space';
      subtitle = '저장 전 미리보기 · Enter 저장 · Esc 계속 편집';
      const lines = wrapLines([text(screen.data.introduction), text(screen.data.projectUrl)].filter(Boolean), width - 6);
      lead = <Box flexDirection="column"><ProfileCard data={screen.data} width={width - 4} rows={height - 4} />
        {lines.length > 0 && size.rows > 26 && <Text color={palette.muted}>{lines[0]}</Text>}</Box>;
    }
  } else if (screen.type === 'secret') {
    heading = screen.title;
    subtitle = '안전한 곳에 보관한 뒤 Enter를 누르세요. 이 화면에서 한 번만 표시됩니다.';
    lead = <Box borderStyle="round" borderColor={palette.amber} paddingX={1}><Text bold color={palette.amber}>{screen.value}</Text></Box>;
  } else if (screen.type === 'view') {
    const { action, data, args } = screen;
    heading = args._local === true ? clip(itemHeading(data) || actions[action].label, width - 12) : actions[action].label;
    subtitle = data.stale ? '마지막 확인 자료 · 최신 상태 미확인' : data.partial ? 'GitHub가 일부 결과만 제공했어요.' : '';
    if (action === 'profile' && args._local !== true) {
      const help = item(data.help);
      const title = '도움 요청 · ' + text(help.topic);
      lead = <Box flexDirection="column">
        {help.id ? <Box paddingX={1} flexDirection="column">
          <Text color={palette.amber} bold>{clip(title, width - 8)}</Text>
          {help.description ? <Text color={palette.muted}>{clip(text(help.description).replaceAll('\n', ' '), width - 8)}</Text> : null}
        </Box> : null}
        <ProfileCard data={data} width={width - 4} rows={Math.floor(height / 2) - (help.id ? 2 : 0)} />
      </Box>;
      menuRows = Math.max(2, height - (help.id ? 13 : 12));
    } else if (action === 'help_thread' && args._local !== true) {
      subtitle = data.closed ? '이 질문이 삭제됐어요.' : (data.status === 'resolved' ? '해결 완료' : '열린 질문') + ' · ' + text(data.nickname);
      const details = [text(data.topic), text(data.description), data.cause ? '원인\n' + text(data.cause) : '',
        data.solution ? '해결 방법\n' + text(data.solution) : '', data.command ? '실행 명령\n' + text(data.command) : '',
        data.environment ? '실행 환경\n' + text(data.environment) : '', data.log ? '에러 로그\n' + text(data.log) : ''].filter(Boolean);
      const lines = wrapLines(details.flatMap(section => section.split('\n')), width - 8);
      const limit = Math.min(9, Math.floor(height / 2));
      const offset = Math.min(detailScroll, Math.max(0, lines.length - limit));
      lead = <Box paddingX={1} flexDirection="column">
        {lines.slice(offset, offset + limit).map((line, index) => <Text color={offset + index === 0 ? palette.mint : palette.text} key={index}>{line || ' '}</Text>)}
        {lines.length > limit ? <Text color={palette.muted}>PgUp/PgDn 스크롤 · {offset + 1}–{Math.min(offset + limit, lines.length)}/{lines.length}</Text> : null}
      </Box>;
      menuRows = Math.max(3, height - Math.min(lines.length + 1, limit + 1) - 4);
    } else if (action === 'help_search') {
      subtitle = (text(args.query) || '전체 검색어') + ' · ' + (args.status === 'resolved' ? '해결 사례' : args.status === 'open' ? '열린 질문' : '전체 질문');
    } else if (action === 'help_unread') {
      subtitle = '새 답변 ' + text(data.count || '0') + '개 · 질문을 열면 읽음으로 바뀌어요.';
    } else if (action === 'help_chat' && args._local !== true) {
      const request = item(data.request);
      subtitle = data.closed ? '이 도움 요청이 종료됐어요.' : text(data.nickname) + ' · 로그인 회원에게 공개';
      if (!data.closed) {
        const messages = items(data.items).slice(-Math.max(2, height - 9));
        lead = <Box flexDirection="column" paddingX={1}>
          <Text color={palette.amber} bold>{clip(text(request.topic), width - 8)}</Text>
          {messages.length === 0 && <Text color={palette.muted}>아직 메시지가 없어요. 해결 방향을 함께 이야기해 보세요.</Text>}
          {messages.map(row => <Text key={text(row.id)} wrap="truncate-end" color={palette.text}>
            <Text color={palette.quiet}>{stamp(row.createdAt)}  </Text><Text color={palette.blue} bold>{text(row.authorName)}</Text>  {text(row.body)}
          </Text>)}
        </Box>;
        menuRows = Math.max(2, height - messages.length - 5);
      }
    } else if (action === 'help_list') {
      subtitle = '주제를 선택해 요청자의 개인 공간으로 이동';
      if (!items(data.items).length) lead = <Text color={palette.muted}>열린 도움 요청이 없어요.</Text>;
    } else if (action === 'post' || action === 'issue' || args._local === true) {
      const details = item(data.recruitment);
      const explanation = item(data.explanation);
      const content = [
        data.title && args._local !== true ? text(data.title) : '',
        [text(data.authorName), stamp(data.createdAt), text(data.status)].filter(Boolean).join(' · '),
        text(data.body), text(data.url), data.checkedAt ? '확인: ' + stamp(data.checkedAt) : '',
        ...Object.entries(details).filter(([key]) => key !== 'closed').map(([key, value]) => {
          const labels: Record<string, string> = { type: '유형', progress: '진행 상태', role: '역할', skills: '필요 기술', period: '기간', weeklyHours: '주당 투입', format: '방식', region: '지역', contact: '지원/연락', deadline: '마감' };
          return value ? (labels[key] ?? key) + '  ' + (key === 'deadline' ? stamp(value) : text(value)) : '';
        }),
        text(explanation.mode), text(explanation.summary), text(explanation.background), text(explanation.reason),
        text(data.reason), text(data.decision), text(data.outcome),
        data.at ? stamp(data.at) : '', data.start ? stamp(data.start) + ' → ' + (stamp(data.end) || '진행 중') + '  ' + shortTime(data.seconds) : '',
      ].filter(Boolean);
      const wrapped = wrapLines(content, width - 8);
      const limit = entries.length ? Math.min(8, Math.floor(height / 2)) : height - 4;
      const offset = Math.min(detailScroll, Math.max(0, wrapped.length - limit));
      lead = <Box flexDirection="column" paddingX={1}>
        {wrapped.slice(offset, offset + limit).map((line, index) => <Text key={index} color={index === 0 && !offset ? palette.mint : palette.text}>{line}</Text>)}
        {wrapped.length > limit && <Text color={palette.quiet}>PgUp/PgDn 스크롤 · {offset + 1}–{Math.min(offset + limit, wrapped.length)}/{wrapped.length}</Text>}
      </Box>;
      menuRows = Math.max(2, height - Math.min(limit + 1, wrapped.length + 1) - 4);
    } else if (action === 'ranking') subtitle = text(data.date) + ' · 한국 시간';
    else if (action === 'focus') subtitle = '오늘 ' + shortTime(data.today) + '  ·  날짜별 누적과 최근 구간';
    else if (action === 'lobby') subtitle = '온라인 회원 ' + items(data.members).length + '명 · 게스트 ' + text(data.guests) + '명';
  }
  const roomId = screen.type === 'room' ? screen.id : text(lobby.room) || 'lobby';
  const accent = accents[roomId] ?? palette.violet;
  const finish = (preview: Preview) => { void running(() => submit(preview.form, preview.input, true)); };
  const controls: Control[] = screen.type === 'form' ? [
    { label: 'Ctrl+S 제출', activate: () => { void running(() => submit(screen, formInput(screen))); } },
    { label: 'Esc 뒤로', activate: () => leaveScreen() }, { label: 'Tab 이동  ·  ←→ 선택' },
  ] : screen.type === 'secret' ? [
    { label: 'Enter 보관 확인', activate: () => open(screen.back) }, { label: 'Ctrl+C 종료', activate: () => exit() },
  ] : screen.type === 'preview' ? [
    { label: screen.form.action === 'help_publish' ? 'Enter 공개' : 'Enter 저장', activate: () => finish(screen) },
    { label: 'Esc 편집', activate: () => open(screen.form) },
    ...(screen.form.action === 'help_publish' ? [{ label: 'PgUp/PgDn 스크롤' }] : []),
  ] : screen.type === 'world' ? [
    { label: 'A 계정', activate: openAccountMenu }, { label: 'H 도움', activate: openHelpList },
    { label: '/ 검색', activate: () => form('help_search') }, { label: 'N 답변', activate: openUnread },
    ...(mapFits ? [{ label: 'L 지도/목록', activate: toggleMap }] : []),
    { label: 'Ctrl+C 종료', activate: () => exit() }, { label: '↑↓←→ 이동  Enter 입장' },
  ] : [
    { label: 'Esc 뒤로', activate: () => leaveScreen() }, { label: 'M 월드', activate: () => leaveScreen(true) },
    { label: 'A 계정', activate: openAccountMenu }, { label: '/ 검색', activate: () => form('help_search') },
    { label: 'Ctrl+C 종료', activate: () => exit() }, { label: '↑↓ 이동  Enter 열기' },
  ];
  const scrollDetails = (direction: -1 | 1) => scroll(value => Math.max(0, value + direction * 4));
  const showMenu = !['form', 'secret', 'preview'].includes(screen.type) && !(screen.type === 'world' && effectiveMap);
  return <Box flexDirection="column" width={width} marginLeft={1}>
    <Box justifyContent="space-between" height={1}>
      <Text bold color={palette.mint}>{'◆  TERMINAL WORLD'}</Text>
      <Text color={palette.muted} wrap="truncate-end">
        <Text color={palette.mint}>●</Text> {identity ? text(me.nickname) : 'GUEST'}  ·  {items(lobby.members).length + Number(lobby.guests || 0)} 온라인
        {identity && me.helpUnread ? <Text color={palette.amber}>{'  ·  N 새 답변 ' + text(me.helpUnread) + '개'}</Text> : null}
      </Text>
    </Box>
    <Box borderStyle="round" borderColor={accent} height={screen.type === 'world' ? Math.min(height, effectiveMap ? 21 : 12) : height} flexDirection="column" overflow="hidden" paddingX={1}>
      <Box gap={2} height={1} flexShrink={0}><Text color={accent} bold wrap="truncate-end">{heading}</Text>{subtitle && <Text color={palette.muted} wrap="truncate-end">{subtitle}</Text>}</Box>
      {lead && (screen.type === 'view' || screen.type === 'preview'
        ? <PointerBox enabled={!busy} onWheel={scrollDetails}>{lead}</PointerBox> : lead)}
      {showMenu && (entries.length || !lead) ? <Menu entries={entries} cursor={activeIndex} height={Math.max(1, menuRows)}
        width={width - 4} enabled={!busy} onMove={moveMenu} /> : null}
    </Box>
    <Text color={problem ? palette.red : palette.mint} wrap="truncate-end">{busy ? '처리 중…' : message || ' '}</Text>
    <Controls items={controls} width={width} enabled={!busy} />
  </Box>;
}
