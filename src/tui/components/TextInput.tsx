import { useEffect, useState } from 'react';
import { Box, Text, useInput, usePaste } from 'ink';
import { ClickableBox } from '../design/pointer.js';
import {
  displayWidth,
  GLYPHS,
  resolveDesignTokens,
  sliceByWidth,
  splitGraphemes,
  truncateByWidth,
  type SemanticTokens,
} from '../design/tokens.js';

const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/gu;

function sanitizeSingleLine(raw: string): string {
  return raw.replace(/\r\n?/g, ' ').replace(CONTROL_CHARS, '').normalize('NFC');
}

export interface TextInputProps {
  value: string;
  onChange: (next: string) => void;
  focused: boolean;
  disabled?: boolean;
  placeholder?: string;
  prefix?: string;
  rightHint?: string;
  maxLength?: number;
  showCounter?: boolean;
  width: number;
  tokens?: SemanticTokens;
  onFocus?: () => void;
  onSubmit?: () => void;
  onEscape?: () => void;
}

/**
 * Shared single-line terminal input with grapheme-safe cursor movement
 * (←/→, Home/End, Ctrl+A/E/U, Backspace/Delete, bracketed paste) and optional counter.
 */
export function TextInput({
  value,
  onChange,
  focused,
  disabled = false,
  placeholder = '',
  prefix,
  rightHint,
  maxLength,
  showCounter = false,
  width,
  tokens,
  onFocus,
  onSubmit,
  onEscape,
}: TextInputProps) {
  const t = tokens ?? resolveDesignTokens('dark');
  const graphemes = splitGraphemes(value);
  const [cursor, setCursor] = useState(graphemes.length);
  const clampedCursor = Math.max(0, Math.min(cursor, graphemes.length));

  useEffect(() => {
    setCursor(prev => Math.max(0, Math.min(prev, splitGraphemes(value).length)));
  }, [value]);

  const commit = (nextGraphemes: string[], nextCursor: number) => {
    const limited =
      maxLength !== undefined && nextGraphemes.length > maxLength
        ? nextGraphemes.slice(0, maxLength)
        : nextGraphemes;
    onChange(limited.join(''));
    setCursor(Math.max(0, Math.min(nextCursor, limited.length)));
  };

  const insertChunk = (chunk: string) => {
    const clean = sanitizeSingleLine(chunk);
    if (!clean) return;
    const inserted = splitGraphemes(clean);
    if (maxLength !== undefined) {
      const remaining = Math.max(0, maxLength - graphemes.length);
      if (remaining <= 0) return;
      const clipped = inserted.slice(0, remaining);
      const next = [
        ...graphemes.slice(0, clampedCursor),
        ...clipped,
        ...graphemes.slice(clampedCursor),
      ];
      commit(next, clampedCursor + clipped.length);
      return;
    }
    const next = [
      ...graphemes.slice(0, clampedCursor),
      ...inserted,
      ...graphemes.slice(clampedCursor),
    ];
    commit(next, clampedCursor + inserted.length);
  };

  usePaste(
    pasted => {
      if (!focused || disabled) return;
      insertChunk(pasted);
    },
    { isActive: focused && !disabled },
  );

  useInput(
    (input, key) => {
      if (!focused || disabled) return;
      if (key.escape) {
        onEscape?.();
        return;
      }
      if (key.return) {
        onSubmit?.();
        return;
      }
      if (key.leftArrow) {
        setCursor(Math.max(0, clampedCursor - 1));
        return;
      }
      if (key.rightArrow) {
        setCursor(Math.min(graphemes.length, clampedCursor + 1));
        return;
      }
      if (key.home || (key.ctrl && input === 'a')) {
        setCursor(0);
        return;
      }
      if (key.end || (key.ctrl && input === 'e')) {
        setCursor(graphemes.length);
        return;
      }
      if (key.ctrl && input === 'u') {
        commit(graphemes.slice(clampedCursor), 0);
        return;
      }
      if (key.backspace) {
        if (clampedCursor > 0) {
          const next = [
            ...graphemes.slice(0, clampedCursor - 1),
            ...graphemes.slice(clampedCursor),
          ];
          commit(next, clampedCursor - 1);
        }
        return;
      }
      if (key.delete) {
        if (clampedCursor < graphemes.length) {
          const next = [
            ...graphemes.slice(0, clampedCursor),
            ...graphemes.slice(clampedCursor + 1),
          ];
          commit(next, clampedCursor);
        } else if (clampedCursor > 0) {
          // Some terminals emit delete for backspace
          const next = [
            ...graphemes.slice(0, clampedCursor - 1),
            ...graphemes.slice(clampedCursor),
          ];
          commit(next, clampedCursor - 1);
        }
        return;
      }
      if (input && !key.ctrl && !key.meta && !key.tab) {
        insertChunk(input);
      }
    },
    { isActive: focused && !disabled },
  );

  const counterText =
    showCounter && maxLength !== undefined
      ? `${graphemes.length}/${maxLength}`
      : showCounter
        ? `${graphemes.length}자`
        : '';
  const rightCombined = [counterText, rightHint].filter(Boolean).join(` ${GLYPHS.dot} `);
  const prefixText = prefix ?? (focused ? `${GLYPHS.accentBar} ` : '  ');
  const rightCols = rightCombined ? displayWidth(rightCombined) + 2 : 0;
  const innerBudget = Math.max(6, width - 2 - displayWidth(prefixText) - rightCols);

  const renderInputBody = () => {
    if (!value && !focused) {
      return (
        <Text color={t.ink.ink4} wrap="truncate-end">
          {truncateByWidth(placeholder, innerBudget)}
        </Text>
      );
    }
    if (!focused) {
      return (
        <Text color={t.ink.ink1} wrap="truncate-end">
          {truncateByWidth(value, innerBudget)}
        </Text>
      );
    }
    const rawBefore = graphemes.slice(0, clampedCursor).join('');
    const at = graphemes[clampedCursor] ?? ' ';
    const rawAfter = graphemes.slice(clampedCursor + 1).join('');
    const beforeWidth = displayWidth(rawBefore);
    const atWidth = Math.max(1, displayWidth(at));
    const horizStart = Math.max(0, beforeWidth + atWidth - innerBudget);
    const visibleBefore =
      horizStart > 0
        ? sliceByWidth(rawBefore, horizStart, Math.max(0, innerBudget - atWidth))
        : rawBefore;
    const remAfter = Math.max(0, innerBudget - displayWidth(visibleBefore) - atWidth);
    const visibleAfter = remAfter > 0 ? sliceByWidth(rawAfter, 0, remAfter) : '';

    return (
      <Box flexDirection="row" overflow="hidden">
        {visibleBefore ? <Text color={t.ink.ink1}>{visibleBefore}</Text> : null}
        <Text inverse color={t.accent.primary}>
          {at}
        </Text>
        {visibleAfter ? <Text color={t.ink.ink1}>{visibleAfter}</Text> : null}
      </Box>
    );
  };

  return (
    <ClickableBox
      onClick={onFocus}
      flexDirection="row"
      justifyContent="space-between"
      width={width}
      paddingX={1}
      backgroundColor={
        t.noColor ? undefined : focused ? t.surface.active : t.surface.card
      }
      overflow="hidden"
    >
      <Box flexDirection="row" overflow="hidden">
        <Text color={focused ? t.accent.primary : t.ink.ink4} bold={focused}>
          {prefixText}
        </Text>
        {renderInputBody()}
      </Box>
      {rightCombined ? (
        <Box flexShrink={0}>
          <Text color={t.ink.ink4}> {rightCombined}</Text>
        </Box>
      ) : null}
    </ClickableBox>
  );
}
