import stringWidth from 'string-width';
import type { ServiceTheme } from '../service/validation.js';
import type { PublicPersonalSpaceItem } from '../core/profile-service.js';
import { sanitizeDisplayText, splitGraphemes } from './design/tokens.js';

export type PublicSpaceId =
  | 'space:lobby'
  | 'space:focus'
  | 'space:cafe'
  | 'space:rooftop'
  | 'space:living'
  | 'space:oss';

export interface PublicSpaceDefinition {
  id: PublicSpaceId;
  shortLabel: string;
  title: string;
  subtitle: string;
  description: string;
}

export const PUBLIC_SPACES: readonly PublicSpaceDefinition[] = [
  {
    id: 'space:lobby',
    shortLabel: 'LOBBY',
    title: '로비',
    subtitle: '공지·접속자',
    description: '현재 접속자 현황과 공지사항을 확인하는 광장',
  },
  {
    id: 'space:focus',
    shortLabel: 'FOCUS',
    title: '집중실',
    subtitle: '집중·랭킹',
    description: '집중 타이머(HH:MM:SS)와 일별 공개 랭킹',
  },
  {
    id: 'space:cafe',
    shortLabel: 'CAFE',
    title: '카페',
    subtitle: '7게시판·모집',
    description: '7개 게시판 · 모집 필터 · 댓글',
  },
  {
    id: 'space:rooftop',
    shortLabel: 'ROOFTOP',
    title: 'RoofTop',
    subtitle: '실시간 채팅',
    description: '로그인 회원 실시간 채팅방 (14일 보관)',
  },
  {
    id: 'space:living',
    shortLabel: 'LIVING',
    title: 'Living Room',
    subtitle: '자리비움',
    description: '입장 시 해당 세션이 자리비움(AFK)으로 전환',
  },
  {
    id: 'space:oss',
    shortLabel: 'OSS',
    title: '오픈소스 탐색',
    subtitle: '이슈·저장소',
    description: '기여 이슈 탐색 및 공개 인기 저장소',
  },
];

export interface WorldSpaceNode {
  id: string;
  kind: 'public' | 'personal';
  label: string;
  title: string;
  subtitle: string;
  description: string;
  x: number;
  y: number;
  width: number;
  height: number;
  doorX: number;
  doorY: number;
  memberId?: string;
  nickname?: string;
  colorTheme?: ServiceTheme;
  gridSlot?: number;
}

export interface WorldMapModel {
  width: number;
  height: number;
  spaces: WorldSpaceNode[];
  blockedTiles: Set<string>;
  doors: Map<string, WorldSpaceNode>;
  defaultSpawn: { x: number; y: number };
}

export interface RemoteAvatar {
  sessionId: string;
  memberId: string | null;
  nickname: string;
  x: number;
  y: number;
  spaceId: string;
  away: boolean;
}

export interface CameraViewport {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MoveResult {
  x: number;
  y: number;
  moved: boolean;
  blocked: boolean;
}

export interface AdjacentSpaceMatch {
  space: WorldSpaceNode;
  onDoor: boolean;
}

export interface WorldCounts {
  bySpaceId?: Record<string, string | number>;
}

const BUILDING_WIDTH = 16;
const BUILDING_HEIGHT = 4;
const COL_STRIDE = 20;
const START_X = 2;
const PUBLIC_Y = 1;
const PERSONAL_START_Y = 11;
const PERSONAL_ROW_STRIDE = 7;
const PERSONAL_COLS_PER_ROW = 6;

export function tileKey(x: number, y: number): string {
  return `${x},${y}`;
}

export function buildWorldMap(
  personalSpaces: readonly PublicPersonalSpaceItem[] = [],
): WorldMapModel {
  const spaces: WorldSpaceNode[] = [];
  const blockedTiles = new Set<string>();
  const doors = new Map<string, WorldSpaceNode>();

  const registerBuilding = (node: WorldSpaceNode) => {
    spaces.push(node);
    for (let by = node.y; by < node.y + node.height; by += 1) {
      for (let bx = node.x; bx < node.x + node.width; bx += 1) {
        blockedTiles.add(tileKey(bx, by));
      }
    }
    doors.set(tileKey(node.doorX, node.doorY), node);
  };

  PUBLIC_SPACES.forEach((pub, idx) => {
    const x = START_X + idx * COL_STRIDE;
    const y = PUBLIC_Y;
    registerBuilding({
      id: pub.id,
      kind: 'public',
      label: pub.shortLabel,
      title: pub.title,
      subtitle: pub.subtitle,
      description: pub.description,
      x,
      y,
      width: BUILDING_WIDTH,
      height: BUILDING_HEIGHT,
      doorX: x + 7,
      doorY: y + BUILDING_HEIGHT,
    });
  });

  let maxRow = 0;
  let maxCol = PUBLIC_SPACES.length - 1;
  for (const ps of personalSpaces) {
    const slot = Math.max(0, ps.gridSlot);
    const col = slot % PERSONAL_COLS_PER_ROW;
    const row = Math.floor(slot / PERSONAL_COLS_PER_ROW);
    maxRow = Math.max(maxRow, row);
    maxCol = Math.max(maxCol, col);

    const x = START_X + col * COL_STRIDE;
    const y = PERSONAL_START_Y + row * PERSONAL_ROW_STRIDE;
    registerBuilding({
      id: ps.spaceId,
      kind: 'personal',
      label: `@${ps.nickname}`,
      title: `${ps.nickname}의 공간`,
      subtitle: `[${ps.colorTheme}]`,
      description: ps.currentStatus || ps.introduction || '개인 터미널 공간',
      x,
      y,
      width: BUILDING_WIDTH,
      height: BUILDING_HEIGHT,
      doorX: x + 7,
      doorY: y + BUILDING_HEIGHT,
      memberId: ps.memberId,
      nickname: ps.nickname,
      colorTheme: ps.colorTheme,
      gridSlot: slot,
    });
  }

  const width = Math.max(122, START_X + (maxCol + 1) * COL_STRIDE + 2);
  const height = Math.max(20, PERSONAL_START_Y + (maxRow + 1) * PERSONAL_ROW_STRIDE + 3);

  return {
    width,
    height,
    spaces,
    blockedTiles,
    doors,
    defaultSpawn: { x: START_X + 7, y: PUBLIC_Y + BUILDING_HEIGHT + 2 },
  };
}

export function isBlocked(map: WorldMapModel, x: number, y: number): boolean {
  if (x < 0 || x >= map.width || y < 0 || y >= map.height) {
    return true;
  }
  return map.blockedTiles.has(tileKey(x, y));
}

export function moveAvatar(
  map: WorldMapModel,
  pos: { x: number; y: number },
  dx: number,
  dy: number,
): MoveResult {
  const nextX = pos.x + dx;
  const nextY = pos.y + dy;
  if (isBlocked(map, nextX, nextY)) {
    return { x: pos.x, y: pos.y, moved: false, blocked: true };
  }
  return { x: nextX, y: nextY, moved: nextX !== pos.x || nextY !== pos.y, blocked: false };
}

export function getAdjacentSpace(
  map: WorldMapModel,
  x: number,
  y: number,
): AdjacentSpaceMatch | null {
  const doorMatch = map.doors.get(tileKey(x, y));
  if (doorMatch) {
    return { space: doorMatch, onDoor: true };
  }

  for (const space of map.spaces) {
    const withinX = x >= space.x && x < space.x + space.width;
    const withinY = y >= space.y && y < space.y + space.height;
    const distX = withinX ? 0 : x < space.x ? space.x - x : x - (space.x + space.width - 1);
    const distY = withinY ? 0 : y < space.y ? space.y - y : y - (space.y + space.height - 1);
    if (distX + distY === 1) {
      return { space, onDoor: false };
    }
  }

  return null;
}

/**
 * Computes camera viewport coordinates without zooming (always 1:1 tile scale).
 */
export function computeCameraViewport(
  map: WorldMapModel,
  playerPos: { x: number; y: number },
  viewportWidth: number,
  viewportHeight: number,
  prevCamera?: CameraViewport,
): CameraViewport {
  const vw = Math.max(10, viewportWidth);
  const vh = Math.max(6, viewportHeight);
  const maxX = Math.max(0, map.width - vw);
  const maxY = Math.max(0, map.height - vh);

  if (!prevCamera || prevCamera.width !== vw || prevCamera.height !== vh) {
    const cx = Math.max(0, Math.min(maxX, playerPos.x - Math.floor(vw / 2)));
    const cy = Math.max(0, Math.min(maxY, playerPos.y - Math.floor(vh / 2)));
    return { x: cx, y: cy, width: vw, height: vh };
  }

  const marginX = Math.min(12, Math.floor(vw * 0.25));
  const marginY = Math.min(5, Math.floor(vh * 0.25));

  let camX = prevCamera.x;
  let camY = prevCamera.y;

  if (playerPos.x < camX + marginX) {
    camX = playerPos.x - marginX;
  } else if (playerPos.x >= camX + vw - marginX) {
    camX = playerPos.x - (vw - marginX - 1);
  }

  if (playerPos.y < camY + marginY) {
    camY = playerPos.y - marginY;
  } else if (playerPos.y >= camY + vh - marginY) {
    camY = playerPos.y - (vh - marginY - 1);
  }

  return {
    x: Math.max(0, Math.min(maxX, camX)),
    y: Math.max(0, Math.min(maxY, camY)),
    width: vw,
    height: vh,
  };
}

function cleanInlineText(raw: string): string {
  return sanitizeDisplayText(raw).replace(/[\r\n\t]/g, '');
}

function fitTextWidth(text: string, maxCols: number): { text: string; width: number } {
  const clean = cleanInlineText(text);
  let fitted = '';
  let w = 0;
  for (const seg of splitGraphemes(clean)) {
    const cw = stringWidth(seg);
    if (cw <= 0) continue;
    if (w + cw > maxCols) break;
    fitted += seg;
    w += cw;
  }
  return { text: fitted, width: w };
}

function centerClipParts(
  text: string,
  innerCols: number,
): { leftPad: string; fitted: string; rightPad: string } {
  const { text: fitted, width: w } = fitTextWidth(text, innerCols);
  const leftPadLen = Math.max(0, Math.floor((innerCols - w) / 2));
  const rightPadLen = Math.max(0, innerCols - w - leftPadLen);
  return {
    leftPad: ' '.repeat(leftPadLen),
    fitted,
    rightPad: ' '.repeat(rightPadLen),
  };
}

function centerClip(text: string, innerCols: number): string {
  const parts = centerClipParts(text, innerCols);
  return `${parts.leftPad}${parts.fitted}${parts.rightPad}`;
}

export type AvatarFacing = 'up' | 'down' | 'left' | 'right';

export type WorldCellKind =
  | 'empty'
  | 'ground'
  | 'plaza'
  | 'foliage'
  | 'lamp'
  | 'divider'
  | 'shadow'
  | 'roof'
  | 'facade'
  | 'sidewall'
  | 'door'
  | 'doorActive'
  | 'remoteAvatar'
  | 'remoteAway'
  | 'player'
  | 'label';

export interface StyledSpan {
  text: string;
  kind: WorldCellKind;
}

export interface RenderedWorld25D {
  lines: string[];
  styledRows: StyledSpan[][];
  width: number;
  height: number;
}

export interface SpaceInteractionPrompt {
  spaceId: string;
  title: string;
  subtitle: string;
  occupancyLabel: string | null;
  onDoor: boolean;
  message: string;
}

interface WorldCell {
  ch: string;
  kind: WorldCellKind;
}

const FACING_GLYPHS: Record<AvatarFacing, string> = {
  up: '▲',
  down: '▼',
  left: '◀',
  right: '▶',
};

function clearTrailingContinuation(row: WorldCell[], index: number): void {
  if (index < 0 || index >= row.length) return;
  if (row[index]!.ch !== '') return;
  let prev = index - 1;
  while (prev >= 0 && row[prev]!.ch === '') {
    row[prev] = { ch: ' ', kind: row[prev]!.kind };
    prev -= 1;
  }
  if (prev >= 0) {
    row[prev] = { ch: ' ', kind: row[prev]!.kind };
  }
  row[index] = { ch: ' ', kind: row[index]!.kind };
}

function clearOverwrittenTail(row: WorldCell[], afterEnd: number): void {
  let idx = afterEnd;
  while (idx < row.length && row[idx]!.ch === '') {
    row[idx] = { ch: ' ', kind: row[idx]!.kind };
    idx += 1;
  }
}

function paintCellsOnRow(
  row: WorldCell[],
  startCol: number,
  text: string,
  maxCols: number,
  kind: WorldCellKind,
): void {
  if (startCol >= maxCols) return;
  const clean = cleanInlineText(text);
  let col = startCol;
  for (const seg of splitGraphemes(clean)) {
    const cw = stringWidth(seg);
    if (cw <= 0) continue;
    if (col + cw <= 0) {
      col += cw;
      continue;
    }
    if (col < 0) {
      // Wide grapheme straddles the left viewport boundary: fill visible portion with spaces
      const visibleEnd = Math.min(maxCols, col + cw);
      clearOverwrittenTail(row, visibleEnd);
      for (let c = 0; c < visibleEnd; c += 1) {
        row[c] = { ch: ' ', kind };
      }
      col += cw;
      continue;
    }
    if (col + cw > maxCols) break;

    clearTrailingContinuation(row, col);
    clearOverwrittenTail(row, col + cw);

    row[col] = { ch: seg, kind };
    for (let k = 1; k < cw; k += 1) {
      row[col + k] = { ch: '', kind };
    }
    col += cw;
  }
}

function rowToLineAndSpans(row: WorldCell[], maxCols: number): { line: string; spans: StyledSpan[] } {
  let line = '';
  let width = 0;
  const spans: StyledSpan[] = [];

  const pushSpan = (text: string, kind: WorldCellKind) => {
    if (!text) return;
    const prev = spans[spans.length - 1];
    if (prev && prev.kind === kind) {
      prev.text += text;
    } else {
      spans.push({ text, kind });
    }
  };

  for (let i = 0; i < row.length && width < maxCols; i += 1) {
    const cell = row[i]!;
    if (cell.ch === '') continue;
    const cw = Math.max(1, stringWidth(cell.ch));
    if (width + cw > maxCols) break;
    line += cell.ch;
    pushSpan(cell.ch, cell.kind);
    width += cw;
  }

  if (width < maxCols) {
    const pad = ' '.repeat(maxCols - width);
    line += pad;
    pushSpan(pad, 'empty');
  }

  return { line, spans };
}

function formatOccupancyLabel(rawCount: string | number | undefined): string | null {
  if (rawCount === undefined || rawCount === null) return null;
  const trimmed = cleanInlineText(String(rawCount)).trim();
  if (!trimmed) return null;
  return /^\d+$/.test(trimmed) ? `현재 ${trimmed}명` : trimmed;
}

function formatFacadeOccupancy(rawCount: string | number | undefined): string | null {
  if (rawCount === undefined || rawCount === null) return null;
  const trimmed = cleanInlineText(String(rawCount)).trim();
  if (!trimmed) return null;
  return /^\d+$/.test(trimmed) ? `● ${trimmed}명` : trimmed;
}

export function getNearbySpacePrompt(
  map: WorldMapModel,
  x: number,
  y: number,
  counts?: WorldCounts,
): SpaceInteractionPrompt | null {
  const match = getAdjacentSpace(map, x, y);
  if (!match) return null;

  const occupancyLabel = formatOccupancyLabel(counts?.bySpaceId?.[match.space.id]);
  const parts = [`Enter로 ${match.space.title} 입장`, match.space.subtitle];
  if (occupancyLabel) {
    parts.push(occupancyLabel);
  }

  return {
    spaceId: match.space.id,
    title: match.space.title,
    subtitle: match.space.subtitle,
    occupancyLabel,
    onDoor: match.onDoor,
    message: parts.join(' · '),
  };
}

interface PropPlacement {
  x: number;
  y: number;
  ch: string;
  kind: 'foliage' | 'lamp';
}

function collectEnvironmentalProps(map: WorldMapModel): PropPlacement[] {
  const props: PropPlacement[] = [];
  const gapCols: number[] = [];
  for (let col = 0; col < map.width - 1; col += COL_STRIDE) {
    gapCols.push(col);
  }

  const pushSafe = (x: number, y: number, ch: string, kind: 'foliage' | 'lamp') => {
    if (x < 0 || x >= map.width || y < 0 || y >= map.height) return;
    if (isBlocked(map, x, y)) return;
    if (map.doors.has(tileKey(x, y))) return;
    if (x === map.defaultSpawn.x && y === map.defaultSpawn.y) return;
    props.push({ x, y, ch, kind });
  };

  // Public district foliage & promenade lamps
  const plazaY = PUBLIC_Y + BUILDING_HEIGHT + 1;
  pushSafe(1, plazaY, '✦', 'lamp');
  gapCols.forEach((col, idx) => {
    pushSafe(col, PUBLIC_Y + (idx % 2 === 0 ? 2 : 1), idx % 2 === 0 ? '♣' : '♠', 'foliage');
    if (col > 0) {
      pushSafe(col, plazaY, '✦', 'lamp');
    }
    if (col > 0 && idx % 2 === 1) {
      pushSafe(col, plazaY + 2, '╤', 'lamp');
    }
  });
  pushSafe(map.width - 2, PUBLIC_Y + 2, '♣', 'foliage');
  pushSafe(map.width - 2, plazaY, '✦', 'lamp');

  // Personal district foliage & walkway lamps
  const personalSpaces = map.spaces.filter(s => s.kind === 'personal');
  const maxPersonalRow =
    personalSpaces.length > 0
      ? Math.max(0, ...personalSpaces.map(s => Math.floor((s.y - PERSONAL_START_Y) / PERSONAL_ROW_STRIDE)))
      : 0;

  for (let r = 0; r <= maxPersonalRow; r += 1) {
    const rowY = PERSONAL_START_Y + r * PERSONAL_ROW_STRIDE;
    const walkY = rowY + BUILDING_HEIGHT + 1;
    gapCols.forEach((col, idx) => {
      if ((idx + r) % 2 === 0 || col === 0) {
        pushSafe(col, rowY + 2, (idx + r) % 4 === 0 ? '♣' : '♠', 'foliage');
      }
      if (col > 0 && (idx + r) % 2 === 1) {
        pushSafe(col, walkY, '✦', 'lamp');
      }
    });
  }

  return props;
}

type DrawEntity =
  | { kind: 'building'; baselineY: number; order: 0; space: WorldSpaceNode }
  | { kind: 'prop'; baselineY: number; order: 1; prop: PropPlacement }
  | { kind: 'remote'; baselineY: number; order: 2; avatar: RemoteAvatar }
  | { kind: 'player'; baselineY: number; order: 3 };

export function renderWorldMap25D(
  map: WorldMapModel,
  params: {
    playerX: number;
    playerY: number;
    playerNickname: string;
    playerFacing?: AvatarFacing;
    remoteAvatars?: readonly RemoteAvatar[];
    camera: CameraViewport;
    counts?: WorldCounts;
    adjacentSpaceId?: string | null;
  },
): RenderedWorld25D {
  const {
    camera,
    playerX,
    playerY,
    playerNickname,
    playerFacing = 'down',
    remoteAvatars = [],
    counts,
    adjacentSpaceId,
  } = params;

  const width = Math.max(1, Math.floor(camera.width));
  const height = Math.max(1, Math.floor(camera.height));

  const rows: WorldCell[][] = Array.from({ length: height }, () =>
    Array.from({ length: width }, () => ({ ch: ' ', kind: 'empty' as WorldCellKind })),
  );

  const paint = (worldX: number, worldY: number, text: string, kind: WorldCellKind) => {
    const vy = worldY - camera.y;
    if (vy < 0 || vy >= height) return;
    const vx = worldX - camera.x;
    paintCellsOnRow(rows[vy]!, vx, text, width, kind);
  };

  const resolvedAdjacentId =
    adjacentSpaceId !== undefined
      ? adjacentSpaceId
      : (getAdjacentSpace(map, playerX, playerY)?.space.id ?? null);

  // Layer 1: Ground plane (plaza stone paving, sparse courtyard flecks, district divider, ground shadows, door mats)
  const plazaY = PUBLIC_Y + BUILDING_HEIGHT + 1;
  for (let x = 1; x < map.width - 1; x += 1) {
    if (x % 4 === 0) {
      paint(x, plazaY, '▫', 'plaza');
    } else if (x % 2 === 0) {
      paint(x, plazaY, '·', 'plaza');
    }
  }

  // Sparse ground texture dots along southern public plaza edge
  for (let x = 5; x < map.width - 2; x += 8) {
    paint(x, plazaY + 2, '·', 'ground');
  }

  // Personal district walkways
  const personalSpaces = map.spaces.filter(s => s.kind === 'personal');
  const maxPersonalRow =
    personalSpaces.length > 0
      ? Math.max(0, ...personalSpaces.map(s => Math.floor((s.y - PERSONAL_START_Y) / PERSONAL_ROW_STRIDE)))
      : 0;
  for (let r = 0; r <= maxPersonalRow; r += 1) {
    const walkY = PERSONAL_START_Y + r * PERSONAL_ROW_STRIDE + BUILDING_HEIGHT + 1;
    if (walkY >= map.height) continue;
    for (let x = 1; x < map.width - 1; x += 1) {
      if (x % 4 === 0) {
        paint(x, walkY, '▫', 'plaza');
      } else if (x % 2 === 0) {
        paint(x, walkY, '·', 'plaza');
      }
    }
  }

  // District divider & signpost
  const dividerY = PERSONAL_START_Y - 2;
  for (let x = 2; x < map.width - 2; x += 2) {
    paint(x, dividerY, '─', 'divider');
  }
  paint(Math.max(4, Math.floor(map.width / 2) - 11), dividerY, ' ◈ 개인 터미널 구역 ◈ ', 'label');

  // Building ground drop shadows + entrance portals on the ground layer so walking avatars stand over them
  for (const space of map.spaces) {
    for (let sy = space.y + 1; sy < space.y + space.height; sy += 1) {
      paint(space.x + space.width + 1, sy, '░', 'shadow');
    }
    paint(space.x + 1, space.doorY, '░'.repeat(space.width + 1), 'shadow');

    const isActiveDoor = resolvedAdjacentId === space.id;
    if (isActiveDoor) {
      paint(space.doorX - 2, space.doorY, '◈[문]◈', 'doorActive');
    } else {
      paint(space.doorX - 1, space.doorY, '[문]', 'door');
    }
  }

  // Layer 2: Y-Depth sorted entities (buildings, environmental props, remote avatars, local player)
  const entities: DrawEntity[] = [];
  for (const space of map.spaces) {
    entities.push({
      kind: 'building',
      baselineY: space.y + space.height - 1,
      order: 0,
      space,
    });
  }
  for (const prop of collectEnvironmentalProps(map)) {
    entities.push({
      kind: 'prop',
      baselineY: prop.y,
      order: 1,
      prop,
    });
  }
  for (const avatar of remoteAvatars) {
    entities.push({
      kind: 'remote',
      baselineY: avatar.y,
      order: 2,
      avatar,
    });
  }
  entities.push({
    kind: 'player',
    baselineY: playerY,
    order: 3,
  });

  entities.sort((a, b) => (a.baselineY !== b.baselineY ? a.baselineY - b.baselineY : a.order - b.order));

  const safePlayerNick = cleanInlineText(playerNickname);
  const playerMarker = `★ @${safePlayerNick} ${FACING_GLYPHS[playerFacing]}`;

  for (const entity of entities) {
    if (entity.kind === 'building') {
      const { space } = entity;
      const inner = space.width - 2;
      const isPublic = space.kind === 'public';
      const roofCap = isPublic ? `╱${'▀'.repeat(inner)}╲` : `╱${'─'.repeat(inner)}╲`;
      const cornice = isPublic ? `╔${'═'.repeat(inner)}╗` : `┌${'─'.repeat(inner)}┐`;
      const wall = isPublic ? '║' : '│';
      const bottomLeft = isPublic ? '╚' : '└';
      const bottomBar = isPublic ? '═' : '─';
      const bottomRight = isPublic ? '╝' : '┘';
      const doorPivot = isPublic ? '╤' : '┬';

      const facadeBadge = formatFacadeOccupancy(counts?.bySpaceId?.[space.id]);
      const line2Text = facadeBadge ?? space.subtitle;
      const labelParts = centerClipParts(space.label, inner);

      const leftWidth = 6;
      const rightWidth = inner - leftWidth - 1;
      const bottomRow = `${bottomLeft}${bottomBar.repeat(leftWidth)}${doorPivot}${bottomBar.repeat(rightWidth)}${bottomRight}`;

      // Beveled oblique roof cap (1 row north, shifted +1 col right)
      paint(space.x + 1, space.y - 1, roofCap, 'roof');

      // Top cornice + upper 3D sidewall
      paint(space.x, space.y, cornice, 'roof');
      paint(space.x + space.width, space.y, '▓', 'sidewall');

      // Facade row 1: space label + upper 3D sidewall
      paint(space.x, space.y + 1, wall, 'facade');
      paint(space.x + 1, space.y + 1, labelParts.leftPad, 'facade');
      const labelStartX = space.x + 1 + stringWidth(labelParts.leftPad);
      paint(labelStartX, space.y + 1, labelParts.fitted, 'label');
      paint(labelStartX + stringWidth(labelParts.fitted), space.y + 1, labelParts.rightPad, 'facade');
      paint(space.x + space.width - 1, space.y + 1, wall, 'facade');
      paint(space.x + space.width, space.y + 1, '▓', 'sidewall');

      // Facade row 2: live occupancy count or subtitle + lower 3D sidewall
      paint(space.x, space.y + 2, `${wall}${centerClip(line2Text, inner)}${wall}`, 'facade');
      paint(space.x + space.width, space.y + 2, '▒', 'sidewall');

      // Base wall + door pivot + lower 3D sidewall
      paint(space.x, space.y + 3, bottomRow, 'facade');
      paint(space.x + space.width, space.y + 3, '▒', 'sidewall');
    } else if (entity.kind === 'prop') {
      paint(entity.prop.x, entity.prop.y, entity.prop.ch, entity.prop.kind);
    } else if (entity.kind === 'remote') {
      const { avatar } = entity;
      const isAway = avatar.away || avatar.spaceId === 'space:living';
      const badge = isAway ? ' [자리비움]' : '';
      const safeNick = cleanInlineText(avatar.nickname);
      const marker = `● @${safeNick}${badge}`;
      paint(avatar.x, avatar.y, marker, isAway ? 'remoteAway' : 'remoteAvatar');
    } else {
      paint(playerX, playerY, playerMarker, 'player');
    }
  }

  // If the player is occluded behind a building's roof or sidewall, keep a clear ★ silhouette visible
  const playerVy = playerY - camera.y;
  const playerVx = playerX - camera.x;
  if (playerVy >= 0 && playerVy < height && playerVx >= 0 && playerVx < width) {
    const cellKind = rows[playerVy]![playerVx]!.kind;
    if (cellKind === 'roof' || cellKind === 'facade' || cellKind === 'sidewall') {
      paint(playerX, playerY, '★', 'player');
    }
  }

  const lines: string[] = [];
  const styledRows: StyledSpan[][] = [];
  for (const row of rows) {
    const converted = rowToLineAndSpans(row, width);
    lines.push(converted.line);
    styledRows.push(converted.spans);
  }

  return { lines, styledRows, width, height };
}

export function renderWorldMapLines(
  map: WorldMapModel,
  params: {
    playerX: number;
    playerY: number;
    playerNickname: string;
    playerFacing?: AvatarFacing;
    remoteAvatars?: readonly RemoteAvatar[];
    camera: CameraViewport;
    counts?: WorldCounts;
    adjacentSpaceId?: string | null;
  },
): string[] {
  return renderWorldMap25D(map, params).lines;
}
