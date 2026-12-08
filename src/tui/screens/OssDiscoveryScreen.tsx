import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Text, useInput } from 'ink';
import type {
  ContributionIssuesResult,
  DiscoveryService,
  ExplainIssueResult,
  ExternalIssueView,
  OpenSourceRepoView,
  PopularReposResult,
} from '../../core/discovery-service.js';
import { ServiceError } from '../../core/errors.js';
import type { ServiceTheme } from '../../service/validation.js';
import {
  ActionButton,
  Divider,
  EmptyState,
  ListRow,
  NoticeBanner,
  Panel,
  StatusBadge,
} from '../design/primitives.js';
import { ClickableBox } from '../design/pointer.js';
import { GLYPHS, resolveDesignTokens, type SemanticTokens } from '../design/tokens.js';

export type OssDiscoveryTab = 'issues' | 'popular';

export interface OssDiscoveryScreenProps {
  discoveryService: DiscoveryService;
  initialTab?: OssDiscoveryTab;
  theme?: ServiceTheme;
  width?: number;
  height?: number;
  onBack: () => void;
}

type FilterField = 'language' | 'topic' | 'query';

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

export function OssDiscoveryScreen({
  discoveryService,
  initialTab = 'issues',
  theme = 'dark',
  width = 96,
  height = 26,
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
      } catch (err) {
        setErrorMessage(formatError(err));
      } finally {
        setLoading(false);
      }
    },
    [discoveryService, languageFilter, topicFilter, queryFilter],
  );

  useInput((input, key) => {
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
        setDraftInput(prev => prev.slice(0, -1));
        return;
      }
      if (input && !key.ctrl && !key.meta) {
        setDraftInput(prev => prev + input);
      }
      return;
    }

    if (selectedDetail) {
      if (key.escape) {
        setSelectedDetail(null);
        setErrorMessage('');
        return;
      }
      if (input === 'r') {
        void openIssueDetail(selectedDetail.issue, true);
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
      const items = issuesResult?.items ?? [];
      if (key.upArrow || input === 'k') {
        setIssueCursor(prev => Math.max(0, prev - 1));
        return;
      }
      if (key.downArrow || input === 'j') {
        setIssueCursor(prev => Math.min(Math.max(0, items.length - 1), prev + 1));
        return;
      }
      if (key.return && items[issueCursor]) {
        void openIssueDetail(items[issueCursor]!, false);
      }
    } else {
      const items = popularResult?.items ?? [];
      if (key.upArrow || input === 'k') {
        setRepoCursor(prev => Math.max(0, prev - 1));
        return;
      }
      if (key.downArrow || input === 'j') {
        setRepoCursor(prev => Math.min(Math.max(0, items.length - 1), prev + 1));
      }
    }
  });

  const activeMeta = activeTab === 'issues' ? issuesResult : popularResult;

  return (
    <Box flexDirection="column" width={width} height={height} overflow="hidden">
      <Panel
        tokens={tokens}
        title="OSS DISCOVERY · 오픈소스 탐색"
        subtitle="비인증 공개 GitHub + 데모 AI"
        rightMeta={
          activeMeta
            ? `${originLabel(activeMeta.dataOrigin)} · ${activeMeta.checkedAt}`
            : undefined
        }
        focused={!editingField}
        flexGrow={1}
      >
        <Box justifyContent="space-between">
          <Box gap={2}>
            <ClickableBox
              onClick={() => {
                setSelectedDetail(null);
                setActiveTab('issues');
              }}
              flexDirection="row"
            >
              <Text
                bold={activeTab === 'issues'}
                inverse={activeTab === 'issues' && tokens.noColor}
                color={activeTab === 'issues' ? tokens.accent.primary : tokens.fg.muted}
              >
                {activeTab === 'issues' ? GLYPHS.selected : GLYPHS.unselected} [1] 기여 이슈 탐색 + 데모 AI 설명
              </Text>
            </ClickableBox>
            <ClickableBox
              onClick={() => {
                setSelectedDetail(null);
                setActiveTab('popular');
              }}
              flexDirection="row"
            >
              <Text
                bold={activeTab === 'popular'}
                inverse={activeTab === 'popular' && tokens.noColor}
                color={activeTab === 'popular' ? tokens.accent.primary : tokens.fg.muted}
              >
                {activeTab === 'popular' ? GLYPHS.selected : GLYPHS.unselected} [2] 공개 인기 저장소
              </Text>
            </ClickableBox>
          </Box>
          <Text color={tokens.fg.muted}>
            언어:[{languageFilter || '전체'}] 토픽:[{topicFilter || '전체'}] 검색:[{queryFilter || '없음'}]
          </Text>
        </Box>
        <Divider tokens={tokens} width={Math.max(20, width - 6)} />

        {editingField && (
          <Box
            borderStyle="round"
            borderColor={tokens.border.active}
            borderBackgroundColor={tokens.surface.canvas}
            backgroundColor={tokens.surface.canvas}
            paddingX={1}
          >
            <Text color={tokens.accent.primary}>
              {GLYPHS.pointer}{' '}
              {editingField === 'language'
                ? '언어 입력'
                : editingField === 'topic'
                  ? '토픽/라벨 입력'
                  : '키워드 입력'}
              : {draftInput}█ (Enter 적용 · Esc 취소)
            </Text>
          </Box>
        )}

        {activeMeta && (activeMeta.stale || activeMeta.latestUnconfirmed) ? (
          <NoticeBanner
            tokens={tokens}
            tone="warning"
            message={`최신 여부 미확인(stale) · 출처=${originLabel(activeMeta.dataOrigin)} · 확인=${activeMeta.checkedAt}${
              activeMeta.fallbackErrorCode ? ` · 사유=${activeMeta.fallbackErrorCode}` : ''
            }`}
          />
        ) : null}

        {loading ? (
          <StatusBadge tokens={tokens} tone="info" label="공개 GitHub 자료를 조회하는 중..." />
        ) : null}

        {selectedDetail ? (
          <IssueDetailPane detail={selectedDetail} tokens={tokens} width={width - 4} />
        ) : activeTab === 'issues' ? (
          <IssuesTabPane
            result={issuesResult}
            cursor={issueCursor}
            tokens={tokens}
            width={width - 4}
            onSelectIssue={(idx, issue) => {
              setIssueCursor(idx);
              void openIssueDetail(issue);
            }}
          />
        ) : (
          <PopularReposTabPane
            result={popularResult}
            cursor={repoCursor}
            tokens={tokens}
            width={width - 4}
            onSelectRepo={idx => setRepoCursor(idx)}
          />
        )}

        <Box marginTop={1} flexDirection="row" gap={1}>
          <ActionButton
            tokens={tokens}
            shortcut="r"
            label="갱신"
            onClick={() => void loadCurrentTab(activeTab, true)}
          />
          <ActionButton
            tokens={tokens}
            shortcut="c"
            label="필터초기화"
            onClick={() => {
              setLanguageFilter('');
              setTopicFilter('');
              setQueryFilter('');
            }}
          />
          <ActionButton
            tokens={tokens}
            shortcut="Esc"
            label={selectedDetail ? '목록' : '복귀'}
            onClick={() => {
              if (selectedDetail) setSelectedDetail(null);
              else onBack();
            }}
          />
        </Box>
      </Panel>

      {errorMessage ? <NoticeBanner tokens={tokens} tone="error" message={errorMessage} /> : null}
    </Box>
  );
}

function IssuesTabPane({
  result,
  cursor,
  tokens,
  width,
  onSelectIssue,
}: {
  result: ContributionIssuesResult | null;
  cursor: number;
  tokens: SemanticTokens;
  width: number;
  onSelectIssue?: (idx: number, issue: ExternalIssueView) => void;
}) {
  const items = result?.items ?? [];
  return (
    <Box flexDirection="column" flexGrow={1} overflow="hidden">
      <Text color={tokens.fg.muted} wrap="truncate-end">
        {result?.selectionPolicyNote ??
          '중소규모(0~9,999 스타) · 신생(365일 미만) 우선 · 열린 이슈만 표시 · 7일 관찰 창 기준'}
      </Text>
      {items.length === 0 ? (
        <EmptyState tokens={tokens} title="조건에 맞는 열린 기여 이슈가 없습니다." />
      ) : (
        items.slice(0, 8).map((issue, idx) => {
          const selected = idx === cursor;
          return (
            <Box key={issue.id} flexDirection="column">
              <ListRow
                tokens={tokens}
                selected={selected}
                primary={`[${issue.repo.sizeTierLabel}] ${issue.id} — ${issue.title}`}
                right={`${issue.repo.newbornLabel} · ${issue.repo.trend7dLabel}`}
                width={width}
                onClick={() => onSelectIssue?.(idx, issue)}
              />
              <Text color={tokens.fg.muted} wrap="truncate-end">
                {'    '}언어: {issue.repo.language ?? '미확인'} {GLYPHS.dot} 라이선스:{' '}
                {issue.repo.licenseSpdx ?? '미확인'} {GLYPHS.dot} 라벨: {issue.labels.join(', ') || '없음'}
              </Text>
            </Box>
          );
        })
      )}
    </Box>
  );
}

function PopularReposTabPane({
  result,
  cursor,
  tokens,
  width,
  onSelectRepo,
}: {
  result: PopularReposResult | null;
  cursor: number;
  tokens: SemanticTokens;
  width: number;
  onSelectRepo?: (idx: number) => void;
}) {
  const items: OpenSourceRepoView[] = result?.items ?? [];
  return (
    <Box flexDirection="column" flexGrow={1} overflow="hidden">
      <Text color={tokens.fg.muted} wrap="truncate-end">
        {result?.scopeNote ??
          '누적 스타 내림차순 공개 저장소 목록(대규모 포함 · 누적 스타는 최근 7일 추세나 기여 적합성 근거가 아님)'}
      </Text>
      {items.length === 0 ? (
        <EmptyState tokens={tokens} title="조건에 맞는 공개 저장소가 없습니다." />
      ) : (
        items.slice(0, 12).map((repo, idx) => (
          <ListRow
            key={repo.fullName}
            tokens={tokens}
            selected={idx === cursor}
            primary={`★ ${repo.starsCount ?? '미확인'} · ${repo.fullName}`}
            secondary={`${repo.language ?? '미확인'} · ${repo.licenseSpdx ?? '미확인'}`}
            right={`${repo.sizeTierLabel} · ${repo.trend7dLabel}`}
            width={width}
            onClick={() => onSelectRepo?.(idx)}
          />
        ))
      )}
    </Box>
  );
}

function IssueDetailPane({
  detail,
  tokens,
  width,
}: {
  detail: ExplainIssueResult;
  tokens: SemanticTokens;
  width: number;
}) {
  const { issue, explanation } = detail;
  return (
    <Box flexDirection="column" flexGrow={1} overflow="hidden">
      <Text bold color={tokens.accent.primary} wrap="truncate-end">
        원문 이슈: {issue.id} — {issue.title}
      </Text>
      <Text color={tokens.fg.primary} wrap="truncate-end">
        상태: {issue.sourceState} {GLYPHS.dot} 원문 URL: {issue.sourceUrl}
      </Text>
      <Text color={tokens.fg.muted} wrap="truncate-end">
        규모: {issue.repo.sizeTierLabel} {GLYPHS.dot} 신생: {issue.repo.newbornLabel} {GLYPHS.dot} 7일 추세:{' '}
        {issue.repo.trend7dLabel} {GLYPHS.dot} 확인: {issue.checkedAt}
      </Text>
      <Text color={tokens.fg.muted} wrap="truncate-end">
        라벨: {issue.labels.join(', ') || '없음'} {GLYPHS.dot} 담당자: {issue.assignees.join(', ') || '없음'}{' '}
        {GLYPHS.dot} 연결 PR: {issue.linkedPrs.join(', ') || '없음'}
      </Text>
      {detail.statusNotice ? (
        <NoticeBanner tokens={tokens} tone="warning" message={detail.statusNotice} />
      ) : null}
      <Box marginY={1}>
        <Text color={tokens.fg.primary} wrap="wrap">
          본문 발췌: {issue.bodyExcerpt || '(본문 없음)'}
        </Text>
      </Box>

      <Box
        flexDirection="column"
        borderStyle="round"
        borderColor={tokens.border.inactive}
        borderBackgroundColor={tokens.surface.canvas}
        paddingX={1}
      >
        <Text bold color={tokens.status.warning}>
          [데모 응답 · mode: {explanation.mode} · 상태: {explanation.availabilityState}]
        </Text>
        <Text color={tokens.fg.muted} wrap="wrap">
          {explanation.disclaimer}
        </Text>
        <Text color={tokens.fg.muted} wrap="truncate-end">
          자료 확인(sourceCheckedAt): {explanation.sourceCheckedAt} {GLYPHS.dot} 데모 작성(demoAuthoredAt):{' '}
          {explanation.demoAuthoredAt ?? '없음'}
        </Text>

        {explanation.availabilityState === 'available' ? (
          <>
            <Text color={tokens.fg.primary} wrap="wrap">요약: {explanation.summary}</Text>
            <Text color={tokens.fg.primary} wrap="wrap">필요 배경지식: {explanation.backgroundKnowledge}</Text>
            <Text color={tokens.fg.primary} wrap="wrap">추천 이유: {explanation.recommendationReason}</Text>
            <Text color={tokens.status.success} wrap="wrap">사실(Facts): {explanation.facts.join(' | ') || '없음'}</Text>
            <Text color={tokens.accent.primary} wrap="wrap">추론(Inferences): {explanation.inferences.join(' | ') || '없음'}</Text>
            <Text color={tokens.status.warning} wrap="wrap">미확인(Unknowns): {explanation.unknowns.join(' | ') || '없음'}</Text>
          </>
        ) : (
          <Text color={tokens.status.error} wrap="wrap">
            설명 없음(unavailable):{' '}
            {explanation.unavailableReason ?? '데모 설명을 제공할 수 없습니다. 위 원문 URL에서 직접 확인하세요.'}
          </Text>
        )}
        <Text color={tokens.fg.muted} wrap="truncate-end">
          근거 링크: {explanation.evidenceLinks.join(', ')}
        </Text>
      </Box>

      <Text color={tokens.fg.muted}>Esc: 목록으로 돌아가기 · r: 원문 재검증</Text>
    </Box>
  );
}
