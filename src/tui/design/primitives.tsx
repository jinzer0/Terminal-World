import type { ReactNode } from 'react';
import { Box, Text } from 'ink';
import { ClickableBox } from './pointer.js';
import { GLYPHS, truncateByWidth, type SemanticTokens } from './tokens.js';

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
  width: number;
  height?: number;
  onClick?: () => void;
}

/**
 * Interactive Rounded Space Card (╭─╮ ╰─╯) supporting both keyboard selection and mouse click.
 */
export function SpaceCard({
  tokens,
  shortcut,
  title,
  subtitle,
  description,
  badge,
  selected,
  width,
  height = 6,
  onClick,
}: SpaceCardProps) {
  const innerWidth = Math.max(12, width - 4);
  const borderColor = selected ? tokens.border.active : tokens.border.inactive;

  return (
    <ClickableBox
      onClick={onClick}
      borderStyle="round"
      borderColor={borderColor}
      borderBackgroundColor={tokens.surface.canvas}
      backgroundColor={tokens.surface.canvas}
      width={width}
      height={height}
      paddingX={1}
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
          {selected ? `${GLYPHS.pointer} ` : ''}
          {shortcut ? `[${shortcut}] ` : ''}
          {truncateByWidth(title, Math.max(8, innerWidth - (badge ? badge.length + 5 : 4)))}
        </Text>
        {badge ? (
          <Text color={selected ? tokens.accent.primary : tokens.ink.ink3} wrap="truncate-end">
            {badge}
          </Text>
        ) : null}
      </Box>

      <Box flexDirection="column" flexGrow={1} justifyContent="center">
        <Text color={selected ? tokens.ink.ink2 : tokens.ink.ink3} wrap="truncate-end">
          {truncateByWidth(description, innerWidth)}
        </Text>
        {subtitle ? (
          <Text color={tokens.ink.ink4} wrap="truncate-end">
            {truncateByWidth(subtitle, innerWidth)}
          </Text>
        ) : null}
      </Box>

      <Box justifyContent="space-between">
        <Text color={selected ? tokens.accent.primary : tokens.ink.ink4} wrap="truncate-end">
          {selected ? `${GLYPHS.accentBar} Enter / 클릭으로 입장` : '클릭 · Enter'}
        </Text>
      </Box>
    </ClickableBox>
  );
}

export interface ActionButtonProps {
  tokens: SemanticTokens;
  label: string;
  shortcut?: string;
  active?: boolean;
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
  onClick,
}: ActionButtonProps) {
  return (
    <ClickableBox
      onClick={onClick}
      flexDirection="row"
      backgroundColor={active ? tokens.surface.active : undefined}
      paddingX={1}
    >
      {shortcut ? (
        <Text color={active ? tokens.accent.primary : tokens.ink.ink4} bold={active}>
          {shortcut}{' '}
        </Text>
      ) : null}
      <Text
        bold={active}
        inverse={active && tokens.noColor}
        color={active ? tokens.accent.primary : tokens.ink.ink2}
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

export interface KeyHint {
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
  const hasInteractive = hints.some(h => Boolean(h.onClick));
  if (hasInteractive) {
    return (
      <Box
        justifyContent="space-between"
        paddingX={1}
        backgroundColor={tokens.surface.rail}
        overflow="hidden"
      >
        <Box flexDirection="row" gap={1} overflow="hidden">
          {hints.map(h => (
            <ClickableBox key={`${h.key}-${h.label}`} onClick={h.onClick} flexDirection="row">
              <Text color={tokens.accent.primary} bold>
                {h.key}
              </Text>
              <Text color={tokens.ink.ink3}> {h.label}</Text>
            </ClickableBox>
          ))}
        </Box>
        {rightText ? (
          <Text color={tokens.ink.ink4} wrap="truncate-end">
            {rightText}
          </Text>
        ) : null}
      </Box>
    );
  }

  const joined = hints.map(h => `${h.key} ${h.label}`).join(`  ${GLYPHS.dot}  `);
  const displayLeft =
    maxWidth && maxWidth > 12
      ? truncateByWidth(joined, Math.max(10, maxWidth - (rightText ? rightText.length + 3 : 2)))
      : joined;

  return (
    <Box
      justifyContent="space-between"
      paddingX={1}
      backgroundColor={tokens.surface.rail}
      overflow="hidden"
    >
      <Text color={tokens.ink.ink3} wrap="truncate-end">
        {displayLeft}
      </Text>
      {rightText ? (
        <Text color={tokens.ink.ink4} wrap="truncate-end">
          {rightText}
        </Text>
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
  if (!label) {
    return <Text color={tokens.ink.ink5}>{'─'.repeat(Math.max(4, width))}</Text>;
  }
  const side = Math.max(2, width - label.length - 4);
  return (
    <Text color={tokens.ink.ink4} wrap="truncate-end">
      ── {label} {'─'.repeat(side)}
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
  onClick?: () => void;
}

export function ListRow({
  tokens,
  selected,
  primary,
  secondary,
  right,
  width,
  onClick,
}: ListRowProps) {
  const marker = selected ? `${GLYPHS.accentBar} ` : '  ';
  const textColor = selected ? tokens.accent.primary : tokens.ink.ink1;
  const bgColor = selected && !tokens.noColor ? tokens.surface.active : undefined;
  const maxPrimary = width ? Math.max(10, width - (right ? right.length + 6 : 4)) : undefined;
  const renderedPrimary = maxPrimary ? truncateByWidth(primary, maxPrimary) : primary;

  return (
    <ClickableBox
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
        {renderedPrimary}
        {secondary ? ` · ${secondary}` : ''}
      </Text>
      {right ? (
        <Text color={selected ? tokens.ink.ink2 : tokens.ink.ink4} wrap="truncate-end">
          {right}
        </Text>
      ) : null}
    </ClickableBox>
  );
}
