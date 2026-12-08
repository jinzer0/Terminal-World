import { useEffect, useState } from 'react';
import { Box, Text, useInput, usePaste } from 'ink';
import { inputActions } from '../../ui/Input.js';
import { ClickableBox } from '../design/pointer.js';
import { GLYPHS, resolveDesignTokens, truncateByWidth, type SemanticTokens } from '../design/tokens.js';
import type { ThemePalette } from './Themes.js';

export interface SecretInputProps {
  value: string;
  onChange: (next: string) => void;
  focused: boolean;
  disabled?: boolean;
  placeholder?: string;
  width?: number;
  maskChar?: string;
  maxLength?: number;
  compact?: boolean;
  tokens?: SemanticTokens;
  theme?: ThemePalette;
  onFocus?: () => void;
  onSubmit?: () => void;
  onEscape?: () => void;
}

const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/gu;

function sanitizeSecret(raw: string): string {
  return raw.replace(CONTROL_CHARS, '');
}

export function SecretInput({
  value,
  onChange,
  focused,
  disabled = false,
  placeholder = '비밀 입력',
  width = 36,
  maskChar = '*',
  maxLength = 64,
  compact = false,
  tokens,
  theme,
  onFocus,
  onSubmit,
  onEscape,
}: SecretInputProps) {
  const t = tokens ?? resolveDesignTokens(theme?.id ?? 'dark');
  const [cursor, setCursor] = useState(() => Array.from(value).length);
  const points = Array.from(value);
  const clampedCursor = Math.max(0, Math.min(cursor, points.length));

  useEffect(() => {
    setCursor(prev => Math.max(0, Math.min(prev, Array.from(value).length)));
  }, [value]);

  const applySecret = (nextRaw: string, nextCursor: number) => {
    const cleaned = sanitizeSecret(nextRaw);
    if (Array.from(cleaned).length > maxLength) return;
    onChange(cleaned);
    setCursor(Math.max(0, Math.min(nextCursor, Array.from(cleaned).length)));
  };

  usePaste(
    pasted => {
      if (!focused || disabled) return;
      const cleaned = sanitizeSecret(pasted);
      if (!cleaned) return;
      const before = points.slice(0, clampedCursor).join('');
      const after = points.slice(clampedCursor).join('');
      applySecret(`${before}${cleaned}${after}`, clampedCursor + Array.from(cleaned).length);
    },
    { isActive: focused && !disabled },
  );

  useInput(
    (input, key) => {
      if (!focused || disabled) return;
      const actions = inputActions(input, key);
      for (const action of actions) {
        if (action.kind === 'submit') {
          onSubmit?.();
          return;
        }
        if (action.kind === 'escape') {
          onEscape?.();
          return;
        }
        if (action.kind === 'backspace') {
          if (clampedCursor > 0) {
            const next = [...points.slice(0, clampedCursor - 1), ...points.slice(clampedCursor)].join('');
            applySecret(next, clampedCursor - 1);
          }
          return;
        }
        if (action.kind === 'delete') {
          if (clampedCursor < points.length) {
            const next = [...points.slice(0, clampedCursor), ...points.slice(clampedCursor + 1)].join('');
            applySecret(next, clampedCursor);
          }
          return;
        }
        if (action.kind === 'left') {
          setCursor(Math.max(0, clampedCursor - 1));
          return;
        }
        if (action.kind === 'right') {
          setCursor(Math.min(points.length, clampedCursor + 1));
          return;
        }
        if (action.kind === 'home') {
          setCursor(0);
          return;
        }
        if (action.kind === 'end') {
          setCursor(points.length);
          return;
        }
        if (action.kind === 'text') {
          const clean = sanitizeSecret(action.text);
          if (!clean) continue;
          const before = points.slice(0, clampedCursor).join('');
          const after = points.slice(clampedCursor).join('');
          applySecret(`${before}${clean}${after}`, clampedCursor + Array.from(clean).length);
        }
      }
    },
    { isActive: focused && !disabled },
  );

  const visibleCols = Math.max(4, width - (compact ? 4 : 4));
  const masked = maskChar.repeat(points.length);
  const windowStart = Math.max(0, clampedCursor - visibleCols + 1);
  const shownMask = masked.slice(windowStart, windowStart + visibleCols);
  const relCursor = clampedCursor - windowStart;
  const before = shownMask.slice(0, relCursor);
  const current = shownMask[relCursor] ?? ' ';
  const after = shownMask.slice(relCursor + 1);

  const renderContent = () => {
    if (points.length === 0 && !focused) {
      return (
        <Text color={t.ink.ink4} wrap="truncate-end">
          {truncateByWidth(placeholder, visibleCols)}
        </Text>
      );
    }
    if (!focused) {
      return (
        <Text color={t.ink.ink1} wrap="truncate-end">
          {shownMask}
        </Text>
      );
    }
    return (
      <Box>
        <Text color={t.ink.ink1}>{before}</Text>
        <Text inverse color={t.accent.primary}>
          {current}
        </Text>
        <Text color={t.ink.ink1}>{after}</Text>
      </Box>
    );
  };

  if (compact) {
    return (
      <ClickableBox
        onClick={onFocus}
        flexDirection="row"
        width={width}
        backgroundColor={focused && !t.noColor ? t.surface.active : t.surface.card}
        paddingX={1}
        overflow="hidden"
      >
        <Text color={focused ? t.accent.primary : t.ink.ink4} bold={focused}>
          {focused ? `${GLYPHS.accentBar} ` : '  '}
        </Text>
        {renderContent()}
      </ClickableBox>
    );
  }

  return (
    <ClickableBox
      onClick={onFocus}
      width={width}
      borderStyle="round"
      borderColor={focused ? t.border.active : t.border.inactive}
      borderBackgroundColor={t.surface.canvas}
      backgroundColor={t.surface.canvas}
      paddingX={1}
      overflow="hidden"
    >
      {renderContent()}
    </ClickableBox>
  );
}
