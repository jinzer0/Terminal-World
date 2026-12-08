import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Text, useInput } from 'ink';
import type {
  FocusHistoryResult,
  FocusRankingEntry,
  FocusService,
  FocusStatusSummary,
} from '../../core/focus-service.js';
import { toServiceError } from '../../core/errors.js';
import type { RealtimeHub } from '../../core/realtime-hub.js';
import type { ServiceTheme } from '../../service/validation.js';
import {
  ActionButton,
  Divider,
  EmptyState,
  NoticeBanner,
  Panel,
  ProgressGauge,
  renderSparkline,
  StatusBadge,
} from '../design/primitives.js';
import { ClickableBox } from '../design/pointer.js';
import { GLYPHS, resolveDesignTokens } from '../design/tokens.js';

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
  theme?: ServiceTheme;
  width?: number;
  height?: number;
  active?: boolean;
  onBack?: () => void;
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

export function FocusScreen({
  focusService,
  hub,
  actor,
  theme = 'dark',
  width = 80,
  height = 22,
  active = true,
  onBack,
}: FocusScreenProps) {
  const tokens = useMemo(() => resolveDesignTokens(theme), [theme]);
  const [tab, setTab] = useState<FocusTab>('status');
  const [status, setStatus] = useState<FocusStatusSummary | null>(() =>
    actor.memberId && !actor.isGuest ? focusService.getFocusStatus(actor.memberId) : null,
  );
  const [history, setHistory] = useState<FocusHistoryResult | null>(() =>
    actor.memberId && !actor.isGuest ? focusService.getFocusHistory(actor.memberId, actor.memberId) : null,
  );
  const [ranking, setRanking] = useState<FocusRankingEntry[]>(() =>
    focusService.getDailyRanking(),
  );
  const [notice, setNotice] = useState('');

  const isGuest = actor.isGuest || !actor.memberId;

  const refresh = useCallback(() => {
    try {
      setRanking(focusService.getDailyRanking());
      if (actor.memberId && !actor.isGuest) {
        setStatus(focusService.getFocusStatus(actor.memberId));
        setHistory(focusService.getFocusHistory(actor.memberId, actor.memberId));
      } else {
        setStatus(null);
        setHistory(null);
      }
    } catch (error) {
      setNotice(toServiceError(error).message);
    }
  }, [actor.isGuest, actor.memberId, focusService]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (!hub) return;
    return hub.subscribe('focus.changed', () => {
      refresh();
    });
  }, [hub, refresh]);

  // Update elapsed HH:MM:SS display every second while an active focus session is running.
  useEffect(() => {
    if (!status?.activeSession) return;
    const timer = setInterval(() => {
      refresh();
    }, 1000);
    return () => clearInterval(timer);
  }, [refresh, status?.activeSession]);

  const toggleFocus = useCallback(() => {
    if (isGuest || !actor.memberId) {
      setNotice('게스트는 집중 추적을 시작할 수 없어요. 일별 랭킹을 확인해 보세요.');
      return;
    }
    try {
      if (status?.activeSession) {
        const stopped = focusService.stopFocus(actor.memberId);
        setNotice(`집중 추적을 중단했어요 (${formatDurationHms(stopped.countedSeconds ?? 0)} 기록).`);
      } else {
        if (!actor.sessionId) {
          setNotice('지속 연결 세션이 없어 집중 추적을 시작할 수 없어요.');
          return;
        }
        focusService.startFocus(actor.memberId, actor.sessionId);
        setNotice('집중 추적을 시작했어요 (목표 시간 없음).');
      }
      refresh();
    } catch (error) {
      setNotice(toServiceError(error).message);
    }
  }, [actor.memberId, actor.sessionId, focusService, isGuest, refresh, status?.activeSession]);

  useInput(
    (input, key) => {
      if (key.escape) {
        onBack?.();
        return;
      }
      if (key.tab) {
        const order: FocusTab[] = ['status', 'history', 'ranking'];
        const nextIndex = (order.indexOf(tab) + (key.shift ? order.length - 1 : 1)) % order.length;
        setTab(order[nextIndex]!);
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
      if (tab === 'status' && (input === 's' || key.return)) {
        toggleFocus();
      }
    },
    { isActive: active },
  );

  const bodyHeight = Math.max(4, height - 9);
  const recentDurations = (history?.sessions ?? [])
    .slice(0, 12)
    .reverse()
    .map(s => s.countedSeconds ?? 0);
  const dailyVisualRatio = status ? Math.min(1, status.todayTotalSeconds / (4 * 3600)) : 0;

  return (
    <Box flexDirection="column" width={width} height={height} overflow="hidden">
      <Panel
        tokens={tokens}
        title="Focus Room · 집중 타이머 & 일별 랭킹 (KST)"
        rightMeta={actor.nickname ? `@${actor.nickname}` : '게스트'}
        focused
        flexGrow={1}
      >
        <Box gap={1} marginBottom={1}>
          {([
            ['status', '1', '상태/타이머'],
            ['history', '2', '내 집중 기록'],
            ['ranking', '3', '일별 랭킹'],
          ] as const).map(([key, num, label]) => {
            const selected = tab === key;
            return (
              <ClickableBox key={key} onClick={() => setTab(key)} flexDirection="row">
                <Text
                  bold={selected}
                  inverse={selected && tokens.noColor}
                  color={selected ? tokens.accent.primary : tokens.fg.muted}
                >
                  {selected ? GLYPHS.selected : GLYPHS.unselected} [{num}] {label}
                </Text>
              </ClickableBox>
            );
          })}
        </Box>
        <Divider tokens={tokens} width={Math.max(20, width - 6)} />

        <Box flexDirection="column" height={bodyHeight} marginY={1} overflow="hidden">
          {tab === 'status' ? (
            isGuest || !status ? (
              <EmptyState
                tokens={tokens}
                title="게스트는 집중 추적을 사용할 수 없어요."
                hint="[3] 일별 랭킹 탭에서 공개 랭킹을 확인할 수 있습니다."
              />
            ) : (
              <Box flexDirection="column">
                <Box gap={2}>
                  <StatusBadge
                    tokens={tokens}
                    tone={status.activeSession ? 'success' : 'muted'}
                    label={status.activeSession ? '집중 중' : '대기 중'}
                    glyph={status.activeSession ? GLYPHS.online : GLYPHS.offline}
                  />
                  <Text bold color={tokens.fg.primary}>
                    {GLYPHS.timer} 현재 구간: {formatDurationHms(status.currentElapsedSeconds)}
                  </Text>
                </Box>
                <Box marginTop={1} flexDirection="column">
                  <Text color={tokens.fg.secondary}>
                    오늘 누적 ({status.todayKstDate}):{' '}
                    <Text bold color={tokens.accent.primary}>
                      {formatDurationHms(status.todayTotalSeconds)}
                    </Text>
                  </Text>
                  <ProgressGauge
                    tokens={tokens}
                    ratio={dailyVisualRatio}
                    width={Math.min(28, Math.max(12, width - 26))}
                    label="(4h 기준)"
                    tone={status.activeSession ? 'success' : 'accent'}
                  />
                </Box>
                {recentDurations.length > 0 ? (
                  <Box marginTop={1}>
                    <Text color={tokens.fg.muted}>
                      최근 세션 추이: <Text color={tokens.accent.secondary}>{renderSparkline(recentDurations)}</Text>
                    </Text>
                  </Box>
                ) : null}
                <Box marginTop={1}>
                  <Text color={tokens.fg.muted}>
                    목표 시간 없음 {GLYPHS.dot} 세션 종료 시 마지막 확인 시각까지 자동 저장
                  </Text>
                </Box>
              </Box>
            )
          ) : null}

          {tab === 'history' ? (
            isGuest || !history ? (
              <EmptyState tokens={tokens} title="본인 로그인 계정만 상세 집중 기록을 조회할 수 있어요." />
            ) : history.sessions.length === 0 ? (
              <EmptyState tokens={tokens} title="기록된 집중 구간이 아직 없어요." hint="[1] 탭에서 s 또는 Enter로 집중을 시작하세요." />
            ) : (
              <Box flexDirection="column">
                {history.sessions.slice(0, bodyHeight).map((item) => (
                  <Text key={item.id} color={tokens.fg.primary} wrap="truncate-end">
                    {GLYPHS.dot} {item.startedAt} ~ {item.endedAt ?? '진행 중'}{' '}
                    <Text color={tokens.accent.primary}>
                      ({item.countedSeconds !== null ? formatDurationHms(item.countedSeconds) : '측정 중'})
                    </Text>
                  </Text>
                ))}
              </Box>
            )
          ) : null}

          {tab === 'ranking' ? (
            ranking.length === 0 ? (
              <EmptyState tokens={tokens} title="오늘 등록된 집중 랭킹이 아직 없어요." />
            ) : (
              <Box flexDirection="column">
                {ranking.slice(0, bodyHeight).map((entry, index) => (
                  <Text
                    key={`${entry.rank}-${entry.nickname}-${index}`}
                    color={entry.rank <= 3 ? tokens.accent.primary : tokens.fg.primary}
                    bold={entry.rank === 1}
                    wrap="truncate-end"
                  >
                    {entry.rank <= 3 ? GLYPHS.pin : ' '} #{entry.rank} @{entry.nickname} —{' '}
                    {formatDurationHms(entry.totalSeconds)}
                  </Text>
                ))}
              </Box>
            )
          ) : null}
        </Box>

        <Box flexDirection="row" gap={1}>
          {tab === 'status' && !isGuest ? (
            <ActionButton
              tokens={tokens}
              shortcut="s"
              label={status?.activeSession ? '집중 중단' : '집중 시작'}
              active
              onClick={toggleFocus}
            />
          ) : null}
          {onBack ? <ActionButton tokens={tokens} shortcut="Esc" label="복귀" onClick={onBack} /> : null}
        </Box>
      </Panel>
      {notice ? <NoticeBanner tokens={tokens} tone="warning" message={notice} /> : null}
    </Box>
  );
}
