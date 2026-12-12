import { useEffect, useState, type ReactNode } from 'react';
import { Box, Text } from 'ink';
import { ClickableBox, ModalBackdrop } from './pointer.js';
import {
  displayWidth,
  GLYPHS,
  isReducedMotionEnv,
  padByWidth,
  truncateByWidth,
  type SemanticTokens,
} from './tokens.js';

export interface PanelProps {
  tokens: SemanticTokens;
  title: string;
  shortcut?: string;
  subtitle?: string;
  rightMeta?: string;
  focused?: boolean;
  /**
   * 'editorial' (default): borderless surface + left accent bar ▎ + hairline divider (no box-itis!)
   * 'rounded': trendy rounded card/modal border (╭─╮ ╰─╯) for modals, cards, and standalone dialogs
   */
  variant?: 'editorial' | 'rounded';
  width?: number | string;
  height?: number | string;
  flexGrow?: number;
  flexShrink?: number;
  paddingX?: number;
  paddingY?: number;
  children: ReactNode;
}

/**
 * Hybrid Workbench Panel:
 * - Default 'editorial' variant eliminates box-itis using Surface Elevation + left accent bar (▎) + clean typography.
 * - 'rounded' variant uses modern rounded corners (╭─╮ ╰─╯) for floating modals and cards.
 */
export function Panel({
  tokens,
  title,
  shortcut,
  subtitle,
  rightMeta,
  focused = false,
  variant = 'editorial',
  width,
  height,
  flexGrow,
  flexShrink,
  paddingX = 1,
  paddingY = 0,
  children,
}: PanelProps) {
  const isRounded = variant === 'rounded';
  const headerColor = focused ? tokens.accent.primary : tokens.ink.ink2;

  return (
    <Box
      flexDirection="column"
      borderStyle={isRounded ? 'round' : undefined}
      borderColor={
        isRounded ? (focused ? tokens.border.active : tokens.border.inactive) : undefined
      }
      borderBackgroundColor={isRounded ? tokens.surface.canvas : undefined}
      backgroundColor={tokens.surface.canvas}
      width={width}
      height={height}
      flexGrow={flexGrow}
      flexShrink={flexShrink}
      paddingX={paddingX}
      paddingY={paddingY}
      overflow="hidden"
    >
      <Box justifyContent="space-between" marginBottom={0}>
        <Box>
          <Text bold={focused} color={headerColor}>
            {focused ? `${GLYPHS.accentBar} ` : '  '}
            {shortcut ? `[${shortcut}] ` : ''}
            {title}
          </Text>
          {subtitle ? (
            <Text color={tokens.ink.ink3}>
              {' '}
              {GLYPHS.dot} {subtitle}
            </Text>
          ) : null}
        </Box>
        {rightMeta ? (
          <Text color={focused ? tokens.ink.ink2 : tokens.ink.ink4}>{rightMeta}</Text>
        ) : null}
      </Box>
      <Box flexDirection="column" flexGrow={1} overflow="hidden">
        {children}
      </Box>
    </Box>
  );
}

export interface SpaceCardProps {
  tokens: SemanticTokens;
  shortcut?: string;
  title: string;
  subtitle?: string;
  description: string;
  badge?: string;
  selected: boolean;
  variant?: 'flat' | 'rounded';
  width: number;
  height?: number;
  onClick?: () => void;
}

/**
 * Modern Borderless Surface-Elevation Space Tile (default 'flat') or optional 'rounded' card.
 * Uses surface elevation (card -> active) + left accent bar (▎) on selection instead of heavy boxes.
 */
export function SpaceCard({
  tokens,
  shortcut,
  title,
  subtitle,
  description,
  badge,
  selected,
  variant = 'flat',
  width,
  height = 5,
  onClick,
}: SpaceCardProps) {
  const isRounded = variant === 'rounded';
  const innerWidth = Math.max(12, width - (isRounded ? 4 : 4));
  const bgColor = isRounded
    ? tokens.surface.canvas
    : selected && !tokens.noColor
      ? tokens.surface.active
      : tokens.surface.card;
  const borderColor = selected ? tokens.border.active : tokens.border.inactive;
  const lead = selected ? `${GLYPHS.accentBar} ` : '  ';

  return (
    <ClickableBox
      onClick={onClick}
      borderStyle={isRounded ? 'round' : undefined}
      borderColor={isRounded ? borderColor : undefined}
      borderBackgroundColor={isRounded ? tokens.surface.canvas : undefined}
      backgroundColor={bgColor}
      width={width}
      height={height}
      paddingX={1}
      paddingY={isRounded ? 0 : 0}
      justifyContent="space-between"
      overflow="hidden"
    >
      <Box justifyContent="space-between">
        <Text
          bold={selected}
          inverse={selected && tokens.noColor}
          color={selected ? tokens.accent.primary : tokens.ink.ink1}
          wrap="truncate-end"
        >
          {isRounded ? (selected ? `${GLYPHS.pointer} ` : '') : lead}
          {shortcut ? `${shortcut} ` : ''}
          {truncateByWidth(
            title,
            Math.max(8, innerWidth - (badge ? displayWidth(badge) + 5 : 4)),
          )}
        </Text>
        {badge ? (
          <Box flexShrink={0}>
            <Text color={selected ? tokens.accent.primary : tokens.ink.ink3} wrap="truncate-end">
              {badge}
            </Text>
          </Box>
        ) : null}
      </Box>

      <Box flexDirection="column" flexGrow={1} justifyContent="center">
        <Text color={selected ? tokens.ink.ink2 : tokens.ink.ink3} wrap="truncate-end">
          {isRounded ? '' : lead}
          {truncateByWidth(description, Math.max(8, innerWidth - (isRounded ? 0 : 2)))}
        </Text>
        {subtitle ? (
          <Text color={tokens.ink.ink4} wrap="truncate-end">
            {isRounded ? '' : lead}
            {truncateByWidth(subtitle, Math.max(8, innerWidth - (isRounded ? 0 : 2)))}
          </Text>
        ) : null}
      </Box>

      {selected ? (
        <Box justifyContent="space-between">
          <Text color={tokens.accent.primary} wrap="truncate-end">
            {GLYPHS.accentBar} Enter 입장
          </Text>
        </Box>
      ) : null}
    </ClickableBox>
  );
}

export interface ActionButtonProps {
  tokens: SemanticTokens;
  label: string;
  shortcut?: string;
  active?: boolean;
  tone?: 'default' | 'accent' | 'danger';
  zIndex?: number;
  onClick?: () => void;
}

/**
 * Compact clickable button/pill for HUD bars and toolbars.
 */
export function ActionButton({
  tokens,
  label,
  shortcut,
  active = false,
  tone = 'default',
  zIndex = 0,
  onClick,
}: ActionButtonProps) {
  const accentColor =
    tone === 'danger' ? tokens.status.error : tokens.accent.primary;
  const labelColor = active
    ? accentColor
    : tone === 'danger'
      ? tokens.status.error
      : tone === 'accent'
        ? tokens.accent.primary
        : tokens.ink.ink2;

  return (
    <ClickableBox
      zIndex={zIndex}
      onClick={onClick}
      flexDirection="row"
      backgroundColor={active && !tokens.noColor ? tokens.surface.active : undefined}
      paddingX={1}
    >
      {shortcut ? (
        <Text color={active || tone !== 'default' ? accentColor : tokens.ink.ink4} bold={active}>
          {shortcut}{' '}
        </Text>
      ) : null}
      <Text
        bold={active || tone !== 'default'}
        inverse={active && tokens.noColor}
        color={labelColor}
      >
        {label}
      </Text>
    </ClickableBox>
  );
}

export type BadgeTone = 'success' | 'warning' | 'error' | 'info' | 'muted' | 'accent';

export interface StatusBadgeProps {
  tokens: SemanticTokens;
  tone: BadgeTone;
  label: string;
  glyph?: string;
}

const DEFAULT_TONE_GLYPH: Record<BadgeTone, string> = {
  success: GLYPHS.check,
  warning: GLYPHS.warn,
  error: GLYPHS.cross,
  info: GLYPHS.info,
  muted: GLYPHS.offline,
  accent: GLYPHS.online,
};

export function StatusBadge({ tokens, tone, label, glyph }: StatusBadgeProps) {
  const color =
    tone === 'success'
      ? tokens.status.success
      : tone === 'warning'
        ? tokens.status.warning
        : tone === 'error'
          ? tokens.status.error
          : tone === 'info'
            ? tokens.status.info
            : tone === 'accent'
              ? tokens.accent.primary
              : tokens.ink.ink3;

  return (
    <Text color={color} bold={tone === 'accent' || tone === 'error'}>
      {glyph ?? DEFAULT_TONE_GLYPH[tone]} {label}
    </Text>
  );
}

export interface KeyHint extends Pick<ActionButtonProps, 'active' | 'tone'> {
  key: string;
  label: string;
  onClick?: () => void;
}

export interface KeyHintBarProps {
  tokens: SemanticTokens;
  hints: readonly KeyHint[];
  rightText?: string;
  maxWidth?: number;
}

export function KeyHintBar({ tokens, hints, rightText, maxWidth }: KeyHintBarProps) {
  const rightWidth = rightText ? displayWidth(rightText) + 3 : 0;
  const leftBudget = maxWidth && maxWidth > 12 ? Math.max(12, maxWidth - rightWidth - 2) : Infinity;

  const widthOf = (hint: KeyHint) =>
    (hint.key ? displayWidth(hint.key) + 1 : 0) + displayWidth(hint.label);
  const desiredWidth = hints.reduce((sum, hint) => sum + widthOf(hint) + 2, -2);
  const gap = desiredWidth > leftBudget ? 1 : 2;
  const fittedHints: KeyHint[] = [];
  let usedWidth = 0;
  for (const hint of hints) {
    const itemWidth = widthOf(hint);
    const sepWidth = fittedHints.length > 0 ? gap : 0;
    if (fittedHints.length > 0 && usedWidth + sepWidth + itemWidth > leftBudget) {
      break;
    }
    fittedHints.push(hint);
    usedWidth += sepWidth + itemWidth;
  }

  return (
    <Box
      justifyContent="space-between"
      paddingX={1}
      backgroundColor={tokens.surface.rail}
      overflow="hidden"
    >
      <Box flexDirection="row" gap={gap} overflow="hidden">
        {fittedHints.map(h => (
          <ClickableBox
            key={`${h.key}-${h.label}`}
            onClick={h.onClick}
            flexDirection="row"
            backgroundColor={h.active && !tokens.noColor ? tokens.surface.active : undefined}
          >
            {h.key ? <Text color={tokens.accent.primary} bold>{h.key} </Text> : null}
            <Text
              color={
                h.tone === 'danger'
                  ? tokens.status.error
                  : h.tone === 'accent'
                    ? tokens.accent.primary
                    : tokens.ink.ink3
              }
              bold={h.active}
              inverse={h.active && tokens.noColor}
            >
              {h.label}
            </Text>
          </ClickableBox>
        ))}
      </Box>
      {rightText ? (
        <Box flexShrink={0}>
          <Text color={tokens.ink.ink4} wrap="truncate-end">
            {rightText}
          </Text>
        </Box>
      ) : null}
    </Box>
  );
}

export interface NoticeBannerProps {
  tokens: SemanticTokens;
  tone: 'success' | 'warning' | 'error' | 'info';
  message: string;
}

export function NoticeBanner({ tokens, tone, message }: NoticeBannerProps) {
  if (!message) return null;
  const color =
    tone === 'success'
      ? tokens.status.success
      : tone === 'warning'
        ? tokens.status.warning
        : tone === 'error'
          ? tokens.status.error
          : tokens.status.info;
  const icon = DEFAULT_TONE_GLYPH[tone];

  return (
    <Box paddingX={1} backgroundColor={tokens.surface.card}>
      <Text color={color} bold={tone === 'error' || tone === 'warning'} wrap="truncate-end">
        {icon} {message}
      </Text>
    </Box>
  );
}

export interface DividerProps {
  tokens: SemanticTokens;
  label?: string;
  width?: number;
}

export function Divider({ tokens, label, width = 36 }: DividerProps) {
  const safeWidth = Math.max(4, width);
  if (!label) {
    return <Text color={tokens.ink.ink5}>{'─'.repeat(safeWidth)}</Text>;
  }
  const clippedLabel = truncateByWidth(label, Math.max(4, safeWidth - 6));
  const side = Math.max(2, safeWidth - displayWidth(clippedLabel) - 4);
  return (
    <Text color={tokens.ink.ink4} wrap="truncate-end">
      ── {clippedLabel} {'─'.repeat(side)}
    </Text>
  );
}

export interface ProgressGaugeProps {
  tokens: SemanticTokens;
  ratio: number;
  width?: number;
  label?: string;
  tone?: 'accent' | 'success' | 'warning' | 'error';
}

export function ProgressGauge({
  tokens,
  ratio,
  width = 20,
  label,
  tone = 'accent',
}: ProgressGaugeProps) {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
  const filled = Math.round(clamped * width);
  const empty = Math.max(0, width - filled);
  const pct = Math.round(clamped * 100);
  const color =
    tone === 'success'
      ? tokens.status.success
      : tone === 'warning'
        ? tokens.status.warning
        : tone === 'error'
          ? tokens.status.error
          : tokens.accent.primary;

  return (
    <Text color={color}>
      {`${'█'.repeat(filled)}${'░'.repeat(empty)}`} {String(pct).padStart(3, ' ')}%
      {label ? ` ${label}` : ''}
    </Text>
  );
}

const SPARK_BLOCKS = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'] as const;

export function renderSparkline(values: readonly number[]): string {
  if (values.length === 0) return '────────';
  const max = Math.max(1, ...values);
  return values
    .map(v => {
      const idx = Math.min(
        SPARK_BLOCKS.length - 1,
        Math.max(0, Math.round((Math.max(0, v) / max) * (SPARK_BLOCKS.length - 1))),
      );
      return SPARK_BLOCKS[idx];
    })
    .join('');
}

export interface EmptyStateProps {
  tokens: SemanticTokens;
  title: string;
  hint?: string;
}

export function EmptyState({ tokens, title, hint }: EmptyStateProps) {
  return (
    <Box flexDirection="column" paddingY={1}>
      <Text color={tokens.ink.ink3}>
        {GLYPHS.info} {title}
      </Text>
      {hint ? (
        <Text color={tokens.ink.ink4}>
          {'  '}
          {hint}
        </Text>
      ) : null}
    </Box>
  );
}

export interface ListRowProps {
  tokens: SemanticTokens;
  selected: boolean;
  primary: string;
  secondary?: string;
  right?: string;
  width?: number;
  zIndex?: number;
  onClick?: () => void;
}

export function ListRow({
  tokens,
  selected,
  primary,
  secondary,
  right,
  width,
  zIndex = 0,
  onClick,
}: ListRowProps) {
  const marker = selected ? `${GLYPHS.accentBar} ` : '  ';
  const textColor = selected ? tokens.accent.primary : tokens.ink.ink1;
  const bgColor = selected && !tokens.noColor ? tokens.surface.active : undefined;
  const rightCols = right ? displayWidth(right) + 2 : 0;
  const leftBudget = width ? Math.max(10, width - rightCols - 2) : undefined;
  const combinedLeft = secondary ? `${primary} ${GLYPHS.dot} ${secondary}` : primary;
  const renderedLeft = leftBudget ? truncateByWidth(combinedLeft, leftBudget) : combinedLeft;

  return (
    <ClickableBox
      zIndex={zIndex}
      onClick={onClick}
      flexDirection="row"
      justifyContent="space-between"
      backgroundColor={bgColor}
    >
      <Text
        bold={selected}
        inverse={selected && tokens.noColor}
        color={textColor}
        wrap="truncate-end"
      >
        {marker}
        {renderedLeft}
      </Text>
      {right ? (
        <Box flexShrink={0}>
          <Text color={selected ? tokens.ink.ink2 : tokens.ink.ink4} wrap="truncate-end">
            {' '}
            {right}
          </Text>
        </Box>
      ) : null}
    </ClickableBox>
  );
}

export interface ScrollWindowResult {
  start: number;
  end: number;
  hasAbove: boolean;
  hasBelow: boolean;
  positionLabel: string;
}

/**
 * Deterministic scroll window calculation so the selected cursor is always visible
 * in lists of any length, across 80x24, 120x40, and 160x50 viewports.
 */
export function computeScrollWindow(
  total: number,
  cursor: number,
  visibleCount: number,
): ScrollWindowResult {
  const safeTotal = Math.max(0, total);
  const safeVisible = Math.max(1, visibleCount);
  if (safeTotal === 0) {
    return { start: 0, end: 0, hasAbove: false, hasBelow: false, positionLabel: '0/0' };
  }
  const clampedCursor = Math.max(0, Math.min(cursor, safeTotal - 1));
  const maxStart = Math.max(0, safeTotal - safeVisible);
  const half = Math.floor(safeVisible / 2);
  const start = Math.max(0, Math.min(clampedCursor - half, maxStart));
  const end = Math.min(safeTotal, start + safeVisible);
  const hasAbove = start > 0;
  const hasBelow = end < safeTotal;
  const arrows = `${hasAbove ? '↑' : ''}${hasBelow ? '↓' : ''}`;
  const positionLabel = arrows
    ? `${clampedCursor + 1}/${safeTotal} ${arrows}`
    : `${clampedCursor + 1}/${safeTotal}`;
  return { start, end, hasAbove, hasBelow, positionLabel };
}

export interface TabBarItem {
  id: string;
  shortcut?: string;
  label: string;
  compactLabel?: string;
  badge?: string;
}

export interface TabBarProps {
  tokens: SemanticTokens;
  items: readonly TabBarItem[];
  activeId: string;
  focused?: boolean;
  compact?: boolean;
  onSelect?: (id: string) => void;
}

export function TabBar({
  tokens,
  items,
  activeId,
  focused = false,
  compact = false,
  onSelect,
}: TabBarProps) {
  return (
    <Box flexDirection="row" gap={compact ? 1 : 2} height={1} flexShrink={0}>
      {items.map(item => {
        const isActive = item.id === activeId;
        const text = compact && item.compactLabel ? item.compactLabel : item.label;
        const label = `${item.shortcut ? `${item.shortcut} ` : ''}${text}${item.badge ? ` (${item.badge})` : ''}`;
        return (
          <ClickableBox
            key={item.id}
            onClick={onSelect ? () => onSelect(item.id) : undefined}
            flexDirection="row"
            flexShrink={0}
            paddingX={compact ? 0 : 1}
            backgroundColor={
              isActive && !tokens.noColor
                ? focused
                  ? tokens.surface.active
                  : tokens.surface.card
                : undefined
            }
          >
            <Text
              bold={isActive}
              underline={isActive && !focused && !tokens.noColor}
              inverse={isActive && (tokens.noColor || focused)}
              color={isActive ? tokens.accent.primary : tokens.ink.ink3}
            >
              {isActive ? `${GLYPHS.accentBar} ` : ''}
              {label}
            </Text>
          </ClickableBox>
        );
      })}
    </Box>
  );
}

export interface KeyValueRowProps {
  tokens: SemanticTokens;
  label: string;
  value: string;
  labelWidth?: number;
  maxWidth?: number;
  valueColor?: string;
}

export function KeyValueRow({
  tokens,
  label,
  value,
  labelWidth = 10,
  maxWidth,
  valueColor,
}: KeyValueRowProps) {
  const paddedLabel = padByWidth(label, labelWidth);
  const valueBudget = maxWidth ? Math.max(8, maxWidth - labelWidth - 2) : undefined;
  const shownValue = valueBudget ? truncateByWidth(value, valueBudget) : value;

  return (
    <Box flexDirection="row" overflow="hidden">
      <Box flexShrink={0}>
        <Text color={tokens.ink.ink3}>{paddedLabel} </Text>
      </Box>
      <Text color={valueColor ?? tokens.ink.ink1} wrap="truncate-end">
        {shownValue}
      </Text>
    </Box>
  );
}

const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'] as const;

export interface LoadingStateProps {
  tokens: SemanticTokens;
  label: string;
  hint?: string;
}

export function LoadingState({ tokens, label, hint }: LoadingStateProps) {
  const reducedMotion = isReducedMotionEnv();
  const [frame, setFrame] = useState(0);

  useEffect(() => {
    if (reducedMotion) return;
    const timer = setInterval(() => {
      setFrame(prev => (prev + 1) % SPINNER_FRAMES.length);
    }, 120);
    return () => clearInterval(timer);
  }, [reducedMotion]);

  const glyph = reducedMotion ? '◌' : SPINNER_FRAMES[frame]!;
  return (
    <Box flexDirection="column" paddingY={1}>
      <Text color={tokens.accent.primary}>
        {glyph} {label}
      </Text>
      {hint ? (
        <Text color={tokens.ink.ink4}>
          {'  '}
          {hint}
        </Text>
      ) : null}
    </Box>
  );
}

export interface ErrorStateProps {
  tokens: SemanticTokens;
  title: string;
  detail?: string;
  hint?: string;
}

export function ErrorState({ tokens, title, detail, hint }: ErrorStateProps) {
  return (
    <Box flexDirection="column" paddingY={1}>
      <Text bold color={tokens.status.error}>
        {GLYPHS.cross} {title}
      </Text>
      {detail ? (
        <Text color={tokens.ink.ink2} wrap="wrap">
          {'  '}
          {detail}
        </Text>
      ) : null}
      {hint ? (
        <Text color={tokens.ink.ink4}>
          {'  '}
          {hint}
        </Text>
      ) : null}
    </Box>
  );
}

export interface ModalFrameProps {
  tokens: SemanticTokens;
  title: string;
  subtitle?: string;
  shortcut?: string;
  rightMeta?: string;
  width: number;
  height: number;
  modalWidth?: number;
  onDismiss?: () => void;
  children: ReactNode;
}

export function ModalFrame({
  tokens,
  title,
  subtitle,
  shortcut,
  rightMeta,
  width,
  height,
  modalWidth,
  onDismiss,
  children,
}: ModalFrameProps) {
  const resolvedWidth = modalWidth ?? Math.max(44, Math.min(72, width - 6));
  return (
    <ModalBackdrop
      width={width}
      height={height}
      backgroundColor={tokens.surface.canvas}
      onDismiss={onDismiss}
    >
      <ClickableBox zIndex={110} onClick={() => {}} onWheel={() => {}}>
        <Panel
          tokens={tokens}
          variant="rounded"
          title={title}
          subtitle={subtitle}
          shortcut={shortcut}
          rightMeta={rightMeta}
          focused
          width={resolvedWidth}
          paddingX={2}
          paddingY={1}
        >
          {children}
        </Panel>
      </ClickableBox>
    </ModalBackdrop>
  );
}

export interface SectionHeaderProps {
  tokens: SemanticTokens;
  title: string;
  meta?: string;
}

export function SectionHeader({ tokens, title, meta }: SectionHeaderProps) {
  return (
    <Box justifyContent="space-between" marginTop={0}>
      <Text bold color={tokens.ink.ink2} wrap="truncate-end">
        {title}
      </Text>
      {meta ? (
        <Box flexShrink={0}>
          <Text color={tokens.ink.ink4} wrap="truncate-end">
            {meta}
          </Text>
        </Box>
      ) : null}
    </Box>
  );
}

export interface PillButtonProps {
  tokens: SemanticTokens;
  label: string;
  shortcut?: string;
  primary?: boolean;
  focused?: boolean;
  zIndex?: number;
  onClick?: () => void;
}

/**
 * Modern solid/ghost pill button inspired by OpenCode & Crush.
 */
export function PillButton({
  tokens,
  label,
  shortcut,
  primary = false,
  focused = false,
  zIndex = 0,
  onClick,
}: PillButtonProps) {
  const isSolid = primary || focused;
  const bgColor = tokens.noColor
    ? undefined
    : isSolid
      ? tokens.accent.primary
      : tokens.surface.card;
  const fgColor = tokens.noColor
    ? undefined
    : isSolid
      ? tokens.accent.foreground
      : tokens.ink.ink2;

  return (
    <ClickableBox
      zIndex={zIndex}
      onClick={onClick}
      flexDirection="row"
      backgroundColor={bgColor}
      paddingX={1}
    >
      <Text bold={isSolid} inverse={isSolid && tokens.noColor} color={fgColor}>
        {focused ? `${GLYPHS.pointer} ` : ''}
        {label}
        {shortcut ? `  ${shortcut}` : ''}
      </Text>
    </ClickableBox>
  );
}

export interface PillTagProps {
  tokens: SemanticTokens;
  label: string;
  tone?: 'accent' | 'muted' | 'success' | 'warning' | 'error';
}

export function PillTag({ tokens, label, tone = 'muted' }: PillTagProps) {
  const color =
    tone === 'accent'
      ? tokens.accent.primary
      : tone === 'success'
        ? tokens.status.success
        : tone === 'warning'
          ? tokens.status.warning
          : tone === 'error'
            ? tokens.status.error
            : tokens.ink.ink2;

  return (
    <Box backgroundColor={tokens.noColor ? undefined : tokens.surface.active} paddingX={1}>
      <Text color={color} bold={tone === 'accent'}>
        {label}
      </Text>
    </Box>
  );
}

export interface FlatFieldProps {
  tokens: SemanticTokens;
  label?: string;
  value: string;
  placeholder?: string;
  rightHint?: string;
  focused?: boolean;
  width?: number;
  onClick?: () => void;
}

/**
 * Borderless surface-elevated input field with left accent focus bar (▎).
 */
export function FlatField({
  tokens,
  label,
  value,
  placeholder = '',
  rightHint,
  focused = false,
  width,
  onClick,
}: FlatFieldProps) {
  const bg = tokens.noColor
    ? undefined
    : focused
      ? tokens.surface.active
      : tokens.surface.card;
  const innerBudget = width ? Math.max(8, width - (rightHint ? displayWidth(rightHint) + 6 : 5)) : undefined;
  const shown = value || placeholder;
  const clipped = innerBudget ? truncateByWidth(shown, innerBudget) : shown;

  return (
    <Box flexDirection="column" width={width}>
      {label ? (
        <Text color={focused ? tokens.accent.primary : tokens.ink.ink3} bold={focused}>
          {label}
        </Text>
      ) : null}
      <ClickableBox
        onClick={onClick}
        flexDirection="row"
        justifyContent="space-between"
        backgroundColor={bg}
        paddingX={1}
        overflow="hidden"
      >
        <Text color={value ? tokens.ink.ink1 : tokens.ink.ink4} wrap="truncate-end">
          <Text color={focused ? tokens.accent.primary : tokens.ink.ink5} bold={focused}>
            {focused ? `${GLYPHS.accentBar} ` : '  '}
          </Text>
          {clipped}
          {focused ? <Text color={tokens.accent.primary}>█</Text> : null}
        </Text>
        {rightHint ? (
          <Box flexShrink={0}>
            <Text color={tokens.ink.ink4}> {rightHint}</Text>
          </Box>
        ) : null}
      </ClickableBox>
    </Box>
  );
}

const BIG_DIGIT_GLYPHS: Record<string, readonly [string, string, string]> = {
  '0': ['▄▀▀▄', '█  █', ' ▀▀ '],
  '1': [' ▄█ ', '  █ ', ' ▄█▄'],
  '2': ['▄▀▀▄', '  ▄▀', '█▄▄▄'],
  '3': ['▄▀▀▄', '  ▀▄', '▀▄▄▀'],
  '4': ['▄  ▄', '█▄▄█', '   █'],
  '5': ['█▀▀▀', '▀▀▀▄', '▀▄▄▀'],
  '6': ['▄▀▀▄', '█▄▄▄', '▀▄▄▀'],
  '7': ['▀▀▀█', '  ▄▀', '  █ '],
  '8': ['▄▀▀▄', '▄▀▀▄', '▀▄▄▀'],
  '9': ['▄▀▀▄', '▀▄▄█', ' ▄▄▀'],
  ':': [' ▄ ', '   ', ' ▀ '],
};

export function renderBigDigitLines(text: string): [string, string, string] {
  const rows: [string[], string[], string[]] = [[], [], []];
  for (const ch of text) {
    const g = BIG_DIGIT_GLYPHS[ch] ?? ['   ', '   ', '   '];
    rows[0].push(g[0]);
    rows[1].push(g[1]);
    rows[2].push(g[2]);
  }
  return [rows[0].join(' '), rows[1].join(' '), rows[2].join(' ')];
}

export function BigDigits({
  tokens,
  text,
  tone = 'accent',
}: {
  tokens: SemanticTokens;
  text: string;
  tone?: 'accent' | 'primary' | 'success';
}) {
  const [r0, r1, r2] = renderBigDigitLines(text);
  const color =
    tone === 'success'
      ? tokens.status.success
      : tone === 'primary'
        ? tokens.ink.ink1
        : tokens.accent.primary;

  return (
    <Box
      flexDirection="column"
      alignItems="center"
      backgroundColor={tokens.noColor ? undefined : tokens.surface.card}
      paddingX={2}
      paddingY={0}
      overflow="hidden"
    >
      <Text bold color={color} wrap="truncate-end">{r0}</Text>
      <Text bold color={color} wrap="truncate-end">{r1}</Text>
      <Text bold color={color} wrap="truncate-end">{r2}</Text>
    </Box>
  );
}
