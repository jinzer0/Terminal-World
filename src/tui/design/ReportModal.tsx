import { useState } from 'react';
import { Box, Text, useInput, usePaste } from 'ink';
import type { ReportTargetKind } from '../../core/moderation-service.js';
import { inputActions } from '../../ui/Input.js';
import { ClickableBox } from './pointer.js';
import { ActionButton, Divider, NoticeBanner, Panel } from './primitives.js';
import { GLYPHS, truncateByWidth, type SemanticTokens } from './tokens.js';

export interface ReportTargetRequest {
  targetKind: ReportTargetKind;
  targetId: string;
  summary: string;
}

export interface ReportModalProps {
  tokens: SemanticTokens;
  target: ReportTargetRequest;
  width: number;
  height: number;
  onSubmit: (reason: string) => string | null;
  onCancel: () => void;
}

const TARGET_KIND_LABELS: Record<ReportTargetKind, string> = {
  post: '게시글',
  comment: '댓글',
  guestbook: '방명록',
  chat: 'RoofTop 채팅',
};

const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/gu;

/**
 * Reusable rounded modal for reporting posts, comments, guestbook entries, and chat messages.
 * Routes all input exclusively while open and surfaces ModerationService errors inline.
 */
export function ReportModal({
  tokens,
  target,
  width,
  height,
  onSubmit,
  onCancel,
}: ReportModalProps) {
  const [reason, setReason] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  const handleSubmit = () => {
    const trimmed = reason.trim();
    if (!trimmed) {
      setErrorMessage('신고 사유를 입력해 주세요.');
      return;
    }
    const err = onSubmit(trimmed);
    if (err) {
      setErrorMessage(err);
    }
  };

  usePaste(pasted => {
    const clean = pasted.replace(CONTROL_CHARS, '').normalize('NFC');
    if (clean) {
      setReason(prev => prev + clean);
      setErrorMessage('');
    }
  });

  useInput((input, key) => {
    if (key.escape) {
      onCancel();
      return;
    }
    for (const action of inputActions(input, key)) {
      if (action.kind === 'submit') {
        handleSubmit();
        return;
      }
      if (action.kind === 'backspace' || action.kind === 'delete') {
        const pts = Array.from(reason);
        if (pts.length > 0) setReason(pts.slice(0, -1).join(''));
        return;
      }
      if (action.kind === 'text') {
        const clean = action.text.replace(CONTROL_CHARS, '').normalize('NFC');
        if (clean) {
          setReason(prev => prev + clean);
          setErrorMessage('');
        }
      }
    }
  });

  const modalWidth = Math.max(46, Math.min(70, width - 6));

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
        title="콘텐츠 신고"
        subtitle={TARGET_KIND_LABELS[target.targetKind]}
        focused
        width={modalWidth}
        paddingX={2}
        paddingY={1}
      >
        <Text color={tokens.ink.ink2} wrap="truncate-end">
          대상: {truncateByWidth(target.summary, modalWidth - 12)}
        </Text>
        <Text color={tokens.ink.ink4} wrap="truncate-end">
          ID: {target.targetId}
        </Text>
        <Divider tokens={tokens} width={modalWidth - 6} />

        <Text color={tokens.accent.primary} bold>
          신고 사유 (최대 500자)
        </Text>
        <Box
          borderStyle="round"
          borderColor={tokens.border.active}
          borderBackgroundColor={tokens.surface.canvas}
          backgroundColor={tokens.surface.canvas}
          paddingX={1}
          marginY={0}
        >
          <Text color={reason ? tokens.ink.ink1 : tokens.ink.ink4} wrap="wrap">
            {reason || '예: 스팸, 욕설, 도배, 부적절한 내용...'}
            {reason ? '█' : '_'}
          </Text>
        </Box>

        {errorMessage ? (
          <NoticeBanner tokens={tokens} tone="error" message={errorMessage} />
        ) : null}

        <Box flexDirection="row" gap={2} marginTop={1}>
          <ClickableBox
            onClick={handleSubmit}
            borderStyle="round"
            borderColor={tokens.border.active}
            borderBackgroundColor={tokens.surface.canvas}
            backgroundColor={tokens.surface.canvas}
            paddingX={1}
          >
            <Text bold color={tokens.accent.primary}>
              {GLYPHS.warn} 신고 접수 (Enter)
            </Text>
          </ClickableBox>
          <ActionButton
            tokens={tokens}
            shortcut="Esc"
            label="취소"
            onClick={onCancel}
          />
        </Box>
      </Panel>
    </Box>
  );
}
