import { useState } from 'react';
import { Box, Text, useInput } from 'ink';
import { ActionButton, Divider } from '../design/primitives.js';
import { GLYPHS, resolveDesignTokens, type SemanticTokens } from '../design/tokens.js';
import type { ThemePalette } from './Themes.js';

export interface ConfirmDialogProps {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  active?: boolean;
  width?: number;
  tokens?: SemanticTokens;
  theme?: ThemePalette;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel = '확인',
  cancelLabel = '취소',
  destructive = false,
  active = true,
  width,
  tokens,
  theme,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const [selected, setSelected] = useState<'confirm' | 'cancel'>('cancel');
  const t = tokens ?? resolveDesignTokens(theme?.id ?? 'dark');

  useInput(
    (input, key) => {
      if (key.escape || input === 'n' || input === 'N') {
        onCancel();
        return;
      }
      if (
        key.leftArrow ||
        key.rightArrow ||
        key.tab ||
        input === 'h' ||
        input === 'l'
      ) {
        setSelected(prev => (prev === 'confirm' ? 'cancel' : 'confirm'));
        return;
      }
      if (key.return) {
        if (selected === 'confirm') onConfirm();
        else onCancel();
      }
    },
    { isActive: active },
  );

  const accentColor = destructive ? t.status.error : t.accent.primary;
  const dividerWidth = width ? Math.max(20, width - 6) : 36;

  return (
    <Box
      flexDirection="column"
      width={width}
      borderStyle="round"
      borderColor={accentColor}
      borderBackgroundColor={t.surface.canvas}
      backgroundColor={t.surface.canvas}
      paddingX={2}
      paddingY={1}
    >
      <Text bold color={accentColor}>
        {destructive ? `${GLYPHS.warn} ` : `${GLYPHS.diamond} `}
        {title}
      </Text>
      <Box marginTop={1} marginBottom={1}>
        <Text color={t.ink.ink1} wrap="wrap">
          {message}
        </Text>
      </Box>
      <Box gap={2}>
        <ActionButton
          tokens={t}
          label={confirmLabel}
          shortcut={selected === 'confirm' ? GLYPHS.pointer : undefined}
          active={selected === 'confirm'}
          tone={destructive ? 'danger' : 'accent'}
          zIndex={120}
          onClick={onConfirm}
        />
        <ActionButton
          tokens={t}
          label={cancelLabel}
          shortcut={selected === 'cancel' ? GLYPHS.pointer : undefined}
          active={selected === 'cancel'}
          zIndex={120}
          onClick={onCancel}
        />
      </Box>
      <Box marginTop={1}>
        <Divider tokens={t} width={dividerWidth} />
      </Box>
      <Text color={t.ink.ink4} wrap="truncate-end">
        ←/→·h/l·Tab 선택 {GLYPHS.dot} Enter 실행 {GLYPHS.dot} Esc 취소
      </Text>
    </Box>
  );
}
