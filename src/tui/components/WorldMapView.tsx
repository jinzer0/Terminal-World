import { memo, useMemo } from 'react';
import { Box, Text } from 'ink';
import { ActionButton, StatusBadge } from '../design/primitives.js';
import {
  GLYPHS,
  sanitizeDisplayText,
  truncateByWidth,
  type SemanticTokens,
} from '../design/tokens.js';
import {
  getNearbySpacePrompt,
  renderWorldMap25D,
  type AdjacentSpaceMatch,
  type AvatarFacing,
  type CameraViewport,
  type RemoteAvatar,
  type SpaceInteractionPrompt,
  type WorldCellKind,
  type WorldCounts,
  type WorldMapModel,
} from '../world-map.js';

export interface WorldMapViewProps {
  map: WorldMapModel;
  tokens: SemanticTokens;
  width: number;
  height: number;
  playerX: number;
  playerY: number;
  playerFacing?: AvatarFacing;
  playerNickname: string;
  remoteAvatars?: readonly RemoteAvatar[];
  counts?: WorldCounts;
  camera: CameraViewport;
  adjacentSpace: AdjacentSpaceMatch | null;
  focused?: boolean;
  onEnterSpace?: (spaceId: string) => void;
  onSwitchMode?: (mode: 'list' | 'cards') => void;
  onOpenPalette?: () => void;
}

interface CellTextStyle {
  color: string | undefined;
  bold?: boolean;
  dimColor?: boolean;
  inverse?: boolean;
}

function resolveCellStyle(kind: WorldCellKind, tokens: SemanticTokens): CellTextStyle {
  switch (kind) {
    case 'empty':
      return { color: undefined };
    case 'ground':
      return { color: tokens.ink.ink4, dimColor: tokens.noColor };
    case 'plaza':
      return { color: tokens.ink.ink3, dimColor: tokens.noColor };
    case 'foliage':
      return { color: tokens.status.success, bold: !tokens.noColor };
    case 'lamp':
      return { color: tokens.status.warning, bold: true };
    case 'divider':
      return { color: tokens.ink.ink5, dimColor: tokens.noColor };
    case 'shadow':
      return { color: tokens.ink.ink5, dimColor: true };
    case 'roof':
      return { color: tokens.accent.secondary, bold: true };
    case 'facade':
      return { color: tokens.ink.ink2 };
    case 'sidewall':
      return { color: tokens.ink.ink4, dimColor: tokens.noColor };
    case 'door':
      return { color: tokens.accent.primary };
    case 'doorActive':
      return { color: tokens.accent.primary, bold: true, inverse: tokens.noColor };
    case 'remoteAvatar':
      return { color: tokens.status.info, bold: true };
    case 'remoteAway':
      return { color: tokens.status.warning, dimColor: tokens.noColor };
    case 'player':
      return { color: tokens.accent.primary, bold: true, inverse: tokens.noColor };
    case 'label':
      return { color: tokens.ink.ink1, bold: true };
  }
}

function buildFallbackPrompt(
  match: AdjacentSpaceMatch,
  counts?: WorldCounts,
): SpaceInteractionPrompt {
  const rawCount = counts?.bySpaceId?.[match.space.id];
  const trimmed = rawCount !== undefined && rawCount !== null ? sanitizeDisplayText(String(rawCount)).trim() : '';
  const occupancyLabel = trimmed ? (/^\d+$/.test(trimmed) ? `현재 ${trimmed}명` : trimmed) : null;
  const parts = [`Enter로 ${match.space.title} 입장`, match.space.subtitle];
  if (occupancyLabel) parts.push(occupancyLabel);
  return {
    spaceId: match.space.id,
    title: match.space.title,
    subtitle: match.space.subtitle,
    occupancyLabel,
    onDoor: match.onDoor,
    message: parts.join(' · '),
  };
}

const MOVEMENT_HINT = 'WASD / 방향키 이동 · 출입구에서 Enter 입장 · m 카드/목록 전환';

export const WorldMapView = memo(function WorldMapView({
  map,
  tokens,
  width,
  height,
  playerX,
  playerY,
  playerFacing = 'down',
  playerNickname,
  remoteAvatars = [],
  counts,
  camera,
  adjacentSpace,
  focused = true,
  onEnterSpace,
  onSwitchMode,
  onOpenPalette,
}: WorldMapViewProps) {
  const safeWidth = Math.max(20, Math.floor(width));
  const safeHeight = Math.max(6, Math.floor(height));
  const safeNickname = useMemo(
    () => sanitizeDisplayText(playerNickname).replace(/[\r\n\t]/g, ''),
    [playerNickname],
  );

  const topRows = 1;
  const bottomRows = safeHeight >= 10 ? 2 : 1;
  const mapViewportHeight = Math.max(1, safeHeight - topRows - bottomRows);
  const effectiveCamera = useMemo<CameraViewport>(
    () => ({
      x: camera.x,
      y: camera.y,
      width: Math.max(1, Math.min(Math.floor(camera.width), safeWidth)),
      height: Math.max(1, Math.min(Math.floor(camera.height), mapViewportHeight)),
    }),
    [camera.x, camera.y, camera.width, camera.height, safeWidth, mapViewportHeight],
  );

  const nearbyPrompt = useMemo(() => {
    const detected = getNearbySpacePrompt(map, playerX, playerY, counts);
    if (detected) return detected;
    if (adjacentSpace) return buildFallbackPrompt(adjacentSpace, counts);
    return null;
  }, [map, playerX, playerY, counts, adjacentSpace]);

  const activeAdjacentId = adjacentSpace?.space.id ?? nearbyPrompt?.spaceId ?? null;

  const rendered = useMemo(
    () =>
      renderWorldMap25D(map, {
        playerX,
        playerY,
        playerNickname: safeNickname,
        playerFacing,
        remoteAvatars,
        camera: effectiveCamera,
        counts,
        adjacentSpaceId: activeAdjacentId,
      }),
    [
      map,
      playerX,
      playerY,
      safeNickname,
      playerFacing,
      remoteAvatars,
      effectiveCamera,
      counts,
      activeAdjacentId,
    ],
  );

  const showPaletteBtn = Boolean(onOpenPalette) && safeWidth >= 68;
  const rightReserve = showPaletteBtn ? 34 : 18;
  const leftBudget = Math.max(10, safeWidth - rightReserve);
  const headerText = truncateByWidth(
    `${focused ? `${GLYPHS.accentBar} ` : '  '}2.5D 월드 ${GLYPHS.dot} @${safeNickname} (${playerX},${playerY})`,
    Math.max(10, leftBudget - 14),
  );

  return (
    <Box
      flexDirection="column"
      width={safeWidth}
      height={safeHeight}
      backgroundColor={tokens.surface.canvas}
      overflow="hidden"
    >
      {/* Top 1-line Spatial HUD Bar */}
      <Box
        flexDirection="row"
        justifyContent="space-between"
        width={safeWidth}
        height={1}
        paddingX={1}
        backgroundColor={tokens.surface.rail}
        overflow="hidden"
      >
        <Box flexDirection="row" gap={1} overflow="hidden">
          <Text bold={focused} color={focused ? tokens.accent.primary : tokens.ink.ink2} wrap="truncate-end">
            {headerText}
          </Text>
          {safeWidth >= 56 ? (
            <Box flexShrink={0}>
              <StatusBadge
                tokens={tokens}
                tone="info"
                label={`다른 접속 ${remoteAvatars.length}명`}
              />
            </Box>
          ) : null}
        </Box>
        <Box flexDirection="row" gap={1} flexShrink={0}>
          <ActionButton
            tokens={tokens}
            label="카드"
            onClick={onSwitchMode ? () => onSwitchMode('cards') : undefined}
          />
          <ActionButton
            tokens={tokens}
            label="목록"
            onClick={onSwitchMode ? () => onSwitchMode('list') : undefined}
          />
          {showPaletteBtn ? (
            <ActionButton
              tokens={tokens}
              shortcut="Ctrl+K"
              label="팔레트"
              onClick={onOpenPalette}
            />
          ) : null}
        </Box>
      </Box>

      {/* Center 2.5D Oblique Viewport */}
      <Box
        flexDirection="column"
        width={safeWidth}
        height={mapViewportHeight}
        backgroundColor={tokens.surface.canvas}
        overflow="hidden"
      >
        {rendered.styledRows.map((row, rowIdx) => (
          <Box key={rowIdx} flexDirection="row" width={safeWidth} height={1} overflow="hidden">
            <Text wrap="truncate-end">
              {row.map((span, spanIdx) => {
                const style = resolveCellStyle(span.kind, tokens);
                return (
                  <Text
                    key={spanIdx}
                    color={style.color}
                    bold={style.bold}
                    dimColor={style.dimColor}
                    inverse={style.inverse}
                  >
                    {span.text}
                  </Text>
                );
              })}
            </Text>
          </Box>
        ))}
      </Box>

      {/* Bottom 1-2 line Proximity Interaction HUD */}
      <Box
        flexDirection="column"
        width={safeWidth}
        height={bottomRows}
        backgroundColor={tokens.surface.rail}
        overflow="hidden"
      >
        {nearbyPrompt ? (
          <Box
            flexDirection="row"
            justifyContent="space-between"
            width={safeWidth}
            height={1}
            paddingX={1}
            overflow="hidden"
          >
            <StatusBadge
              tokens={tokens}
              tone="accent"
              glyph={GLYPHS.diamond}
              label={truncateByWidth(nearbyPrompt.message, Math.max(10, safeWidth - 18))}
            />
            <Box flexShrink={0}>
              <ActionButton
                tokens={tokens}
                shortcut="Enter"
                label="입장"
                tone="accent"
                active
                onClick={onEnterSpace ? () => onEnterSpace(nearbyPrompt.spaceId) : undefined}
              />
            </Box>
          </Box>
        ) : (
          <Box width={safeWidth} height={1} paddingX={1} overflow="hidden">
            <Text color={tokens.ink.ink4} dimColor={tokens.noColor} wrap="truncate-end">
              {truncateByWidth(
                bottomRows === 1
                  ? MOVEMENT_HINT
                  : '인접 공간 없음 · 출입구([문]) 앞으로 이동하면 입장할 수 있습니다',
                Math.max(10, safeWidth - 2),
              )}
            </Text>
          </Box>
        )}

        {bottomRows >= 2 ? (
          <Box width={safeWidth} height={1} paddingX={1} overflow="hidden">
            <Text color={tokens.ink.ink3} dimColor={tokens.noColor} wrap="truncate-end">
              {truncateByWidth(MOVEMENT_HINT, Math.max(10, safeWidth - 2))}
            </Text>
          </Box>
        ) : null}
      </Box>
    </Box>
  );
});
