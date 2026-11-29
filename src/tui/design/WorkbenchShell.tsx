import type { ReactNode } from 'react';
import { Box, Text } from 'ink';
import {
  GLYPHS,
  resolveBreakpoint,
  truncateByWidth,
  type SemanticTokens,
} from './tokens.js';
import { KeyHintBar, NoticeBanner, Panel, type KeyHint } from './primitives.js';

export interface RailNavItem {
  id: string;
  shortcut: string;
  label: string;
  badge?: string;
  active: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
}

export interface TopHudInfo {
  viewBadge: string;
  nickname: string;
  isGuest: boolean;
  themeLabel: string;
  onlineCount?: number;
  awayCount?: number;
  guestCount?: number;
  focusTimerText?: string | null;
}

export interface WorkbenchShellProps {
  tokens: SemanticTokens;
  width: number;
  height: number;
  hud: TopHudInfo;
  railItems: readonly RailNavItem[];
  railVisible: boolean;
  railFocused: boolean;
  railCursor: number;
  inspector?: ReactNode;
  inspectorTitle?: string;
  inspectorVisible?: boolean;
  notice?: { tone: 'success' | 'warning' | 'error' | 'info'; message: string } | null;
  keyHints: readonly KeyHint[];
  footerRight?: string;
  overlay?: ReactNode;
  children: ReactNode;
}

export const RAIL_WIDTH = 22;
export const INSPECTOR_WIDTH = 30;

export function computeStageDimensions(
  columns: number,
  rows: number,
  options: {
    railVisible: boolean;
    inspectorVisible: boolean;
    hasNotice: boolean;
  },
): { stageWidth: number; stageHeight: number; showRail: boolean; showInspector: boolean } {
  const bp = resolveBreakpoint(columns);
  const showRail = options.railVisible && bp !== 'narrow';
  const showInspector = options.inspectorVisible && bp === 'wide';
  const railCols = showRail ? RAIL_WIDTH : 0;
  const inspectorCols = showInspector ? INSPECTOR_WIDTH : 0;
  const chromeRows = 2 + (options.hasNotice ? 1 : 0); // top HUD (1) + footer (1) + optional notice (1)

  return {
    stageWidth: Math.max(30, columns - railCols - inspectorCols),
    stageHeight: Math.max(12, rows - chromeRows),
    showRail,
    showInspector,
  };
}

export function WorkbenchShell({
  tokens,
  width,
  height,
  hud,
  railItems,
  railVisible,
  railFocused,
  railCursor,
  inspector,
  inspectorTitle = 'INSPECTOR',
  inspectorVisible = false,
  notice,
  keyHints,
  footerRight,
  overlay,
  children,
}: WorkbenchShellProps) {
  if (overlay) {
    return (
      <Box
        flexDirection="column"
        width={width}
        height={height}
        backgroundColor={tokens.bg.base}
      >
        {overlay}
      </Box>
    );
  }

  const bp = resolveBreakpoint(width);
  const showRail = railVisible && bp !== 'narrow';
  const showNarrowDrawer = railVisible && bp === 'narrow' && railFocused;
  const showInspector = Boolean(inspector) && inspectorVisible && bp === 'wide';
  const bodyHeight = Math.max(10, height - 2 - (notice?.message ? 1 : 0));

  const presenceParts: string[] = [];
  if (typeof hud.onlineCount === 'number') {
    presenceParts.push(`${GLYPHS.online} ${hud.onlineCount}`);
  }
  if (typeof hud.awayCount === 'number') {
    presenceParts.push(`${GLYPHS.away} ${hud.awayCount}`);
  }
  if (typeof hud.guestCount === 'number' && hud.guestCount > 0) {
    presenceParts.push(`${GLYPHS.offline} ${hud.guestCount}`);
  }
  const presenceSummary = presenceParts.join(' ');

  const leftHud = `${GLYPHS.diamond} TERMINAL WORLD ${GLYPHS.dot} ${hud.viewBadge}`;
  const rightHudParts = [
    presenceSummary,
    hud.focusTimerText ? `${GLYPHS.timer} ${hud.focusTimerText}` : '',
    `@${hud.nickname}${hud.isGuest ? '(게스트)' : ''}`,
    `[${hud.themeLabel}]`,
  ].filter(Boolean);
  const rightHud = rightHudParts.join(` ${GLYPHS.separator} `);

  const renderRailContent = () => (
    <Box flexDirection="column" flexGrow={1}>
      {railItems.map((item, idx) => {
        const isCursor = railFocused && idx === railCursor;
        const color = item.disabled
          ? tokens.fg.muted
          : isCursor || item.active
            ? tokens.accent.primary
            : tokens.fg.primary;
        const bgColor =
          isCursor && !tokens.noColor
            ? tokens.bg.selected
            : item.active && !tokens.noColor
              ? tokens.bg.elevated
              : undefined;

        return (
          <Box key={item.id} flexDirection="column">
            {item.dividerBefore ? (
              <Text color={tokens.border.inactive}>{'─'.repeat(RAIL_WIDTH - 4)}</Text>
            ) : null}
            <Box justifyContent="space-between" backgroundColor={bgColor}>
              <Text
                bold={item.active || isCursor}
                inverse={isCursor && tokens.noColor}
                dimColor={item.disabled}
                color={color}
                wrap="truncate-end"
              >
                {item.active ? GLYPHS.selected : isCursor ? GLYPHS.pointer : ' '}[{item.shortcut}]{' '}
                {truncateByWidth(item.label, RAIL_WIDTH - 10)}
              </Text>
              {item.badge ? (
                <Text color={tokens.fg.muted} wrap="truncate-end">
                  {item.badge}
                </Text>
              ) : null}
            </Box>
          </Box>
        );
      })}
    </Box>
  );

  return (
    <Box
      flexDirection="column"
      width={width}
      height={height}
      backgroundColor={tokens.bg.base}
    >
      {/* Top Persistent HUD Bar */}
      <Box
        justifyContent="space-between"
        paddingX={1}
        backgroundColor={tokens.bg.elevated}
        overflow="hidden"
      >
        <Text bold color={tokens.accent.primary} wrap="truncate-end">
          {truncateByWidth(leftHud, Math.max(24, Math.floor(width * 0.52)))}
        </Text>
        <Text color={tokens.fg.secondary} wrap="truncate-end">
          {truncateByWidth(rightHud, Math.max(20, Math.floor(width * 0.46)))}
        </Text>
      </Box>

      {/* Main Workbench Body */}
      <Box flexDirection="row" width={width} height={bodyHeight} overflow="hidden">
        {showRail || showNarrowDrawer ? (
          <Panel
            tokens={tokens}
            title="SPACES"
            shortcut="["
            focused={railFocused}
            width={RAIL_WIDTH}
            height={bodyHeight}
            flexShrink={0}
            paddingX={1}
          >
            {renderRailContent()}
          </Panel>
        ) : null}

        <Box flexDirection="column" flexGrow={1} height={bodyHeight} overflow="hidden">
          {children}
        </Box>

        {showInspector ? (
          <Panel
            tokens={tokens}
            title={inspectorTitle}
            shortcut="i"
            focused={false}
            width={INSPECTOR_WIDTH}
            height={bodyHeight}
            flexShrink={0}
            paddingX={1}
          >
            {inspector}
          </Panel>
        ) : null}
      </Box>

      {/* Durable Inline Notice Banner */}
      {notice?.message ? (
        <NoticeBanner tokens={tokens} tone={notice.tone} message={notice.message} />
      ) : null}

      {/* Bottom Context-Sensitive KeyHint Footer */}
      <KeyHintBar
        tokens={tokens}
        hints={keyHints}
        rightText={footerRight}
        maxWidth={width}
      />
    </Box>
  );
}
