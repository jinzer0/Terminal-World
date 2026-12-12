import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { render } from 'ink';
import { AuthService } from '../src/core/auth-service.js';
import { ChatService } from '../src/core/chat-service.js';
import { FakeClock } from '../src/core/clock.js';
import { FocusService } from '../src/core/focus-service.js';
import { GuestbookService } from '../src/core/guestbook-service.js';
import { NoticeService } from '../src/core/notice-service.js';
import { ProfileService } from '../src/core/profile-service.js';
import { WorldDatabase } from '../src/store/sqlite/database.js';
import { WorldApp } from '../src/tui/WorldApp.js';

test('Subscreens share help and rail navigation while the chat composer keeps printable keys and Tab', async () => {
  const db = new WorldDatabase({ dbPath: ':memory:' });
  const clock = new FakeClock('2026-12-01T12:00:00.000Z');
  const auth = new AuthService(db, clock);
  const chat = new ChatService(db, clock);
  const { member } = auth.signup({ loginId: 'nav_user', nickname: '탐색자', password: 'Password!23' });
  const stdin = Object.assign(new PassThrough(), {
    isTTY: true, setRawMode() { return this; }, ref() {}, unref() {},
  });
  const stdout = Object.assign(new PassThrough(), { isTTY: true, columns: 140, rows: 36 });
  let output = '';
  stdout.on('data', chunk => { output += String(chunk); });
  const moves: string[] = [];
  const app = render(
    <WorldApp
      authService={auth}
      profileService={new ProfileService(db, clock)}
      guestbookService={new GuestbookService(db, clock)}
      noticeService={new NoticeService(db, clock)}
      focusService={new FocusService(db, clock)}
      chatService={chat}
      initialViewer={{ isGuest: false, memberId: member.id, nickname: member.nickname, role: member.role }}
      onEnterSpace={id => moves.push(id)}
    />,
    {
      stdin: stdin as unknown as NodeJS.ReadStream,
      stdout: stdout as unknown as NodeJS.WriteStream,
      patchConsole: false, interactive: true, debug: true,
    },
  );
  const press = async (key: string) => {
    output = '';
    stdin.write(key);
    await delay(key === '\x1b' ? 130 : 40);
    await app.waitUntilRenderFlush();
    return output.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
  };

  try {
    await app.waitUntilRenderFlush();
    assert.match(await press('1'), /LOBBY/);
    assert.match(await press('?'), /조작 도움말/);
    await press('\t');
    assert.match(await press('\x1b'), /LOBBY/);
    assert.doesNotMatch(await press('['), /RoofTop/);
    assert.match(await press('\t'), /공간 선택/);
    await press('j');
    await press('j');
    assert.match(await press('\r'), /FOCUS/);
    assert.deepEqual(moves, ['space:lobby', 'space:focus']);

    stdout.columns = 90;
    stdout.emit('resize');
    await delay(40);
    assert.match(await press('['), /공간 선택/);
    assert.match(await press('\x1b'), /FOCUS/);
    await press('\t');
    await press('j');
    assert.match(await press('\r'), /ROOFTOP/);
    await press('c');
    await press('[');
    assert.doesNotMatch(await press('?'), /조작 도움말/);
    await press('\r');
    assert.equal(chat.listRecentMessages({ limit: 1 })[0]?.body, '[?');
    assert.doesNotMatch(await press('\t'), /공간 선택/);
    assert.match(await press('\t'), /공간 선택/);
    assert.match(await press('\x1b'), /ROOFTOP/);
    assert.match(await press('?'), /조작 도움말/);
    assert.deepEqual(moves, ['space:lobby', 'space:focus', 'space:rooftop']);
    await press('\x1b');
    await press('\t');
    assert.match(await press('M'), /Enter 입장/);
    assert.equal(moves.at(-1), 'space:lobby');
  } finally {
    app.unmount();
    await app.waitUntilExit();
    stdin.destroy();
    stdout.destroy();
    db.close();
  }
});
