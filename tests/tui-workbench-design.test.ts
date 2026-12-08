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
import { GuestbookService } from '../src/core/guestbook-service.js';
import { ModerationService } from '../src/core/moderation-service.js';
import { NoticeService } from '../src/core/notice-service.js';
import { ProfileService } from '../src/core/profile-service.js';
import { WorldDatabase } from '../src/store/sqlite/database.js';
import {
  isNoColorEnv,
  resolveBreakpoint,
  resolveDesignTokens,
  sanitizeDisplayText,
  truncateByWidth,
} from '../src/tui/design/tokens.js';
import { computeStageDimensions } from '../src/tui/design/WorkbenchShell.js';
import { WorldApp } from '../src/tui/WorldApp.js';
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
  assert.equal(isNoColorEnv({}), false);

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
  assert.equal(resolveBreakpoint(140), 'wide');
  assert.equal(resolveBreakpoint(110), 'standard');
  assert.equal(resolveBreakpoint(80), 'narrow');

  const wideStage = computeStageDimensions(140, 32, {
    railVisible: true,
    inspectorVisible: true,
    hasNotice: false,
  });
  assert.equal(wideStage.showRail, true);
  assert.equal(wideStage.showInspector, true);

  const narrowStage = computeStageDimensions(80, 24, {
    railVisible: true,
    inspectorVisible: true,
    hasNotice: false,
  });
  assert.equal(narrowStage.showRail, false);
  assert.equal(narrowStage.showInspector, false);
  assert.equal(narrowStage.stageWidth, 80);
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
    assert.match(initialOut, /SPACES/);
    assert.match(initialOut, /INSPECTOR/);
    assert.match(initialOut, /공간 카드/);
    assert.match(initialOut, /╭/); // rounded card corners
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
    assert.match(term.output(), /SPACES/);

    // Press '1' -> direct jump to Lobby inside Persistent Workbench
    term.clear();
    term.stdin.write('1');
    await delay(40);
    await instance.waitUntilRenderFlush();
    const lobbyOut = term.output();
    assert.match(lobbyOut, /LOBBY/);
    assert.match(lobbyOut, /SPACES/);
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
