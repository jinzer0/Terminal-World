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
  Divider,
  EmptyState,
  NoticeBanner,
  Panel,
  StatusBadge,
} from '../design/primitives.js';
import { GLYPHS, resolveDesignTokens } from '../design/tokens.js';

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
  const [notice, setNotice] = useState('');

  const refresh = useCallback(() => {
    try {
      setOverview(presenceService.getLobbyOverview());
      if (actor.memberId && !actor.isGuest) {
        setMyPresence(presenceService.getMemberPresence(actor.memberId));
      } else {
        setMyPresence(null);
      }
    } catch (error) {
      setNotice(toServiceError(error).message);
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

  const leaveLivingRoom = useCallback(() => {
    if (onReturnToLobby) {
      onReturnToLobby();
      return;
    }
    if (actor.sessionId) {
      try {
        presenceService.moveSpace(actor.sessionId, DEFAULT_SPACE_ID);
      } catch (error) {
        setNotice(toServiceError(error).message);
        return;
      }
    }
    onBack?.();
  }, [actor.sessionId, onBack, onReturnToLobby, presenceService]);

  useInput(
    (input, key) => {
      if (key.escape) {
        onBack?.();
        return;
      }
      if (key.return || input === 'l') {
        leaveLivingRoom();
      }
    },
    { isActive: active },
  );

  const listHeight = Math.max(3, height - 11);

  return (
    <Box flexDirection="column" width={width} height={height} overflow="hidden">
      <Panel
        tokens={tokens}
        title="Living Room · 자리 비움 공간"
        rightMeta={actor.nickname ? `@${actor.nickname}` : '게스트'}
        focused
        flexGrow={1}
      >
        <Box flexDirection="column">
          <Text color={tokens.fg.primary}>
            현재 세션이 Living Room에 머무르면 자리 비움(AFK)으로 표시돼요.
          </Text>
          <Text color={tokens.fg.muted}>
            다중 세션 사용 시 모든 활성 세션이 Living Room에 있을 때만 자리 비움, 하나라도 밖이면 온라인이에요.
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
          <Text color={tokens.fg.secondary}>
            전체 현황: {GLYPHS.online} 온라인 {overview.onlineCount}명 {GLYPHS.dot} {GLYPHS.away} 자리 비움{' '}
            {overview.awayCount}명 {GLYPHS.dot} {GLYPHS.offline} 게스트 {overview.guestCount}명
          </Text>
        </Box>

        <Divider tokens={tokens} label="접속 회원" width={Math.max(20, width - 6)} />

        <Box flexDirection="column" height={listHeight} overflow="hidden">
          {overview.members.length === 0 ? (
            <EmptyState tokens={tokens} title="현재 접속 중인 회원이 없어요." />
          ) : (
            overview.members.slice(0, listHeight).map((member) => (
              <Box key={member.memberId} justifyContent="space-between">
                <Text color={tokens.fg.primary} wrap="truncate-end">
                  {member.status === 'away' ? GLYPHS.away : GLYPHS.online} @{member.nickname}
                </Text>
                <Text
                  color={member.status === 'away' ? tokens.status.warning : tokens.status.success}
                >
                  {presenceLabel(member.status)} (세션 {member.activeSessionCount})
                </Text>
              </Box>
            ))
          )}
        </Box>

        <Box flexDirection="row" gap={1}>
          <ActionButton
            tokens={tokens}
            shortcut="Enter/l"
            label="Lobby로 이동 (자리 비움 해제)"
            active
            onClick={leaveLivingRoom}
          />
          {onBack ? <ActionButton tokens={tokens} shortcut="Esc" label="복귀" onClick={onBack} /> : null}
        </Box>
      </Panel>
      {notice ? <NoticeBanner tokens={tokens} tone="warning" message={notice} /> : null}
    </Box>
  );
}
