import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Text, useInput, usePaste } from 'ink';
import { KST_OFFSET_MS } from '../../core/clock.js';
import type {
  ContributionIssuesResult,
  DiscoveryService,
  ExplainIssueResult,
  ExternalIssueView,
  OpenSourceRepoView,
  PopularReposResult,
} from '../../core/discovery-service.js';
import { ServiceError } from '../../core/errors.js';
import {
  ActionButton,
  computeScrollWindow,
  Divider,
  EmptyState,
  ErrorState,
  KeyValueRow,
  ListRow,
  LoadingState,
  NoticeBanner,
  Panel,
  PillTag,
  TabBar,
  type TabBarItem,
} from '../design/primitives.js';
import { ClickableBox } from '../design/pointer.js';
import {
  displayWidth,
  dropLastGrapheme,
  GLYPHS,
  padByWidth,
  resolveDesignTokens,
  sanitizeDisplayText,
  splitGraphemes,
  truncateByWidth,
  type SemanticTokens,
  type TuiThemeId,
} from '../design/tokens.js';

export type OssDiscoveryTab = 'issues' | 'popular';

export interface OssDiscoveryScreenProps {
  discoveryService: DiscoveryService;
  initialTab?: OssDiscoveryTab;
  theme?: TuiThemeId;
  width?: number;
  height?: number;
  active?: boolean;
  onBack: () => void;
}

type FilterField = 'language' | 'topic' | 'query';

const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/gu;

const OSS_TABS: readonly TabBarItem[] = [
  {
    id: 'issues',
    shortcut: '1',
    label: '기여 이슈 탐색 + 데모 AI 설명',
    compactLabel: '기여 이슈 + AI',
  },
  {
    id: 'popular',
    shortcut: '2',
    label: '공개 인기 저장소',
    compactLabel: '인기 저장소',
  },
];

function formatError(err: unknown): string {
  if (err instanceof ServiceError) {
    return `[${err.code}] ${err.message}`;
  }
  if (err instanceof Error) return err.message;
  return '오픈소스 탐색 요청을 처리하지 못했어요.';
}

function originLabel(origin: 'live_github' | 'seed_snapshot'): string {
  return origin === 'live_github' ? '실시간 GitHub' : '시드 스냅샷';
}

function formatKstShort(iso: string): string {
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return iso;
  const kst = new Date(ms + KST_OFFSET_MS);
  const mm = String(kst.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(kst.getUTCDate()).padStart(2, '0');
  const hh = String(kst.getUTCHours()).padStart(2, '0');
  const min = String(kst.getUTCMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${min}`;
}

function wrapTextToWidth(raw: string, maxWidth: number): string[] {
  const budget = Math.max(8, maxWidth);
  const paragraphs = sanitizeDisplayText(raw).split(/\r?\n/);
  const out: string[] = [];
  for (const para of paragraphs) {
    if (para.length === 0) {
      out.push('');
      continue;
    }
    let current = '';
    let currentWidth = 0;
    const chunks = para.split(/( +)/);
    for (const chunk of chunks) {
      if (!chunk) continue;
      const chunkWidth = displayWidth(chunk);
      if (currentWidth + chunkWidth <= budget) {
        current += chunk;
        currentWidth += chunkWidth;
        continue;
      }
      if (current.trimEnd().length > 0) {
        out.push(current.trimEnd());
        current = '';
        currentWidth = 0;
      }
      const trimmed = chunk.trimStart();
      if (!trimmed) continue;
      if (displayWidth(trimmed) <= budget) {
        current = trimmed;
        currentWidth = displayWidth(trimmed);
        continue;
      }
      for (const g of splitGraphemes(trimmed)) {
        const gw = displayWidth(g);
        if (currentWidth + gw > budget && current.length > 0) {
          out.push(current);
          current = g;
          currentWidth = gw;
        } else {
          current += g;
          currentWidth += gw;
        }
      }
    }
    if (current.length > 0 || out.length === 0) {
      out.push(current.trimEnd());
    }
  }
  return out.length > 0 ? out : [''];
}

type DetailTag = { text: string; tone: 'accent' | 'muted' | 'success' | 'warning' };

type DetailLine =
  | { kind: 'heading'; text: string }
  | { kind: 'kv'; label: string; value: string; valueColor?: string }
  | { kind: 'tags'; label: string; tags: readonly DetailTag[] }
  | { kind: 'notice'; message: string }
  | { kind: 'text'; text: string; color?: string }
  | { kind: 'spacer' }
  | { kind: 'card'; text: string; color?: string; bold?: boolean };

function fitDetailPillTags(tags: readonly DetailTag[], maxBudget: number): DetailTag[] {
  if (tags.length === 0) return [];
  const out: DetailTag[] = [];
  let used = 0;
  for (let i = 0; i < tags.length; i++) {
    const tag = tags[i]!;
    const remaining = tags.length - (i + 1);
    const extraReserve = remaining > 0 ? displayWidth(`+${remaining}`) + 3 : 0;
    const clipped = truncateByWidth(tag.text, Math.max(4, maxBudget - 2));
    const chipWidth = displayWidth(clipped) + 2;
    const gapWidth = out.length > 0 ? 1 : 0;
    if (out.length > 0 && used + gapWidth + chipWidth + extraReserve > maxBudget) {
      out.push({ text: `+${tags.length - i}`, tone: 'muted' });
      break;
    }
    out.push({ text: clipped, tone: tag.tone });
    used += gapWidth + chipWidth;
  }
  return out;
}

function buildDetailLines(
  detail: ExplainIssueResult,
  tokens: SemanticTokens,
  innerWidth: number,
): DetailLine[] {
  const { issue, explanation } = detail;
  const lines: DetailLine[] = [];

  lines.push({
    kind: 'heading',
    text: truncateByWidth(`원문 이슈: ${issue.id} — ${issue.title}`, innerWidth),
  });
  lines.push({
    kind: 'kv',
    label: '상태/확인',
    value: `${issue.sourceState} · ${formatKstShort(issue.checkedAt)}`,
    valueColor: issue.sourceState === 'open' ? tokens.status.success : tokens.status.warning,
  });
  lines.push({
    kind: 'kv',
    label: '원문 URL',
    value: issue.sourceUrl,
    valueColor: tokens.accent.secondary,
  });
  lines.push({
    kind: 'kv',
    label: '저장소',
    value: `${issue.repo.sizeTierLabel} · ${issue.repo.newbornLabel} · 7일 추세 ${issue.repo.trend7dLabel}`,
  });
  const detailTags: DetailTag[] = [];
  if (issue.repo.language) {
    detailTags.push({ text: issue.repo.language, tone: 'accent' });
  }
  for (const label of issue.labels) {
    const lower = label.toLowerCase();
    const tone: DetailTag['tone'] =
      lower.includes('good first') || lower.includes('help wanted') ? 'success' : 'muted';
    detailTags.push({ text: label, tone });
  }
  lines.push({
    kind: 'tags',
    label: '언어/라벨',
    tags: detailTags,
  });
  lines.push({
    kind: 'kv',
    label: '담당/PR',
    value: `담당 ${issue.assignees.join(', ') || '없음'} · PR ${issue.linkedPrs.join(', ') || '없음'}`,
  });

  if (detail.statusNotice) {
    lines.push({ kind: 'notice', message: detail.statusNotice });
  }

  lines.push({ kind: 'spacer' });
  const bodyWrapped = wrapTextToWidth(
    `본문 발췌: ${issue.bodyExcerpt || '(본문 없음)'}`,
    innerWidth,
  );
  for (const row of bodyWrapped) {
    lines.push({ kind: 'text', text: row, color: tokens.fg.primary });
  }

  lines.push({ kind: 'spacer' });
  const cardTextWidth = Math.max(12, innerWidth - 2);

  lines.push({
    kind: 'card',
    text: truncateByWidth(
      `[데모 응답 · mode: ${explanation.mode} · 상태: ${explanation.availabilityState}]`,
      cardTextWidth,
    ),
    color: tokens.status.warning,
    bold: true,
  });
  for (const row of wrapTextToWidth(explanation.disclaimer, cardTextWidth)) {
    lines.push({ kind: 'card', text: row, color: tokens.ink.ink3 });
  }
  for (const row of wrapTextToWidth(
    `자료 확인: ${formatKstShort(explanation.sourceCheckedAt)} · 데모 작성: ${
      explanation.demoAuthoredAt ? formatKstShort(explanation.demoAuthoredAt) : '없음'
    }`,
    cardTextWidth,
  )) {
    lines.push({ kind: 'card', text: row, color: tokens.ink.ink3 });
  }

  if (explanation.availabilityState === 'available') {
    const sections: Array<{ text: string; color: string | undefined }> = [
      { text: `요약: ${explanation.summary}`, color: tokens.fg.primary },
      { text: `필요 배경지식: ${explanation.backgroundKnowledge}`, color: tokens.fg.primary },
      { text: `추천 이유: ${explanation.recommendationReason}`, color: tokens.fg.primary },
      {
        text: `사실(Facts): ${explanation.facts.join(' | ') || '없음'}`,
        color: tokens.status.success,
      },
      {
        text: `추론(Inferences): ${explanation.inferences.join(' | ') || '없음'}`,
        color: tokens.accent.primary,
      },
      {
        text: `미확인(Unknowns): ${explanation.unknowns.join(' | ') || '없음'}`,
        color: tokens.status.warning,
      },
    ];
    for (const sec of sections) {
      for (const row of wrapTextToWidth(sec.text, cardTextWidth)) {
        lines.push({ kind: 'card', text: row, color: sec.color });
      }
    }
  } else {
    const unavailableText = `설명 없음(unavailable): ${
      explanation.unavailableReason ??
      '데모 설명을 제공할 수 없습니다. 위 원문 URL에서 직접 확인하세요.'
    }`;
    for (const row of wrapTextToWidth(unavailableText, cardTextWidth)) {
      lines.push({ kind: 'card', text: row, color: tokens.status.error });
    }
  }

  for (const row of wrapTextToWidth(
    `근거 링크: ${explanation.evidenceLinks.join(', ') || '없음'}`,
    cardTextWidth,
  )) {
    lines.push({ kind: 'card', text: row, color: tokens.ink.ink3 });
  }

  return lines;
}

export function OssDiscoveryScreen({
  discoveryService,
  initialTab = 'issues',
  theme = 'dark',
  width = 96,
  height = 26,
  active = true,
  onBack,
}: OssDiscoveryScreenProps) {
  const tokens = useMemo(() => resolveDesignTokens(theme), [theme]);
  const [activeTab, setActiveTab] = useState<OssDiscoveryTab>(initialTab);
  const [languageFilter, setLanguageFilter] = useState('');
  const [topicFilter, setTopicFilter] = useState('');
  const [queryFilter, setQueryFilter] = useState('');
  const [editingField, setEditingField] = useState<FilterField | null>(null);
  const [draftInput, setDraftInput] = useState('');

  const [issuesResult, setIssuesResult] = useState<ContributionIssuesResult | null>(null);
  const [popularResult, setPopularResult] = useState<PopularReposResult | null>(null);
  const [issueCursor, setIssueCursor] = useState(0);
  const [repoCursor, setRepoCursor] = useState(0);

  const [selectedDetail, setSelectedDetail] = useState<ExplainIssueResult | null>(null);
  const [detailScroll, setDetailScroll] = useState(0);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const loadCurrentTab = useCallback(
    async (tab: OssDiscoveryTab, forceRefresh = false) => {
      setLoading(true);
      setErrorMessage('');
      try {
        if (tab === 'issues') {
          const res = await discoveryService.searchContributionIssues({
            language: languageFilter || undefined,
            topic: topicFilter || undefined,
            query: queryFilter || undefined,
            limit: 15,
            forceRefresh,
          });
          setIssuesResult(res);
          setIssueCursor(prev => Math.max(0, Math.min(prev, Math.max(0, res.items.length - 1))));
        } else {
          const res = await discoveryService.listPopularRepos({
            language: languageFilter || undefined,
            topic: topicFilter || undefined,
            query: queryFilter || undefined,
            limit: 15,
            forceRefresh,
          });
          setPopularResult(res);
          setRepoCursor(prev => Math.max(0, Math.min(prev, Math.max(0, res.items.length - 1))));
        }
      } catch (err) {
        setErrorMessage(formatError(err));
      } finally {
        setLoading(false);
      }
    },
    [discoveryService, languageFilter, topicFilter, queryFilter],
  );

  useEffect(() => {
    void loadCurrentTab(activeTab, false);
  }, [activeTab, loadCurrentTab]);

  const openIssueDetail = useCallback(
    async (issue: ExternalIssueView, forceRefresh = false) => {
      setLoading(true);
      setErrorMessage('');
      try {
        const res = await discoveryService.explainIssue(issue.id, {
          criteria: {
            language: languageFilter || undefined,
            topic: topicFilter || undefined,
            query: queryFilter || undefined,
          },
          forceRefresh,
        });
        setSelectedDetail(res);
        if (!forceRefresh) {
          setDetailScroll(0);
        }
      } catch (err) {
        setErrorMessage(formatError(err));
      } finally {
        setLoading(false);
      }
    },
    [discoveryService, languageFilter, topicFilter, queryFilter],
  );

  const innerWidth = Math.max(24, width - 2);
  const activeMeta = activeTab === 'issues' ? issuesResult : popularResult;
  const hasCurrentContent = Boolean(selectedDetail || activeMeta);
  const showStaleBanner =
    !selectedDetail && Boolean(activeMeta && (activeMeta.stale || activeMeta.latestUnconfirmed));
  const showLoadingBanner = loading && hasCurrentContent;
  const showErrorBanner = Boolean(errorMessage && hasCurrentContent);

  const headerRows = width >= 108 ? 1 : 2;
  const editingRows = editingField ? 1 : 0;
  const staleRows = showStaleBanner ? 1 : 0;
  const loadingBannerRows = showLoadingBanner ? 1 : 0;
  const errorBannerRows = showErrorBanner ? 1 : 0;
  // Panel title (1) + headerRows + Divider (1) + editingRows + staleRows + loadingBannerRows + ActionBar (1) + errorBannerRows
  const bodyHeight = Math.max(
    4,
    height - (3 + headerRows + editingRows + staleRows + loadingBannerRows + errorBannerRows),
  );

  const detailLines = useMemo(
    () => (selectedDetail ? buildDetailLines(selectedDetail, tokens, innerWidth) : []),
    [selectedDetail, tokens, innerWidth],
  );
  const maxDetailScroll = Math.max(0, detailLines.length - bodyHeight);

  useEffect(() => {
    setDetailScroll(prev => Math.max(0, Math.min(prev, maxDetailScroll)));
  }, [maxDetailScroll]);

  usePaste(
    pasted => {
      if (!editingField) return;
      const clean = pasted.replace(CONTROL_CHARS, '').normalize('NFC');
      if (clean) setDraftInput(prev => prev + clean);
    },
    { isActive: active && Boolean(editingField) },
  );

  const issueItems = issuesResult?.items ?? [];
  const repoItems = popularResult?.items ?? [];
  const listAreaRows = Math.max(2, bodyHeight - 1);
  const visibleIssuesCount = Math.max(1, Math.floor(listAreaRows / 2));
  const visibleReposCount = Math.max(1, listAreaRows);

  useInput(
    (input, key) => {
      if (editingField) {
        if (key.escape) {
          setEditingField(null);
          setDraftInput('');
          return;
        }
        if (key.return) {
          const trimmed = draftInput.trim();
          if (editingField === 'language') setLanguageFilter(trimmed);
          else if (editingField === 'topic') setTopicFilter(trimmed);
          else setQueryFilter(trimmed);
          setEditingField(null);
          setDraftInput('');
          return;
        }
        if (key.backspace || key.delete) {
          setDraftInput(prev => dropLastGrapheme(prev));
          return;
        }
        if (input && !key.ctrl && !key.meta) {
          const clean = input.replace(CONTROL_CHARS, '').normalize('NFC');
          if (clean) setDraftInput(prev => prev + clean);
        }
        return;
      }

      if (selectedDetail) {
        if (key.escape) {
          setSelectedDetail(null);
          setDetailScroll(0);
          setErrorMessage('');
          return;
        }
        if (input === 'r') {
          void openIssueDetail(selectedDetail.issue, true);
          return;
        }
        const pageStep = Math.max(1, bodyHeight - 2);
        if (key.upArrow || input === 'k') {
          setDetailScroll(prev => Math.max(0, prev - 1));
          return;
        }
        if (key.downArrow || input === 'j') {
          setDetailScroll(prev => Math.min(maxDetailScroll, prev + 1));
          return;
        }
        if (key.pageUp) {
          setDetailScroll(prev => Math.max(0, prev - pageStep));
          return;
        }
        if (key.pageDown) {
          setDetailScroll(prev => Math.min(maxDetailScroll, prev + pageStep));
        }
        return;
      }

      if (key.escape) {
        onBack();
        return;
      }

      if (key.tab || input === '1' || input === '2') {
        if (input === '1') setActiveTab('issues');
        else if (input === '2') setActiveTab('popular');
        else setActiveTab(prev => (prev === 'issues' ? 'popular' : 'issues'));
        return;
      }

      if (input === 'r') {
        void loadCurrentTab(activeTab, true);
        return;
      }
      if (input === 'l') {
        setEditingField('language');
        setDraftInput(languageFilter);
        return;
      }
      if (input === 't') {
        setEditingField('topic');
        setDraftInput(topicFilter);
        return;
      }
      if (input === '/' || input === 'q') {
        setEditingField('query');
        setDraftInput(queryFilter);
        return;
      }
      if (input === 'c') {
        setLanguageFilter('');
        setTopicFilter('');
        setQueryFilter('');
        return;
      }

      if (activeTab === 'issues') {
        const maxIdx = Math.max(0, issueItems.length - 1);
        if (key.upArrow || input === 'k') {
          setIssueCursor(prev => Math.max(0, prev - 1));
          return;
        }
        if (key.downArrow || input === 'j') {
          setIssueCursor(prev => Math.min(maxIdx, prev + 1));
          return;
        }
        if (key.pageUp) {
          setIssueCursor(prev => Math.max(0, prev - visibleIssuesCount));
          return;
        }
        if (key.pageDown) {
          setIssueCursor(prev => Math.min(maxIdx, prev + visibleIssuesCount));
          return;
        }
        if (key.return && issueItems[issueCursor]) {
          void openIssueDetail(issueItems[issueCursor]!, false);
        }
      } else {
        const maxIdx = Math.max(0, repoItems.length - 1);
        if (key.upArrow || input === 'k') {
          setRepoCursor(prev => Math.max(0, prev - 1));
          return;
        }
        if (key.downArrow || input === 'j') {
          setRepoCursor(prev => Math.min(maxIdx, prev + 1));
          return;
        }
        if (key.pageUp) {
          setRepoCursor(prev => Math.max(0, prev - visibleReposCount));
          return;
        }
        if (key.pageDown) {
          setRepoCursor(prev => Math.min(maxIdx, prev + visibleReposCount));
        }
      }
    },
    { isActive: active },
  );

  const issueWindow = computeScrollWindow(issueItems.length, issueCursor, visibleIssuesCount);
  const repoWindow = computeScrollWindow(repoItems.length, repoCursor, visibleReposCount);

  const clampedDetailScroll = Math.max(0, Math.min(detailScroll, maxDetailScroll));
  const detailStartLine = detailLines.length === 0 ? 0 : clampedDetailScroll + 1;
  const detailEndLine = Math.min(detailLines.length, clampedDetailScroll + bodyHeight);
  const detailArrows = `${clampedDetailScroll > 0 ? '↑' : ''}${clampedDetailScroll < maxDetailScroll ? '↓' : ''}`;
  const detailPositionLabel =
    detailLines.length > bodyHeight
      ? `${detailStartLine}-${detailEndLine}/${detailLines.length}${detailArrows ? ` ${detailArrows}` : ''}`
      : `${detailLines.length}/${detailLines.length}`;

  const filterSummary = `언어:[${languageFilter || '전체'}] 태그:[${topicFilter || '전체'}] 검색:[${queryFilter || '없음'}]`;

  const rightMeta = selectedDetail
    ? `${originLabel(selectedDetail.issue.dataOrigin)} · ${detailPositionLabel}`
    : activeMeta
      ? `${originLabel(activeMeta.dataOrigin)} · ${formatKstShort(activeMeta.checkedAt)}${
          activeTab === 'issues' && issueItems.length > 0
            ? ` · ${issueWindow.positionLabel}`
            : activeTab === 'popular' && repoItems.length > 0
              ? ` · ${repoWindow.positionLabel}`
              : ''
        }`
      : undefined;

  return (
    <Box flexDirection="column" width={width} height={height} overflow="hidden">
      <Panel
        tokens={tokens}
        title={width < 96 ? 'OSS DISCOVERY' : 'OSS DISCOVERY · 오픈소스 탐색'}
        subtitle={width >= 108 ? '비인증 공개 GitHub + 데모 AI' : undefined}
        rightMeta={rightMeta}
        focused={!editingField}
        flexGrow={1}
      >
        {width >= 108 ? (
          <Box justifyContent="space-between" overflow="hidden">
            <TabBar
              tokens={tokens}
              items={OSS_TABS}
              activeId={activeTab}
              compact={false}
              onSelect={id => {
                setSelectedDetail(null);
                setDetailScroll(0);
                setActiveTab(id as OssDiscoveryTab);
              }}
            />
            <Box flexShrink={0}>
              <Text color={tokens.ink.ink3} wrap="truncate-end">
                {truncateByWidth(filterSummary, Math.max(16, innerWidth - 54))}
              </Text>
            </Box>
          </Box>
        ) : (
          <Box flexDirection="column" overflow="hidden">
            <TabBar
              tokens={tokens}
              items={OSS_TABS}
              activeId={activeTab}
              compact={width < 100}
              onSelect={id => {
                setSelectedDetail(null);
                setDetailScroll(0);
                setActiveTab(id as OssDiscoveryTab);
              }}
            />
            <Text color={tokens.ink.ink3} wrap="truncate-end">
              {truncateByWidth(filterSummary, innerWidth)}
            </Text>
          </Box>
        )}
        <Divider tokens={tokens} width={innerWidth} />

        {editingField ? (
          <Box
            flexDirection="row"
            justifyContent="space-between"
            backgroundColor={tokens.noColor ? undefined : tokens.surface.active}
            paddingX={1}
            overflow="hidden"
          >
            <Text color={tokens.ink.ink1} wrap="truncate-end">
              <Text color={tokens.accent.primary} bold>
                {GLYPHS.accentBar}{' '}
                {editingField === 'language'
                  ? '언어'
                  : editingField === 'topic'
                    ? '태그/토픽'
                    : '검색어'}
                :{' '}
              </Text>
              {draftInput}
              <Text color={tokens.accent.primary}>█</Text>
            </Text>
            <Box flexShrink={0}>
              <Text color={tokens.ink.ink3}> Enter 적용 · Esc 취소</Text>
            </Box>
          </Box>
        ) : null}

        {showStaleBanner && activeMeta ? (
          <NoticeBanner
            tokens={tokens}
            tone="warning"
            message={`최신 여부 미확인(stale) · 출처=${originLabel(activeMeta.dataOrigin)} · 확인=${formatKstShort(activeMeta.checkedAt)}${
              activeMeta.fallbackErrorCode ? ` · 사유=${activeMeta.fallbackErrorCode}` : ''
            }`}
          />
        ) : null}

        {showLoadingBanner ? (
          <NoticeBanner tokens={tokens} tone="info" message="공개 GitHub 자료를 조회하는 중..." />
        ) : null}

        <Box flexDirection="column" height={bodyHeight} overflow="hidden">
          {!hasCurrentContent && loading ? (
            <LoadingState
              tokens={tokens}
              label="공개 GitHub 자료를 조회하는 중..."
              hint="잠시만 기다려 주세요."
            />
          ) : !hasCurrentContent && errorMessage ? (
            <ErrorState
              tokens={tokens}
              title="오픈소스 탐색 자료를 불러오지 못했어요."
              detail={errorMessage}
              hint="r 키로 다시 시도하거나 Esc 키로 복귀하세요."
            />
          ) : selectedDetail ? (
            <IssueDetailPane
              lines={detailLines}
              scrollOffset={clampedDetailScroll}
              visibleHeight={bodyHeight}
              tokens={tokens}
              innerWidth={innerWidth}
              onWheel={dir => {
                setDetailScroll(prev => Math.max(0, Math.min(maxDetailScroll, prev + dir * 2)));
              }}
            />
          ) : activeTab === 'issues' ? (
            <IssuesTabPane
              result={issuesResult}
              cursor={issueCursor}
              scrollWindow={issueWindow}
              tokens={tokens}
              width={innerWidth}
              onSelectIssue={(idx, issue) => {
                setIssueCursor(idx);
                void openIssueDetail(issue);
              }}
              onWheel={dir => {
                if (issueItems.length === 0) return;
                setIssueCursor(prev => Math.max(0, Math.min(issueItems.length - 1, prev + dir)));
              }}
            />
          ) : (
            <PopularReposTabPane
              result={popularResult}
              cursor={repoCursor}
              scrollWindow={repoWindow}
              tokens={tokens}
              width={innerWidth}
              onSelectRepo={idx => setRepoCursor(idx)}
              onWheel={dir => {
                if (repoItems.length === 0) return;
                setRepoCursor(prev => Math.max(0, Math.min(repoItems.length - 1, prev + dir)));
              }}
            />
          )}
        </Box>

        <Box flexDirection="row" gap={1} overflow="hidden">
          {selectedDetail ? (
            <>
              <ActionButton
                tokens={tokens}
                shortcut="r"
                label="원문 재검증"
                onClick={() => void openIssueDetail(selectedDetail.issue, true)}
              />
              <ActionButton
                tokens={tokens}
                shortcut="Esc"
                label="목록"
                onClick={() => {
                  setSelectedDetail(null);
                  setDetailScroll(0);
                  setErrorMessage('');
                }}
              />
              {detailLines.length > bodyHeight ? (
                <Box marginLeft={1} flexShrink={1}>
                  <Text color={tokens.ink.ink4} wrap="truncate-end">
                    ↑↓/jk · PgUp/PgDn 스크롤 ({detailPositionLabel})
                  </Text>
                </Box>
              ) : null}
            </>
          ) : (
            <>
              <ActionButton
                tokens={tokens}
                shortcut="l"
                label="언어"
                active={editingField === 'language'}
                onClick={() => {
                  setEditingField('language');
                  setDraftInput(languageFilter);
                }}
              />
              <ActionButton
                tokens={tokens}
                shortcut="t"
                label="태그"
                active={editingField === 'topic'}
                onClick={() => {
                  setEditingField('topic');
                  setDraftInput(topicFilter);
                }}
              />
              <ActionButton
                tokens={tokens}
                shortcut="/"
                label="검색"
                active={editingField === 'query'}
                onClick={() => {
                  setEditingField('query');
                  setDraftInput(queryFilter);
                }}
              />
              <ActionButton
                tokens={tokens}
                shortcut="c"
                label="초기화"
                onClick={() => {
                  setLanguageFilter('');
                  setTopicFilter('');
                  setQueryFilter('');
                }}
              />
              <ActionButton
                tokens={tokens}
                shortcut="r"
                label="갱신"
                onClick={() => void loadCurrentTab(activeTab, true)}
              />
              <ActionButton tokens={tokens} shortcut="Esc" label="복귀" onClick={onBack} />
            </>
          )}
        </Box>
      </Panel>

      {showErrorBanner ? <NoticeBanner tokens={tokens} tone="error" message={errorMessage} /> : null}
    </Box>
  );
}

function IssuesTabPane({
  result,
  cursor,
  scrollWindow,
  tokens,
  width,
  onSelectIssue,
  onWheel,
}: {
  result: ContributionIssuesResult | null;
  cursor: number;
  scrollWindow: ReturnType<typeof computeScrollWindow>;
  tokens: SemanticTokens;
  width: number;
  onSelectIssue?: (idx: number, issue: ExternalIssueView) => void;
  onWheel?: (direction: -1 | 1) => void;
}) {
  const items = result?.items ?? [];
  return (
    <ClickableBox flexDirection="column" flexGrow={1} overflow="hidden" onWheel={onWheel}>
      <Text color={tokens.fg.muted} wrap="truncate-end">
        {result?.selectionPolicyNote ??
          '중소규모(0~9,999 스타) · 신생(365일 미만) 우선 · 열린 이슈만 표시 · 7일 관찰 창 기준'}
      </Text>
      {items.length === 0 ? (
        <EmptyState tokens={tokens} title="조건에 맞는 열린 기여 이슈가 없습니다." />
      ) : (
        items.slice(scrollWindow.start, scrollWindow.end).map((issue, idx) => {
          const actualIdx = scrollWindow.start + idx;
          const selected = actualIdx === cursor;
          return (
            <Box key={issue.id} flexDirection="column">
              <ListRow
                tokens={tokens}
                selected={selected}
                primary={`[${issue.repo.sizeTierLabel}] ${issue.id} — ${issue.title}`}
                right={`${issue.repo.newbornLabel} · ${issue.repo.trend7dLabel}`}
                width={width}
                onClick={() => onSelectIssue?.(actualIdx, issue)}
              />
              <Text color={tokens.fg.muted} wrap="truncate-end">
                {'    '}언어: {issue.repo.language ?? '미확인'} {GLYPHS.dot} 라이선스:{' '}
                {issue.repo.licenseSpdx ?? '미확인'} {GLYPHS.dot} 라벨: {issue.labels.join(', ') || '없음'}
              </Text>
            </Box>
          );
        })
      )}
    </ClickableBox>
  );
}

function PopularReposTabPane({
  result,
  cursor,
  scrollWindow,
  tokens,
  width,
  onSelectRepo,
  onWheel,
}: {
  result: PopularReposResult | null;
  cursor: number;
  scrollWindow: ReturnType<typeof computeScrollWindow>;
  tokens: SemanticTokens;
  width: number;
  onSelectRepo?: (idx: number) => void;
  onWheel?: (direction: -1 | 1) => void;
}) {
  const items: OpenSourceRepoView[] = result?.items ?? [];
  return (
    <ClickableBox flexDirection="column" flexGrow={1} overflow="hidden" onWheel={onWheel}>
      <Text color={tokens.fg.muted} wrap="truncate-end">
        {result?.scopeNote ??
          '누적 스타 내림차순 공개 저장소 목록(대규모 포함 · 누적 스타는 최근 7일 추세나 기여 적합성 근거가 아님)'}
      </Text>
      {items.length === 0 ? (
        <EmptyState tokens={tokens} title="조건에 맞는 공개 저장소가 없습니다." />
      ) : (
        items.slice(scrollWindow.start, scrollWindow.end).map((repo, idx) => {
          const actualIdx = scrollWindow.start + idx;
          return (
            <ListRow
              key={repo.fullName}
              tokens={tokens}
              selected={actualIdx === cursor}
              primary={`★ ${repo.starsCount ?? '미확인'} · ${repo.fullName}`}
              secondary={`${repo.language ?? '미확인'} · ${repo.licenseSpdx ?? '미확인'}`}
              right={`${repo.sizeTierLabel} · ${repo.trend7dLabel}`}
              width={width}
              onClick={() => onSelectRepo?.(actualIdx)}
            />
          );
        })
      )}
    </ClickableBox>
  );
}

function IssueDetailPane({
  lines,
  scrollOffset,
  visibleHeight,
  tokens,
  innerWidth,
  onWheel,
}: {
  lines: readonly DetailLine[];
  scrollOffset: number;
  visibleHeight: number;
  tokens: SemanticTokens;
  innerWidth: number;
  onWheel?: (direction: -1 | 1) => void;
}) {
  const visible = lines.slice(scrollOffset, scrollOffset + visibleHeight);

  return (
    <ClickableBox flexDirection="column" flexGrow={1} overflow="hidden" onWheel={onWheel}>
      {visible.map((line, idx) => {
        const key = `${scrollOffset + idx}-${line.kind}`;
        if (line.kind === 'heading') {
          return (
            <Text key={key} bold color={tokens.accent.primary} wrap="truncate-end">
              {line.text}
            </Text>
          );
        }
        if (line.kind === 'kv') {
          return (
            <KeyValueRow
              key={key}
              tokens={tokens}
              label={line.label}
              value={line.value}
              labelWidth={9}
              maxWidth={innerWidth}
              valueColor={line.valueColor}
            />
          );
        }
        if (line.kind === 'tags') {
          const fitted = fitDetailPillTags(line.tags, Math.max(12, innerWidth - 11));
          return (
            <Box key={key} flexDirection="row" gap={1} overflow="hidden">
              <Box flexShrink={0}>
                <Text color={tokens.ink.ink3}>{padByWidth(line.label, 9)} </Text>
              </Box>
              {fitted.length === 0 ? (
                <PillTag tokens={tokens} tone="muted" label="없음" />
              ) : (
                fitted.map((tag, tagIdx) => (
                  <PillTag
                    key={`${tag.text}-${tagIdx}`}
                    tokens={tokens}
                    tone={tag.tone}
                    label={tag.text}
                  />
                ))
              )}
            </Box>
          );
        }
        if (line.kind === 'notice') {
          return <NoticeBanner key={key} tokens={tokens} tone="warning" message={line.message} />;
        }
        if (line.kind === 'spacer') {
          return <Text key={key}> </Text>;
        }
        if (line.kind === 'card') {
          return (
            <Box key={key} paddingX={1} backgroundColor={tokens.surface.card} overflow="hidden">
              <Text bold={line.bold} color={line.color ?? tokens.fg.primary} wrap="truncate-end">
                {line.text}
              </Text>
            </Box>
          );
        }
        return (
          <Text key={key} color={line.color ?? tokens.fg.primary} wrap="truncate-end">
            {line.text}
          </Text>
        );
      })}
    </ClickableBox>
  );
}
