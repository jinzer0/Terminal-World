import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Text, useInput } from 'ink';
import { toServiceError } from '../../core/errors.js';
import type {
  LobbyOverview,
  MemberPresenceSummary,
  PresenceService,
} from '../../core/presence-service.js';
import { DEFAULT_SPACE_ID } from '../../core/presence-service.js';
import type { RealtimeHub } from '../../core/realtime-hub.js';
import type { ServiceTheme } from '../../service/validation.js';
import {
  ActionButton,
  computeScrollWindow,
  Divider,
  EmptyState,
  ListRow,
  NoticeBanner,
  Panel,
  StatusBadge,
} from '../design/primitives.js';
import { ClickableBox } from '../design/pointer.js';
import { displayWidth, GLYPHS, LAYOUT, resolveDesignTokens } from '../design/tokens.js';

export interface LivingRoomActor {
  memberId: string | null;
  nickname: string | null;
  isGuest: boolean;
  sessionId: string | null;
}

export interface LivingRoomScreenProps {
  presenceService: PresenceService;
  hub?: RealtimeHub;
  actor: LivingRoomActor;
  theme?: ServiceTheme;
  width?: number;
  height?: number;
  active?: boolean;
  onReturnToLobby?: () => void;
  onBack?: () => void;
}

interface NoticeState {
  tone: 'success' | 'warning' | 'error' | 'info';
  message: string;
}

const INTRO_LINE_1 = '현재 세션이 Living Room에 머무르면 자리 비움(AFK)으로 표시돼요.';
const INTRO_LINE_2 =
  '다중 세션 사용 시 모든 활성 세션이 Living Room에 있을 때만 자리 비움, 하나라도 밖이면 온라인이에요.';

function countWrappedRows(text: string, maxWidth: number): number {
  const safeWidth = Math.max(10, maxWidth);
  const words = text.split(' ');
  let rows = 1;
  let col = 0;
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    const w = displayWidth(word);
    const needSpace = col > 0 ? 1 : 0;
    if (col + needSpace + w <= safeWidth) {
      col += needSpace + w;
    } else {
      if (col > 0) {
        rows += 1;
        col = 0;
      }
      if (w <= safeWidth) {
        col = w;
      } else {
        const extra = Math.ceil(w / safeWidth);
        rows += extra - 1;
        col = w % safeWidth || safeWidth;
      }
    }
  }
  return rows;
}

function presenceLabel(status: MemberPresenceSummary['status']): string {
  switch (status) {
    case 'online':
      return '온라인';
    case 'away':
      return '자리 비움';
    case 'offline':
      return '오프라인';
  }
}

export function LivingRoomScreen({
  presenceService,
  hub,
  actor,
  theme = 'dark',
  width = 80,
  height = 22,
  active = true,
  onReturnToLobby,
  onBack,
}: LivingRoomScreenProps) {
  const tokens = useMemo(() => resolveDesignTokens(theme), [theme]);
  const [myPresence, setMyPresence] = useState<MemberPresenceSummary | null>(() =>
    actor.memberId && !actor.isGuest ? presenceService.getMemberPresence(actor.memberId) : null,
  );
  const [overview, setOverview] = useState<LobbyOverview>(() =>
    presenceService.getLobbyOverview(),
  );
  const [memberCursor, setMemberCursor] = useState(0);
  const [notice, setNotice] = useState<NoticeState | null>(null);

  const refresh = useCallback((): boolean => {
    try {
      setOverview(presenceService.getLobbyOverview());
      if (actor.memberId && !actor.isGuest) {
        setMyPresence(presenceService.getMemberPresence(actor.memberId));
      } else {
        setMyPresence(null);
      }
      return true;
    } catch (error) {
      setNotice({ tone: 'error', message: toServiceError(error).message });
      return false;
    }
  }, [actor.isGuest, actor.memberId, presenceService]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (!hub) return;
    return hub.subscribeMany(['presence.changed', 'session.ended'], () => {
      refresh();
    });
  }, [hub, refresh]);

  useEffect(() => {
    setMemberCursor(prev => Math.max(0, Math.min(prev, Math.max(0, overview.members.length - 1))));
  }, [overview.members.length]);

  const leaveLivingRoom = useCallback(() => {
    if (onReturnToLobby) {
      onReturnToLobby();
      return;
    }
    if (actor.sessionId) {
      try {
        presenceService.moveSpace(actor.sessionId, DEFAULT_SPACE_ID);
      } catch (error) {
        setNotice({ tone: 'error', message: toServiceError(error).message });
        return;
      }
    }
    onBack?.();
  }, [actor.sessionId, onBack, onReturnToLobby, presenceService]);

  const innerWidth = Math.max(24, width - 2);
  const contentWidth = Math.min(LAYOUT.maxReadingWidth, Math.max(24, width - 4));
  const introRows =
    countWrappedRows(INTRO_LINE_1, innerWidth) + countWrappedRows(INTRO_LINE_2, innerWidth);
  const noticeRows = notice ? 1 : 0;
  // Panel title (1) + introRows + marginTop (1) + myPresence (1) + summary (1) + Divider (1) + ActionBar (1) + NoticeBanner (0|1)
  const listHeight = Math.max(3, height - 6 - introRows - noticeRows);

  useInput(
    (input, key) => {
      if (key.escape) {
        onBack?.();
        return;
      }
      if (key.return || input === 'l') {
        leaveLivingRoom();
        return;
      }
      if (input === 'r') {
        if (refresh()) {
          setNotice({ tone: 'success', message: '접속 현황을 새로고침했어요.' });
        }
        return;
      }
      const maxIdx = Math.max(0, overview.members.length - 1);
      if (key.upArrow || input === 'k') {
        setMemberCursor(prev => Math.max(0, prev - 1));
        return;
      }
      if (key.downArrow || input === 'j') {
        setMemberCursor(prev => Math.min(maxIdx, prev + 1));
        return;
      }
      if (key.pageUp) {
        setMemberCursor(prev => Math.max(0, prev - listHeight));
        return;
      }
      if (key.pageDown) {
        setMemberCursor(prev => Math.min(maxIdx, prev + listHeight));
      }
    },
    { isActive: active },
  );

  const memberWindow = computeScrollWindow(overview.members.length, memberCursor, listHeight);
  const actorLabel = actor.nickname ? `@${actor.nickname}` : '게스트';
  const rightMeta =
    overview.members.length > 0
      ? `${actorLabel} · ${memberWindow.positionLabel}`
      : actorLabel;

  return (
    <Box flexDirection="column" width={width} height={height} overflow="hidden">
      <Panel
        tokens={tokens}
        title="Living Room · 자리 비움 공간"
        rightMeta={rightMeta}
        focused
        flexGrow={1}
      >
        <Box flexDirection="column">
          <Text color={tokens.fg.primary} wrap="wrap">
            {INTRO_LINE_1}
          </Text>
          <Text color={tokens.fg.muted} wrap="wrap">
            {INTRO_LINE_2}
          </Text>
        </Box>

        <Box flexDirection="column" marginTop={1}>
          {myPresence ? (
            <Box gap={2}>
              <Text color={tokens.fg.secondary}>내 통합 상태:</Text>
              <StatusBadge
                tokens={tokens}
                tone={myPresence.status === 'away' ? 'warning' : 'success'}
                label={`${presenceLabel(myPresence.status)} (세션 ${myPresence.activeSessionCount}개)`}
                glyph={myPresence.status === 'away' ? GLYPHS.away : GLYPHS.online}
              />
            </Box>
          ) : (
            <Text color={tokens.fg.muted}>게스트로 둘러보는 중이에요.</Text>
          )}
          <Text color={tokens.fg.secondary} wrap="truncate-end">
            전체 현황:{' '}
            <Text color={tokens.status.success}>
              {GLYPHS.online} 온라인 {overview.onlineCount}명
            </Text>
            {' '}
            {GLYPHS.dot}{' '}
            <Text color={tokens.status.warning}>
              {GLYPHS.away} 자리 비움 {overview.awayCount}명
            </Text>
            {' '}
            {GLYPHS.dot}{' '}
            <Text color={tokens.ink.ink3}>
              {GLYPHS.diamond} 게스트 {overview.guestCount}명
            </Text>
          </Text>
        </Box>

        <Divider tokens={tokens} label="접속 회원" width={contentWidth} />

        <ClickableBox
          flexDirection="column"
          width={contentWidth}
          height={listHeight}
          overflow="hidden"
          onWheel={dir => {
            if (overview.members.length === 0) return;
            setMemberCursor(prev =>
              Math.max(0, Math.min(overview.members.length - 1, prev + dir)),
            );
          }}
        >
          {overview.members.length === 0 ? (
            <EmptyState tokens={tokens} title="현재 접속 중인 회원이 없어요." />
          ) : (
            overview.members.slice(memberWindow.start, memberWindow.end).map((member, idx) => {
              const actualIdx = memberWindow.start + idx;
              return (
                <ListRow
                  key={member.memberId}
                  tokens={tokens}
                  selected={actualIdx === memberCursor}
                  primary={`${member.status === 'away' ? GLYPHS.away : GLYPHS.online} @${member.nickname}`}
                  right={`${presenceLabel(member.status)} (세션 ${member.activeSessionCount})`}
                  width={contentWidth}
                  onClick={() => setMemberCursor(actualIdx)}
                />
              );
            })
          )}
        </ClickableBox>

        <Box flexDirection="row" gap={1} overflow="hidden">
          <ActionButton
            tokens={tokens}
            shortcut="Enter/l"
            label="Lobby로 이동 (자리 비움 해제)"
            active
            onClick={leaveLivingRoom}
          />
          <ActionButton
            tokens={tokens}
            shortcut="r"
            label="갱신"
            onClick={() => {
              if (refresh()) {
                setNotice({ tone: 'success', message: '접속 현황을 새로고침했어요.' });
              }
            }}
          />
          {onBack ? <ActionButton tokens={tokens} shortcut="Esc" label="복귀" onClick={onBack} /> : null}
          {overview.members.length > 0 ? (
            <Box marginLeft={1} flexShrink={1}>
              <Text color={tokens.ink.ink4} wrap="truncate-end">
                ↑↓/jk 스크롤
              </Text>
            </Box>
          ) : null}
        </Box>
      </Panel>
      {notice ? <NoticeBanner tokens={tokens} tone={notice.tone} message={notice.message} /> : null}
    </Box>
  );
}
