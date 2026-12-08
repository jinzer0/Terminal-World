import { Box, Text } from 'ink';
import type { ProfilePreviewResult } from '../../core/profile-service.js';
import { Divider, KeyValueRow, Panel, StatusBadge } from '../design/primitives.js';
import { resolveDesignTokens, THEME_LABELS, truncateByWidth } from '../design/tokens.js';

export interface PreviewPaneProps {
  preview: ProfilePreviewResult;
  width?: number;
}

export function PreviewPane({ preview, width = 76 }: PreviewPaneProps) {
  const tokens = resolveDesignTokens(preview.personalSpace.colorTheme);
  const innerWidth = Math.max(24, width - 4);
  const artLines = preview.personalSpace.asciiArt
    ? preview.personalSpace.asciiArt.split('\n').slice(0, 12)
    : ['(ASCII 아트 없음)'];

  return (
    <Panel
      tokens={tokens}
      title={`미리보기 · @${preview.nickname}`}
      subtitle={THEME_LABELS[tokens.id]}
      rightMeta="저장 전 · 공개 미변경"
      focused
      width={width}
      paddingX={1}
    >
      <Box marginBottom={0}>
        <StatusBadge tokens={tokens} tone="warning" label="저장 전 · 공개 상태 미변경" />
      </Box>
      <Box
        flexDirection="column"
        backgroundColor={tokens.surface.card}
        paddingX={1}
        marginTop={0}
        overflow="hidden"
      >
        {artLines.map((line, index) => (
          <Text key={index} color={tokens.ink.ink1} wrap="truncate-end">
            {line ? truncateByWidth(line, innerWidth - 2) : ' '}
          </Text>
        ))}
      </Box>
      <Divider tokens={tokens} width={innerWidth} />
      <Box flexDirection="column">
        <KeyValueRow
          tokens={tokens}
          label="상태"
          value={preview.profile.currentStatus || '(없음)'}
          labelWidth={10}
          maxWidth={innerWidth}
        />
        <KeyValueRow
          tokens={tokens}
          label="소개"
          value={preview.profile.introduction || '(없음)'}
          labelWidth={10}
          maxWidth={innerWidth}
        />
        <KeyValueRow
          tokens={tokens}
          label="기술 스택"
          value={
            preview.profile.technologyStack.length > 0
              ? preview.profile.technologyStack.join(', ')
              : '(없음)'
          }
          labelWidth={10}
          maxWidth={innerWidth}
          valueColor={tokens.ink.ink2}
        />
        <KeyValueRow
          tokens={tokens}
          label="프로젝트"
          value={preview.profile.projectUrl || '(없음)'}
          labelWidth={10}
          maxWidth={innerWidth}
          valueColor={tokens.accent.primary}
        />
        <KeyValueRow
          tokens={tokens}
          label="변경 항목"
          value={
            preview.changedFields.length > 0 ? preview.changedFields.join(', ') : '변경 없음'
          }
          labelWidth={10}
          maxWidth={innerWidth}
          valueColor={tokens.ink.ink3}
        />
      </Box>
    </Panel>
  );
}
