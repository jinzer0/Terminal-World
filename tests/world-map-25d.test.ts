import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { createElement } from 'react';
import { render } from 'ink';
import stringWidth from 'string-width';
import type { PublicPersonalSpaceItem } from '../src/core/profile-service.js';
import { WorldMapView } from '../src/tui/components/WorldMapView.js';
import { resolveDesignTokens } from '../src/tui/design/tokens.js';
import {
  buildWorldMap,
  getAdjacentSpace,
  getNearbySpacePrompt,
  isBlocked,
  renderWorldMap25D,
  type AvatarFacing,
  type WorldCellKind,
} from '../src/tui/world-map.js';

function stripAnsi(raw: string): string {
  return raw.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
}

function createFakeTerminal(columns = 120, rows = 30) {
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
  let rawOutput = '';
  const stdout = Object.assign(new PassThrough(), {
    isTTY: true,
    columns,
    rows,
  });
  stdout.on('data', chunk => {
    rawOutput += String(chunk);
  });
  const stderr = new PassThrough();
  stderr.resume();
  return {
    stdin,
    stdout,
    stderr,
    raw: () => rawOutput,
    output: () => stripAnsi(rawOutput),
    clear: () => {
      rawOutput = '';
    },
  };
}

function makePersonalSpace(slot: number, nickname: string): PublicPersonalSpaceItem {
  return {
    spaceId: `space:member:m_${slot}`,
    memberId: `m_${slot}`,
    nickname,
    introduction: `${nickname} 소개`,
    technologyStack: ['TypeScript'],
    currentStatus: '코딩 중',
    projectUrl: '',
    asciiArt: '',
    colorTheme: 'dark',
    gridSlot: slot,
    updatedAt: '2026-11-28T03:00:00.000Z',
  };
}

test('renderWorldMap25D renders 2.5D volumetric buildings, props, active portals, and exact viewport widths', () => {
  const map = buildWorldMap([makePersonalSpace(0, 'mina')]);
  const cafe = map.spaces.find(s => s.id === 'space:cafe')!;
  const personal = map.spaces.find(s => s.kind === 'personal')!;

  const result = renderWorldMap25D(map, {
    playerX: cafe.doorX,
    playerY: cafe.doorY,
    playerNickname: '탐험가',
    playerFacing: 'up',
    camera: { x: 0, y: 0, width: 120, height: 18 },
    counts: { bySpaceId: { 'space:cafe': 3, 'space:lobby': '온라인 5' } },
    adjacentSpaceId: 'space:cafe',
  });

  assert.equal(result.width, 120);
  assert.equal(result.height, 18);
  assert.equal(result.lines.length, 18);
  assert.equal(result.styledRows.length, 18);

  // Every rendered row matches exact display width and styledRows concatenates cleanly to lines
  for (let r = 0; r < result.height; r += 1) {
    assert.equal(stringWidth(result.lines[r]!), 120, `row ${r} display width mismatch`);
    const joinedSpans = result.styledRows[r]!.map(s => s.text).join('');
    assert.equal(joinedSpans, result.lines[r], `row ${r} spans != line`);
  }

  const allKinds = new Set<WorldCellKind>(result.styledRows.flat().map(s => s.kind));
  for (const expectedKind of [
    'roof',
    'facade',
    'sidewall',
    'shadow',
    'door',
    'doorActive',
    'plaza',
    'foliage',
    'lamp',
    'divider',
    'label',
    'ground',
    'player',
  ] as WorldCellKind[]) {
    assert.ok(allKinds.has(expectedKind), `expected WorldCellKind '${expectedKind}' in rendered world`);
  }

  const joined = result.lines.join('\n');
  // 2.5D volumetric glyphs: beveled roofs, 3D sidewalls, ground shadows, active portal, props
  assert.match(joined, /╱▀▀▀▀▀▀▀▀▀▀▀▀▀▀╲/);
  assert.match(joined, /╱──────────────╲/);
  assert.ok(joined.includes('▓') && joined.includes('▒'), 'expected 3D sidewall shading');
  assert.ok(joined.includes('░'), 'expected ground drop shadow');
  assert.ok(joined.includes('◈[문]◈') || joined.includes('◈['), 'expected glowing active portal');
  assert.ok(joined.includes('[문]'), 'expected regular entrance portals');
  assert.ok(joined.includes('♣') || joined.includes('♠'), 'expected non-blocking foliage props');
  assert.ok(joined.includes('✦'), 'expected street lamp props');
  assert.match(joined, /● 3명/);
  assert.match(joined, /온라인 5/);
  assert.ok(joined.includes(`@${personal.nickname}`), 'expected personal building label');

  // Verify props in open margins are non-blocking
  assert.equal(isBlocked(map, 20, 2), false);
  assert.equal(isBlocked(map, 20, 6), false);
});

test('renderWorldMap25D performs Y-depth occlusion behind roofs while keeping player recognizable', () => {
  const map = buildWorldMap([]);
  const lobby = map.spaces.find(s => s.id === 'space:lobby')!;
  const focus = map.spaces.find(s => s.id === 'space:focus')!;

  // Remote avatar behind FOCUS roof (y = focus.y - 1 = 0) should be occluded by FOCUS roof
  // Remote avatar in front of FOCUS door (y = focus.doorY = 5) should render in front
  // Player behind LOBBY roof (y = lobby.y - 1 = 0) should keep ★ silhouette recognizable while @nick is occluded
  const behindRendered = renderWorldMap25D(map, {
    playerX: lobby.x + 4,
    playerY: lobby.y - 1,
    playerNickname: '숨은유저',
    playerFacing: 'right',
    remoteAvatars: [
      {
        sessionId: 'r-behind',
        memberId: 'm-1',
        nickname: '지붕뒤',
        x: focus.x + 3,
        y: focus.y - 1,
        spaceId: 'space:lobby',
        away: false,
      },
      {
        sessionId: 'r-front',
        memberId: 'm-2',
        nickname: '문앞유저',
        x: focus.x + 3,
        y: focus.doorY,
        spaceId: 'space:focus',
        away: false,
      },
    ],
    camera: { x: 0, y: 0, width: 80, height: 12 },
  });

  const row0 = behindRendered.lines[0]!;
  // Remote avatar behind FOCUS roof is occluded by the roof ridge
  assert.equal(row0.includes('@지붕뒤'), false, 'remote avatar behind roof should be occluded');
  // Player's @nickname behind LOBBY roof is occluded, yet ★ silhouette remains clearly visible
  assert.equal(row0.includes('@숨은유저'), false, 'player label behind roof should be occluded');
  const playerRow0Spans = behindRendered.styledRows[0]!.filter(s => s.kind === 'player');
  assert.ok(
    playerRow0Spans.some(s => s.text.includes('★')),
    'player ★ silhouette must remain visible behind roof',
  );

  // Remote avatar in front of FOCUS building on doorY is clearly visible
  const doorRow = behindRendered.lines[focus.doorY]!;
  assert.match(doorRow, /● @문앞유저/);
});

test('renderWorldMap25D renders facing directions, remote/away avatars, and sanitizes untrusted text', () => {
  const map = buildWorldMap([]);
  const facingCases: Array<[AvatarFacing, string]> = [
    ['up', '▲'],
    ['down', '▼'],
    ['left', '◀'],
    ['right', '▶'],
  ];

  for (const [facing, glyph] of facingCases) {
    const out = renderWorldMap25D(map, {
      playerX: 10,
      playerY: 7,
      playerNickname: '\x1b[31m안전닉\x1b[0m',
      playerFacing: facing,
      remoteAvatars: [
        {
          sessionId: 's-online',
          memberId: 'm1',
          nickname: '온라인친구',
          x: 30,
          y: 7,
          spaceId: 'space:cafe',
          away: false,
        },
        {
          sessionId: 's-away',
          memberId: 'm2',
          nickname: '\x1b[33m휴식중\x07',
          x: 50,
          y: 7,
          spaceId: 'space:living',
          away: true,
        },
      ],
      camera: { x: 0, y: 0, width: 90, height: 14 },
    });

    const joined = out.lines.join('\n');
    assert.ok(joined.includes(`★ @안전닉 ${glyph}`), `expected facing ${facing} glyph ${glyph}`);
    assert.equal(joined.includes('\x1b'), false, 'ANSI escape sequences must be stripped');
    assert.ok(joined.includes('● @온라인친구'));
    assert.ok(joined.includes('● @휴식중 [자리비움]'));

    const allSpans = out.styledRows.flat();
    assert.ok(allSpans.some(s => s.kind === 'remoteAvatar' && s.text.includes('온라인친구')));
    assert.ok(allSpans.some(s => s.kind === 'remoteAway' && s.text.includes('휴식중')));
  }
});

test('getNearbySpacePrompt returns door/adjacent prompts with occupancy and null in open plaza', () => {
  const map = buildWorldMap([makePersonalSpace(0, 'sol')]);
  const cafe = map.spaces.find(s => s.id === 'space:cafe')!;

  // On door with numeric count
  const onDoorPrompt = getNearbySpacePrompt(map, cafe.doorX, cafe.doorY, {
    bySpaceId: { 'space:cafe': 3 },
  });
  assert.deepEqual(onDoorPrompt, {
    spaceId: 'space:cafe',
    title: '카페',
    subtitle: '7게시판·모집',
    occupancyLabel: '현재 3명',
    onDoor: true,
    message: 'Enter로 카페 입장 · 7게시판·모집 · 현재 3명',
  });

  // On door without count
  const noCountPrompt = getNearbySpacePrompt(map, cafe.doorX, cafe.doorY);
  assert.ok(noCountPrompt);
  assert.equal(noCountPrompt.occupancyLabel, null);
  assert.equal(noCountPrompt.message, 'Enter로 카페 입장 · 7게시판·모집');

  // 1 tile adjacent to building (left of door) -> onDoor: false
  const adjacentPrompt = getNearbySpacePrompt(map, cafe.doorX - 1, cafe.doorY, {
    bySpaceId: { 'space:cafe': 7 },
  });
  assert.ok(adjacentPrompt);
  assert.equal(adjacentPrompt.spaceId, 'space:cafe');
  assert.equal(adjacentPrompt.onDoor, false);
  assert.equal(adjacentPrompt.occupancyLabel, '현재 7명');

  // Open plaza -> null
  assert.equal(getNearbySpacePrompt(map, map.defaultSpawn.x, map.defaultSpawn.y), null);
});

test('WorldMapView renders fixed-height 120x30 Ink frame in color and noColor modes with proximity HUD', async () => {
  const map = buildWorldMap([makePersonalSpace(0, 'mina')]);
  const cafe = map.spaces.find(s => s.id === 'space:cafe')!;

  const renderScenario = async (options: {
    noColor: boolean;
    playerX: number;
    playerY: number;
    playerFacing: AvatarFacing;
  }) => {
    const term = createFakeTerminal(120, 30);
    const tokens = resolveDesignTokens('dark', { noColor: options.noColor });
    const adj = getAdjacentSpace(map, options.playerX, options.playerY);
    const instance = render(
      createElement(WorldMapView, {
        map,
        tokens,
        width: 120,
        height: 30,
        playerX: options.playerX,
        playerY: options.playerY,
        playerFacing: options.playerFacing,
        playerNickname: '\x1b[31m나그네',
        remoteAvatars: [
          {
            sessionId: 's-1',
            memberId: 'm-1',
            nickname: '유저1',
            x: 15,
            y: 7,
            spaceId: 'space:lobby',
            away: false,
          },
        ],
        counts: { bySpaceId: { 'space:cafe': 3, 'space:lobby': 4 } },
        camera: { x: 0, y: 0, width: 120, height: 27 },
        adjacentSpace: adj,
        focused: true,
        onEnterSpace: () => {},
        onSwitchMode: () => {},
        onOpenPalette: () => {},
      }),
      {
        stdin: term.stdin as unknown as NodeJS.ReadStream,
        stdout: term.stdout as unknown as NodeJS.WriteStream,
        stderr: term.stderr as unknown as NodeJS.WriteStream,
        interactive: true,
        exitOnCtrlC: false,
        patchConsole: false,
      },
    );

    try {
      await instance.waitUntilRenderFlush();
      await delay(30);
      return { raw: term.raw(), clean: term.output() };
    } finally {
      instance.unmount();
      await instance.waitUntilExit();
      term.stdin.destroy();
      term.stdout.destroy();
      term.stderr.destroy();
    }
  };

  // 1) Color mode near Cafe door -> proximity HUD shows Enter prompt + occupancy + 2.5D map
  const colorRes = await renderScenario({
    noColor: false,
    playerX: cafe.doorX,
    playerY: cafe.doorY,
    playerFacing: 'up',
  });
  const colorLines = colorRes.clean.split(/\r?\n/);
  assert.ok(colorLines.length <= 32, `expected bounded frame lines, got ${colorLines.length}`);
  for (const line of colorLines) {
    assert.ok(stringWidth(line) <= 120, `line exceeded 120 cols: ${stringWidth(line)}`);
  }
  assert.match(colorRes.clean, /2\.5D 월드/);
  assert.match(colorRes.clean, /@나그네/);
  assert.match(colorRes.clean, /접속 1명/);
  assert.match(colorRes.clean, /카드/);
  assert.match(colorRes.clean, /목록/);
  assert.match(colorRes.clean, /팔레트/);
  assert.match(colorRes.clean, /LOBBY/);
  assert.match(colorRes.clean, /CAFE/);
  assert.match(colorRes.clean, /Enter로 카페 입장 · 7게시판·모집 · 현재 3명/);
  assert.match(colorRes.clean, /WASD \/ 방향키 이동/);
  assert.equal(colorRes.clean.includes('[31m'), false, 'injected ANSI SGR must be sanitized');

  // 2) noColor mode in open plaza -> no RGB/256 color codes, shows fallback movement hint
  const monoRes = await renderScenario({
    noColor: true,
    playerX: map.defaultSpawn.x,
    playerY: map.defaultSpawn.y,
    playerFacing: 'down',
  });
  assert.equal(/\x1b\[(?:38|48);/.test(monoRes.raw), false, 'noColor mode must not emit 256/truecolor ANSI escapes');
  assert.match(monoRes.clean, /2\.5D 월드/);
  assert.match(monoRes.clean, /★ @나그네 ▼/);
  assert.match(monoRes.clean, /인접 공간 없음/);
  assert.match(monoRes.clean, /WASD \/ 방향키 이동 · 출입구에서 Enter 입장 · m 카드\/목록 전환/);
});
