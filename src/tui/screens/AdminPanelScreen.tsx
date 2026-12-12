import { useScreenNavigation } from '../design/ScreenNavigation.js';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Text, useInput, usePaste } from 'ink';
import { FooterHints, useContentHeight } from '../design/WorkbenchShell.js';
import { toServiceError } from '../../core/errors.js';
import type {
  ContentReportRecord,
  ModerationDeletionRecord,
  ModerationService,
  ReportOutcome,
  ReportReviewState,
  ReportTargetKind,
} from '../../core/moderation-service.js';
import { inputActions } from '../../ui/Input.js';
import { ConfirmDialog } from '../components/ConfirmDialog.js';
import { MultilineInput } from '../components/MultilineInput.js';
import type { ThemePalette } from '../components/Themes.js';
import { formatKstShort } from '../design/format.js';
import { ClickableBox } from '../design/pointer.js';
import {
  ActionButton,
  computeScrollWindow,
  Divider,
  EmptyState,
  KeyValueRow,
  ListRow,
  NoticeBanner,
  Panel,
  PillButton,
  SectionHeader,
  StatusBadge,
  TabBar,
  type KeyHint,
  type TabBarItem,
} from '../design/primitives.js';
import {
  displayWidth,
  dropLastGrapheme,
  GLYPHS,
  resolveDesignTokens,
  sliceByWidth,
  truncateByWidth,
  type SemanticTokens,
  type TuiThemeId,
} from '../design/tokens.js';

export interface AdminPanelScreenProps {
  moderationService: ModerationService;
  adminMemberId: string;
  adminNickname: string;
  width?: number;
  height?: number;
  active?: boolean;
  theme?: ThemePalette | TuiThemeId;
  tokens?: SemanticTokens;
  resolveTargetSnippet?: (kind: ReportTargetKind, targetId: string) => string | null;
  onBack: () => void;
}

type AdminTab = 'reports' | 'deletions' | 'direct-delete';
type ReportFilter = 'received' | 'all' | 'reviewed';
type ReviewFocus = 'outcome' | 'reason' | 'submit';
type DirectFocus = 'kind' | 'targetId' | 'reason' | 'submit';

const ADMIN_TABS: readonly TabBarItem[] = [
  { id: 'reports', shortcut: '1', label: '신고 검토', compactLabel: '신고검토' },
  { id: 'deletions', shortcut: '2', label: '삭제 이력 (90일)', compactLabel: '삭제이력' },
  { id: 'direct-delete', shortcut: '3', label: '직접 삭제', compactLabel: '직접삭제' },
];

const REVIEW_FIELDS: readonly ReviewFocus[] = ['outcome', 'reason', 'submit'];
const DIRECT_FIELDS: readonly DirectFocus[] = ['kind', 'targetId', 'reason', 'submit'];
const TARGET_KINDS: readonly ReportTargetKind[] = ['post', 'comment', 'guestbook', 'chat'];
const TARGET_KIND_LABELS: Record<ReportTargetKind, string> = {
  post: '게시글',
  comment: '댓글',
  guestbook: '방명록',
  chat: '채팅',
};
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/gu;

function resolveTokens(theme?: ThemePalette | TuiThemeId, provided?: SemanticTokens): SemanticTokens {
  if (provided) return provided;
  if (!theme) return resolveDesignTokens('dark');
  if (typeof theme === 'string') return resolveDesignTokens(theme);
  return resolveDesignTokens(theme.id);
}

function TargetIdInput({
  value,
  onChange,
  focused,
  width,
  tokens,
  onFocus,
}: {
  value: string;
  onChange: (next: string) => void;
  focused: boolean;
  width: number;
  compact?: boolean;
  tokens: SemanticTokens;
  onFocus?: () => void;
}) {
  usePaste(
    pasted => {
      if (!focused) return;
      const clean = pasted.replace(CONTROL_CHARS, '').trim();
      if (clean) onChange(value + clean);
    },
    { isActive: focused },
  );

  useInput(
    (input, key) => {
      if (!focused) return;
      for (const action of inputActions(input, key)) {
        if (action.kind === 'backspace' || action.kind === 'delete') {
          if (value.length > 0) onChange(dropLastGrapheme(value));
          return;
        }
        if (action.kind === 'text') {
          const clean = action.text.replace(CONTROL_CHARS, '');
          if (clean) onChange(value + clean);
        }
      }
    },
    { isActive: focused },
  );

  const innerCols = Math.max(8, width - 4);
  const valueWidth = displayWidth(value);
  const clippedValue =
    valueWidth > innerCols - (focused ? 1 : 0)
      ? sliceByWidth(
          value,
          Math.max(0, valueWidth - (innerCols - (focused ? 1 : 0))),
          innerCols - (focused ? 1 : 0),
        )
      : value;

  const renderInner = () => {
    if (!value && !focused) {
      return (
        <Text color={tokens.ink.ink4} wrap="truncate-end">
          {truncateByWidth('대상 콘텐츠 ID 입력', innerCols)}
        </Text>
      );
    }
    return (
      <Box overflow="hidden">
        <Text color={tokens.ink.ink1} wrap="truncate-end">
          {clippedValue}
        </Text>
        {focused ? (
          <Text inverse color={tokens.accent.primary}>
            {' '}
          </Text>
        ) : null}
      </Box>
    );
  };

  return (
    <ClickableBox
      onClick={onFocus}
      flexDirection="row"
      width={width}
      backgroundColor={focused && !tokens.noColor ? tokens.surface.active : tokens.surface.card}
      paddingX={1}
      overflow="hidden"
    >
      <Text color={focused ? tokens.accent.primary : tokens.ink.ink4} bold={focused}>
        {focused ? `${GLYPHS.accentBar} ` : '  '}
      </Text>
      {renderInner()}
    </ClickableBox>
  );
}

export function AdminPanelScreen({
  moderationService,
  adminMemberId,
  adminNickname,
  width = 100,
  height = 28,
  active = true,
  theme,
  tokens: providedTokens,
  resolveTargetSnippet,
  onBack,
}: AdminPanelScreenProps) {
  const contentHeight = useContentHeight(height);
  const t = useMemo(() => resolveTokens(theme, providedTokens), [theme, providedTokens]);

  const [tab, setTab] = useState<AdminTab>('reports');
  const [filter, setFilter] = useState<ReportFilter>('received');
  const [reports, setReports] = useState<ContentReportRecord[]>([]);
  const [reportIdx, setReportIdx] = useState(0);
  const [deletions, setDeletions] = useState<ModerationDeletionRecord[]>([]);
  const [deletionIdx, setDeletionIdx] = useState(0);

  // Review modal/form state
  const [reviewingReport, setReviewingReport] = useState<ContentReportRecord | null>(null);
  const [reviewOutcome, setReviewOutcome] = useState<ReportOutcome>('deleted');
  const [reviewReason, setReviewReason] = useState('');
  const [reviewFocus, setReviewFocus] = useState<ReviewFocus>('outcome');

  // Direct delete form state
  const [deleteKindIdx, setDeleteKindIdx] = useState(0);
  const [deleteTargetId, setDeleteTargetId] = useState('');
  const [deleteReason, setDeleteReason] = useState('');
  const [directFocus, setDirectFocus] = useState<DirectFocus>('kind');

  const [confirmState, setConfirmState] = useState<{
    kind: 'review' | 'direct';
    message: string;
  } | null>(null);

  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  const isCompact = height < 28;
  const innerWidth = Math.max(24, width - 4);
  const inputWidth = Math.max(24, Math.min(64, width - 12));

  const refreshReports = useCallback(() => {
    try {
      const stateArg: ReportReviewState | undefined = filter === 'all' ? undefined : filter;
      const list = moderationService.listReportsForAdmin(adminMemberId, stateArg);
      setReports(list);
      setReportIdx(prev => Math.max(0, Math.min(prev, Math.max(0, list.length - 1))));
      setErrorMessage('');
    } catch (err) {
      setReports([]);
      setErrorMessage(toServiceError(err).message);
    }
  }, [moderationService, adminMemberId, filter]);

  const refreshDeletions = useCallback(() => {
    try {
      const list = moderationService.listDeletionHistory(adminMemberId);
      setDeletions(list);
      setDeletionIdx(prev => Math.max(0, Math.min(prev, Math.max(0, list.length - 1))));
      setErrorMessage('');
    } catch (err) {
      setDeletions([]);
      setErrorMessage(toServiceError(err).message);
    }
  }, [moderationService, adminMemberId]);

  useEffect(() => {
    if (tab === 'reports') refreshReports();
    if (tab === 'deletions') refreshDeletions();
  }, [tab, refreshReports, refreshDeletions]);

  const selectTab = (next: AdminTab) => {
    setReviewingReport(null);
    setConfirmState(null);
    setTab(next);
    if (next === 'direct-delete') setDirectFocus('kind');
    setErrorMessage('');
    setStatusMessage('');
  };

  const selectedReport = reports[reportIdx] ?? null;
  const prefillDirectDelete = () => {
    if (!selectedReport) return;
    selectTab('direct-delete');
    setDeleteKindIdx(TARGET_KINDS.indexOf(selectedReport.targetKind));
    setDeleteTargetId(selectedReport.targetId);
    setDeleteReason('');
    setDirectFocus('reason');
  };

  const executeReview = () => {
    if (!reviewingReport) return;
    setConfirmState(null);
    setErrorMessage('');
    setStatusMessage('');
    try {
      moderationService.reviewReport({
        adminMemberId,
        reportId: reviewingReport.id,
        outcome: reviewOutcome,
        resolutionReason: reviewReason,
      });
      setReviewingReport(null);
      setReviewReason('');
      setStatusMessage(
        reviewOutcome === 'deleted'
          ? '신고를 검토하고 대상 콘텐츠를 삭제 처리했어요.'
          : '신고를 검토하고 조치 없음으로 종결했어요.',
      );
      refreshReports();
    } catch (err) {
      setErrorMessage(toServiceError(err).message);
    }
  };

  const executeDirectDelete = () => {
    setConfirmState(null);
    setErrorMessage('');
    setStatusMessage('');
    const targetKind = TARGET_KINDS[deleteKindIdx]!;
    try {
      moderationService.adminDeleteContent({
        adminMemberId,
        targetKind,
        targetId: deleteTargetId,
        reason: deleteReason,
      });
      setDeleteTargetId('');
      setDeleteReason('');
      setStatusMessage(`[${targetKind}] 콘텐츠를 삭제하고 90일 삭제 이력에 기록했어요.`);
      refreshDeletions();
    } catch (err) {
      setErrorMessage(toServiceError(err).message);
    }
  };

  const submitReviewForm = () => {
    if (!reviewingReport) return;
    if (!reviewReason.trim()) {
      setErrorMessage('처리 사유를 입력해 주세요.');
      return;
    }
    if (reviewOutcome === 'deleted') {
      setConfirmState({
        kind: 'review',
        message: `[${reviewingReport.targetKind}] ${reviewingReport.targetId} 콘텐츠를 삭제 처리할까요? (게시글 삭제 시 댓글도 함께 삭제됩니다)`,
      });
    } else {
      executeReview();
    }
  };

  const submitDirectDeleteForm = () => {
    if (!deleteTargetId.trim() || !deleteReason.trim()) {
      setErrorMessage('대상 ID와 삭제 사유를 모두 입력해 주세요.');
      return;
    }
    setConfirmState({
      kind: 'direct',
      message: `[${TARGET_KINDS[deleteKindIdx]}] ${deleteTargetId} 콘텐츠를 관리자 권한으로 삭제할까요?`,
    });
  };

  const openReportReview = (target: ContentReportRecord) => {
    if (target.reviewState === 'reviewed') {
      setStatusMessage('이미 검토 완료된 신고입니다.');
      return;
    }
    setReviewingReport(target);
    setReviewOutcome('deleted');
    setReviewReason('');
    setReviewFocus('outcome');
    setErrorMessage('');
  };

  useScreenNavigation(Boolean(confirmState || reviewingReport) || tab === 'direct-delete');

  useInput(
    (input, key) => {
      if (confirmState) return;

      if (reviewingReport) {
        if (key.escape) {
          setReviewingReport(null);
          setErrorMessage('');
          return;
        }
        if (key.tab) {
          const delta = key.shift ? -1 : 1;
          setReviewFocus(prev => {
            const idx = REVIEW_FIELDS.indexOf(prev);
            return REVIEW_FIELDS[(idx + delta + REVIEW_FIELDS.length) % REVIEW_FIELDS.length]!;
          });
          return;
        }
        if (reviewFocus === 'outcome' && (key.leftArrow || key.rightArrow || input === ' ')) {
          setReviewOutcome(prev => (prev === 'deleted' ? 'no_action' : 'deleted'));
          return;
        }
        if ((reviewFocus === 'submit' && key.return) || (key.ctrl && input === 's')) {
          submitReviewForm();
        }
        return;
      }

      if (tab === 'direct-delete') {
        if (key.escape) {
          selectTab('reports');
          return;
        }
        if (key.tab) {
          const delta = key.shift ? -1 : 1;
          setDirectFocus(prev => {
            const idx = DIRECT_FIELDS.indexOf(prev);
            return DIRECT_FIELDS[(idx + delta + DIRECT_FIELDS.length) % DIRECT_FIELDS.length]!;
          });
          return;
        }
        if (directFocus === 'kind' && (key.leftArrow || key.rightArrow)) {
          const delta = key.leftArrow ? -1 : 1;
          setDeleteKindIdx(prev => (prev + delta + TARGET_KINDS.length) % TARGET_KINDS.length);
          return;
        }
        if ((directFocus === 'submit' && key.return) || (key.ctrl && input === 's')) {
          submitDirectDeleteForm();
          return;
        }
        if (directFocus === 'kind') {
          if (input === '1') { selectTab('reports'); return; }
          if (input === '2') { selectTab('deletions'); return; }
        }
        return;
      }

      if (key.escape) {
        onBack();
        return;
      }
      if (input === '1') { selectTab('reports'); return; }
      if (input === '2') { selectTab('deletions'); return; }
      if (input === '3') { selectTab('direct-delete'); return; }

      if (tab === 'reports') {
        if (input === 'd') {
          prefillDirectDelete();
          return;
        }
        if (input === 'f') {
          setFilter(prev => (prev === 'received' ? 'all' : prev === 'all' ? 'reviewed' : 'received'));
          return;
        }
        if (input === 'r') {
          refreshReports();
          setStatusMessage('신고 목록을 새로고침했어요.');
          return;
        }
        if (key.upArrow || input === 'k') {
          setReportIdx(prev => Math.max(0, prev - 1));
          return;
        }
        if (key.downArrow || input === 'j') {
          setReportIdx(prev => Math.min(Math.max(0, reports.length - 1), prev + 1));
          return;
        }
        if (key.return && reports[reportIdx]) {
          openReportReview(reports[reportIdx]!);
        }
      } else if (tab === 'deletions') {
        if (input === 'r') {
          refreshDeletions();
          setStatusMessage('삭제 이력을 새로고침했어요.');
          return;
        }
        if (key.upArrow || input === 'k') {
          setDeletionIdx(prev => Math.max(0, prev - 1));
          return;
        }
        if (key.downArrow || input === 'j') {
          setDeletionIdx(prev => Math.min(Math.max(0, deletions.length - 1), prev + 1));
        }
      }
    },
    { isActive: active && !confirmState },
  );

  const hasBanner = Boolean(errorMessage || statusMessage);
  const detailRows = selectedReport ? (selectedReport.resolutionReason ? 2 : 1) : 0;
  const reportListRows = Math.max(3, contentHeight - 5 - detailRows - (hasBanner ? 1 : 0));
  const reportWindow = computeScrollWindow(reports.length, reportIdx, reportListRows);
  const visibleReports = reports.slice(reportWindow.start, reportWindow.end);

  const deletionListRows = Math.max(3, contentHeight - 5 - (hasBanner ? 1 : 0));
  const deletionWindow = computeScrollWindow(deletions.length, deletionIdx, deletionListRows);
  const visibleDeletions = deletions.slice(deletionWindow.start, deletionWindow.end);

  const footerHints: KeyHint[] = reviewingReport
    ? [
        { key: 'Tab/Shift+Tab', label: '항목 이동' },
        { key: '←/→', label: '결정' },
        { key: 'Ctrl+S', label: '검토 확정', onClick: submitReviewForm },
        { key: 'Esc', label: '목록으로', onClick: () => setReviewingReport(null) },
      ]
    : tab === 'direct-delete'
      ? [
          { key: 'Tab/Shift+Tab', label: '항목 이동' },
          { key: '←/→', label: '종류' },
          { key: 'Ctrl+S', label: '삭제 실행', onClick: submitDirectDeleteForm },
          { key: 'Esc', label: '신고 목록', onClick: () => selectTab('reports') },
        ]
      : tab === 'reports'
        ? [
            { key: '1-3', label: '탭' },
            {
              key: 'f',
              label: '필터',
              onClick: () =>
                setFilter(prev =>
                  prev === 'received' ? 'all' : prev === 'all' ? 'reviewed' : 'received',
                ),
            },
            { key: 'd', label: '직접 삭제에 입력', onClick: prefillDirectDelete },
            { key: 'r', label: '새로고침', onClick: refreshReports },
            {
              key: 'Enter',
              label: '검토',
              onClick: () => selectedReport && openReportReview(selectedReport),
            },
            { key: 'Esc', label: '월드 복귀', onClick: onBack },
          ]
        : [
            { key: '1-3', label: '탭' },
            { key: '↑/↓', label: '선택' },
            { key: 'r', label: '새로고침', onClick: refreshDeletions },
            { key: 'Esc', label: '월드 복귀', onClick: onBack },
          ];

  const filterLabel =
    filter === 'received' ? '미검토' : filter === 'reviewed' ? '검토 완료' : '전체';

  return (
    <Panel
      tokens={t}
      variant="editorial"
      title="관리자 패널"
      subtitle={`@${adminNickname}`}
      focused
      width={width}
      height={height}
      paddingX={1}
      paddingY={0}
    >
      <TabBar
        tokens={t}
        items={ADMIN_TABS}
        activeId={tab}
        focused={false}
        compact={width < 88}
        onSelect={id => selectTab(id as AdminTab)}
      />
      <Divider tokens={t} width={innerWidth} />

      {confirmState ? (
        <Box flexGrow={1} justifyContent="center" alignItems="center">
          <ConfirmDialog
            title="관리자 삭제 확인"
            message={confirmState.message}
            confirmLabel="삭제 실행"
            cancelLabel="취소"
            destructive
            active={active}
            width={Math.min(64, innerWidth)}
            tokens={t}
            onConfirm={() => {
              if (confirmState.kind === 'review') executeReview();
              else executeDirectDelete();
            }}
            onCancel={() => setConfirmState(null)}
          />
        </Box>
      ) : reviewingReport ? (
        <Box
          flexDirection="column"
          flexGrow={1}
          paddingY={isCompact ? 0 : 1}
          gap={isCompact ? 0 : 1}
          overflow="hidden"
        >
          <SectionHeader
            tokens={t}
            title={`신고 검토 ${GLYPHS.dot} [${reviewingReport.targetKind}] ${reviewingReport.targetId}`}
            meta="Esc 목록으로"
          />
          <KeyValueRow
            tokens={t}
            label="신고 사유"
            value={reviewingReport.reason.replace(/\n/g, ' ')}
            labelWidth={10}
            maxWidth={innerWidth}
            valueColor={t.ink.ink2}
          />
          {resolveTargetSnippet ? (() => {
            const snippet = resolveTargetSnippet(reviewingReport.targetKind, reviewingReport.targetId);
            return snippet ? (
              <Box
                flexDirection="column"
                backgroundColor={t.noColor ? undefined : t.surface.card}
                paddingX={1}
                overflow="hidden"
              >
                <Text color={t.status.warning} bold wrap="truncate-end">
                  신고 대상 원문 미리보기:
                </Text>
                <Text color={t.ink.ink1} wrap="truncate-end">
                  {truncateByWidth(snippet.replace(/\s+/g, ' '), Math.max(16, innerWidth - 4))}
                </Text>
              </Box>
            ) : null;
          })() : null}
          <Box flexDirection="row" gap={1} overflow="hidden">
            <Text
              color={reviewFocus === 'outcome' ? t.accent.primary : t.ink.ink3}
              bold={reviewFocus === 'outcome'}
            >
              결정 (←/→):
            </Text>
            <ActionButton
              tokens={t}
              shortcut={reviewOutcome === 'deleted' ? GLYPHS.selected : GLYPHS.unselected}
              label="삭제"
              active={reviewFocus === 'outcome' && reviewOutcome === 'deleted'}
              tone="danger"
              onClick={() => {
                setReviewFocus('outcome');
                setReviewOutcome('deleted');
              }}
            />
            <ActionButton
              tokens={t}
              shortcut={reviewOutcome === 'no_action' ? GLYPHS.selected : GLYPHS.unselected}
              label="조치 없음"
              active={reviewFocus === 'outcome' && reviewOutcome === 'no_action'}
              tone={reviewOutcome === 'no_action' ? 'accent' : 'default'}
              onClick={() => {
                setReviewFocus('outcome');
                setReviewOutcome('no_action');
              }}
            />
          </Box>
          <Box flexDirection="column">
            <Text
              color={reviewFocus === 'reason' ? t.accent.primary : t.ink.ink3}
              bold={reviewFocus === 'reason'}
            >
              처리 사유 (필수)
            </Text>
            <MultilineInput
              value={reviewReason}
              onChange={setReviewReason}
              focused={active && reviewFocus === 'reason'}
              maxLength={1000}
              visibleLines={isCompact ? 2 : 3}
              width={inputWidth}
              placeholder="신고 검토 결과 및 사유를 입력하세요"
              tokens={t}
              onFocus={() => setReviewFocus('reason')}
            />
          </Box>
          <Box marginTop={isCompact ? 1 : 0} flexDirection="row">
            <PillButton
              tokens={t}
              shortcut="Enter / Ctrl+S"
              label="검토 확정"
              primary
              focused={reviewFocus === 'submit'}
              onClick={submitReviewForm}
            />
          </Box>
        </Box>
      ) : (
        <Box flexDirection="column" flexGrow={1} overflow="hidden">
          {tab === 'reports' && (
            <Box flexDirection="column" flexGrow={1} overflow="hidden">
              <SectionHeader
                tokens={t}
                title={`접수된 신고 목록 (${filterLabel} · ${reports.length}건)`}
                meta={
                  reports.length > 0
                    ? `${reportWindow.positionLabel} · f 필터 · Enter 검토`
                    : 'f 필터 · r 새로고침'
                }
              />
              {reports.length === 0 ? (
                <EmptyState
                  tokens={t}
                  title="표시할 신고가 없어요."
                  hint="f 키로 필터(미검토/전체/검토 완료)를 전환할 수 있습니다."
                />
              ) : (
                <ClickableBox
                  flexDirection="column"
                  flexGrow={1}
                  overflow="hidden"
                  onWheel={dir =>
                    setReportIdx(prev => Math.max(0, Math.min(reports.length - 1, prev + dir)))
                  }
                >
                  {visibleReports.map((r, idx) => {
                    const actualIdx = reportWindow.start + idx;
                    const stateLabel =
                      r.reviewState === 'received'
                        ? '미검토'
                        : r.outcome === 'deleted'
                          ? '삭제됨'
                          : '조치 없음';
                    return (
                      <ListRow
                        key={r.id}
                        tokens={t}
                        selected={actualIdx === reportIdx}
                        primary={`[${r.targetKind}] ${r.targetId}`}
                        secondary={r.reason.replace(/\n/g, ' ')}
                        right={stateLabel}
                        width={innerWidth}
                        onClick={() => {
                          if (actualIdx === reportIdx) openReportReview(r);
                          else setReportIdx(actualIdx);
                        }}
                      />
                    );
                  })}
                </ClickableBox>
              )}
              {selectedReport ? (
                <Box flexDirection="column" overflow="hidden">
                  <KeyValueRow
                    tokens={t}
                    label="선택 신고"
                    value={`${selectedReport.id} ${GLYPHS.dot} 접수 ${formatKstShort(selectedReport.createdAt)} KST`}
                    labelWidth={10}
                    maxWidth={innerWidth}
                    valueColor={t.ink.ink3}
                  />
                  {selectedReport.resolutionReason ? (
                    <KeyValueRow
                      tokens={t}
                      label="처리 사유"
                      value={selectedReport.resolutionReason}
                      labelWidth={10}
                      maxWidth={innerWidth}
                      valueColor={t.ink.ink3}
                    />
                  ) : null}
                </Box>
              ) : null}
            </Box>
          )}

          {tab === 'deletions' && (
            <Box flexDirection="column" flexGrow={1} overflow="hidden">
              <SectionHeader
                tokens={t}
                title={`전체 삭제 이력 (90일 보존 · 원문 미저장 · ${deletions.length}건)`}
                meta={deletions.length > 0 ? `${deletionWindow.positionLabel} · r 새로고침` : 'r 새로고침'}
              />
              {deletions.length === 0 ? (
                <EmptyState
                  tokens={t}
                  title="보존 기간 내 삭제 이력이 없어요."
                  hint="관리자 삭제 또는 신고 삭제 처리 후 90일간 이력이 기록됩니다."
                />
              ) : (
                <ClickableBox
                  flexDirection="column"
                  flexGrow={1}
                  overflow="hidden"
                  onWheel={dir =>
                    setDeletionIdx(prev => Math.max(0, Math.min(deletions.length - 1, prev + dir)))
                  }
                >
                  {visibleDeletions.map((d, idx) => {
                    const actualIdx = deletionWindow.start + idx;
                    return (
                      <ListRow
                        key={d.id}
                        tokens={t}
                        selected={actualIdx === deletionIdx}
                        primary={`[${d.targetKind}] ${d.targetId}`}
                        secondary={d.reason.replace(/\n/g, ' ')}
                        right={`${d.adminNickname ?? '탈퇴/미상'} · ${formatKstShort(d.deletedAt)}`}
                        width={innerWidth}
                        onClick={() => setDeletionIdx(actualIdx)}
                      />
                    );
                  })}
                </ClickableBox>
              )}
            </Box>
          )}

          {tab === 'direct-delete' && (
            <Box
              flexDirection="column"
              flexGrow={1}
              paddingY={isCompact ? 0 : 1}
              gap={isCompact ? 0 : 1}
              overflow="hidden"
            >
              {!isCompact ? (
                <StatusBadge tokens={t} tone="warning" label="콘텐츠 직접 삭제 (90일 삭제 이력 기록)" />
              ) : null}
              <Box flexDirection="row" gap={1} overflow="hidden">
                <Text
                  color={directFocus === 'kind' ? t.accent.primary : t.ink.ink3}
                  bold={directFocus === 'kind'}
                >
                  대상 종류 (←/→):
                </Text>
                {TARGET_KINDS.map((k, idx) => {
                  const chosen = idx === deleteKindIdx;
                  return (
                    <ActionButton
                      key={k}
                      tokens={t}
                      shortcut={chosen ? GLYPHS.selected : GLYPHS.unselected}
                      label={TARGET_KIND_LABELS[k]}
                      active={directFocus === 'kind' && chosen}
                      tone={chosen ? 'accent' : 'default'}
                      onClick={() => {
                        setDirectFocus('kind');
                        setDeleteKindIdx(idx);
                      }}
                    />
                  );
                })}
              </Box>
              <Box flexDirection="column">
                <Text
                  color={directFocus === 'targetId' ? t.accent.primary : t.ink.ink3}
                  bold={directFocus === 'targetId'}
                >
                  대상 ID
                </Text>
                <TargetIdInput
                  value={deleteTargetId}
                  onChange={setDeleteTargetId}
                  focused={active && directFocus === 'targetId'}
                  width={inputWidth}
                  compact={isCompact}
                  tokens={t}
                  onFocus={() => setDirectFocus('targetId')}
                />
              </Box>
              <Box flexDirection="column">
                <Text
                  color={directFocus === 'reason' ? t.accent.primary : t.ink.ink3}
                  bold={directFocus === 'reason'}
                >
                  삭제 사유 (필수)
                </Text>
                <MultilineInput
                  value={deleteReason}
                  onChange={setDeleteReason}
                  focused={active && directFocus === 'reason'}
                  maxLength={1000}
                  visibleLines={isCompact ? 2 : 3}
                  width={inputWidth}
                  placeholder="삭제 사유를 입력하세요 (삭제 본문은 저장되지 않습니다)"
                  tokens={t}
                  onFocus={() => setDirectFocus('reason')}
                />
              </Box>
              <Box marginTop={isCompact ? 1 : 0} flexDirection="row">
                <PillButton
                  tokens={t}
                  shortcut="Enter / Ctrl+S"
                  label="관리자 삭제 실행"
                  primary
                  focused={directFocus === 'submit'}
                  onClick={submitDirectDeleteForm}
                />
              </Box>
            </Box>
          )}
        </Box>
      )}

      {errorMessage ? (
        <NoticeBanner tokens={t} tone="error" message={errorMessage} />
      ) : statusMessage ? (
        <NoticeBanner tokens={t} tone="success" message={statusMessage} />
      ) : null}
      <FooterHints tokens={t} hints={footerHints} maxWidth={innerWidth} />
    </Panel>
  );
}
