import { useEffect, useMemo, useState } from 'react';
import { Box, Text, useInput } from 'ink';
import { GLYPHS, truncateByWidth, type SemanticTokens } from './tokens.js';
import { Divider, ListRow, Panel } from './primitives.js';

export interface PaletteCommand {
  id: string;
  label: string;
  description: string;
  shortcut?: string;
  category?: string;
  onSelect: () => void;
}

export interface CommandPaletteProps {
  tokens: SemanticTokens;
  commands: readonly PaletteCommand[];
  width: number;
  height: number;
  onClose: () => void;
}

export function CommandPalette({
  tokens,
  commands,
  width,
  height,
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
      setQuery(prev => prev.slice(0, -1));
      return;
    }
    if (!key.ctrl && !key.meta && input && input.length > 0) {
      setQuery(prev => prev + input);
    }
  });

  const modalWidth = Math.max(44, Math.min(72, width - 6));
  const maxVisible = Math.max(4, Math.min(12, height - 10));
  const start = Math.max(
    0,
    Math.min(cursor - Math.floor(maxVisible / 2), Math.max(0, filtered.length - maxVisible)),
  );
  const visible = filtered.slice(start, start + maxVisible);

  return (
    <Box
      flexDirection="column"
      alignItems="center"
      justifyContent="center"
      width={width}
      height={height}
      backgroundColor={tokens.surface.canvas}
    >
      <Panel
        tokens={tokens}
        variant="rounded"
        title="커맨드 팔레트"
        shortcut="Ctrl+K"
        rightMeta={`${filtered.length}/${commands.length}`}
        focused
        width={modalWidth}
        paddingX={2}
        paddingY={1}
      >
        <Box marginY={0}>
          <Text color={tokens.accent.primary} bold>
            {GLYPHS.pointer}{' '}
          </Text>
          <Text color={query ? tokens.ink.ink1 : tokens.ink.ink4}>
            {query ? truncateByWidth(query, modalWidth - 10) : '공간 이름, 명령어, 테마 검색...'}
          </Text>
        </Box>
        <Divider tokens={tokens} width={modalWidth - 6} />
        {visible.length === 0 ? (
          <Text color={tokens.ink.ink3}>{GLYPHS.info} 일치하는 명령이 없습니다.</Text>
        ) : (
          visible.map((cmd, idx) => {
            const actualIdx = start + idx;
            return (
              <ListRow
                key={cmd.id}
                tokens={tokens}
                selected={actualIdx === cursor}
                primary={cmd.label}
                secondary={cmd.description}
                right={cmd.shortcut ? `[${cmd.shortcut}]` : cmd.category}
                width={modalWidth - 6}
                onClick={() => {
                  onClose();
                  cmd.onSelect();
                }}
              />
            );
          })
        )}
        <Divider tokens={tokens} width={modalWidth - 6} />
        <Text color={tokens.ink.ink4}>
          ↑/↓ 이동 · 클릭/Enter 실행 · Esc 닫기
        </Text>
      </Panel>
    </Box>
  );
}
