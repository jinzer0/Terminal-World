import { useScreenNavigation } from '../design/ScreenNavigation.js';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Text, useInput } from 'ink';
import { FooterHints, useContentHeight } from '../design/WorkbenchShell.js';
import { KST_OFFSET_MS } from '../../core/clock.js';
import type {
  FocusHistoryResult,
  FocusRankingEntry,
  FocusService,
  FocusStatusSummary,
} from '../../core/focus-service.js';
import { toServiceError } from '../../core/errors.js';
import type { RealtimeHub } from '../../core/realtime-hub.js';
import {
  ActionButton,
  BigDigits,
  computeScrollWindow,
  Divider,
  EmptyState,
  ListRow,
  NoticeBanner,
  Panel,
  PillButton,
  ProgressGauge,
  renderSparkline,
  StatusBadge,
  TabBar,
  type TabBarItem,
} from '../design/primitives.js';
import { ClickableBox } from '../design/pointer.js';
import {
  displayWidth,
  GLYPHS,
  LAYOUT,
  resolveDesignTokens,
  truncateByWidth,
  type TuiThemeId,
} from '../design/tokens.js';

export type FocusTab = 'status' | 'history' | 'ranking';

export interface FocusActor {
  memberId: string | null;
  nickname: string | null;
  isGuest: boolean;
  sessionId: string | null;
}

export interface FocusScreenProps {
  focusService: FocusService;
  hub?: RealtimeHub;
  actor: FocusActor;
  theme?: TuiThemeId;
  width?: number;
  height?: number;
  active?: boolean;
  onVisitPersonalSpace?: (nickname: string) => void;
  onBack?: () => void;
}

const GOAL_PRESETS: readonly { label: string; seconds: number; sessionMode?: boolean }[] = [
  { label: '4h 목표', seconds: 4 * 3600 },
  { label: '2h 목표', seconds: 2 * 3600 },
  { label: '6h 목표', seconds: 6 * 3600 },
  { label: '포모도로 25m', seconds: 25 * 60, sessionMode: true },
  { label: '포모도로 50m', seconds: 50 * 60, sessionMode: true },
];

interface NoticeState {
  tone: 'success' | 'warning' | 'error' | 'info';
  message: string;
}

const FOCUS_TABS: readonly TabBarItem[] = [
  { id: 'status', shortcut: '1', label: '상태/타이머', compactLabel: '상태' },
  { id: 'history', shortcut: '2', label: '내 집중 기록', compactLabel: '기록' },
  { id: 'ranking', shortcut: '3', label: '일별 랭킹', compactLabel: '랭킹' },
];

function renderMiniBar(seconds: number, maxSeconds: number, barWidth: number): string {
  if (barWidth <= 0) return '';
  const ratio = maxSeconds > 0 ? Math.max(0, Math.min(1, seconds / maxSeconds)) : 0;
  const filled = seconds > 0 ? Math.max(1, Math.round(ratio * barWidth)) : 0;
  return `${'█'.repeat(filled)}${'░'.repeat(Math.max(0, barWidth - filled))}`;
}

export function formatDurationHms(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return [
    String(hours).padStart(2, '0'),
    String(minutes).padStart(2, '0'),
    String(seconds).padStart(2, '0'),
  ].join(':');
}

function toKstParts(iso: string): { date: string; time: string } | null {
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return null;
  const kst = new Date(ms + KST_OFFSET_MS);
  const mm = String(kst.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(kst.getUTCDate()).padStart(2, '0');
  const hh = String(kst.getUTCHours()).padStart(2, '0');
  const min = String(kst.getUTCMinutes()).padStart(2, '0');
  return { date: `${mm}-${dd}`, time: `${hh}:${min}` };
}

function formatKstInterval(startedAt: string, endedAt: string | null): string {
  const start = toKstParts(startedAt);
  if (!start) {
    return `${startedAt} ~ ${endedAt ?? '진행 중'}`;
  }
  if (!endedAt) {
    return `${start.date} ${start.time} ~ 진행 중`;
  }
  const end = toKstParts(endedAt);
  if (!end) {
    return `${start.date} ${start.time} ~ ${endedAt}`;
  }
  if (start.date === end.date) {
    return `${start.date} ${start.time} ~ ${end.time}`;
  }
  return `${start.date} ${start.time} ~ ${end.date} ${end.time}`;
}

export function FocusScreen({
  focusService,
  hub,
  actor,
  theme = 'dark',
  width = 80,
  height = 22,
  active = true,
  onVisitPersonalSpace,
  onBack,
}: FocusScreenProps) {
  const contentHeight = useContentHeight(height);
  const tokens = useMemo(() => resolveDesignTokens(theme), [theme]);
  const [tab, setTab] = useState<FocusTab>('status');
  const [goalIdx, setGoalIdx] = useState(0);
  const [status, setStatus] = useState<FocusStatusSummary | null>(() =>
    actor.memberId && !actor.isGuest ? focusService.getFocusStatus(actor.memberId) : null,
  );
  const [history, setHistory] = useState<FocusHistoryResult | null>(() =>
    actor.memberId && !actor.isGuest ? focusService.getFocusHistory(actor.memberId, actor.memberId) : null,
  );
  const [ranking, setRanking] = useState<FocusRankingEntry[]>(() =>
    focusService.getDailyRanking(),
  );
  const [historyCursor, setHistoryCursor] = useState(0);
  const [rankingCursor, setRankingCursor] = useState(0);
  const [statusFetchedAtMs, setStatusFetchedAtMs] = useState(() => Date.now());
  const [tickNowMs, setTickNowMs] = useState(() => Date.now());
  const [notice, setNotice] = useState<NoticeState | null>(null);

  const isGuest = actor.isGuest || !actor.memberId;

  const refresh = useCallback((): boolean => {
    try {
      const now = Date.now();
      setRanking(focusService.getDailyRanking());
      if (actor.memberId && !actor.isGuest) {
        setStatus(focusService.getFocusStatus(actor.memberId));
        setHistory(focusService.getFocusHistory(actor.memberId, actor.memberId));
      } else {
        setStatus(null);
        setHistory(null);
      }
      setStatusFetchedAtMs(now);
      setTickNowMs(now);
      return true;
    } catch (error) {
      setNotice({ tone: 'error', message: toServiceError(error).message });
      return false;
    }
  }, [actor.isGuest, actor.memberId, focusService]);

  // Refresh on mount and on tab switch (not on the 1-second timer).
  useEffect(() => {
    refresh();
  }, [refresh, tab]);

  useEffect(() => {
    if (!hub) return;
    return hub.subscribe('focus.changed', () => {
      refresh();
    });
  }, [hub, refresh]);

  // Only tick local elapsed display every 1 second while an active focus session is running.
  const activeSessionId = status?.activeSession?.id ?? null;
  useEffect(() => {
    if (!activeSessionId) return;
    const timer = setInterval(() => {
      setTickNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [activeSessionId]);

  const historyItems = history?.sessions ?? [];
  useEffect(() => {
    setHistoryCursor(prev => Math.max(0, Math.min(prev, Math.max(0, historyItems.length - 1))));
  }, [historyItems.length]);

  useEffect(() => {
    setRankingCursor(prev => Math.max(0, Math.min(prev, Math.max(0, ranking.length - 1))));
  }, [ranking.length]);

  const handleManualRefresh = useCallback(() => {
    if (refresh()) {
      setNotice({ tone: 'success', message: '집중 현황 및 랭킹을 새로고침했어요.' });
    }
  }, [refresh]);

  const cycleTab = useCallback(
    (reverse = false) => {
      const order: FocusTab[] = ['status', 'history', 'ranking'];
      const delta = reverse ? order.length - 1 : 1;
      setTab(prev => order[(order.indexOf(prev) + delta) % order.length]!);
    },
    [],
  );

  const toggleFocus = useCallback(() => {
    if (isGuest || !actor.memberId) {
      setNotice({
        tone: 'warning',
        message: '게스트는 집중 추적을 시작할 수 없어요. 일별 랭킹을 확인해 보세요.',
      });
      return;
    }
    try {
      if (status?.activeSession) {
        const stopped = focusService.stopFocus(actor.memberId);
        setNotice({
          tone: 'success',
          message: `집중 추적을 중단했어요 (${formatDurationHms(stopped.countedSeconds ?? 0)} 기록).`,
        });
      } else {
        if (!actor.sessionId) {
          setNotice({
            tone: 'warning',
            message: '지속 연결 세션이 없어 집중 추적을 시작할 수 없어요.',
          });
          return;
        }
        focusService.startFocus(actor.memberId, actor.sessionId);
        setNotice({
          tone: 'success',
          message: '집중을 시작했어요.',
        });
      }
      refresh();
    } catch (error) {
      setNotice({ tone: 'error', message: toServiceError(error).message });
    }
  }, [actor.memberId, actor.sessionId, focusService, isGuest, refresh, status?.activeSession]);

  const noticeRows = notice ? 1 : 0;
  // Panel title (1) + TabBar (1) + Divider (1) + body marginY (2) + NoticeBanner (0|1)
  const bodyHeight = Math.max(3, contentHeight - 5 - noticeRows);

  const railTab = useScreenNavigation();

  useInput(
    (input, key) => {
      if (railTab && key.tab && !key.shift) return;
      if (key.escape) {
        onBack?.();
        return;
      }
      if (key.tab) {
        cycleTab(key.shift);
        return;
      }
      if (input === '1') {
        setTab('status');
        return;
      }
      if (input === '2') {
        setTab('history');
        return;
      }
      if (input === '3') {
        setTab('ranking');
        return;
      }
      if (input === 'r') {
        handleManualRefresh();
        return;
      }
      if (tab === 'status' && (input === 's' || key.return)) {
        toggleFocus();
        return;
      }
      if (tab === 'status' && input === 'g') {
        setGoalIdx(prev => (prev + 1) % GOAL_PRESETS.length);
        return;
      }
      if (tab === 'history') {
        const maxIdx = Math.max(0, historyItems.length - 1);
        if (key.upArrow || input === 'k') {
          setHistoryCursor(prev => Math.max(0, prev - 1));
          return;
        }
        if (key.downArrow || input === 'j') {
          setHistoryCursor(prev => Math.min(maxIdx, prev + 1));
          return;
        }
        if (key.pageUp) {
          setHistoryCursor(prev => Math.max(0, prev - bodyHeight));
          return;
        }
        if (key.pageDown) {
          setHistoryCursor(prev => Math.min(maxIdx, prev + bodyHeight));
          return;
        }
      }
      if (tab === 'ranking') {
        const maxIdx = Math.max(0, ranking.length - 1);
        if (key.upArrow || input === 'k') {
          setRankingCursor(prev => Math.max(0, prev - 1));
          return;
        }
        if (key.downArrow || input === 'j') {
          setRankingCursor(prev => Math.min(maxIdx, prev + 1));
          return;
        }
        if (key.pageUp) {
          setRankingCursor(prev => Math.max(0, prev - bodyHeight));
          return;
        }
        if (key.pageDown) {
          setRankingCursor(prev => Math.min(maxIdx, prev + bodyHeight));
          return;
        }
        if (key.return && onVisitPersonalSpace) {
          const target = ranking[rankingCursor];
          if (target) onVisitPersonalSpace(target.nickname);
        }
      }
    },
    { isActive: active },
  );

  const liveDeltaSeconds = status?.activeSession
    ? Math.max(0, Math.floor((tickNowMs - statusFetchedAtMs) / 1000))
    : 0;
  const displayedElapsedSeconds = status
    ? status.currentElapsedSeconds + liveDeltaSeconds
    : 0;
  const displayedTodayTotalSeconds = status
    ? status.todayTotalSeconds + liveDeltaSeconds
    : 0;

  const recentDurations = historyItems
    .slice(0, 12)
    .reverse()
    .map(s => s.countedSeconds ?? 0);
  const currentGoal = GOAL_PRESETS[goalIdx] ?? GOAL_PRESETS[0]!;
  const dailyVisualRatio = status
    ? Math.min(
        1,
        (currentGoal.sessionMode ? displayedElapsedSeconds : displayedTodayTotalSeconds) /
          currentGoal.seconds,
      )
    : 0;
  const maxRankingSeconds = useMemo(
    () => Math.max(1, ...ranking.map(entry => entry.totalSeconds)),
    [ranking],
  );

  const rowWidth = Math.min(LAYOUT.maxReadingWidth, Math.max(24, width - 4));
  const isRunning = Boolean(status?.activeSession);
  const useBigDigits = height >= 26 && width >= 56;
  const heroDisplaySeconds = isRunning ? displayedElapsedSeconds : displayedTodayTotalSeconds;
  const gaugeWidth = Math.min(36, Math.max(12, rowWidth - 18));
  const rankingBarWidth = rowWidth >= 52 ? 8 : rowWidth >= 40 ? 5 : 0;
  const historyWindow = computeScrollWindow(historyItems.length, historyCursor, bodyHeight);
  const rankingWindow = computeScrollWindow(ranking.length, rankingCursor, bodyHeight);

  const actorLabel = actor.nickname ? `@${actor.nickname}` : '게스트';
  const rightMeta =
    tab === 'history' && !isGuest && historyItems.length > 0
      ? `${actorLabel} · ${historyWindow.positionLabel}`
      : tab === 'ranking' && ranking.length > 0
        ? `${actorLabel} · ${rankingWindow.positionLabel}`
        : actorLabel;

  return (
    <Box flexDirection="column" width={width} height={height} overflow="hidden">
      <Panel
        tokens={tokens}
        title={width < 88 ? 'Focus Room · 집중 타이머 (KST)' : 'Focus Room · 집중 타이머 & 일별 랭킹 (KST)'}
        rightMeta={rightMeta}
        focused
        flexGrow={1}
      >
        <TabBar
          tokens={tokens}
          items={FOCUS_TABS}
          activeId={tab}
          compact={width < 88}
          onSelect={id => setTab(id as FocusTab)}
        />
        <Divider tokens={tokens} width={Math.max(20, width - 4)} />

        <Box flexDirection="column" height={bodyHeight} marginY={1} overflow="hidden">
          {tab === 'status' ? (
            isGuest || !status ? (
              <EmptyState
                tokens={tokens}
                title="게스트는 집중 추적을 사용할 수 없어요."
                hint="[3] 일별 랭킹 탭에서 공개 랭킹을 확인할 수 있습니다."
              />
            ) : useBigDigits ? (
              <Box
                flexDirection="column"
                alignItems="center"
                justifyContent="center"
                width={rowWidth}
                height={bodyHeight}
                overflow="hidden"
              >
                <Text color={tokens.ink.ink3} wrap="truncate-end">
                  {isRunning
                    ? `${GLYPHS.timer} 집중 중 · 현재 세션`
                    : `${GLYPHS.timer} 오늘 누적 집중 (${status.todayKstDate})`}
                </Text>
                <BigDigits
                  tokens={tokens}
                  text={formatDurationHms(heroDisplaySeconds)}
                  tone={isRunning ? 'accent' : 'primary'}
                />
                <Box marginTop={1} gap={2} overflow="hidden">
                  <StatusBadge
                    tokens={tokens}
                    tone={isRunning ? 'success' : 'muted'}
                    label={isRunning ? '세션 진행 중' : '대기 중'}
                    glyph={isRunning ? GLYPHS.online : GLYPHS.offline}
                  />
                  {isRunning ? (
                    <Text color={tokens.ink.ink2} wrap="truncate-end">
                      오늘 누적 {formatDurationHms(displayedTodayTotalSeconds)}
                    </Text>
                  ) : null}
                </Box>
                <Box marginTop={0} overflow="hidden">
                  <ProgressGauge
                    tokens={tokens}
                    ratio={dailyVisualRatio}
                    width={gaugeWidth}
                    label={`(${currentGoal.label})`}
                    tone={isRunning ? 'success' : 'accent'}
                  />
                </Box>
                <Box marginTop={1} flexDirection="row" gap={1}>
                  <PillButton
                    tokens={tokens}
                    primary
                    label={isRunning ? 's 집중 종료' : 's 집중 시작'}
                    onClick={toggleFocus}
                  />
                  <ActionButton
                    tokens={tokens}
                    shortcut="g"
                    label={currentGoal.label}
                    onClick={() => setGoalIdx(prev => (prev + 1) % GOAL_PRESETS.length)}
                  />
                </Box>
                {ranking.length > 0 && bodyHeight >= 13 ? (
                  <Box marginTop={1} overflow="hidden">
                    <Text color={tokens.ink.ink3} wrap="truncate-end">
                      오늘 함께 집중 ({ranking.length}명):{' '}
                      {ranking
                        .slice(0, 4)
                        .map(r => `@${r.nickname}(${Math.floor(r.totalSeconds / 60)}m)`)
                        .join(' · ')}
                    </Text>
                  </Box>
                ) : null}
                {recentDurations.length > 0 && bodyHeight >= 14 ? (
                  <Box marginTop={1} overflow="hidden">
                    <Text color={tokens.ink.ink3} wrap="truncate-end">
                      최근 세션 추이{' '}
                      <Text color={tokens.accent.secondary}>{renderSparkline(recentDurations)}</Text>
                    </Text>
                  </Box>
                ) : null}
                {bodyHeight >= 16 ? (
                  <Box marginTop={1} overflow="hidden">
                    <Text color={tokens.ink.ink4} wrap="truncate-end">
                      세션 종료 시 누적 시간이 자동 저장됩니다
                    </Text>
                  </Box>
                ) : null}
              </Box>
            ) : (
              <Box flexDirection="column" width={rowWidth} overflow="hidden">
                <Box gap={2} overflow="hidden">
                  <StatusBadge
                    tokens={tokens}
                    tone={isRunning ? 'success' : 'muted'}
                    label={isRunning ? '집중 중' : '대기 중'}
                    glyph={isRunning ? GLYPHS.online : GLYPHS.offline}
                  />
                  <Text
                    bold
                    color={isRunning ? tokens.accent.primary : tokens.fg.primary}
                    wrap="truncate-end"
                  >
                    {GLYPHS.timer} {formatDurationHms(displayedElapsedSeconds)} {GLYPHS.dot} 오늘{' '}
                    {formatDurationHms(displayedTodayTotalSeconds)}
                  </Text>
                </Box>
                <Box marginTop={1} overflow="hidden">
                  <ProgressGauge
                    tokens={tokens}
                    ratio={dailyVisualRatio}
                    width={gaugeWidth}
                    label={`(${currentGoal.label})`}
                    tone={isRunning ? 'success' : 'accent'}
                  />
                </Box>
                <Box marginTop={1} flexDirection="row" gap={2} overflow="hidden">
                  <PillButton
                    tokens={tokens}
                    primary
                    label={isRunning ? 's 집중 종료' : 's 집중 시작'}
                    onClick={toggleFocus}
                  />
                  {recentDurations.length > 0 ? (
                    <Text color={tokens.ink.ink3} wrap="truncate-end">
                      추이{' '}
                      <Text color={tokens.accent.secondary}>{renderSparkline(recentDurations)}</Text>
                    </Text>
                  ) : null}
                </Box>
                {bodyHeight >= 8 ? (
                  <Box marginTop={1} overflow="hidden">
                    <Text color={tokens.ink.ink4} wrap="truncate-end">
                      세션 종료 시 누적 시간이 자동 저장됩니다
                    </Text>
                  </Box>
                ) : null}
              </Box>
            )
          ) : null}

          {tab === 'history' ? (
            isGuest || !history ? (
              <EmptyState tokens={tokens} title="본인 로그인 계정만 상세 집중 기록을 조회할 수 있어요." />
            ) : historyItems.length === 0 ? (
              <EmptyState
                tokens={tokens}
                title="기록된 집중 구간이 아직 없어요."
                hint="[1] 탭에서 s 또는 Enter로 집중을 시작하세요."
              />
            ) : (
              <ClickableBox
                flexDirection="column"
                width={rowWidth}
                onWheel={dir => {
                  setHistoryCursor(prev =>
                    Math.max(0, Math.min(historyItems.length - 1, prev + dir)),
                  );
                }}
              >
                {historyItems.slice(historyWindow.start, historyWindow.end).map((item, idx) => {
                  const actualIdx = historyWindow.start + idx;
                  const durationLabel =
                    item.countedSeconds !== null
                      ? formatDurationHms(item.countedSeconds)
                      : `${formatDurationHms(displayedElapsedSeconds)} (측정 중)`;
                  return (
                    <ListRow
                      key={item.id}
                      tokens={tokens}
                      selected={actualIdx === historyCursor}
                      primary={formatKstInterval(item.startedAt, item.endedAt)}
                      right={durationLabel}
                      width={rowWidth}
                      onClick={() => setHistoryCursor(actualIdx)}
                    />
                  );
                })}
              </ClickableBox>
            )
          ) : null}

          {tab === 'ranking' ? (
            ranking.length === 0 ? (
              <EmptyState tokens={tokens} title="오늘 등록된 집중 랭킹이 아직 없어요." />
            ) : (
              <ClickableBox
                flexDirection="column"
                width={rowWidth}
                onWheel={dir => {
                  setRankingCursor(prev => Math.max(0, Math.min(ranking.length - 1, prev + dir)));
                }}
              >
                {ranking.slice(rankingWindow.start, rankingWindow.end).map((entry, idx) => {
                  const actualIdx = rankingWindow.start + idx;
                  const selected = actualIdx === rankingCursor;
                  const isMe = actor.nickname !== null && actor.nickname === entry.nickname;
                  const badge = entry.rank <= 3 ? GLYPHS.pin : ' ';
                  const durationLabel = formatDurationHms(entry.totalSeconds);
                  const miniBar = renderMiniBar(
                    entry.totalSeconds,
                    maxRankingSeconds,
                    rankingBarWidth,
                  );
                  const rightCols =
                    displayWidth(durationLabel) +
                    (miniBar ? displayWidth(miniBar) + 1 : 0) +
                    2;
                  const leftBudget = Math.max(10, rowWidth - rightCols - 2);
                  const leftLabel = truncateByWidth(
                    `${badge} #${entry.rank} @${entry.nickname}${isMe ? ' (나)' : ''}`,
                    leftBudget,
                  );

                  return (
                    <ClickableBox
                      key={`${entry.rank}-${entry.nickname}-${actualIdx}`}
                      flexDirection="row"
                      justifyContent="space-between"
                      width={rowWidth}
                      backgroundColor={
                        selected && !tokens.noColor ? tokens.surface.active : undefined
                      }
                      overflow="hidden"
                      onClick={() => setRankingCursor(actualIdx)}
                    >
                      <Text
                        bold={selected || isMe}
                        inverse={selected && tokens.noColor}
                        color={
                          selected || isMe
                            ? tokens.accent.primary
                            : entry.rank <= 3
                              ? tokens.ink.ink1
                              : tokens.ink.ink2
                        }
                        wrap="truncate-end"
                      >
                        {selected ? `${GLYPHS.accentBar} ` : '  '}
                        {leftLabel}
                      </Text>
                      <Box flexShrink={0} flexDirection="row">
                        {miniBar ? (
                          <Text
                            color={selected ? tokens.accent.primary : tokens.accent.secondary}
                          >
                            {' '}
                            {miniBar}
                          </Text>
                        ) : null}
                        <Text color={selected ? tokens.ink.ink1 : tokens.ink.ink3}>
                          {' '}
                          {durationLabel}
                        </Text>
                      </Box>
                    </ClickableBox>
                  );
                })}
              </ClickableBox>
            )
          ) : null}
        </Box>

        <FooterHints
          tokens={tokens}
          maxWidth={width}
          hints={[
            { key: '1-3', label: '탭', onClick: () => cycleTab(false) },
            { key: 'r', label: '갱신', onClick: handleManualRefresh },
            onBack && { key: 'Esc', label: '복귀', onClick: onBack },
            ((tab === 'history' && historyItems.length > 0) ||
              (tab === 'ranking' && ranking.length > 0)) && { key: '↑↓/jk', label: '스크롤' },
          ]}
        />
      </Panel>
      {notice ? <NoticeBanner tokens={tokens} tone={notice.tone} message={notice.message} /> : null}
    </Box>
  );
}
