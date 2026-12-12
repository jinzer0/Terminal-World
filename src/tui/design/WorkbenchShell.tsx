import { createContext, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { Box, Text } from 'ink';
import { ClickableBox } from './pointer.js';
import { KeyHintBar, NoticeBanner, type KeyHint, type KeyHintBarProps } from './primitives.js';
import {
  displayWidth,
  GLYPHS,
  LAYOUT,
  resolveBreakpoint,
  truncateByWidth,
  type SemanticTokens,
} from './tokens.js';

const FooterContext = createContext<((hints: readonly KeyHint[] | null) => void) | null>(null);

/** Standalone screens must reserve a row for their inline footer. */
export function useContentHeight(height: number): number {
  return useContext(FooterContext) ? height : height - 1;
}

type FooterHintsProps = Omit<KeyHintBarProps, 'hints' | 'rightText'> & {
  hints: readonly (KeyHint | false | null | undefined)[];
};

/** Publish the current view's actions to the shell, or render inline when used standalone. */
export function FooterHints({ hints, ...props }: FooterHintsProps) {
  const publish = useContext(FooterContext);
  const visible = useMemo(
    () => hints.filter((hint): hint is KeyHint => Boolean(hint)),
    [hints],
  );
  useLayoutEffect(() => {
    if (!publish) return;
    publish(visible);
    return () => publish(null);
  }, [publish, visible]);

  return publish ? null : <KeyHintBar {...props} hints={visible} />;
}

export interface RailNavItem {
  id: string;
  shortcut: string;
  label: string;
  badge?: string;
  active: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
  onActivate?: () => void;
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
  focusTimerNode?: ReactNode;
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
export const INSPECTOR_WIDTH = 28;

export function computeStageDimensions(
  columns: number,
  rows: number,
  options: {
    railVisible: boolean;
    inspectorVisible: boolean;
    hasNotice: boolean;
    narrowDrawerOpen?: boolean;
  },
): {
  stageWidth: number;
  stageHeight: number;
  bodyWidth: number;
  showRail: boolean;
  showInspector: boolean;
} {
  const bp = resolveBreakpoint(columns);
  const bodyWidth = Math.min(columns, LAYOUT.maxContentWidth);
  const showRail = (options.railVisible && bp !== 'narrow') || Boolean(bp === 'narrow' && options.narrowDrawerOpen);
  const showInspector = options.inspectorVisible && (bp === 'wide' || bp === 'ultrawide');
  const railCols = showRail ? RAIL_WIDTH : 0;
  const inspectorCols = showInspector ? INSPECTOR_WIDTH : 0;
  const chromeRows = 2 + (options.hasNotice ? 1 : 0); // top HUD (1) + footer (1) + optional notice (1)

  return {
    stageWidth: Math.max(30, bodyWidth - railCols - inspectorCols),
    stageHeight: Math.max(12, rows - chromeRows),
    bodyWidth,
    showRail,
    showInspector,
  };
}

/**
 * Direction C Hybrid Workbench Shell:
 * - Zero Box-itis: Left Surface Rail, Editorial Main Stage, and Right Inspector
 *   are separated by Surface Elevation (rail vs canvas) and subtle spacing rather than nested boxes.
 * - Full Mouse + Keyboard interactivity on rail entries and footer actions.
 */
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
  inspectorTitle = '정보',
  inspectorVisible = false,
  notice,
  keyHints,
  footerRight,
  overlay,
  children,
}: WorkbenchShellProps) {
  const [screenHints, setScreenHints] = useState<readonly KeyHint[] | null>(null);
  // Local shortcuts take precedence. Keep distinct global actions clickable
  // without advertising an overridden key (e.g. Esc returns to a list).
  const footerHints = [...(screenHints ?? [])];
  for (const hint of keyHints) {
    if (hint.onClick && screenHints?.some(local => local.onClick === hint.onClick)) continue;
    if (screenHints?.some(local => local.key.split('/').includes(hint.key))) {
      if (hint.onClick) footerHints.push({ ...hint, key: '' });
    } else {
      footerHints.push(hint);
    }
  }
  const bp = resolveBreakpoint(width);
  const bodyWidth = Math.min(width, LAYOUT.maxContentWidth);
  const showRail = railVisible && bp !== 'narrow';
  const showNarrowDrawer = railVisible && bp === 'narrow' && railFocused;
  const showInspector = Boolean(inspector) && inspectorVisible && (bp === 'wide' || bp === 'ultrawide');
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
  const presenceSummary = presenceParts.join('  ');

  const leftHud = `${GLYPHS.diamond} TERMINAL WORLD  /  ${hud.viewBadge}`;
  const rightHudParts = [
    presenceSummary,
    !hud.focusTimerNode && hud.focusTimerText ? `${GLYPHS.timer} ${hud.focusTimerText}` : '',
    `@${hud.nickname}${hud.isGuest ? '(게스트)' : ''}`,
    `[${hud.themeLabel}]`,
  ].filter(Boolean);
  const rightHud = rightHudParts.join(`  ${GLYPHS.dot}  `);
  const hudInnerWidth = Math.max(40, width - 4);
  const rightTimerReserve = hud.focusTimerNode ? 14 : 0;
  const rightDesired = Math.min(
    Math.floor(hudInnerWidth * 0.56),
    displayWidth(rightHud) + rightTimerReserve,
  );
  const leftBudget = Math.max(18, hudInnerWidth - rightDesired - 2);
  const rightBudget = Math.max(16, hudInnerWidth - Math.min(displayWidth(leftHud), leftBudget) - rightTimerReserve - 2);

  const renderRailContent = () => (
    <Box
      flexDirection="column"
      width={RAIL_WIDTH}
      height={bodyHeight}
      backgroundColor={tokens.surface.rail}
      paddingX={1}
      paddingY={1}
      flexShrink={0}
      overflow="hidden"
    >
      <Box justifyContent="space-between" marginBottom={1}>
        <Text bold color={railFocused ? tokens.accent.primary : tokens.ink.ink3}>
          {railFocused ? `${GLYPHS.accentBar} ` : '  '}공간
        </Text>
        <Text color={tokens.ink.ink4}>[</Text>
      </Box>

      {railItems.map((item, idx) => {
        const isCursor = railFocused && idx === railCursor;
        const highlighted = isCursor || item.active;
        const color = item.disabled
          ? tokens.ink.ink4
          : highlighted
            ? tokens.accent.primary
            : tokens.ink.ink2;
        const bgColor =
          isCursor && !tokens.noColor
            ? tokens.surface.active
            : item.active && !tokens.noColor
              ? tokens.surface.card
              : undefined;

        return (
          <Box key={item.id} flexDirection="column">
            {item.dividerBefore ? (
              <Box marginY={0}>
                <Text color={tokens.ink.ink5}>{'─'.repeat(RAIL_WIDTH - 2)}</Text>
              </Box>
            ) : null}
            <ClickableBox
              enabled={!item.disabled}
              onClick={item.onActivate}
              flexDirection="row"
              justifyContent="space-between"
              backgroundColor={bgColor}
            >
              <Text
                bold={highlighted}
                inverse={isCursor && tokens.noColor}
                dimColor={item.disabled}
                color={color}
                wrap="truncate-end"
              >
                {item.active ? GLYPHS.accentBar : isCursor ? GLYPHS.pointer : ' '} {item.shortcut}{' '}
                {truncateByWidth(
                  item.label,
                  Math.max(6, RAIL_WIDTH - 7 - (item.badge ? displayWidth(item.badge) + 2 : 0)),
                )}
              </Text>
              {item.badge ? (
                <Box flexShrink={0}>
                  <Text color={highlighted ? tokens.accent.primary : tokens.ink.ink4}>
                    {item.badge}
                  </Text>
                </Box>
              ) : null}
            </ClickableBox>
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
      backgroundColor={tokens.surface.canvas}
    >
      {overlay ? (
        <Box
          flexDirection="column"
          width={width}
          height={height}
          backgroundColor={tokens.surface.canvas}
        >
          {overlay}
        </Box>
      ) : null}

      <Box
        display={overlay ? 'none' : 'flex'}
        flexDirection="column"
        width={width}
        height={height}
        backgroundColor={tokens.surface.canvas}
      >
        {/* Top Persistent HUD Bar */}
        <Box
          justifyContent="space-between"
          paddingX={2}
          backgroundColor={tokens.surface.rail}
          overflow="hidden"
        >
          <Text bold color={tokens.accent.primary} wrap="truncate-end">
            {truncateByWidth(leftHud, leftBudget)}
          </Text>
          <Box flexDirection="row" flexShrink={0}>
            {hud.focusTimerNode ? (
              <Box flexDirection="row" flexShrink={0}>
                {hud.focusTimerNode}
                <Text color={tokens.ink.ink4}>  {GLYPHS.dot}  </Text>
              </Box>
            ) : null}
            <Text color={tokens.ink.ink2} wrap="truncate-end">
              {truncateByWidth(rightHud, rightBudget)}
            </Text>
          </Box>
        </Box>

        {/* Main Workbench Body (centered on ultrawide > 160 cols for comfortable reading measure) */}
        <Box
          flexDirection="row"
          width={width}
          height={bodyHeight}
          justifyContent="center"
          backgroundColor={tokens.surface.canvas}
          overflow="hidden"
        >
          <Box flexDirection="row" width={bodyWidth} height={bodyHeight} overflow="hidden">
            {showRail || showNarrowDrawer ? renderRailContent() : null}

            <Box
              flexDirection="column"
              flexGrow={1}
              height={bodyHeight}
              backgroundColor={tokens.surface.canvas}
              overflow="hidden"
            >
              <FooterContext.Provider value={setScreenHints}>{children}</FooterContext.Provider>
            </Box>

            {showInspector ? (
              <Box
                flexDirection="column"
                width={INSPECTOR_WIDTH}
                height={bodyHeight}
                backgroundColor={tokens.surface.rail}
                paddingX={1}
                paddingY={1}
                flexShrink={0}
                overflow="hidden"
              >
                <Box justifyContent="space-between" marginBottom={1}>
                  <Text bold color={tokens.ink.ink3}>
                    {inspectorTitle}
                  </Text>
                  <Text color={tokens.ink.ink4}>i</Text>
                </Box>
                {inspector}
              </Box>
            ) : null}
          </Box>
        </Box>

        {/* Durable Inline Notice Banner */}
        {notice?.message ? (
          <NoticeBanner tokens={tokens} tone={notice.tone} message={notice.message} />
        ) : null}

        {/* Bottom Context-Sensitive KeyHint Footer */}
        <KeyHintBar
          tokens={tokens}
          hints={railFocused ? [
            { key: '↑↓', label: '공간 선택' },
            { key: 'Enter', label: '이동', onClick: railItems[railCursor]?.onActivate },
            { key: 'Tab/Esc', label: '화면 복귀' },
            { key: '?', label: '도움말' },
          ] : footerHints}
          rightText={footerRight}
          maxWidth={width}
        />
      </Box>
    </Box>
  );
}
