import type { ReactNode } from 'react';
import { Box, Text } from 'ink';
import {
  GLYPHS,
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
  width?: number | string;
  height?: number | string;
  flexGrow?: number;
  flexShrink?: number;
  paddingX?: number;
  paddingY?: number;
  children: ReactNode;
}

/**
 * Core Persistent Workbench panel.
 * Focused panels use Heavy borders (`bold`: ┏━┓) + accent header + ◉ indicator;
 * inactive panels use Light borders (`single`: ┌─┐) + muted header + ○ indicator.
 * Distinguishable even under NO_COLOR / monochrome terminals.
 */
export function Panel({
  tokens,
  title,
  shortcut,
  subtitle,
  rightMeta,
  focused = false,
  width,
  height,
  flexGrow,
  flexShrink,
  paddingX = 1,
  paddingY = 0,
  children,
}: PanelProps) {
  const borderStyle = focused ? 'bold' : 'single';
  const borderColor = focused ? tokens.border.active : tokens.border.inactive;
  const headerColor = focused ? tokens.accent.primary : tokens.fg.secondary;

  return (
    <Box
      flexDirection="column"
      borderStyle={borderStyle}
      borderColor={borderColor}
      backgroundColor={tokens.bg.surface}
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
            {focused ? GLYPHS.selected : GLYPHS.unselected}{' '}
            {shortcut ? `[${shortcut}] ` : ''}
            {title}
          </Text>
          {subtitle ? (
            <Text color={tokens.fg.muted}>
              {' '}
              {GLYPHS.dot} {subtitle}
            </Text>
          ) : null}
        </Box>
        {rightMeta ? (
          <Text color={focused ? tokens.fg.secondary : tokens.fg.muted}>{rightMeta}</Text>
        ) : null}
      </Box>
      <Box flexDirection="column" flexGrow={1} overflow="hidden">
        {children}
      </Box>
    </Box>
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
              : tokens.fg.muted;

  return (
    <Text color={color} bold={tone === 'accent' || tone === 'error'}>
      {glyph ?? DEFAULT_TONE_GLYPH[tone]} {label}
    </Text>
  );
}

export interface KeyHint {
  key: string;
  label: string;
}

export interface KeyHintBarProps {
  tokens: SemanticTokens;
  hints: readonly KeyHint[];
  rightText?: string;
  maxWidth?: number;
}

export function KeyHintBar({ tokens, hints, rightText, maxWidth }: KeyHintBarProps) {
  const joined = hints.map(h => `${h.key} ${h.label}`).join(` ${GLYPHS.separator} `);
  const displayLeft =
    maxWidth && maxWidth > 12
      ? truncateByWidth(joined, Math.max(10, maxWidth - (rightText ? rightText.length + 3 : 2)))
      : joined;

  return (
    <Box
      justifyContent="space-between"
      paddingX={1}
      backgroundColor={tokens.bg.elevated}
      overflow="hidden"
    >
      <Text color={tokens.fg.secondary} wrap="truncate-end">
        {displayLeft}
      </Text>
      {rightText ? (
        <Text color={tokens.fg.muted} wrap="truncate-end">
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
    <Box paddingX={1} backgroundColor={tokens.bg.elevated}>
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
    return <Text color={tokens.border.inactive}>{'─'.repeat(Math.max(4, width))}</Text>;
  }
  const side = Math.max(2, width - label.length - 4);
  return (
    <Text color={tokens.fg.muted} wrap="truncate-end">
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
      [{`${'█'.repeat(filled)}${'░'.repeat(empty)}`}] {String(pct).padStart(3, ' ')}%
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
      <Text color={tokens.fg.muted}>
        {GLYPHS.info} {title}
      </Text>
      {hint ? (
        <Text color={tokens.fg.muted} dimColor>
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
}

export function ListRow({
  tokens,
  selected,
  primary,
  secondary,
  right,
  width,
}: ListRowProps) {
  const marker = selected ? `${GLYPHS.pointer} ` : '  ';
  const textColor = selected ? tokens.accent.primary : tokens.fg.primary;
  const bgColor = selected && !tokens.noColor ? tokens.bg.selected : undefined;
  const maxPrimary = width ? Math.max(10, width - (right ? right.length + 6 : 4)) : undefined;
  const renderedPrimary = maxPrimary ? truncateByWidth(primary, maxPrimary) : primary;

  return (
    <Box justifyContent="space-between" backgroundColor={bgColor}>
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
        <Text color={selected ? tokens.fg.primary : tokens.fg.muted} wrap="truncate-end">
          {right}
        </Text>
      ) : null}
    </Box>
  );
}
