import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Text, useInput, usePaste, useStdout } from 'ink';
import { KST_OFFSET_MS } from '../../core/clock.js';
import type {
  ContributionIssuesResult,
  DiscoveryService,
  ExplainIssueResult,
  ExternalIssueView,
  ExternalPullRequestView,
  OpenSourceRepoView,
  PopularReposResult,
  PullRequestDetailResult,
  PullRequestsResult,
  RepoReadmeResult,
} from '../../core/discovery-service.js';
import { ServiceError } from '../../core/errors.js';
import { MarkdownLineView } from '../components/MarkdownPreview.js';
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
import { ClickableBox, copyToTerminalClipboard } from '../design/pointer.js';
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
import {
  buildRawMarkdownLines,
  parseMarkdownToLines,
  type RenderedMarkdownLine,
} from '../markdown/parser.js';

export type OssDiscoveryTab = 'issues' | 'popular' | 'prs';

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
type MarkdownViewMode = 'preview' | 'raw';

type SelectedDetail =
  | { kind: 'issue'; data: ExplainIssueResult }
  | { kind: 'readme'; repo: OpenSourceRepoView; data: RepoReadmeResult }
  | { kind: 'pr'; data: PullRequestDetailResult };

const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/gu;
const SPLIT_VIEW_MIN_WIDTH = 96;
const QUICK_LANGS = ['TypeScript', 'Rust', 'Go', 'Python'] as const;

const OSS_TABS: readonly TabBarItem[] = [
  {
    id: 'issues',
    shortcut: '1',
    label: '기여 이슈 탐색',
    compactLabel: '기여 이슈',
  },
  {
    id: 'popular',
    shortcut: '2',
    label: '인기 저장소',
    compactLabel: '인기 저장소',
  },
  {
    id: 'prs',
    shortcut: '3',
    label: 'PR 탐색',
    compactLabel: 'PR 탐색',
  },
];

function formatError(err: unknown): string {
  if (err instanceof ServiceError) {
    return err.message;
  }
  if (err instanceof Error) return err.message;
  return '오픈소스 탐색 요청을 처리하지 못했어요.';
}

function originLabel(origin: 'live_github' | 'seed_snapshot'): string {
  return origin === 'live_github' ? 'GitHub' : '캐시';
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

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function resolveLinkedPrId(repoFullName: string, rawRef: string): string | null {
  const trimmed = rawRef.trim();
  if (/^[^/\s#]+\/[^/\s#]+#\d+$/.test(trimmed)) return trimmed;
  const numMatch = /^#?(\d+)$/.exec(trimmed);
  if (numMatch?.[1]) return `${repoFullName}#${numMatch[1]}`;
  const urlMatch = /github\.com\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)/.exec(trimmed);
  if (urlMatch?.[1] && urlMatch?.[2]) return `${urlMatch[1]}#${urlMatch[2]}`;
  return null;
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
  | { kind: 'card'; text: string; color?: string; bold?: boolean }
  | { kind: 'md'; line: RenderedMarkdownLine };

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

function appendMarkdownSection(
  lines: DetailLine[],
  markdown: string,
  innerWidth: number,
  viewMode: MarkdownViewMode,
  noColor: boolean,
): void {
  const rendered =
    viewMode === 'raw'
      ? buildRawMarkdownLines(markdown, innerWidth)
      : parseMarkdownToLines(markdown, innerWidth, { noColor });
  for (const mdLine of rendered) {
    lines.push({ kind: 'md', line: mdLine });
  }
}

function buildIssueDetailLines(
  detail: ExplainIssueResult,
  tokens: SemanticTokens,
  innerWidth: number,
  viewMode: MarkdownViewMode,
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
    value: `${issue.sourceState} · ${formatKstShort(issue.checkedAt)} · ${viewMode === 'preview' ? 'MD Preview' : 'Raw MD'}`,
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
  appendMarkdownSection(
    lines,
    issue.bodyMarkdown || issue.bodyExcerpt || '(본문 없음)',
    innerWidth,
    viewMode,
    tokens.noColor,
  );

  lines.push({ kind: 'spacer' });
  const cardTextWidth = Math.max(12, innerWidth - 2);

  lines.push({
    kind: 'card',
    text: truncateByWidth(
      `이슈 요약 · 확인 ${formatKstShort(explanation.sourceCheckedAt)}`,
      cardTextWidth,
    ),
    color: tokens.accent.primary,
    bold: true,
  });

  if (explanation.availabilityState === 'available') {
    const sections: Array<{ text: string; color: string | undefined }> = [
      { text: `요약: ${explanation.summary}`, color: tokens.fg.primary },
      { text: `필요 배경지식: ${explanation.backgroundKnowledge}`, color: tokens.fg.primary },
      { text: `추천 이유: ${explanation.recommendationReason}`, color: tokens.fg.primary },
      {
        text: `확인된 정보: ${explanation.facts.join(' | ') || '없음'}`,
        color: tokens.status.success,
      },
      {
        text: `참고: ${explanation.inferences.join(' | ') || '없음'}`,
        color: tokens.accent.primary,
      },
      {
        text: `확인 필요: ${explanation.unknowns.join(' | ') || '없음'}`,
        color: tokens.status.warning,
      },
    ];
    for (const sec of sections) {
      for (const row of wrapTextToWidth(sec.text, cardTextWidth)) {
        lines.push({ kind: 'card', text: row, color: sec.color });
      }
    }
  } else {
    const unavailableText = `요약 없음: ${
      explanation.unavailableReason ?? '원문 URL에서 직접 확인해 주세요.'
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

function buildReadmeDetailLines(
  repo: OpenSourceRepoView,
  result: RepoReadmeResult,
  tokens: SemanticTokens,
  innerWidth: number,
  viewMode: MarkdownViewMode,
): DetailLine[] {
  const { readme } = result;
  const lines: DetailLine[] = [];

  lines.push({
    kind: 'heading',
    text: truncateByWidth(`${repo.fullName} — ${readme.fileName}`, innerWidth),
  });
  lines.push({
    kind: 'kv',
    label: '파일/모드',
    value: `${readme.path} (${formatBytes(readme.sizeBytes)}) · ${viewMode === 'preview' ? 'MD Preview' : 'Raw MD'}`,
    valueColor: tokens.accent.primary,
  });
  lines.push({
    kind: 'kv',
    label: '저장소',
    value: `★ ${repo.starsCount ?? '미확인'} · ${repo.sizeTierLabel} · ${repo.licenseSpdx ?? '미확인'} · ${repo.trend7dLabel}`,
  });
  lines.push({
    kind: 'kv',
    label: '원문 URL',
    value: readme.sourceUrl,
    valueColor: tokens.accent.secondary,
  });

  const tags: DetailTag[] = [];
  if (repo.language) tags.push({ text: repo.language, tone: 'accent' });
  for (const topic of repo.topics.slice(0, 6)) {
    tags.push({ text: topic, tone: 'muted' });
  }
  if (tags.length > 0) {
    lines.push({ kind: 'tags', label: '언어/태그', tags });
  }

  if (result.statusNotice) {
    lines.push({ kind: 'notice', message: result.statusNotice });
  }

  lines.push({ kind: 'spacer' });
  appendMarkdownSection(
    lines,
    readme.contentMarkdown || '(README 내용이 비어 있습니다.)',
    innerWidth,
    viewMode,
    tokens.noColor,
  );

  return lines;
}

function buildPrDetailLines(
  result: PullRequestDetailResult,
  tokens: SemanticTokens,
  innerWidth: number,
  viewMode: MarkdownViewMode,
): DetailLine[] {
  const { pullRequest: pr } = result;
  const lines: DetailLine[] = [];

  lines.push({
    kind: 'heading',
    text: truncateByWidth(`PR ${pr.id} — ${pr.title}`, innerWidth),
  });

  const stateBadge = pr.isDraft ? 'DRAFT' : pr.sourceState.toUpperCase();
  const stateColor =
    pr.sourceState === 'merged'
      ? tokens.accent.secondary
      : pr.isDraft
        ? tokens.status.warning
        : pr.sourceState === 'open'
          ? tokens.status.success
          : tokens.status.error;
  lines.push({
    kind: 'kv',
    label: '상태/모드',
    value: `${stateBadge} · 작성자 ${pr.authorLogin ? `@${pr.authorLogin}` : '미확인'} · ${viewMode === 'preview' ? 'MD Preview' : 'Raw MD'}`,
    valueColor: stateColor,
  });

  if (pr.baseRef || pr.headRef) {
    lines.push({
      kind: 'kv',
      label: '브랜치',
      value: `${pr.baseRef ?? '?'} ← ${pr.headRef ?? '?'}`,
      valueColor: tokens.accent.primary,
    });
  }

  if (pr.additions !== null || pr.deletions !== null || pr.changedFiles !== null) {
    lines.push({
      kind: 'kv',
      label: '변경량',
      value: `+${pr.additions ?? 0} / -${pr.deletions ?? 0} · ${pr.changedFiles ?? 0} files`,
      valueColor: tokens.status.success,
    });
  }

  lines.push({
    kind: 'kv',
    label: '원문 URL',
    value: pr.sourceUrl,
    valueColor: tokens.accent.secondary,
  });

  const tags: DetailTag[] = [];
  if (pr.repo?.language) tags.push({ text: pr.repo.language, tone: 'accent' });
  for (const label of pr.labels) {
    tags.push({ text: label, tone: 'muted' });
  }
  if (tags.length > 0) {
    lines.push({ kind: 'tags', label: '언어/라벨', tags });
  }

  if (result.statusNotice) {
    lines.push({ kind: 'notice', message: result.statusNotice });
  }

  lines.push({ kind: 'spacer' });
  appendMarkdownSection(
    lines,
    pr.bodyMarkdown || pr.bodyExcerpt || '(PR 본문 없음)',
    innerWidth,
    viewMode,
    tokens.noColor,
  );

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
  const [repoScopeFilter, setRepoScopeFilter] = useState('');
  const [editingField, setEditingField] = useState<FilterField | null>(null);
  const [draftInput, setDraftInput] = useState('');

  const [issuesResult, setIssuesResult] = useState<ContributionIssuesResult | null>(null);
  const [popularResult, setPopularResult] = useState<PopularReposResult | null>(null);
  const [prsResult, setPrsResult] = useState<PullRequestsResult | null>(null);
  const [issueCursor, setIssueCursor] = useState(0);
  const [repoCursor, setRepoCursor] = useState(0);
  const [prCursor, setPrCursor] = useState(0);

  const [selectedDetail, setSelectedDetail] = useState<SelectedDetail | null>(null);
  const [viewMode, setViewMode] = useState<MarkdownViewMode>('preview');
  const [detailScroll, setDetailScroll] = useState(0);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [copyMessage, setCopyMessage] = useState('');
  const { stdout } = useStdout();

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
        } else if (tab === 'popular') {
          const res = await discoveryService.listPopularRepos({
            language: languageFilter || undefined,
            topic: topicFilter || undefined,
            query: queryFilter || undefined,
            limit: 15,
            forceRefresh,
          });
          setPopularResult(res);
          setRepoCursor(prev => Math.max(0, Math.min(prev, Math.max(0, res.items.length - 1))));
        } else {
          const res = await discoveryService.searchPullRequests({
            language: languageFilter || undefined,
            topic: topicFilter || undefined,
            query: queryFilter || undefined,
            repoFullName: repoScopeFilter || undefined,
            state: 'all',
            limit: 15,
            forceRefresh,
          });
          setPrsResult(res);
          setPrCursor(prev => Math.max(0, Math.min(prev, Math.max(0, res.items.length - 1))));
        }
      } catch (err) {
        setErrorMessage(formatError(err));
      } finally {
        setLoading(false);
      }
    },
    [discoveryService, languageFilter, topicFilter, queryFilter, repoScopeFilter],
  );

  useEffect(() => {
    void loadCurrentTab(activeTab, false);
  }, [activeTab, loadCurrentTab]);

  const openIssueDetail = useCallback(
    async (issue: ExternalIssueView) => {
      setLoading(true);
      setErrorMessage('');
      try {
        const res = await discoveryService.explainIssue(issue.id, {
          criteria: {
            language: languageFilter || undefined,
            topic: topicFilter || undefined,
            query: queryFilter || undefined,
          },
          forceRefresh: false,
        });
        setSelectedDetail({ kind: 'issue', data: res });
        setDetailScroll(0);
      } catch (err) {
        setErrorMessage(formatError(err));
      } finally {
        setLoading(false);
      }
    },
    [discoveryService, languageFilter, topicFilter, queryFilter],
  );

  const openRepoReadme = useCallback(
    async (repo: OpenSourceRepoView) => {
      setLoading(true);
      setErrorMessage('');
      try {
        const res = await discoveryService.getRepoReadme(repo.fullName, { forceRefresh: false });
        setSelectedDetail({ kind: 'readme', repo, data: res });
        setDetailScroll(0);
      } catch (err) {
        setErrorMessage(formatError(err));
      } finally {
        setLoading(false);
      }
    },
    [discoveryService],
  );

  const openPullRequestDetail = useCallback(
    async (prId: string) => {
      setLoading(true);
      setErrorMessage('');
      try {
        const res = await discoveryService.getPullRequestDetail(prId, { forceRefresh: false });
        setSelectedDetail({ kind: 'pr', data: res });
        setDetailScroll(0);
      } catch (err) {
        setErrorMessage(formatError(err));
      } finally {
        setLoading(false);
      }
    },
    [discoveryService],
  );

  const innerWidth = Math.max(24, width - 2);
  const isSplitView = Boolean(selectedDetail) && width >= SPLIT_VIEW_MIN_WIDTH;
  const splitListWidth = isSplitView ? Math.max(34, Math.floor(innerWidth * 0.38)) : innerWidth;
  const splitDetailWidth = isSplitView ? Math.max(36, innerWidth - splitListWidth - 3) : innerWidth;

  const activeMeta =
    activeTab === 'issues' ? issuesResult : activeTab === 'popular' ? popularResult : prsResult;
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
  const bodyHeight = Math.max(
    4,
    height - (3 + headerRows + editingRows + staleRows + loadingBannerRows + errorBannerRows),
  );

  const detailLines = useMemo(() => {
    if (!selectedDetail) return [];
    if (selectedDetail.kind === 'issue') {
      return buildIssueDetailLines(selectedDetail.data, tokens, splitDetailWidth, viewMode);
    }
    if (selectedDetail.kind === 'readme') {
      return buildReadmeDetailLines(
        selectedDetail.repo,
        selectedDetail.data,
        tokens,
        splitDetailWidth,
        viewMode,
      );
    }
    return buildPrDetailLines(selectedDetail.data, tokens, splitDetailWidth, viewMode);
  }, [selectedDetail, tokens, splitDetailWidth, viewMode]);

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
  const prItems = prsResult?.items ?? [];
  const listAreaRows = Math.max(2, bodyHeight - 1);
  const visibleIssuesCount = Math.max(1, Math.floor(listAreaRows / 2));
  const visibleReposCount = Math.max(1, listAreaRows);
  const visiblePrsCount = Math.max(1, Math.floor(listAreaRows / 2));

  const linkedPrIdForCurrentIssue = useMemo(() => {
    if (!selectedDetail || selectedDetail.kind !== 'issue') return null;
    for (const ref of selectedDetail.data.issue.linkedPrs) {
      const resolved = resolveLinkedPrId(selectedDetail.data.issue.repoFullName, ref);
      if (resolved) return resolved;
    }
    return null;
  }, [selectedDetail]);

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
        if (input === 'v') {
          setViewMode(prev => (prev === 'preview' ? 'raw' : 'preview'));
          setDetailScroll(0);
          return;
        }
        if (input === 'y') {
          const url =
            selectedDetail.kind === 'issue'
              ? selectedDetail.data.issue.sourceUrl
              : selectedDetail.kind === 'readme'
                ? selectedDetail.data.readme.sourceUrl
                : selectedDetail.data.pullRequest.sourceUrl;
          if (url && copyToTerminalClipboard(stdout, url)) {
            setCopyMessage(`원문 URL을 클립보드에 복사했어요: ${truncateByWidth(url, 48)}`);
          }
          return;
        }
        if (input === 'p') {
          if (selectedDetail.kind === 'issue' && linkedPrIdForCurrentIssue) {
            setActiveTab('prs');
            void openPullRequestDetail(linkedPrIdForCurrentIssue);
            return;
          }
          if (selectedDetail.kind === 'readme') {
            setRepoScopeFilter(selectedDetail.repo.fullName);
            setSelectedDetail(null);
            setDetailScroll(0);
            setActiveTab('prs');
            return;
          }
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

      if (key.tab || input === '1' || input === '2' || input === '3') {
        if (input === '1') setActiveTab('issues');
        else if (input === '2') setActiveTab('popular');
        else if (input === '3') setActiveTab('prs');
        else {
          setActiveTab(prev => (prev === 'issues' ? 'popular' : prev === 'popular' ? 'prs' : 'issues'));
        }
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
        setRepoScopeFilter('');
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
          void openIssueDetail(issueItems[issueCursor]!);
        }
      } else if (activeTab === 'popular') {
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
          return;
        }
        if (key.return && repoItems[repoCursor]) {
          void openRepoReadme(repoItems[repoCursor]!);
        }
      } else {
        const maxIdx = Math.max(0, prItems.length - 1);
        if (key.upArrow || input === 'k') {
          setPrCursor(prev => Math.max(0, prev - 1));
          return;
        }
        if (key.downArrow || input === 'j') {
          setPrCursor(prev => Math.min(maxIdx, prev + 1));
          return;
        }
        if (key.pageUp) {
          setPrCursor(prev => Math.max(0, prev - visiblePrsCount));
          return;
        }
        if (key.pageDown) {
          setPrCursor(prev => Math.min(maxIdx, prev + visiblePrsCount));
          return;
        }
        if (key.return && prItems[prCursor]) {
          void openPullRequestDetail(prItems[prCursor]!.id);
        }
      }
    },
    { isActive: active },
  );

  const issueWindow = computeScrollWindow(issueItems.length, issueCursor, visibleIssuesCount);
  const repoWindow = computeScrollWindow(repoItems.length, repoCursor, visibleReposCount);
  const prWindow = computeScrollWindow(prItems.length, prCursor, visiblePrsCount);

  const clampedDetailScroll = Math.max(0, Math.min(detailScroll, maxDetailScroll));
  const detailStartLine = detailLines.length === 0 ? 0 : clampedDetailScroll + 1;
  const detailEndLine = Math.min(detailLines.length, clampedDetailScroll + bodyHeight);
  const detailArrows = `${clampedDetailScroll > 0 ? '↑' : ''}${clampedDetailScroll < maxDetailScroll ? '↓' : ''}`;
  const detailPositionLabel =
    detailLines.length > bodyHeight
      ? `${detailStartLine}-${detailEndLine}/${detailLines.length}${detailArrows ? ` ${detailArrows}` : ''}`
      : `${detailLines.length}/${detailLines.length}`;

  const filterSummary = `${
    repoScopeFilter && activeTab === 'prs' ? `저장소:[${repoScopeFilter}] ` : ''
  }언어:[${languageFilter || '전체'}] 태그:[${topicFilter || '전체'}] 검색:[${queryFilter || '없음'}]`;

  const selectedOrigin = selectedDetail
    ? selectedDetail.kind === 'issue'
      ? selectedDetail.data.issue.dataOrigin
      : selectedDetail.kind === 'readme'
        ? selectedDetail.data.readme.dataOrigin
        : selectedDetail.data.pullRequest.dataOrigin
    : null;

  const rightMeta = selectedDetail && selectedOrigin
    ? `${originLabel(selectedOrigin)} · ${viewMode === 'preview' ? 'Preview' : 'Raw'} · ${detailPositionLabel}`
    : activeMeta
      ? `${originLabel(activeMeta.dataOrigin)} · ${formatKstShort(activeMeta.checkedAt)}${
          activeTab === 'issues' && issueItems.length > 0
            ? ` · ${issueWindow.positionLabel}`
            : activeTab === 'popular' && repoItems.length > 0
              ? ` · ${repoWindow.positionLabel}`
              : activeTab === 'prs' && prItems.length > 0
                ? ` · ${prWindow.positionLabel}`
                : ''
        }`
      : undefined;

  const renderListPane = (paneWidth: number) => {
    if (activeTab === 'issues') {
      return (
        <IssuesTabPane
          result={issuesResult}
          cursor={issueCursor}
          scrollWindow={issueWindow}
          tokens={tokens}
          width={paneWidth}
          onSelectIssue={(idx, issue) => {
            setIssueCursor(idx);
            void openIssueDetail(issue);
          }}
          onWheel={dir => {
            if (issueItems.length === 0) return;
            setIssueCursor(prev => Math.max(0, Math.min(issueItems.length - 1, prev + dir)));
          }}
        />
      );
    }
    if (activeTab === 'popular') {
      return (
        <PopularReposTabPane
          result={popularResult}
          cursor={repoCursor}
          scrollWindow={repoWindow}
          tokens={tokens}
          width={paneWidth}
          onSelectRepo={(idx, repo) => {
            setRepoCursor(idx);
            void openRepoReadme(repo);
          }}
          onWheel={dir => {
            if (repoItems.length === 0) return;
            setRepoCursor(prev => Math.max(0, Math.min(repoItems.length - 1, prev + dir)));
          }}
        />
      );
    }
    return (
      <PullRequestsTabPane
        result={prsResult}
        cursor={prCursor}
        scrollWindow={prWindow}
        tokens={tokens}
        width={paneWidth}
        onSelectPr={(idx, pr) => {
          setPrCursor(idx);
          void openPullRequestDetail(pr.id);
        }}
        onWheel={dir => {
          if (prItems.length === 0) return;
          setPrCursor(prev => Math.max(0, Math.min(prItems.length - 1, prev + dir)));
        }}
      />
    );
  };

  return (
    <Box flexDirection="column" width={width} height={height} overflow="hidden">
      <Panel
        tokens={tokens}
        title={width < 96 ? 'OSS DISCOVERY' : 'OSS DISCOVERY · 오픈소스 탐색'}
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
                {truncateByWidth(filterSummary, Math.max(16, innerWidth - 62))}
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
            message={`캐시된 목록 표시 중 · 확인 ${formatKstShort(activeMeta.checkedAt)}`}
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
          ) : selectedDetail && isSplitView ? (
            <Box flexDirection="row" height={bodyHeight} overflow="hidden">
              <Box width={splitListWidth} flexDirection="column" overflow="hidden">
                {renderListPane(splitListWidth)}
              </Box>
              <Box width={3} flexDirection="column" alignItems="center" overflow="hidden">
                {Array.from({ length: bodyHeight }, (_, i) => (
                  <Text key={i} color={tokens.border.subtle}>
                    {GLYPHS.hairlineV}
                  </Text>
                ))}
              </Box>
              <Box width={splitDetailWidth} flexDirection="column" overflow="hidden">
                <DetailDocumentPane
                  lines={detailLines}
                  scrollOffset={clampedDetailScroll}
                  visibleHeight={bodyHeight}
                  tokens={tokens}
                  innerWidth={splitDetailWidth}
                  onWheel={dir => {
                    setDetailScroll(prev => Math.max(0, Math.min(maxDetailScroll, prev + dir * 2)));
                  }}
                />
              </Box>
            </Box>
          ) : selectedDetail ? (
            <DetailDocumentPane
              lines={detailLines}
              scrollOffset={clampedDetailScroll}
              visibleHeight={bodyHeight}
              tokens={tokens}
              innerWidth={innerWidth}
              onWheel={dir => {
                setDetailScroll(prev => Math.max(0, Math.min(maxDetailScroll, prev + dir * 2)));
              }}
            />
          ) : (
            renderListPane(innerWidth)
          )}
        </Box>

        <Box flexDirection="row" gap={1} overflow="hidden">
          {selectedDetail ? (
            <>
              <ActionButton
                tokens={tokens}
                shortcut="v"
                label={viewMode === 'preview' ? 'Raw MD' : 'MD Preview'}
                active={viewMode === 'preview'}
                onClick={() => {
                  setViewMode(prev => (prev === 'preview' ? 'raw' : 'preview'));
                  setDetailScroll(0);
                }}
              />
              <ActionButton
                tokens={tokens}
                shortcut="y"
                label="URL 복사"
                onClick={() => {
                  const url =
                    selectedDetail.kind === 'issue'
                      ? selectedDetail.data.issue.sourceUrl
                      : selectedDetail.kind === 'readme'
                        ? selectedDetail.data.readme.sourceUrl
                        : selectedDetail.data.pullRequest.sourceUrl;
                  if (url && copyToTerminalClipboard(stdout, url)) {
                    setCopyMessage(`원문 URL을 클립보드에 복사했어요: ${truncateByWidth(url, 48)}`);
                  }
                }}
              />
              {selectedDetail.kind === 'issue' && linkedPrIdForCurrentIssue ? (
                <ActionButton
                  tokens={tokens}
                  shortcut="p"
                  label="연결 PR"
                  onClick={() => {
                    setActiveTab('prs');
                    void openPullRequestDetail(linkedPrIdForCurrentIssue);
                  }}
                />
              ) : null}
              {selectedDetail.kind === 'readme' ? (
                <ActionButton
                  tokens={tokens}
                  shortcut="p"
                  label="저장소 PR"
                  onClick={() => {
                    setRepoScopeFilter(selectedDetail.repo.fullName);
                    setSelectedDetail(null);
                    setDetailScroll(0);
                    setActiveTab('prs');
                  }}
                />
              ) : null}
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
                  setRepoScopeFilter('');
                }}
              />
              <ActionButton
                tokens={tokens}
                shortcut="r"
                label="갱신"
                onClick={() => void loadCurrentTab(activeTab, true)}
              />
              {width >= 96
                ? QUICK_LANGS.map(lang => (
                    <ActionButton
                      key={lang}
                      tokens={tokens}
                      label={lang}
                      active={languageFilter.toLowerCase() === lang.toLowerCase()}
                      onClick={() =>
                        setLanguageFilter(prev =>
                          prev.toLowerCase() === lang.toLowerCase() ? '' : lang,
                        )
                      }
                    />
                  ))
                : null}
              <ActionButton tokens={tokens} shortcut="Esc" label="복귀" onClick={onBack} />
            </>
          )}
        </Box>
      </Panel>

      {showErrorBanner ? (
        <NoticeBanner tokens={tokens} tone="error" message={errorMessage} />
      ) : copyMessage ? (
        <NoticeBanner tokens={tokens} tone="success" message={copyMessage} />
      ) : null}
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
        {result?.selectionPolicyNote ?? '최근 트렌딩 저장소'} · Enter: 이슈 Markdown 보기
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
  onSelectRepo?: (idx: number, repo: OpenSourceRepoView) => void;
  onWheel?: (direction: -1 | 1) => void;
}) {
  const items: OpenSourceRepoView[] = result?.items ?? [];
  return (
    <ClickableBox flexDirection="column" flexGrow={1} overflow="hidden" onWheel={onWheel}>
      <Text color={tokens.fg.muted} wrap="truncate-end">
        {result?.scopeNote ?? '누적 스타 기준 저장소'} · Enter: README.md 프리뷰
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
              onClick={() => onSelectRepo?.(actualIdx, repo)}
            />
          );
        })
      )}
    </ClickableBox>
  );
}

function PullRequestsTabPane({
  result,
  cursor,
  scrollWindow,
  tokens,
  width,
  onSelectPr,
  onWheel,
}: {
  result: PullRequestsResult | null;
  cursor: number;
  scrollWindow: ReturnType<typeof computeScrollWindow>;
  tokens: SemanticTokens;
  width: number;
  onSelectPr?: (idx: number, pr: ExternalPullRequestView) => void;
  onWheel?: (direction: -1 | 1) => void;
}) {
  const items = result?.items ?? [];
  return (
    <ClickableBox flexDirection="column" flexGrow={1} overflow="hidden" onWheel={onWheel}>
      <Text color={tokens.fg.muted} wrap="truncate-end">
        {result?.scopeNote ?? '공개 GitHub Pull Requests'} · Enter: PR 본문 프리뷰
      </Text>
      {items.length === 0 ? (
        <EmptyState tokens={tokens} title="조건에 맞는 Pull Request가 없습니다." />
      ) : (
        items.slice(scrollWindow.start, scrollWindow.end).map((pr, idx) => {
          const actualIdx = scrollWindow.start + idx;
          const selected = actualIdx === cursor;
          const stateLabel = pr.isDraft ? 'DRAFT' : pr.sourceState.toUpperCase();
          const diffPart =
            pr.additions !== null && pr.deletions !== null
              ? `+${pr.additions} -${pr.deletions}`
              : pr.repo?.language ?? 'PR';
          return (
            <Box key={pr.id} flexDirection="column">
              <ListRow
                tokens={tokens}
                selected={selected}
                primary={`[${stateLabel}] ${pr.id} — ${pr.title}`}
                right={diffPart}
                width={width}
                onClick={() => onSelectPr?.(actualIdx, pr)}
              />
              <Text color={tokens.fg.muted} wrap="truncate-end">
                {'    '}작성자: {pr.authorLogin ? `@${pr.authorLogin}` : '미확인'} {GLYPHS.dot}{' '}
                라벨: {pr.labels.join(', ') || '없음'}
              </Text>
            </Box>
          );
        })
      )}
    </ClickableBox>
  );
}

function DetailDocumentPane({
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
        if (line.kind === 'md') {
          return <MarkdownLineView key={key} line={line.line} tokens={tokens} />;
        }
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
