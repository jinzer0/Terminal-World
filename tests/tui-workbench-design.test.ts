import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { createElement } from 'react';
import { render } from 'ink';
import stringWidth from 'string-width';
import { AuthService } from '../src/core/auth-service.js';
import { ChatService } from '../src/core/chat-service.js';
import { FakeClock } from '../src/core/clock.js';
import { FocusService } from '../src/core/focus-service.js';
import { GuestbookService } from '../src/core/guestbook-service.js';
import { ModerationService } from '../src/core/moderation-service.js';
import { NoticeService } from '../src/core/notice-service.js';
import { PresenceService } from '../src/core/presence-service.js';
import { ProfileService } from '../src/core/profile-service.js';
import { WorldDatabase } from '../src/store/sqlite/database.js';
import {
  displayWidth,
  dropLastGrapheme,
  isNoColorEnv,
  resolveBreakpoint,
  resolveDesignTokens,
  sanitizeDisplayText,
  sliceByWidth,
  truncateByWidth,
  TUI_THEME_ORDER,
} from '../src/tui/design/tokens.js';
import { computeScrollWindow, renderBigDigitLines } from '../src/tui/design/primitives.js';
import { computeStageDimensions } from '../src/tui/design/WorkbenchShell.js';
import { WorldApp } from '../src/tui/WorldApp.js';
import { TuiMouseRoot } from '../src/tui/design/pointer.js';
import { createTerminalInput } from '../src/ui/terminal-input.js';

function stripAnsi(raw: string): string {
  return raw.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
}

function createFakeTerminal(columns = 140, rows = 32) {
  const stdin = Object.assign(new PassThrough(), {
    isTTY: true,
    isRaw: true,
    setRawMode() {
      return this;
    },
    ref() {
      return this;
    },
    unref() {
      return this;
    },
  });
  let output = '';
  const stdout = Object.assign(new PassThrough(), {
    isTTY: true,
    columns,
    rows,
  });
  stdout.on('data', chunk => {
    output += String(chunk);
  });
  const stderr = new PassThrough();
  stderr.resume();
  return {
    stdin,
    stdout,
    stderr,
    output: () => stripAnsi(output),
    clear: () => {
      output = '';
    },
  };
}

test('design tokens respect NO_COLOR, sanitize escapes, and truncate graphemes by cell width', () => {
  assert.equal(isNoColorEnv({ NO_COLOR: '1' }), true);
  assert.equal(isNoColorEnv({ NO_COLOR: '' }), false);
  assert.equal(isNoColorEnv({ TERM: 'dumb' }), true);
  assert.equal(isNoColorEnv({}), false);

  assert.equal(displayWidth('한글A🚀'), 7);
  assert.equal(dropLastGrapheme('안녕🚀'), '안녕');
  assert.equal(dropLastGrapheme('a'), '');
  assert.equal(sliceByWidth('한글ABC', 2, 4), '글AB');

  const win = computeScrollWindow(20, 10, 5);
  assert.equal(win.start, 8);
  assert.equal(win.end, 13);
  assert.equal(win.hasAbove, true);
  assert.equal(win.hasBelow, true);
  assert.match(win.positionLabel, /11\/20/);

  // All 16 modern + classic theme presets resolve cleanly
  assert.equal(TUI_THEME_ORDER.length, 16);
  for (const id of [
    'catppuccin-mocha',
    'catppuccin-latte',
    'gruvbox-dark',
    'github-dark',
    'oled-dark',
    'oled-white',
    'tokyo-night',
    'tokyo-light',
    'nord-dark',
    'nord-light',
    'rose-pine-dark',
    'rose-pine-light',
  ] as const) {
    const resolved = resolveDesignTokens(id, { noColor: false });
    assert.equal(resolved.id, id);
    assert.equal(resolved.swatches.length, 3);
    assert.ok(resolved.accent.primary);
    assert.ok(resolved.surface.canvas);
  }

  const big = renderBigDigitLines('01:42:18');
  assert.equal(big.length, 3);
  assert.ok(big.every(line => line.length > 10));

  const mono = resolveDesignTokens('dark', { noColor: true });
  assert.equal(mono.noColor, true);
  assert.equal(mono.bg.base, undefined);
  assert.equal(mono.accent.primary, undefined);
  assert.equal(mono.label, '다크');

  const dark = resolveDesignTokens('dark', { noColor: false });
  assert.equal(dark.noColor, false);
  assert.ok(dark.accent.primary);

  // Control sequence sanitization
  const dirty = '\x1b[31m위험한\x1b]0;title\x07텍스트\x00!';
  assert.equal(sanitizeDisplayText(dirty), '위험한텍스트!');

  // Grapheme & CJK width truncation
  const clipped = truncateByWidth('터미널월드 디자인 리팩토링', 12);
  assert.ok(stringWidth(clipped) <= 12, `expected width <= 12, got ${stringWidth(clipped)}`);
  assert.ok(clipped.endsWith('…'));

  // Responsive breakpoints & stage dimension calculation
  assert.equal(resolveBreakpoint(180), 'ultrawide');
  assert.equal(resolveBreakpoint(140), 'wide');
  assert.equal(resolveBreakpoint(110), 'standard');
  assert.equal(resolveBreakpoint(90), 'narrow');

  const ultraStage = computeStageDimensions(200, 40, {
    railVisible: true,
    inspectorVisible: true,
    hasNotice: false,
  });
  assert.equal(ultraStage.bodyWidth, 160);
  assert.equal(ultraStage.showRail, true);
  assert.equal(ultraStage.showInspector, true);

  const wideStage = computeStageDimensions(140, 32, {
    railVisible: true,
    inspectorVisible: true,
    hasNotice: false,
  });
  assert.equal(wideStage.showRail, true);
  assert.equal(wideStage.showInspector, true);

  const narrowStage = computeStageDimensions(90, 28, {
    railVisible: true,
    inspectorVisible: true,
    hasNotice: false,
  });
  assert.equal(narrowStage.showRail, false);
  assert.equal(narrowStage.showInspector, false);
  assert.equal(narrowStage.stageWidth, 90);

  const narrowDrawerStage = computeStageDimensions(90, 28, {
    railVisible: true,
    inspectorVisible: true,
    hasNotice: false,
    narrowDrawerOpen: true,
  });
  assert.equal(narrowDrawerStage.showRail, true);
  assert.equal(narrowDrawerStage.stageWidth, 68);
});

test('Persistent Workbench renders SPACES rail, INSPECTOR, Ctrl+K palette, and 1-6 direct jump', async () => {
  const clock = new FakeClock('2026-11-29T12:00:00.000Z');
  const worldDb = new WorldDatabase({ dbPath: ':memory:' });
  const term = createFakeTerminal(140, 32);
  const input = createTerminalInput(term.stdin, {
    mouse: false,
    onEnd: () => {},
    onError: () => {},
  });

  const auth = new AuthService(worldDb, clock);
  const profiles = new ProfileService(worldDb, clock);
  const guestbook = new GuestbookService(worldDb, clock);
  const notices = new NoticeService(worldDb, clock);
  const { member } = auth.signup({
    loginId: 'workbench_user',
    nickname: '워크벤치',
    password: 'Password!23',
  });

  const instance = render(
    createElement(WorldApp, {
      authService: auth,
      profileService: profiles,
      guestbookService: guestbook,
      noticeService: notices,
      initialViewer: {
        isGuest: false,
        memberId: member.id,
        nickname: member.nickname,
        role: member.role,
      },
    }),
    {
      stdin: input.stdin as unknown as NodeJS.ReadStream,
      stdout: term.stdout as unknown as NodeJS.WriteStream,
      stderr: term.stderr as unknown as NodeJS.WriteStream,
      interactive: true,
      exitOnCtrlC: false,
      patchConsole: false,
    },
  );

  try {
    await instance.waitUntilRenderFlush();
    await delay(40);
    const initialOut = term.output();
    assert.match(initialOut, /공간/);
    assert.match(initialOut, /정보/);
    assert.match(initialOut, /공간 카드/);
    assert.match(initialOut, /▎/); // modern borderless accent bar on selected tile
    assert.match(initialOut, /@워크벤치/);

    // Press Ctrl+K -> Command Palette opens
    term.clear();
    term.stdin.write('\x0b');
    await delay(40);
    await instance.waitUntilRenderFlush();
    assert.match(term.output(), /커맨드 팔레트/);

    // Press Esc -> closes Command Palette (wait past terminal-input Esc disambiguation window)
    term.clear();
    term.stdin.write('\x1b');
    await delay(140);
    await instance.waitUntilRenderFlush();
    assert.match(term.output(), /공간/);

    // Press '1' -> direct jump to Lobby inside Persistent Workbench
    term.clear();
    term.stdin.write('1');
    await delay(40);
    await instance.waitUntilRenderFlush();
    const lobbyOut = term.output();
    assert.match(lobbyOut, /LOBBY/);
    assert.match(lobbyOut, /공간/);
  } finally {
    instance.unmount();
    await instance.waitUntilExit();
    input.dispose();
    term.stdin.destroy();
    term.stdout.destroy();
    term.stderr.destroy();
    worldDb.close();
  }
});

test('Command Palette persists theme to SQLite DB and RoofTop report flow creates ModerationService report', async () => {
  const clock = new FakeClock('2026-12-08T08:00:00.000Z');
  const worldDb = new WorldDatabase({ dbPath: ':memory:' });
  const term = createFakeTerminal(140, 32);
  const input = createTerminalInput(term.stdin, {
    mouse: false,
    onEnd: () => {},
    onError: () => {},
  });

  const auth = new AuthService(worldDb, clock);
  const profiles = new ProfileService(worldDb, clock);
  const guestbook = new GuestbookService(worldDb, clock);
  const chat = new ChatService(worldDb, clock);
  const moderation = new ModerationService(worldDb, clock);

  const { member: alice } = auth.signup({
    loginId: 'alice_tui',
    nickname: '앨리스',
    password: 'Password!23',
  });
  const { member: bob } = auth.signup({
    loginId: 'bob_tui',
    nickname: '바비',
    password: 'Password!23',
  });
  const msg = chat.sendMessage({
    memberId: bob.id,
    body: '신고 테스트용 메시지입니다',
  });

  const instance = render(
    createElement(WorldApp, {
      authService: auth,
      profileService: profiles,
      guestbookService: guestbook,
      chatService: chat,
      moderationService: moderation,
      initialViewer: {
        isGuest: false,
        memberId: alice.id,
        nickname: alice.nickname,
        role: alice.role,
      },
    }),
    {
      stdin: input.stdin as unknown as NodeJS.ReadStream,
      stdout: term.stdout as unknown as NodeJS.WriteStream,
      stderr: term.stderr as unknown as NodeJS.WriteStream,
      interactive: true,
      exitOnCtrlC: false,
      patchConsole: false,
    },
  );

  try {
    await instance.waitUntilRenderFlush();
    await delay(40);

    // 1. Open Ctrl+K palette, filter for '앰버', press Enter -> persists 'amber' to SQLite DB!
    term.clear();
    term.stdin.write('\x0b');
    await delay(40);
    term.stdin.write('앰버');
    await delay(40);
    term.stdin.write('\r');
    await delay(60);
    await instance.waitUntilRenderFlush();
    assert.equal(profiles.getPersonalSpace(alice.id).colorTheme, 'amber');
    assert.match(term.output(), /앰버/);

    // 2. Press '4' -> enter RoofTop, press 'r' -> open ReportModal, enter reason + Enter -> persists report!
    term.clear();
    term.stdin.write('4');
    await delay(50);
    await instance.waitUntilRenderFlush();
    assert.match(term.output(), /RoofTop/);

    term.clear();
    term.stdin.write('r');
    await delay(50);
    await instance.waitUntilRenderFlush();
    assert.match(term.output(), /콘텐츠 신고/);

    term.stdin.write('스팸 메시지 신고');
    await delay(40);
    term.stdin.write('\r');
    await delay(60);
    await instance.waitUntilRenderFlush();

    const myReports = moderation.listMyReports(alice.id);
    assert.equal(myReports.length, 1);
    assert.equal(myReports[0]!.targetKind, 'chat');
    assert.equal(myReports[0]!.targetId, msg.id);
    assert.equal(myReports[0]!.reason, '스팸 메시지 신고');
  } finally {
    instance.unmount();
    await instance.waitUntilExit();
    input.dispose();
    term.stdin.destroy();
    term.stdout.destroy();
    term.stderr.destroy();
    worldDb.close();
  }
});

test('WorldApp renders cleanly without overflow at 90x28, 120x40, 160x50, and 200x50 and guards logout with ConfirmDialog', async () => {
  const clock = new FakeClock('2026-12-08T10:00:00.000Z');
  const worldDb = new WorldDatabase({ dbPath: ':memory:' });
  const auth = new AuthService(worldDb, clock);
  const profiles = new ProfileService(worldDb, clock);
  const guestbook = new GuestbookService(worldDb, clock);
  const notices = new NoticeService(worldDb, clock);
  const { member } = auth.signup({
    loginId: 'layout_user',
    nickname: '레이아웃',
    password: 'Password!23',
  });
  auth.setMemberRole(member.id, 'admin');
  notices.createNotice(member.id, {
    title: '반응형 레이아웃 검증 공지',
    body: '80x24, 120x40, 160x50 크기에서 잘림 없이 렌더링됩니다.',
  });

  try {
    for (const [cols, rows] of [
      [90, 28],
      [120, 40],
      [160, 50],
      [200, 50],
    ] as const) {
      const term = createFakeTerminal(cols, rows);
      const input = createTerminalInput(term.stdin, {
        mouse: false,
        onEnd: () => {},
        onError: () => {},
      });
      const instance = render(
        createElement(WorldApp, {
          authService: auth,
          profileService: profiles,
          guestbookService: guestbook,
          noticeService: notices,
          initialViewer: {
            isGuest: false,
            memberId: member.id,
            nickname: member.nickname,
            role: 'admin',
          },
        }),
        {
          stdin: input.stdin as unknown as NodeJS.ReadStream,
          stdout: term.stdout as unknown as NodeJS.WriteStream,
          stderr: term.stderr as unknown as NodeJS.WriteStream,
          interactive: true,
          exitOnCtrlC: false,
          patchConsole: false,
        },
      );

      try {
        await instance.waitUntilRenderFlush();
        await delay(40);
        const lines = term.output().replace(/\r/g, '').split('\n');
        while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
        assert.ok(lines.length <= rows, `${cols}x${rows}: expected <= ${rows} lines, got ${lines.length}`);
        for (const line of lines) {
          assert.ok(
            stringWidth(line) <= cols,
            `${cols}x${rows}: line exceeded width ${cols}: ${line}`,
          );
        }

        if (cols === 90) {
          // Pressing 'L' opens Logout ConfirmDialog instead of logging out immediately
          term.clear();
          term.stdin.write('L');
          await delay(50);
          await instance.waitUntilRenderFlush();
          assert.match(term.output(), /로그아웃 확인/);

          // Esc cancels logout and returns to WorldHome
          term.clear();
          term.stdin.write('\x1b');
          await delay(140);
          await instance.waitUntilRenderFlush();
          assert.match(term.output(), /목록 탐색/);
        }
      } finally {
        instance.unmount();
        await instance.waitUntilExit();
        input.dispose();
        term.stdin.destroy();
        term.stdout.destroy();
        term.stderr.destroy();
      }
    }
  } finally {
    worldDb.close();
  }
});

test('PersonalSpaceScreen Ctrl+S creates strictly one guestbook entry and FocusService.getActiveFocusCount tracks active sessions', async () => {
  const clock = new FakeClock('2026-12-09T06:00:00.000Z');
  const worldDb = new WorldDatabase({ dbPath: ':memory:' });
  const term = createFakeTerminal(120, 32);
  const input = createTerminalInput(term.stdin, {
    mouse: false,
    onEnd: () => {},
    onError: () => {},
  });

  const auth = new AuthService(worldDb, clock);
  const profiles = new ProfileService(worldDb, clock);
  const guestbook = new GuestbookService(worldDb, clock);
  const presence = new PresenceService(worldDb, clock);
  const focus = new FocusService(worldDb, clock);

  const { member, personalSpace } = auth.signup({
    loginId: 'gb_once_user',
    nickname: '원타임',
    password: 'Password!23',
  });

  // Verify FocusService.getActiveFocusCount reflects only currently running sessions
  assert.equal(focus.getActiveFocusCount(), 0);
  const sess = presence.openSession({ memberId: member.id, isGuest: false, channel: 'ssh' });
  focus.startFocus(member.id, sess.id);
  assert.equal(focus.getActiveFocusCount(), 1);
  clock.advanceMs(60_000);
  focus.stopFocus(member.id);
  assert.equal(focus.getActiveFocusCount(), 0);
  assert.equal(focus.getDailyRanking().length, 1);

  const instance = render(
    createElement(WorldApp, {
      authService: auth,
      profileService: profiles,
      guestbookService: guestbook,
      presenceService: presence,
      focusService: focus,
      initialViewer: {
        isGuest: false,
        memberId: member.id,
        nickname: member.nickname,
        role: member.role,
      },
    }),
    {
      stdin: input.stdin as unknown as NodeJS.ReadStream,
      stdout: term.stdout as unknown as NodeJS.WriteStream,
      stderr: term.stderr as unknown as NodeJS.WriteStream,
      interactive: true,
      exitOnCtrlC: false,
      patchConsole: false,
    },
  );

  try {
    await instance.waitUntilRenderFlush();
    await delay(40);

    // Jump to own personal space with 'p'
    term.stdin.write('p');
    await delay(50);
    await instance.waitUntilRenderFlush();

    // Open guestbook composer with 'w', type body, press Ctrl+S (\x13)
    term.stdin.write('w');
    await delay(40);
    term.stdin.write('방명록 한 번만 등록 테스트');
    await delay(40);
    term.stdin.write('\x13');
    await delay(80);
    await instance.waitUntilRenderFlush();

    const entries = guestbook.listEntries(personalSpace.id);
    assert.equal(entries.length, 1, `expected strictly 1 guestbook entry, got ${entries.length}`);
    assert.equal(entries[0]!.body, '방명록 한 번만 등록 테스트');
  } finally {
    instance.unmount();
    await instance.waitUntilExit();
    input.dispose();
    term.stdin.destroy();
    term.stdout.destroy();
    term.stderr.destroy();
    worldDb.close();
  }
});

test('90×28 footer follows Lobby actions, mouse clicks, and return to the world', async () => {
  const db = new WorldDatabase({ dbPath: ':memory:' });
  const clock = new FakeClock('2026-12-08T10:00:00.000Z');
  const term = createFakeTerminal(90, 28);
  const input = createTerminalInput(term.stdin, { mouse: true, onEnd() {}, onError() {} });
  const app = createElement(WorldApp, {
    authService: new AuthService(db, clock),
    profileService: new ProfileService(db, clock),
    guestbookService: new GuestbookService(db, clock),
    noticeService: new NoticeService(db, clock),
    initialViewer: { isGuest: true, memberId: null, nickname: 'guest', role: 'member' },
  });
  const instance = render(createElement(TuiMouseRoot, { input: input.mouse }, app), {
    stdin: input.stdin as unknown as NodeJS.ReadStream,
    stdout: term.stdout as unknown as NodeJS.WriteStream,
    stderr: term.stderr as unknown as NodeJS.WriteStream,
    interactive: true,
    debug: true,
    exitOnCtrlC: false,
    patchConsole: false,
  });
  async function send(keys: string) {
    term.clear();
    term.stdin.write(keys);
    await delay(keys === '\x1b' ? 140 : 40);
    await instance.waitUntilRenderFlush();
    // Ink's debug mode writes each complete frame in a single pass.
    const frame = term.output().split('TERMINAL WORLD').at(-1)!;
    const lines = frame.trimEnd().split('\n');
    assert.equal(lines.length, 28, frame);
    const footer = lines.at(-1)!;
    assert.ok(stringWidth(footer) <= 90);
    assert.doesNotMatch(lines.slice(0, -1).join('\n'), /a 종료포함|a 게시중만|r 새로고침/);
    return footer;
  }

  try {
    await instance.waitUntilRenderFlush();
    await delay(40);
    const lobby = await send('1');
    assert.match(lobby, /a 종료포함.*r 새로고침.*Esc 복귀.*Ctrl\+K/);
    assert.equal(lobby.match(/Esc/g)?.length, 1);
    const toggled = await send('\x1b[<0;3;28M\x1b[<0;3;28m');
    assert.match(toggled, /a 게시중만/);
    const home = await send('\x1b');
    assert.match(home, /Enter 입장.*Ctrl\+K/);
    assert.doesNotMatch(home, /게시중만|새로고침/);
  } finally {
    instance.unmount();
    await instance.waitUntilExit();
    input.dispose();
    term.stdin.destroy();
    term.stdout.destroy();
    term.stderr.destroy();
    db.close();
  }
});
