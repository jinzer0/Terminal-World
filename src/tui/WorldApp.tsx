import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Box, Text, useInput, useWindowSize } from 'ink';
import type { AccountLifecycleService } from '../core/account-lifecycle-service.js';
import type { AuthService, MemberRecord } from '../core/auth-service.js';
import type { BoardService } from '../core/board-service.js';
import type { ChatService } from '../core/chat-service.js';
import type { DiscoveryService } from '../core/discovery-service.js';
import type { FocusService } from '../core/focus-service.js';
import type { GuestbookService } from '../core/guestbook-service.js';
import type { IntegrationAuthService } from '../core/integration-auth-service.js';
import type { ModerationService, ReportTargetKind } from '../core/moderation-service.js';
import { toServiceError } from '../core/errors.js';
import type { NoticeService } from '../core/notice-service.js';
import type { PresenceService } from '../core/presence-service.js';
import type { ProfileService } from '../core/profile-service.js';
import type { RealtimeHub } from '../core/realtime-hub.js';
import type { RecruitmentService } from '../core/recruitment-service.js';
import type { ServiceTheme } from '../service/validation.js';
import { ConfirmDialog } from './components/ConfirmDialog.js';
import { WorldMapView } from './components/WorldMapView.js';
import { CommandPalette, type PaletteCommand } from './design/CommandPalette.js';
import { ClickableBox, ModalBackdrop } from './design/pointer.js';
import { ReportModal, type ReportTargetRequest } from './design/ReportModal.js';
import {
  ActionButton,
  Divider,
  KeyValueRow,
  ListRow,
  ModalFrame,
  Panel,
  SpaceCard,
  StatusBadge,
  type KeyHint,
} from './design/primitives.js';
import {
  GLYPHS,
  resolveBreakpoint,
  resolveDesignTokens,
  THEME_LABELS,
  truncateByWidth,
  type SemanticTokens,
} from './design/tokens.js';
import {
  computeStageDimensions,
  INSPECTOR_WIDTH,
  WorkbenchShell,
  type RailNavItem,
} from './design/WorkbenchShell.js';
import { AccountSecurityScreen } from './screens/AccountSecurityScreen.js';
import { AdminPanelScreen } from './screens/AdminPanelScreen.js';
import {
  AuthGateScreen,
  type AccountRecoveryInput,
  type AccountRecoveryResult,
} from './screens/AuthGateScreen.js';
import { CafeScreen } from './screens/CafeScreen.js';
import { FocusScreen, formatDurationHms } from './screens/FocusScreen.js';
import { LivingRoomScreen } from './screens/LivingRoomScreen.js';
import { LobbyScreen } from './screens/LobbyScreen.js';
import { OssDiscoveryScreen } from './screens/OssDiscoveryScreen.js';
import { PersonalSpaceScreen, type SpaceViewer } from './screens/PersonalSpaceScreen.js';
import { RecruitmentScreen } from './screens/RecruitmentScreen.js';
import { RoofTopScreen } from './screens/RoofTopScreen.js';
import {
  buildWorldMap,
  computeCameraViewport,
  getAdjacentSpace,
  moveAvatar,
  PUBLIC_SPACES,
  type AvatarFacing,
  type CameraViewport,
  type RemoteAvatar,
  type WorldCounts,
} from './world-map.js';

export type WorldViewMode = '2.5d' | 'cards' | 'list';

export type ActiveWorldScreen =
  | { kind: 'world' }
  | { kind: 'space'; spaceId: string }
  | { kind: 'archived-guestbook' }
  | { kind: 'account' }
  | { kind: 'admin' };

export interface WorldScreenContext {
  screen: Exclude<ActiveWorldScreen, { kind: 'world' }>;
  viewer: SpaceViewer;
  width: number;
  height: number;
  onBack: () => void;
}

export interface ListEntryItem {
  id: string;
  shortcut?: string;
  title: string;
  label: string;
  subtitle?: string;
  description: string;
  badge?: string;
  target: ActiveWorldScreen;
}

export interface WorldAppProps {
  authService: AuthService;
  profileService: ProfileService;
  guestbookService: GuestbookService;
  boardService?: BoardService;
  recruitmentService?: RecruitmentService;
  noticeService?: NoticeService;
  presenceService?: PresenceService;
  chatService?: ChatService;
  focusService?: FocusService;
  accountLifecycleService?: AccountLifecycleService;
  moderationService?: ModerationService;
  integrationAuthService?: IntegrationAuthService;
  discoveryService?: DiscoveryService;
  realtimeHub?: RealtimeHub;
  sessionId?: string | null;
  initialViewer?: SpaceViewer | null;
  theme?: ServiceTheme;
  onlineAvatars?: readonly RemoteAvatar[];
  worldCounts?: WorldCounts;
  onlineSummary?: { onlineCount: number; awayCount: number; guestCount: number };
  renderScreen?: (context: WorldScreenContext) => ReactNode;
  onAuthenticated?: (member: MemberRecord) => void;
  onGuestEnter?: () => void;
  onRecover?: (input: AccountRecoveryInput) => AccountRecoveryResult | void;
  onEnterSpace?: (spaceId: string) => void;
  onMoveAvatar?: (x: number, y: number) => void;
  onSessionOpened?: (sessionId: string | null) => void;
  onExit?: () => void;
}

const HudFocusTimer = memo(function HudFocusTimer({
  tokens,
  baseSeconds,
  anchorMs,
}: {
  tokens: SemanticTokens;
  baseSeconds: number;
  anchorMs: number;
}) {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    setElapsed(0);
    const timer = setInterval(() => {
      setElapsed(Math.max(0, Math.floor((Date.now() - anchorMs) / 1000)));
    }, 1000);
    timer.unref?.();
    return () => clearInterval(timer);
  }, [baseSeconds, anchorMs]);

  return (
    <Text color={tokens.accent.primary} bold>
      {GLYPHS.timer} {formatDurationHms(baseSeconds + elapsed)} 집중중
    </Text>
  );
});

export function resolveResponsiveDefaultMode(columns: number, rows: number): WorldViewMode {
  return columns >= 120 && rows >= 30 ? '2.5d' : 'list';
}

function cycleWorldViewMode(current: WorldViewMode, columns: number, rows: number): WorldViewMode {
  if (columns >= 120 && rows >= 30) {
    if (current === '2.5d') return 'list';
    if (current === 'list') return 'cards';
    return '2.5d';
  }
  return current === 'list' ? 'cards' : 'list';
}

function getScreenBadge(screen: ActiveWorldScreen, viewMode: WorldViewMode): string {
  if (screen.kind === 'world') {
    if (viewMode === '2.5d') return '2.5D 월드';
    return viewMode === 'cards' ? '공간 카드' : '목록 탐색';
  }
  if (screen.kind === 'account') return '계정·보안';
  if (screen.kind === 'admin') return '관리자';
  if (screen.kind === 'archived-guestbook') return '보관 방명록';
  if (screen.spaceId === 'space:recruitment') return '모집 게시판';
  if (screen.spaceId.startsWith('space:member:')) return '개인 공간';
  const pub = PUBLIC_SPACES.find(s => s.id === screen.spaceId);
  return pub ? `${pub.title} (${pub.shortLabel})` : screen.spaceId;
}

export function WorldApp({
  authService,
  profileService,
  guestbookService,
  boardService,
  recruitmentService,
  noticeService,
  presenceService,
  chatService,
  focusService,
  accountLifecycleService,
  moderationService,
  integrationAuthService,
  discoveryService,
  realtimeHub,
  sessionId = null,
  initialViewer = null,
  theme = 'dark',
  onlineAvatars,
  worldCounts,
  onlineSummary,
  renderScreen,
  onAuthenticated,
  onGuestEnter,
  onRecover,
  onEnterSpace,
  onMoveAvatar,
  onSessionOpened,
  onExit,
}: WorldAppProps) {
  const { columns, rows } = useWindowSize();

  const [viewer, setViewer] = useState<SpaceViewer | null>(initialViewer);
  const [screen, setScreen] = useState<ActiveWorldScreen>({ kind: 'world' });
  const [presenceTick, setPresenceTick] = useState(0);
  const [focusTick, setFocusTick] = useState(0);
  const [managedSessionId, setManagedSessionId] = useState<string | null>(null);
  const effectiveSessionId = sessionId ?? managedSessionId;

  // Direction C Hybrid Workbench UI state
  const [railVisible, setRailVisible] = useState(true);
  const [railFocused, setRailFocused] = useState(false);
  const [railCursor, setRailCursor] = useState(0);
  const [inspectorVisible, setInspectorVisible] = useState(true);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpVisible, setHelpVisible] = useState(false);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [pendingReport, setPendingReport] = useState<ReportTargetRequest | null>(null);
  const [themeOverride, setThemeOverride] = useState<ServiceTheme | null>(null);
  const [themeTick, setThemeTick] = useState(0);
  const [statusNotice, setStatusNotice] = useState<{
    tone: 'success' | 'warning' | 'error' | 'info';
    message: string;
  } | null>(null);

  const activeTheme: ServiceTheme = useMemo(() => {
    void themeTick;
    if (themeOverride) return themeOverride;
    if (viewer && !viewer.isGuest && viewer.memberId) {
      try {
        return profileService.getPersonalSpace(viewer.memberId).colorTheme;
      } catch {
        // Fallback to prop theme
      }
    }
    return theme;
  }, [profileService, theme, themeOverride, themeTick, viewer, screen]);

  const applyTheme = (nextTheme: ServiceTheme) => {
    if (viewer && !viewer.isGuest && viewer.memberId) {
      try {
        profileService.updateProfile(viewer.memberId, { colorTheme: nextTheme });
        setThemeOverride(null);
        setThemeTick(t => t + 1);
        setStatusNotice({
          tone: 'success',
          message: `테마가 '${THEME_LABELS[nextTheme]}'로 저장되었습니다.`,
        });
        return;
      } catch (err) {
        setStatusNotice({ tone: 'error', message: toServiceError(err).message });
        return;
      }
    }
    setThemeOverride(nextTheme);
    setStatusNotice({
      tone: 'info',
      message: `게스트 세션 테마를 '${THEME_LABELS[nextTheme]}'로 변경했습니다 (로그인 시 영구 저장).`,
    });
  };

  const tokens = useMemo(() => resolveDesignTokens(activeTheme), [activeTheme]);

  // Global Ctrl+C and Ctrl+K command palette shortcut
  useInput(
    (input, key) => {
      if (key.ctrl && input === 'c') {
        onExit?.();
        return;
      }
      if (
        viewer &&
        columns >= 80 &&
        rows >= 24 &&
        !pendingReport &&
        !logoutConfirmOpen &&
        key.ctrl &&
        input === 'k'
      ) {
        setHelpVisible(false);
        setPaletteOpen(prev => !prev);
      }
    },
    { isActive: true },
  );

  // Open, heartbeat, and cleanly close a persistent SSH user_session when presenceService is wired
  useEffect(() => {
    if (!presenceService || sessionId || !viewer) return;
    const opened = presenceService.openSession({
      memberId: viewer.isGuest ? null : viewer.memberId,
      isGuest: viewer.isGuest,
      channel: 'ssh',
    });
    setManagedSessionId(opened.id);
    onSessionOpened?.(opened.id);

    const timer = setInterval(() => {
      try {
        presenceService.heartbeat(opened.id);
      } catch {
        // Ignore if session already closed
      }
    }, 15_000);
    timer.unref?.();

    return () => {
      clearInterval(timer);
      try {
        presenceService.closeSession(opened.id, {
          mode: 'disconnect',
          reason: 'ssh_disconnect',
        });
      } catch {
        // Already closed
      }
      setManagedSessionId(null);
      onSessionOpened?.(null);
    };
  }, [presenceService, sessionId, viewer?.isGuest, viewer?.memberId]);

  useEffect(() => {
    if (!realtimeHub) return;
    return realtimeHub.subscribeMany(
      ['presence.changed', 'avatar.moved', 'session.ended', 'focus.changed'],
      event => {
        if (event.type === 'focus.changed') {
          setFocusTick(t => t + 1);
        } else {
          setPresenceTick(t => t + 1);
        }
      },
    );
  }, [realtimeHub]);

  // Live focus timer summary (refetched only on focus events / screen changes; 1s tick lives in HudFocusTimer leaf)
  const activeFocusSummary = useMemo(() => {
    if (!focusService || !viewer || viewer.isGuest || !viewer.memberId) return null;
    void focusTick;
    try {
      const st = focusService.getFocusStatus(viewer.memberId);
      return st.activeSession ? { baseSeconds: st.todayTotalSeconds, anchorMs: Date.now() } : null;
    } catch {
      return null;
    }
  }, [focusService, viewer, focusTick, screen]);

  const focusTimerNode = activeFocusSummary ? (
    <HudFocusTimer
      tokens={tokens}
      baseSeconds={activeFocusSummary.baseSeconds}
      anchorMs={activeFocusSummary.anchorMs}
    />
  ) : undefined;

  const liveOverview = useMemo(() => {
    if (!presenceService) return null;
    void presenceTick;
    return presenceService.getLobbyOverview();
  }, [presenceService, presenceTick]);

  const effectiveOnlineSummary = useMemo(() => {
    if (onlineSummary) return onlineSummary;
    if (!liveOverview) return undefined;
    return {
      onlineCount: liveOverview.onlineMembers.length,
      awayCount: liveOverview.awayMembers.length,
      guestCount: liveOverview.guestCount,
    };
  }, [onlineSummary, liveOverview]);

  const currentMemberRecord = useMemo(
    () => (viewer && !viewer.isGuest && viewer.memberId ? authService.getMemberById(viewer.memberId) : null),
    [authService, viewer],
  );

  const [viewMode, setViewMode] = useState<WorldViewMode>(() =>
    resolveResponsiveDefaultMode(columns, rows),
  );
  const prevTerminalBucketRef = useRef<'2.5d' | 'list'>(
    columns >= 120 && rows >= 30 ? '2.5d' : 'list',
  );
  const [cursor, setCursor] = useState(0);

  // Auto-fallback to list mode when terminal shrinks below 120x30 (e.g. 80x24), and restore 2.5D when grown back
  useEffect(() => {
    if (columns < 80 || rows < 24) return;
    const bucket: '2.5d' | 'list' = columns >= 120 && rows >= 30 ? '2.5d' : 'list';
    if (bucket !== prevTerminalBucketRef.current) {
      prevTerminalBucketRef.current = bucket;
      setViewMode(bucket);
    }
  }, [columns, rows]);

  const personalSpaces = useMemo(
    () => profileService.listPublicPersonalSpaces(),
    [profileService, viewer, screen],
  );
  const myPersonalSpace = useMemo(
    () =>
      viewer && !viewer.isGuest && viewer.memberId
        ? personalSpaces.find(ps => ps.memberId === viewer.memberId) ?? null
        : null,
    [personalSpaces, viewer],
  );

  const worldMap = useMemo(() => buildWorldMap(personalSpaces), [personalSpaces]);
  const [playerPos, setPlayerPos] = useState<{ x: number; y: number }>(() => ({
    ...worldMap.defaultSpawn,
  }));
  const [playerFacing, setPlayerFacing] = useState<AvatarFacing>('down');

  // Keep playerPos inside bounds if personal spaces change map dimensions
  useEffect(() => {
    setPlayerPos(prev => {
      if (prev.x < 0 || prev.x >= worldMap.width || prev.y < 0 || prev.y >= worldMap.height) {
        return { ...worldMap.defaultSpawn };
      }
      return prev;
    });
  }, [worldMap]);

  const stageDims = computeStageDimensions(columns, rows, {
    railVisible,
    inspectorVisible: inspectorVisible && screen.kind === 'world',
    hasNotice: Boolean(statusNotice?.message),
  });

  const mapViewportWidth = Math.max(20, stageDims.stageWidth);
  const mapViewportHeight = Math.max(6, stageDims.stageHeight - (stageDims.stageHeight >= 10 ? 3 : 2));
  const cameraRef = useRef<CameraViewport | undefined>(undefined);
  const camera = useMemo(() => {
    const next = computeCameraViewport(
      worldMap,
      playerPos,
      mapViewportWidth,
      mapViewportHeight,
      cameraRef.current,
    );
    cameraRef.current = next;
    return next;
  }, [worldMap, playerPos, mapViewportWidth, mapViewportHeight]);

  const adjacentSpace = useMemo(
    () => getAdjacentSpace(worldMap, playerPos.x, playerPos.y),
    [worldMap, playerPos],
  );

  const effectiveRemoteAvatars: readonly RemoteAvatar[] = useMemo(() => {
    if (onlineAvatars) return onlineAvatars;
    if (!liveOverview) return [];
    const list: RemoteAvatar[] = [];
    for (const av of liveOverview.activeAvatars) {
      if (effectiveSessionId && av.sessionId === effectiveSessionId) continue;
      if (viewer && !viewer.isGuest && viewer.memberId && av.memberId === viewer.memberId) continue;
      list.push({
        sessionId: av.sessionId,
        memberId: av.memberId,
        nickname: av.nickname ?? '게스트',
        x: av.worldX,
        y: av.worldY,
        spaceId: av.spaceId,
        away: av.status === 'away' || av.spaceId === 'space:living',
      });
    }
    return list;
  }, [onlineAvatars, liveOverview, effectiveSessionId, viewer]);

  const effectiveWorldCounts: WorldCounts | undefined = useMemo(() => {
    if (!liveOverview && !worldCounts) return undefined;
    const bySpaceId: Record<string, string | number> = { ...(worldCounts?.bySpaceId ?? {}) };
    if (liveOverview) {
      const tally = new Map<string, number>();
      for (const av of liveOverview.activeAvatars) {
        tally.set(av.spaceId, (tally.get(av.spaceId) ?? 0) + 1);
      }
      for (const [sid, count] of tally.entries()) {
        if (bySpaceId[sid] === undefined) {
          bySpaceId[sid] = count;
        }
      }
    }
    return { bySpaceId };
  }, [liveOverview, worldCounts]);

  const handleMoveAvatarStep = (dx: number, dy: number, facing: AvatarFacing) => {
    setPlayerFacing(facing);
    const res = moveAvatar(worldMap, playerPos, dx, dy);
    if (!res.moved) return;
    setPlayerPos({ x: res.x, y: res.y });
    onMoveAvatar?.(res.x, res.y);
    if (presenceService && effectiveSessionId) {
      try {
        presenceService.moveAvatar(effectiveSessionId, res.x, res.y);
      } catch {
        // Ignore stale session during local transitions
      }
    }
  };

  const gridCols = stageDims.stageWidth >= 84 ? 3 : stageDims.stageWidth >= 52 ? 2 : 1;

  const menuItems: ListEntryItem[] = useMemo(() => {
    const shortcuts: Record<string, string> = {
      'space:lobby': '1',
      'space:cafe': '2',
      'space:focus': '3',
      'space:rooftop': '4',
      'space:living': '5',
      'space:oss': '6',
    };

    const items: ListEntryItem[] = PUBLIC_SPACES.map(pub => {
      let badge = pub.subtitle;
      if (pub.id === 'space:lobby' && effectiveOnlineSummary) {
        badge = `● ${effectiveOnlineSummary.onlineCount}`;
      } else if (pub.id === 'space:focus' && activeFocusSummary) {
        badge = '● 집중중';
      } else if (pub.id === 'space:living' && effectiveOnlineSummary?.awayCount) {
        badge = `◐ ${effectiveOnlineSummary.awayCount}`;
      } else if (worldCounts?.bySpaceId?.[pub.id]) {
        badge = `● ${worldCounts.bySpaceId[pub.id]}`;
      }
      return {
        id: pub.id,
        shortcut: shortcuts[pub.id],
        title: pub.title,
        label: `[공용] ${pub.title} (${pub.shortLabel})`,
        subtitle: pub.shortLabel,
        description: pub.description,
        badge,
        target: { kind: 'space', spaceId: pub.id },
      };
    });

    if (recruitmentService) {
      items.push({
        id: 'space:recruitment',
        shortcut: '7',
        title: '모집 게시판',
        label: '[공용] 프로젝트·해커톤 모집',
        subtitle: 'RECRUITMENT',
        description: '팀원 모집 · 마감 필터 · 북마크',
        badge: '모집',
        target: { kind: 'space', spaceId: 'space:recruitment' },
      });
    }

    if (myPersonalSpace) {
      items.push({
        id: `my:${myPersonalSpace.spaceId}`,
        shortcut: 'P',
        title: `내 공간 @${myPersonalSpace.nickname}`,
        label: `[내 터미널] @${myPersonalSpace.nickname}`,
        subtitle: 'MY TERMINAL',
        description:
          myPersonalSpace.currentStatus ||
          myPersonalSpace.introduction ||
          '내 프로필 · ASCII Art · 방명록 관리',
        badge: myPersonalSpace.colorTheme,
        target: { kind: 'space', spaceId: myPersonalSpace.spaceId },
      });
    }

    for (const ps of personalSpaces) {
      if (viewer?.memberId && ps.memberId === viewer.memberId) continue;
      items.push({
        id: ps.spaceId,
        title: `@${ps.nickname}`,
        label: `[개인] @${ps.nickname}`,
        subtitle: 'PERSONAL',
        description: ps.currentStatus || ps.introduction || '개인 터미널 공간 방문',
        badge: ps.colorTheme,
        target: { kind: 'space', spaceId: ps.spaceId },
      });
    }

    items.push({
      id: 'archived-guestbook',
      title: '보관 방명록',
      label: '[보관] 탈퇴한 사용자의 공간',
      subtitle: 'ARCHIVE',
      description: '탈퇴 회원의 공간에 남겨진 방명록 보관 목록 (읽기 전용)',
      badge: '읽기전용',
      target: { kind: 'archived-guestbook' },
    });

    return items;
  }, [
    personalSpaces,
    myPersonalSpace,
    viewer,
    recruitmentService,
    effectiveOnlineSummary,
    activeFocusSummary,
    worldCounts,
  ]);

  useEffect(() => {
    setCursor(c => Math.max(0, Math.min(c, Math.max(0, menuItems.length - 1))));
  }, [menuItems.length]);

  const openReportModal = (targetKind: ReportTargetKind, targetId: string, summary: string) => {
    if (!viewer || viewer.isGuest || !viewer.memberId) {
      setStatusNotice({ tone: 'warning', message: '로그인한 회원만 콘텐츠를 신고할 수 있습니다.' });
      return;
    }
    if (!moderationService) {
      setStatusNotice({ tone: 'warning', message: '신고 서비스가 연결되지 않았습니다.' });
      return;
    }
    setPaletteOpen(false);
    setHelpVisible(false);
    setPendingReport({ targetKind, targetId, summary });
  };

  const handleSubmitReport = (reason: string): string | null => {
    if (!pendingReport || !moderationService || !viewer || viewer.isGuest || !viewer.memberId) {
      return '로그인한 회원만 신고할 수 있습니다.';
    }
    try {
      moderationService.createReport({
        reporterMemberId: viewer.memberId,
        targetKind: pendingReport.targetKind,
        targetId: pendingReport.targetId,
        reason,
      });
      setPendingReport(null);
      setStatusNotice({ tone: 'success', message: '신고가 접수되었습니다. 내 신고 목록에서 상태를 확인할 수 있습니다.' });
      return null;
    } catch (err) {
      return toServiceError(err).message;
    }
  };

  const enterTarget = (target: ActiveWorldScreen) => {
    setStatusNotice(null);
    setRailFocused(false);
    setHelpVisible(false);
    setPaletteOpen(false);
    setScreen(target);
    if (target.kind === 'space') {
      if (presenceService && effectiveSessionId) {
        try {
          presenceService.moveSpace(effectiveSessionId, target.spaceId);
        } catch {
          // Ignore stale session during local transitions
        }
      }
      onEnterSpace?.(target.spaceId);
    }
  };

  const handleBackToWorld = () => {
    setScreen({ kind: 'world' });
    setStatusNotice(null);
    setRailFocused(false);
    if (presenceService && effectiveSessionId) {
      try {
        presenceService.moveSpace(effectiveSessionId, 'space:lobby');
      } catch {
        // Ignore stale session during local transitions
      }
    }
    onEnterSpace?.('space:lobby');
  };

  // Persistent Left Surface Navigation Rail items (keyboard + mouse clickable)
  const railEntries: RailNavItem[] = useMemo(() => {
    const entries: RailNavItem[] = [
      {
        id: 'world',
        shortcut: 'M',
        label: viewMode === '2.5d' ? '2.5D 월드' : viewMode === 'cards' ? '공간 카드' : '목록 탐색',
        active: screen.kind === 'world',
        onActivate: () => {
          if (screen.kind === 'world') {
            setViewMode(prev => cycleWorldViewMode(prev, columns, rows));
          } else {
            handleBackToWorld();
          }
        },
      },
      {
        id: 'space:lobby',
        shortcut: '1',
        label: '로비',
        badge: effectiveOnlineSummary ? String(effectiveOnlineSummary.onlineCount) : undefined,
        active: screen.kind === 'space' && screen.spaceId === 'space:lobby',
        dividerBefore: true,
        onActivate: () => enterTarget({ kind: 'space', spaceId: 'space:lobby' }),
      },
      {
        id: 'space:cafe',
        shortcut: '2',
        label: '카페',
        badge: '7',
        active: screen.kind === 'space' && screen.spaceId === 'space:cafe',
        onActivate: () => enterTarget({ kind: 'space', spaceId: 'space:cafe' }),
      },
      {
        id: 'space:focus',
        shortcut: '3',
        label: '집중실',
        badge: activeFocusSummary ? 'ON' : undefined,
        active: screen.kind === 'space' && screen.spaceId === 'space:focus',
        onActivate: () => enterTarget({ kind: 'space', spaceId: 'space:focus' }),
      },
      {
        id: 'space:rooftop',
        shortcut: '4',
        label: 'RoofTop',
        active: screen.kind === 'space' && screen.spaceId === 'space:rooftop',
        onActivate: () => enterTarget({ kind: 'space', spaceId: 'space:rooftop' }),
      },
      {
        id: 'space:living',
        shortcut: '5',
        label: 'Living',
        badge: effectiveOnlineSummary?.awayCount ? String(effectiveOnlineSummary.awayCount) : undefined,
        active: screen.kind === 'space' && screen.spaceId === 'space:living',
        onActivate: () => enterTarget({ kind: 'space', spaceId: 'space:living' }),
      },
      {
        id: 'space:oss',
        shortcut: '6',
        label: 'OSS 탐색',
        active: screen.kind === 'space' && screen.spaceId === 'space:oss',
        onActivate: () => enterTarget({ kind: 'space', spaceId: 'space:oss' }),
      },
      {
        id: 'space:recruitment',
        shortcut: '7',
        label: '모집',
        active: screen.kind === 'space' && screen.spaceId === 'space:recruitment',
        disabled: !recruitmentService,
        onActivate: () => {
          if (!recruitmentService) {
            setStatusNotice({ tone: 'warning', message: '모집 게시판 서비스가 연결되지 않았습니다.' });
            return;
          }
          enterTarget({ kind: 'space', spaceId: 'space:recruitment' });
        },
      },
      {
        id: 'personal',
        shortcut: 'P',
        label: '내 개인공간',
        active:
          Boolean(myPersonalSpace) &&
          screen.kind === 'space' &&
          screen.spaceId === myPersonalSpace?.spaceId,
        disabled: !myPersonalSpace,
        dividerBefore: true,
        onActivate: () => {
          if (!myPersonalSpace) {
            setStatusNotice({ tone: 'warning', message: '개인 공간은 로그인한 회원만 사용할 수 있습니다.' });
            return;
          }
          enterTarget({ kind: 'space', spaceId: myPersonalSpace.spaceId });
        },
      },
      {
        id: 'account',
        shortcut: 'A',
        label: '계정·보안',
        active: screen.kind === 'account',
        disabled: !viewer || viewer.isGuest,
        onActivate: () => {
          if (!viewer || viewer.isGuest) {
            setStatusNotice({ tone: 'warning', message: '계정/연동 관리는 로그인한 회원만 사용할 수 있습니다.' });
            return;
          }
          enterTarget({ kind: 'account' });
        },
      },
    ];

    if (viewer?.role === 'admin') {
      entries.push({
        id: 'admin',
        shortcut: 'G',
        label: '관리자',
        active: screen.kind === 'admin',
        onActivate: () => enterTarget({ kind: 'admin' }),
      });
    }

    const performLogout = () => {
      setLogoutConfirmOpen(false);
      setScreen({ kind: 'world' });
      setRailFocused(false);
      setPaletteOpen(false);
      setHelpVisible(false);
      setViewer(null);
    };

    entries.push({
      id: 'auth-switch',
      shortcut: 'L',
      label: viewer?.isGuest ? '로그인/가입' : '로그아웃',
      active: false,
      dividerBefore: true,
      onActivate: () => {
        if (viewer && !viewer.isGuest) {
          setPaletteOpen(false);
          setHelpVisible(false);
          setLogoutConfirmOpen(true);
        } else {
          performLogout();
        }
      },
    });

    return entries;
  }, [
    viewMode,
    screen,
    effectiveOnlineSummary,
    activeFocusSummary,
    recruitmentService,
    myPersonalSpace,
    viewer,
  ]);

  // Command Palette commands
  const paletteCommands: PaletteCommand[] = useMemo(() => {
    const cmds: PaletteCommand[] = railEntries
      .filter(e => !e.disabled && e.onActivate)
      .map(e => ({
        id: `nav:${e.id}`,
        label: e.label,
        description: e.id === 'world' ? '홈으로 돌아가거나 카드/목록 전환' : `${e.label} 화면으로 즉시 이동`,
        shortcut: e.shortcut,
        category: '공간',
        onSelect: e.onActivate!,
      }));

    const nextViewMode = cycleWorldViewMode(viewMode, columns, rows);
    cmds.push(
      {
        id: 'action:toggle-mode',
        label:
          nextViewMode === 'list'
            ? '목록 탐색 보기로 전환'
            : nextViewMode === 'cards'
              ? '공간 카드 메뉴로 전환'
              : '2.5D 월드로 전환',
        description:
          columns >= 120 && rows >= 30
            ? '홈 화면 표시 방식 변경 (2.5D / 목록 / 카드)'
            : '홈 화면 표시 방식 변경 (목록 / 카드)',
        shortcut: 'm',
        category: '보기',
        onSelect: () => {
          setScreen({ kind: 'world' });
          setViewMode(prev => cycleWorldViewMode(prev, columns, rows));
        },
      },
      {
        id: 'action:toggle-rail',
        label: railVisible ? '좌측 공간 레일 접기' : '좌측 공간 레일 펼치기',
        description: '작업 영역 넓히기/복원',
        shortcut: '[',
        category: '보기',
        onSelect: () => setRailVisible(prev => !prev),
      },
      {
        id: 'action:toggle-inspector',
        label: inspectorVisible ? '우측 인스펙터 숨기기' : '우측 인스펙터 표시',
        description: '와이드 화면 컨텍스트 패널 전환',
        shortcut: 'i',
        category: '보기',
        onSelect: () => setInspectorVisible(prev => !prev),
      },
      {
        id: 'theme:dark',
        label: '테마: 다크 (Warm Charcoal & Copper)',
        description: '차콜 바탕 + 구리/테라코타 포인트 (자동 저장)',
        category: '테마',
        onSelect: () => applyTheme('dark'),
      },
      {
        id: 'theme:light',
        label: '테마: 라이트 (Archival Paper & Sienna)',
        description: '웜 페이퍼 바탕 + 번트 시에나 잉크 (자동 저장)',
        category: '테마',
        onSelect: () => applyTheme('light'),
      },
      {
        id: 'theme:green',
        label: '테마: 그린 (P1 Phosphor CRT)',
        description: '정제된 클래식 그린 포스포 CRT (자동 저장)',
        category: '테마',
        onSelect: () => applyTheme('green'),
      },
      {
        id: 'theme:amber',
        label: '테마: 앰버 (P3 Amber CRT)',
        description: '정제된 클래식 앰버 포스포 CRT (자동 저장)',
        category: '테마',
        onSelect: () => applyTheme('amber'),
      },
      {
        id: 'nav:archived',
        label: '탈퇴한 사용자의 공간 (보관 방명록)',
        description: '읽기 전용 보관 방명록 조회',
        category: '보관',
        onSelect: () => enterTarget({ kind: 'archived-guestbook' }),
      },
    );

    for (const ps of personalSpaces.slice(0, 12)) {
      if (viewer?.memberId && ps.memberId === viewer.memberId) continue;
      cmds.push({
        id: `ps:${ps.spaceId}`,
        label: `@${ps.nickname}의 개인 공간`,
        description: ps.currentStatus || ps.introduction || '개인 터미널 방문',
        category: '개인',
        onSelect: () => enterTarget({ kind: 'space', spaceId: ps.spaceId }),
      });
    }

    return cmds;
  }, [railEntries, viewMode, railVisible, inspectorVisible, personalSpaces, viewer]);

  const isTooSmall = columns < 80 || rows < 24;
  const subscreenActive =
    !isTooSmall && !paletteOpen && !helpVisible && !pendingReport && !logoutConfirmOpen;

  useEffect(() => {
    setRailCursor(prev => Math.max(0, Math.min(prev, Math.max(0, railEntries.length - 1))));
  }, [railEntries.length]);

  const moveRailCursor = (delta: -1 | 1) => {
    setRailCursor(prev => {
      let next = prev + delta;
      while (next >= 0 && next < railEntries.length && railEntries[next]?.disabled) {
        next += delta;
      }
      if (next < 0 || next >= railEntries.length) return prev;
      return next;
    });
  };

  // Help modal input handler
  useInput(
    (input, key) => {
      if (key.escape || input === '?') {
        setHelpVisible(false);
      }
    },
    { isActive: !isTooSmall && viewer !== null && helpVisible && !paletteOpen && !logoutConfirmOpen },
  );

  // World-level keyboard navigation (active only on world screen when no modal is open)
  useInput(
    (input, key) => {
      if (
        isTooSmall ||
        !viewer ||
        screen.kind !== 'world' ||
        paletteOpen ||
        helpVisible ||
        logoutConfirmOpen
      ) {
        return;
      }

      if (key.tab) {
        if (resolveBreakpoint(columns) === 'narrow') {
          const next = !railFocused;
          setRailVisible(next);
          setRailFocused(next);
        } else if (railVisible) {
          setRailFocused(prev => !prev);
        }
        return;
      }

      if (input === '[') {
        if (resolveBreakpoint(columns) === 'narrow') {
          const next = !railFocused;
          setRailVisible(next);
          setRailFocused(next);
        } else {
          setRailVisible(prev => {
            if (prev) setRailFocused(false);
            return !prev;
          });
        }
        return;
      }

      if (input === 'i' || input === 'I') {
        setInspectorVisible(prev => !prev);
        return;
      }

      if (input === '?') {
        setHelpVisible(true);
        return;
      }

      if (input === 'm' || input === 'M') {
        setViewMode(prev => cycleWorldViewMode(prev, columns, rows));
        return;
      }

      // Direct jump keys (1-7, p, a/A, g)
      const jumpMap: Record<string, string> = {
        '1': 'space:lobby',
        '2': 'space:cafe',
        '3': 'space:focus',
        '4': 'space:rooftop',
        '5': 'space:living',
        '6': 'space:oss',
        '7': 'space:recruitment',
      };
      if (jumpMap[input]) {
        const entry = railEntries.find(e => e.id === jumpMap[input]);
        entry?.onActivate?.();
        return;
      }

      if (input === 'p' || input === 'P') {
        railEntries.find(e => e.id === 'personal')?.onActivate?.();
        return;
      }

      // In 2.5D mode (when stage is focused), lowercase 'a' moves avatar left; uppercase 'A' still opens account.
      if (input === 'A' || (input === 'a' && (railFocused || viewMode !== '2.5d'))) {
        railEntries.find(e => e.id === 'account')?.onActivate?.();
        return;
      }

      if (input === 'g' || input === 'G') {
        if (viewer.role !== 'admin') {
          setStatusNotice({ tone: 'warning', message: '관리자 패널은 관리자 권한이 필요합니다.' });
          return;
        }
        enterTarget({ kind: 'admin' });
        return;
      }

      if (input === 'L') {
        railEntries.find(e => e.id === 'auth-switch')?.onActivate?.();
        return;
      }

      // If Left Rail is focused, navigate the rail
      if (railFocused) {
        if (key.escape) {
          setRailFocused(false);
          return;
        }
        if (key.upArrow || input === 'k') {
          moveRailCursor(-1);
          return;
        }
        if (key.downArrow || input === 'j') {
          moveRailCursor(1);
          return;
        }
        if (key.return) {
          const entry = railEntries[railCursor];
          if (entry && !entry.disabled) entry.onActivate?.();
          return;
        }
        return;
      }

      // Main Stage navigation (2.5D Spatial World, 2D Card Grid, or 1D List)
      if (viewMode === '2.5d') {
        if (key.upArrow || input === 'w' || input === 'W' || input === 'k') {
          handleMoveAvatarStep(0, -1, 'up');
          return;
        }
        if (key.downArrow || input === 's' || input === 'S' || input === 'j') {
          handleMoveAvatarStep(0, 1, 'down');
          return;
        }
        if (key.leftArrow || input === 'a' || input === 'h') {
          handleMoveAvatarStep(-1, 0, 'left');
          return;
        }
        if (key.rightArrow || input === 'd' || input === 'D' || input === 'l') {
          handleMoveAvatarStep(1, 0, 'right');
          return;
        }
        if (key.return) {
          if (adjacentSpace) {
            enterTarget({ kind: 'space', spaceId: adjacentSpace.space.id });
          } else {
            setStatusNotice({
              tone: 'info',
              message: '공간 출입구([문]) 앞으로 이동한 뒤 Enter를 누르거나 숫자키 1-7로 이동하세요.',
            });
          }
          return;
        }
      } else if (viewMode === 'cards') {
        if (key.leftArrow || input === 'h') {
          setCursor(c => Math.max(0, c - 1));
          return;
        }
        if (key.rightArrow || input === 'l') {
          setCursor(c => Math.min(Math.max(0, menuItems.length - 1), c + 1));
          return;
        }
        if (key.upArrow || input === 'k') {
          setCursor(c => Math.max(0, c - gridCols));
          return;
        }
        if (key.downArrow || input === 'j') {
          setCursor(c => Math.min(Math.max(0, menuItems.length - 1), c + gridCols));
          return;
        }
        if (key.return) {
          const item = menuItems[cursor];
          if (item) enterTarget(item.target);
          return;
        }
      } else {
        if (key.upArrow || input === 'k') {
          setCursor(c => Math.max(0, c - 1));
          return;
        }
        if (key.downArrow || input === 'j') {
          setCursor(c => Math.min(Math.max(0, menuItems.length - 1), c + 1));
          return;
        }
        if (key.return) {
          const item = menuItems[cursor];
          if (item) enterTarget(item.target);
          return;
        }
      }
    },
    {
      isActive:
        !isTooSmall &&
        viewer !== null &&
        screen.kind === 'world' &&
        !paletteOpen &&
        !helpVisible &&
        !logoutConfirmOpen,
    },
  );

  // Fallback Escape handler for unwired placeholder screens
  const hasCustomScreen = useMemo(() => {
    if (!viewer || screen.kind === 'world' || !renderScreen) return false;
    return renderScreen({
      screen,
      viewer,
      width: stageDims.stageWidth,
      height: stageDims.stageHeight,
      onBack: handleBackToWorld,
    });
  }, [viewer, screen, renderScreen, stageDims.stageWidth, stageDims.stageHeight]);

  const hasBuiltInWiredScreen = Boolean(
    (screen.kind === 'account' && accountLifecycleService && viewer && !viewer.isGuest && viewer.memberId) ||
      (screen.kind === 'admin' && moderationService && viewer && !viewer.isGuest && viewer.memberId) ||
      (screen.kind === 'space' &&
        ((screen.spaceId === 'space:lobby' && noticeService) ||
          (screen.spaceId === 'space:cafe' && boardService) ||
          (screen.spaceId === 'space:recruitment' && recruitmentService) ||
          (screen.spaceId === 'space:rooftop' && chatService) ||
          (screen.spaceId === 'space:focus' && focusService) ||
          (screen.spaceId === 'space:living' && presenceService) ||
          (screen.spaceId === 'space:oss' && discoveryService))),
  );

  const isFallbackPublicPlaceholder = Boolean(
    viewer &&
      !isTooSmall &&
      !paletteOpen &&
      !helpVisible &&
      screen.kind !== 'world' &&
      !hasCustomScreen &&
      !hasBuiltInWiredScreen &&
      screen.kind !== 'archived-guestbook' &&
      !(screen.kind === 'space' && screen.spaceId.startsWith('space:member:')),
  );

  useInput(
    (_input, key) => {
      if (key.escape) {
        handleBackToWorld();
      }
    },
    { isActive: isFallbackPublicPlaceholder },
  );

  // Preserve state hooks above; render resize overlay when < 80x24 without unmounting state!
  if (isTooSmall) {
    return (
      <Box
        flexDirection="column"
        width={columns}
        height={rows}
        backgroundColor={tokens.surface.canvas}
        padding={1}
        justifyContent="center"
      >
        <Panel tokens={tokens} variant="rounded" title="화면 크기 안내" focused paddingX={2} paddingY={1}>
          <StatusBadge
            tokens={tokens}
            tone="error"
            label="터미널 창을 80×24 이상으로 확대해 주세요"
          />
          <Text color={tokens.ink.ink1}>
            현재 크기: {columns}×{rows} (권장 120×30 {GLYPHS.dot} 최소 80×24)
          </Text>
          <Text color={tokens.ink.ink3}>
            작성 중인 초안과 현재 화면 상태는 유지됩니다 {GLYPHS.dot} Ctrl+C 종료
          </Text>
        </Panel>
      </Box>
    );
  }

  if (!viewer) {
    return (
      <AuthGateScreen
        authService={authService}
        width={columns}
        height={rows}
        tokens={tokens}
        onAuthenticated={member => {
          setViewer({
            isGuest: false,
            memberId: member.id,
            nickname: member.nickname,
            role: member.role,
          });
          onAuthenticated?.(member);
        }}
        onGuestEnter={() => {
          setViewer({
            isGuest: true,
            memberId: null,
            nickname: '게스트',
            role: 'guest',
          });
          onGuestEnter?.();
        }}
        onRecover={
          onRecover ??
          (accountLifecycleService
            ? input => {
                const res = accountLifecycleService.recoverAccount({
                  loginId: input.loginId,
                  recoveryCode: input.recoveryCode,
                  newPassword: input.newPassword,
                });
                return { recoveryCode: res.recoveryCode };
              }
            : undefined)
        }
        onExit={onExit}
      />
    );
  }

  // Render active Main Stage content
  const renderMainStage = (): ReactNode => {
    if (screen.kind !== 'world') {
      if (hasCustomScreen) {
        return <>{hasCustomScreen}</>;
      }

      if (screen.kind === 'archived-guestbook') {
        return (
          <PersonalSpaceScreen
            profileService={profileService}
            guestbookService={guestbookService}
            viewer={viewer}
            mode="archived"
            width={stageDims.stageWidth}
            height={stageDims.stageHeight}
            active={subscreenActive}
            onBack={handleBackToWorld}
          />
        );
      }

      if (screen.kind === 'space' && screen.spaceId.startsWith('space:member:')) {
        return (
          <PersonalSpaceScreen
            profileService={profileService}
            guestbookService={guestbookService}
            viewer={viewer}
            spaceIdentifier={screen.spaceId}
            mode="space"
            width={stageDims.stageWidth}
            height={stageDims.stageHeight}
            active={subscreenActive}
            onBack={handleBackToWorld}
            onReportTarget={
              moderationService
                ? (targetKind, targetId) =>
                    openReportModal(targetKind, targetId, `방명록 항목 (${targetId})`)
                : undefined
            }
          />
        );
      }

      if (screen.kind === 'space' && screen.spaceId === 'space:lobby' && noticeService) {
        return (
          <LobbyScreen
            noticeService={noticeService}
            currentMember={currentMemberRecord}
            presence={
              liveOverview
                ? {
                    onlineMembers: liveOverview.onlineMembers.map(m => ({
                      memberId: m.memberId,
                      nickname: m.nickname,
                    })),
                    awayMembers: liveOverview.awayMembers.map(m => ({
                      memberId: m.memberId,
                      nickname: m.nickname,
                    })),
                    guestCount: liveOverview.guestCount,
                  }
                : undefined
            }
            theme={activeTheme}
            width={stageDims.stageWidth}
            height={stageDims.stageHeight}
            active={subscreenActive}
            onBack={handleBackToWorld}
          />
        );
      }

      if (screen.kind === 'space' && screen.spaceId === 'space:cafe' && boardService) {
        return (
          <CafeScreen
            boardService={boardService}
            currentMember={currentMemberRecord}
            theme={activeTheme}
            width={stageDims.stageWidth}
            height={stageDims.stageHeight}
            active={subscreenActive}
            onBack={handleBackToWorld}
            onOpenRecruitment={
              recruitmentService
                ? () => enterTarget({ kind: 'space', spaceId: 'space:recruitment' })
                : undefined
            }
            onReportTarget={
              moderationService
                ? (targetKind, targetId, summary) => openReportModal(targetKind, targetId, summary)
                : undefined
            }
          />
        );
      }

      if (screen.kind === 'space' && screen.spaceId === 'space:recruitment' && recruitmentService) {
        return (
          <RecruitmentScreen
            recruitmentService={recruitmentService}
            currentMember={currentMemberRecord}
            theme={activeTheme}
            width={stageDims.stageWidth}
            height={stageDims.stageHeight}
            active={subscreenActive}
            onBack={handleBackToWorld}
          />
        );
      }

      if (screen.kind === 'space' && screen.spaceId === 'space:rooftop' && chatService) {
        return (
          <RoofTopScreen
            chatService={chatService}
            hub={realtimeHub}
            actor={{
              memberId: viewer.memberId,
              nickname: viewer.nickname,
              role: viewer.role,
            }}
            theme={activeTheme}
            width={stageDims.stageWidth}
            height={stageDims.stageHeight}
            active={subscreenActive}
            onBack={handleBackToWorld}
            onReportMessage={
              moderationService
                ? (messageId, authorNickname) =>
                    openReportModal('chat', messageId, `@${authorNickname}의 RoofTop 메시지`)
                : undefined
            }
          />
        );
      }

      if (screen.kind === 'space' && screen.spaceId === 'space:focus' && focusService) {
        return (
          <FocusScreen
            focusService={focusService}
            hub={realtimeHub}
            actor={{
              memberId: viewer.memberId,
              nickname: viewer.nickname,
              isGuest: viewer.isGuest,
              sessionId: effectiveSessionId,
            }}
            theme={activeTheme}
            width={stageDims.stageWidth}
            height={stageDims.stageHeight}
            active={subscreenActive}
            onBack={handleBackToWorld}
          />
        );
      }

      if (screen.kind === 'space' && screen.spaceId === 'space:living' && presenceService) {
        return (
          <LivingRoomScreen
            presenceService={presenceService}
            hub={realtimeHub}
            actor={{
              memberId: viewer.memberId,
              nickname: viewer.nickname,
              isGuest: viewer.isGuest,
              sessionId: effectiveSessionId,
            }}
            theme={activeTheme}
            width={stageDims.stageWidth}
            height={stageDims.stageHeight}
            active={subscreenActive}
            onReturnToLobby={handleBackToWorld}
            onBack={handleBackToWorld}
          />
        );
      }

      if (screen.kind === 'account' && accountLifecycleService && !viewer.isGuest && viewer.memberId) {
        const memberId = viewer.memberId;
        return (
          <AccountSecurityScreen
            lifecycleService={accountLifecycleService}
            moderationService={moderationService}
            memberId={memberId}
            nickname={viewer.nickname}
            sessionId={effectiveSessionId}
            width={stageDims.stageWidth}
            height={stageDims.stageHeight}
            theme={activeTheme}
            active={subscreenActive}
            onListGrants={
              integrationAuthService ? () => integrationAuthService.listGrants(memberId) : undefined
            }
            onApproveCode={
              integrationAuthService && currentMemberRecord
                ? (code, password) => {
                    const res = integrationAuthService.approveCode({
                      code,
                      loginId: currentMemberRecord.loginId,
                      password,
                    });
                    return {
                      label: res.grant.label,
                      scopes: res.grant.scopes,
                      expiresAt: res.grant.expiresAt,
                    };
                  }
                : undefined
            }
            onRevokeGrant={
              integrationAuthService
                ? grantId => {
                    integrationAuthService.revokeGrant(memberId, grantId, 'user_revoked_tui');
                  }
                : undefined
            }
            onWithdrawn={() => {
              setViewer(null);
              setScreen({ kind: 'world' });
            }}
            onBack={handleBackToWorld}
          />
        );
      }

      if (screen.kind === 'admin' && moderationService && !viewer.isGuest && viewer.memberId) {
        return (
          <AdminPanelScreen
            moderationService={moderationService}
            adminMemberId={viewer.memberId}
            adminNickname={viewer.nickname}
            width={stageDims.stageWidth}
            height={stageDims.stageHeight}
            theme={activeTheme}
            active={subscreenActive}
            onBack={handleBackToWorld}
          />
        );
      }

      if (screen.kind === 'space' && screen.spaceId === 'space:oss' && discoveryService) {
        return (
          <OssDiscoveryScreen
            discoveryService={discoveryService}
            theme={activeTheme}
            width={stageDims.stageWidth}
            height={stageDims.stageHeight}
            active={subscreenActive}
            onBack={handleBackToWorld}
          />
        );
      }

      const pub = PUBLIC_SPACES.find(s => screen.kind === 'space' && s.id === screen.spaceId);
      return (
        <Panel
          tokens={tokens}
          title={
            screen.kind === 'account'
              ? '계정 · 보안 · 연동 관리'
              : screen.kind === 'admin'
                ? '관리자 패널'
                : `${pub?.title ?? '공간'} (${pub?.shortLabel ?? ''})`
          }
          focused
          flexGrow={1}
          paddingX={2}
          paddingY={1}
        >
          <Text color={tokens.ink.ink1}>
            {pub?.description ?? '해당 공간 어댑터가 연결되면 상세 화면이 표시됩니다.'}
          </Text>
          <Box marginTop={1}>
            <Text color={tokens.ink.ink3}>Esc를 누르면 홈 메뉴로 복귀합니다.</Text>
          </Box>
        </Panel>
      );
    }

    // World Home Stage: 2.5D Spatial World, Interactive Rounded Space Card Grid, OR Compact Clickable List
    const innerWidth = Math.max(24, stageDims.stageWidth - 4);

    if (viewMode === '2.5d') {
      return (
        <WorldMapView
          map={worldMap}
          tokens={tokens}
          width={stageDims.stageWidth}
          height={stageDims.stageHeight}
          playerX={playerPos.x}
          playerY={playerPos.y}
          playerFacing={playerFacing}
          playerNickname={viewer.nickname}
          remoteAvatars={effectiveRemoteAvatars}
          counts={effectiveWorldCounts}
          camera={camera}
          adjacentSpace={adjacentSpace}
          focused={!railFocused}
          onEnterSpace={spaceId => enterTarget({ kind: 'space', spaceId })}
          onSwitchMode={nextMode => setViewMode(nextMode)}
          onOpenPalette={() => setPaletteOpen(true)}
        />
      );
    }

    if (viewMode === 'cards') {
      const cardHeight = 6;
      const visibleCardRows = Math.max(1, Math.floor((stageDims.stageHeight - 4) / cardHeight));
      const totalRows = Math.ceil(menuItems.length / gridCols);
      const currentRow = Math.floor(cursor / gridCols);
      const startRow = Math.max(
        0,
        Math.min(currentRow - Math.floor(visibleCardRows / 2), Math.max(0, totalRows - visibleCardRows)),
      );
      const endRow = Math.min(totalRows, startRow + visibleCardRows);
      const cardWidth = Math.max(22, Math.floor((innerWidth - (gridCols - 1)) / gridCols));

      const rowsToRender: Array<Array<{ item: ListEntryItem; index: number }>> = [];
      for (let r = startRow; r < endRow; r += 1) {
        const rowSlice: Array<{ item: ListEntryItem; index: number }> = [];
        for (let c = 0; c < gridCols; c += 1) {
          const idx = r * gridCols + c;
          const item = menuItems[idx];
          if (item) rowSlice.push({ item, index: idx });
        }
        rowsToRender.push(rowSlice);
      }

      return (
        <ClickableBox
          onWheel={dir => {
            setCursor(c =>
              Math.max(0, Math.min(menuItems.length - 1, c + dir * gridCols)),
            );
          }}
          flexDirection="column"
          flexGrow={1}
          paddingX={2}
          paddingY={1}
          overflow="hidden"
        >
          {/* Editorial Stage Header + Clickable Mode Buttons */}
          <Box justifyContent="space-between" marginBottom={1}>
            <Box>
              <Text bold color={!railFocused ? tokens.accent.primary : tokens.ink.ink2}>
                {!railFocused ? `${GLYPHS.accentBar} ` : '  '}공간 카드 메뉴
              </Text>
              <Text color={tokens.ink.ink4}>
                {' '}
                {GLYPHS.dot} 클릭 또는 방향키로 선택 ({cursor + 1}/{menuItems.length})
              </Text>
            </Box>
            <Box flexDirection="row" gap={1}>
              {columns >= 120 && rows >= 30 ? (
                <ActionButton
                  tokens={tokens}
                  label="2.5D"
                  onClick={() => setViewMode('2.5d')}
                />
              ) : null}
              <ActionButton
                tokens={tokens}
                label="카드"
                active
                onClick={() => setViewMode('cards')}
              />
              <ActionButton
                tokens={tokens}
                label="목록"
                onClick={() => setViewMode('list')}
              />
              <ActionButton
                tokens={tokens}
                shortcut="Ctrl+K"
                label="팔레트"
                onClick={() => setPaletteOpen(true)}
              />
            </Box>
          </Box>

          {/* Rounded Card Grid */}
          <Box flexDirection="column" flexGrow={1} overflow="hidden">
            {rowsToRender.map((rowItems, rowIdx) => (
              <Box key={startRow + rowIdx} flexDirection="row" gap={1}>
                {rowItems.map(({ item, index }) => (
                  <SpaceCard
                    key={item.id}
                    tokens={tokens}
                    shortcut={item.shortcut}
                    title={item.title}
                    subtitle={item.subtitle}
                    description={item.description}
                    badge={item.badge}
                    selected={!railFocused && index === cursor}
                    width={cardWidth}
                    height={cardHeight}
                    onClick={() => {
                      setCursor(index);
                      enterTarget(item.target);
                    }}
                  />
                ))}
              </Box>
            ))}
          </Box>
        </ClickableBox>
      );
    }

    // Compact Clickable List View (80x24 default or 'm' toggle)
    const visibleRows = Math.max(4, stageDims.stageHeight - 5);
    const startIdx = Math.max(
      0,
      Math.min(cursor - Math.floor(visibleRows / 2), Math.max(0, menuItems.length - visibleRows)),
    );
    const visibleItems = menuItems.slice(startIdx, startIdx + visibleRows);

    return (
      <ClickableBox
        onWheel={dir => {
          setCursor(c => Math.max(0, Math.min(menuItems.length - 1, c + dir)));
        }}
        flexDirection="column"
        flexGrow={1}
        paddingX={2}
        paddingY={1}
        overflow="hidden"
      >
        <Box justifyContent="space-between" marginBottom={1}>
          <Box>
            <Text bold color={!railFocused ? tokens.accent.primary : tokens.ink.ink2}>
              {!railFocused ? `${GLYPHS.accentBar} ` : '  '}목록 탐색
            </Text>
            <Text color={tokens.ink.ink4}>
              {' '}
              {GLYPHS.dot} {cursor + 1}/{menuItems.length}
            </Text>
          </Box>
          <Box flexDirection="row" gap={1}>
            {columns >= 120 && rows >= 30 ? (
              <ActionButton
                tokens={tokens}
                label="2.5D"
                onClick={() => setViewMode('2.5d')}
              />
            ) : null}
            <ActionButton
              tokens={tokens}
              label="카드"
              onClick={() => setViewMode('cards')}
            />
            <ActionButton
              tokens={tokens}
              label="목록"
              active
              onClick={() => setViewMode('list')}
            />
          </Box>
        </Box>

        <Divider tokens={tokens} width={innerWidth} />

        <Box flexDirection="column" flexGrow={1} overflow="hidden">
          {visibleItems.map((item, idx) => {
            const actualIdx = startIdx + idx;
            return (
              <ListRow
                key={item.id}
                tokens={tokens}
                selected={!railFocused && actualIdx === cursor}
                primary={item.label}
                secondary={item.description}
                right={item.badge}
                width={innerWidth}
                onClick={() => {
                  setCursor(actualIdx);
                  enterTarget(item.target);
                }}
              />
            );
          })}
        </Box>
      </ClickableBox>
    );
  };

  // Context Inspector (Right surface panel on wide terminals when on World view)
  const renderInspector = (): ReactNode => {
    if (screen.kind !== 'world') return null;

    const adjacentEntry =
      viewMode === '2.5d' && adjacentSpace
        ? menuItems.find(
            item => item.target.kind === 'space' && item.target.spaceId === adjacentSpace.space.id,
          ) ?? null
        : null;
    const selectedEntry = adjacentEntry ?? menuItems[cursor] ?? null;
    const onlineMembers = liveOverview?.onlineMembers ?? [];
    const awayMembers = liveOverview?.awayMembers ?? [];

    return (
      <Box flexDirection="column" flexGrow={1}>
        {selectedEntry ? (
          <Box flexDirection="column">
            <Text bold color={tokens.accent.primary} wrap="truncate-end">
              {selectedEntry.shortcut ? `[${selectedEntry.shortcut}] ` : ''}
              {selectedEntry.title}
            </Text>
            {selectedEntry.subtitle ? (
              <Text color={tokens.ink.ink4}>{selectedEntry.subtitle}</Text>
            ) : null}
            <Box marginTop={1}>
              <Text color={tokens.ink.ink2} wrap="wrap">
                {selectedEntry.description}
              </Text>
            </Box>
            <Box marginTop={1}>
              <ClickableBox
                onClick={() => enterTarget(selectedEntry.target)}
                borderStyle="round"
                borderColor={tokens.border.active}
                borderBackgroundColor={tokens.surface.rail}
                backgroundColor={tokens.surface.rail}
                paddingX={1}
                alignItems="center"
              >
                <Text bold color={tokens.accent.primary}>
                  {GLYPHS.pointer} 입장하기 (Enter)
                </Text>
              </ClickableBox>
            </Box>
          </Box>
        ) : null}

        <Box marginTop={1}>
          <Divider tokens={tokens} label="접속자" width={INSPECTOR_WIDTH - 2} />
        </Box>
        {onlineMembers.length === 0 && awayMembers.length === 0 ? (
          <Text color={tokens.ink.ink3}>
            {GLYPHS.online} @{truncateByWidth(viewer.nickname, 14)} (현재)
          </Text>
        ) : (
          <>
            {onlineMembers.slice(0, 6).map(m => (
              <Text key={m.memberId} color={tokens.status.success} wrap="truncate-end">
                {GLYPHS.online} @{truncateByWidth(m.nickname, 18)}
              </Text>
            ))}
            {awayMembers.slice(0, 3).map(m => (
              <Text key={m.memberId} color={tokens.status.warning} wrap="truncate-end">
                {GLYPHS.away} @{truncateByWidth(m.nickname, 12)} (자리비움)
              </Text>
            ))}
          </>
        )}

        <Box marginTop={1}>
          <Divider tokens={tokens} label="조작" width={INSPECTOR_WIDTH - 2} />
        </Box>
        <Text color={tokens.ink.ink4}>클릭 / Enter 입장</Text>
        <Text color={tokens.ink.ink4}>1-7 공간 즉시 점프</Text>
        <Text color={tokens.ink.ink4}>Ctrl+K 팔레트 · 테마</Text>
        <Text color={tokens.ink.ink4}>[ 레일 · i 인스펙터</Text>
      </Box>
    );
  };

  // Overlay modal: Report Modal, Logout Confirm, Rounded Command Palette, or Rounded Help Sheet
  const overlayNode = pendingReport ? (
    <ReportModal
      tokens={tokens}
      target={pendingReport}
      width={columns}
      height={rows}
      onSubmit={handleSubmitReport}
      onCancel={() => setPendingReport(null)}
    />
  ) : logoutConfirmOpen ? (
    <ModalBackdrop
      width={columns}
      height={rows}
      backgroundColor={tokens.surface.canvas}
      onDismiss={() => setLogoutConfirmOpen(false)}
    >
      <ClickableBox zIndex={110} onClick={() => {}} onWheel={() => {}}>
        <ConfirmDialog
          tokens={tokens}
          title="로그아웃 확인"
          message={`@${viewer.nickname} 세션에서 로그아웃하고 로그인 화면으로 이동할까요?`}
          confirmLabel="로그아웃"
          cancelLabel="취소"
          destructive
          width={Math.min(60, columns - 6)}
          onConfirm={() => {
            setLogoutConfirmOpen(false);
            setScreen({ kind: 'world' });
            setRailFocused(false);
            setPaletteOpen(false);
            setHelpVisible(false);
            setViewer(null);
          }}
          onCancel={() => setLogoutConfirmOpen(false)}
        />
      </ClickableBox>
    </ModalBackdrop>
  ) : paletteOpen ? (
    <CommandPalette
      tokens={tokens}
      commands={paletteCommands}
      width={columns}
      height={rows}
      onClose={() => setPaletteOpen(false)}
    />
  ) : helpVisible ? (
    <ModalFrame
      tokens={tokens}
      title="TERMINAL WORLD 조작 도움말"
      shortcut="?"
      width={columns}
      height={rows}
      modalWidth={Math.min(68, columns - 4)}
      onDismiss={() => setHelpVisible(false)}
    >
      <Text bold color={tokens.accent.primary}>
        탐색 & 빠른 이동
      </Text>
      <KeyValueRow tokens={tokens} label="↑↓←→ / WASD" value="2.5D 아바타 이동 · 카드/목록 선택 (Enter 입장, Esc 복귀)" labelWidth={13} maxWidth={Math.min(62, columns - 10)} />
      <KeyValueRow tokens={tokens} label="1 ~ 7" value="로비·카페·집중실·RoofTop·Living·OSS·모집 점프" labelWidth={13} maxWidth={Math.min(62, columns - 10)} />
      <KeyValueRow tokens={tokens} label="Ctrl+K" value="커맨드 팔레트 & 실시간 테마 전환" labelWidth={13} maxWidth={Math.min(62, columns - 10)} />
      <Box marginTop={1}>
        <Text bold color={tokens.accent.primary}>
          레이아웃 & 계정
        </Text>
      </Box>
      <KeyValueRow tokens={tokens} label="m" value="2.5D 월드 ↔ 목록 탐색 ↔ 공간 카드 전환" labelWidth={13} maxWidth={Math.min(62, columns - 10)} />
      <KeyValueRow tokens={tokens} label="Tab / [" value="좌측 공간 레일 포커스·토글 · i 인스펙터 토글" labelWidth={13} maxWidth={Math.min(62, columns - 10)} />
      <KeyValueRow tokens={tokens} label="p / a / g" value="내 개인공간 · 계정/보안 · 관리자 패널" labelWidth={13} maxWidth={Math.min(62, columns - 10)} />
      <KeyValueRow tokens={tokens} label="L / Ctrl+C" value="로그아웃(확인) · 앱 종료" labelWidth={13} maxWidth={Math.min(62, columns - 10)} />
      <Box marginTop={1}>
        <Text color={tokens.ink.ink4}>Esc 또는 ? 를 누르면 도움말이 닫힙니다.</Text>
      </Box>
    </ModalFrame>
  ) : null;

  const isNarrow = resolveBreakpoint(columns) === 'narrow';
  const worldHints: KeyHint[] =
    screen.kind === 'world'
      ? [
          { key: 'Enter', label: '입장' },
          { key: '1-7', label: '점프' },
          ...(isNarrow
            ? [
                {
                  key: '[',
                  label: '공간레일',
                  onClick: () => {
                    const next = !railFocused;
                    setRailVisible(next);
                    setRailFocused(next);
                  },
                },
              ]
            : []),
          {
            key: 'm',
            label: (() => {
              const next = cycleWorldViewMode(viewMode, columns, rows);
              return next === 'list' ? '목록' : next === 'cards' ? '카드' : '2.5D';
            })(),
            onClick: () => setViewMode(prev => cycleWorldViewMode(prev, columns, rows)),
          },
          {
            key: 'Ctrl+K',
            label: '팔레트',
            onClick: () => setPaletteOpen(true),
          },
          {
            key: '?',
            label: '도움말',
            onClick: () => setHelpVisible(true),
          },
        ]
      : [
          { key: 'Esc', label: '홈 메뉴', onClick: handleBackToWorld },
          { key: 'Ctrl+K', label: '빠른이동', onClick: () => setPaletteOpen(true) },
          { key: 'Ctrl+C', label: '종료' },
        ];

  return (
    <WorkbenchShell
      tokens={tokens}
      width={columns}
      height={rows}
      hud={{
        viewBadge: getScreenBadge(screen, viewMode),
        nickname: viewer.nickname,
        isGuest: viewer.isGuest,
        themeLabel: tokens.label,
        onlineCount: effectiveOnlineSummary?.onlineCount,
        awayCount: effectiveOnlineSummary?.awayCount,
        guestCount: effectiveOnlineSummary?.guestCount,
        focusTimerNode,
      }}
      railItems={railEntries}
      railVisible={railVisible}
      railFocused={railFocused && screen.kind === 'world'}
      railCursor={railCursor}
      inspector={screen.kind === 'world' ? renderInspector() : undefined}
      inspectorTitle="INSPECTOR"
      inspectorVisible={inspectorVisible && screen.kind === 'world'}
      notice={statusNotice}
      keyHints={worldHints}
      footerRight={screen.kind === 'world' ? `${cursor + 1}/${menuItems.length}` : undefined}
      overlay={overlayNode}
    >
      {renderMainStage()}
    </WorkbenchShell>
  );
}
