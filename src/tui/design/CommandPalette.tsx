import { useEffect, useMemo, useState } from 'react';
import { Box, Text, useInput } from 'ink';
import { dropLastGrapheme, GLYPHS, truncateByWidth, type SemanticTokens } from './tokens.js';
import { computeScrollWindow, Divider, ListRow, ModalFrame } from './primitives.js';

export interface PaletteCommand {
  id: string;
  label: string;
  description: string;
  shortcut?: string;
  category?: string;
  swatches?: readonly [string, string, string];
  onSelect: () => void;
}

export interface CommandPaletteProps {
  tokens: SemanticTokens;
  commands: readonly PaletteCommand[];
  width: number;
  height: number;
  onHighlight?: (command: PaletteCommand | null) => void;
  onClose: () => void;
}

export function CommandPalette({
  tokens,
  commands,
  width,
  height,
  onHighlight,
  onClose,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      c =>
        c.label.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        (c.category && c.category.toLowerCase().includes(q)) ||
        (c.shortcut && c.shortcut.toLowerCase().includes(q)),
    );
  }, [commands, query]);

  useEffect(() => {
    setCursor(prev => Math.max(0, Math.min(prev, Math.max(0, filtered.length - 1))));
  }, [filtered.length]);

  useEffect(() => {
    onHighlight?.(filtered[cursor] ?? null);
  }, [filtered, cursor, onHighlight]);

  useInput((input, key) => {
    if (key.escape || (key.ctrl && input === 'k')) {
      onClose();
      return;
    }
    if (key.upArrow) {
      setCursor(prev => Math.max(0, prev - 1));
      return;
    }
    if (key.downArrow) {
      setCursor(prev => Math.min(Math.max(0, filtered.length - 1), prev + 1));
      return;
    }
    if (key.return) {
      const selected = filtered[cursor];
      if (selected) {
        onClose();
        selected.onSelect();
      }
      return;
    }
    if (key.backspace || key.delete) {
      setQuery(prev => dropLastGrapheme(prev));
      return;
    }
    if (!key.ctrl && !key.meta && input && input.length > 0) {
      setQuery(prev => prev + input);
    }
  });

  const modalWidth = Math.max(44, Math.min(72, width - 6));
  const maxVisible = Math.max(4, Math.min(12, height - 10));
  const win = computeScrollWindow(filtered.length, cursor, maxVisible);
  const visible = filtered.slice(win.start, win.end);

  return (
    <ModalFrame
      tokens={tokens}
      title="커맨드 팔레트"
      shortcut="Ctrl+K"
      rightMeta={`${filtered.length}/${commands.length}${win.hasAbove || win.hasBelow ? ` ${win.hasAbove ? '↑' : ''}${win.hasBelow ? '↓' : ''}` : ''}`}
      width={width}
      height={height}
      modalWidth={modalWidth}
      onDismiss={onClose}
    >
      <Box marginY={0}>
        <Text color={tokens.accent.primary} bold>
          {GLYPHS.pointer}{' '}
        </Text>
        <Text color={query ? tokens.ink.ink1 : tokens.ink.ink4}>
          {query ? truncateByWidth(query, modalWidth - 10) : '공간 이름, 명령어, 테마 검색...'}
        </Text>
        <Text color={tokens.accent.primary}>█</Text>
      </Box>
      <Divider tokens={tokens} width={modalWidth - 6} />
      {visible.length === 0 ? (
        <Text color={tokens.ink.ink3}>{GLYPHS.info} 일치하는 명령이 없습니다. (Esc 닫기)</Text>
      ) : (
        visible.map((cmd, idx) => {
          const actualIdx = win.start + idx;
          const isSelected = actualIdx === cursor;
          if (cmd.swatches && !tokens.noColor) {
            return (
              <Box
                key={cmd.id}
                flexDirection="row"
                justifyContent="space-between"
                backgroundColor={isSelected ? tokens.surface.active : undefined}
              >
                <ListRow
                  tokens={tokens}
                  selected={isSelected}
                  primary={cmd.label}
                  secondary={cmd.description}
                  width={Math.max(20, modalWidth - 16)}
                  zIndex={120}
                  onClick={() => {
                    onClose();
                    cmd.onSelect();
                  }}
                />
                <Box flexShrink={0} flexDirection="row" gap={1}>
                  <Text color={cmd.swatches[0]}>██</Text>
                  <Text color={cmd.swatches[1]}>██</Text>
                  <Text color={cmd.swatches[2]}>██</Text>
                </Box>
              </Box>
            );
          }
          return (
            <ListRow
              key={cmd.id}
              tokens={tokens}
              selected={isSelected}
              primary={cmd.label}
              secondary={cmd.description}
              right={cmd.shortcut ? `[${cmd.shortcut}]` : cmd.category}
              width={modalWidth - 6}
              zIndex={120}
              onClick={() => {
                onClose();
                cmd.onSelect();
              }}
            />
          );
        })
      )}
      <Divider tokens={tokens} width={modalWidth - 6} />
      <Box flexDirection="row" gap={2}>
        <Box flexDirection="row">
          <Text bold color={tokens.accent.primary}>↑/↓</Text>
          <Text color={tokens.ink.ink3}> 이동</Text>
        </Box>
        <Box flexDirection="row">
          <Text bold color={tokens.accent.primary}>Enter</Text>
          <Text color={tokens.ink.ink3}> 실행</Text>
        </Box>
        <Box flexDirection="row">
          <Text bold color={tokens.accent.primary}>Esc</Text>
          <Text color={tokens.ink.ink3}> 닫기</Text>
        </Box>
      </Box>
    </ModalFrame>
  );
}
