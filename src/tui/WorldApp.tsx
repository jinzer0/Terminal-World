import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Box, Text, useInput, useWindowSize } from 'ink';
import type { AccountLifecycleService } from '../core/account-lifecycle-service.js';
import type { AuthService, MemberRecord } from '../core/auth-service.js';
import type { BoardService } from '../core/board-service.js';
import type { ChatService } from '../core/chat-service.js';
import type { DiscoveryService } from '../core/discovery-service.js';
import type { FocusService } from '../core/focus-service.js';
import type { GuestbookService } from '../core/guestbook-service.js';
import type { IntegrationAuthService } from '../core/integration-auth-service.js';
import type { ModerationService } from '../core/moderation-service.js';
import type { NoticeService } from '../core/notice-service.js';
import type { PresenceService } from '../core/presence-service.js';
import type { ProfileService } from '../core/profile-service.js';
import type { RealtimeHub } from '../core/realtime-hub.js';
import type { RecruitmentService } from '../core/recruitment-service.js';
import type { ServiceTheme } from '../service/validation.js';
import { getThemePalette } from './components/Themes.js';
import { CommandPalette, type PaletteCommand } from './design/CommandPalette.js';
import {
  Divider,
  ListRow,
  Panel,
  StatusBadge,
  type KeyHint,
} from './design/primitives.js';
import {
  GLYPHS,
  resolveBreakpoint,
  resolveDesignTokens,
  truncateByWidth,
} from './design/tokens.js';
import {
  computeStageDimensions,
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
  renderWorldMapLines,
  type CameraViewport,
  type RemoteAvatar,
  type WorldCounts,
} from './world-map.js';

export type WorldViewMode = 'map' | 'list';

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
  label: string;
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

export function resolveResponsiveDefaultMode(columns: number, rows: number): WorldViewMode {
  return columns >= 120 && rows >= 30 ? 'map' : 'list';
}

function getScreenBadge(screen: ActiveWorldScreen, viewMode: WorldViewMode): string {
  if (screen.kind === 'world') {
    return viewMode === 'map' ? '2.5D MAP' : '목록 탐색';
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
  onlineAvatars = [],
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

  // Persistent Workbench UI state
  const [railVisible, setRailVisible] = useState(true);
  const [railFocused, setRailFocused] = useState(false);
  const [railCursor, setRailCursor] = useState(0);
  const [inspectorVisible, setInspectorVisible] = useState(true);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpVisible, setHelpVisible] = useState(false);
  const [themeOverride, setThemeOverride] = useState<ServiceTheme | null>(null);
  const [statusNotice, setStatusNotice] = useState<{
    tone: 'success' | 'warning' | 'error' | 'info';
    message: string;
  } | null>(null);

  const activeTheme: ServiceTheme = useMemo(() => {
    if (themeOverride) return themeOverride;
    if (viewer && !viewer.isGuest && viewer.memberId) {
      try {
        return profileService.getPersonalSpace(viewer.memberId).colorTheme;
      } catch {
        // Fallback to prop theme
      }
    }
    return theme;
  }, [profileService, theme, themeOverride, viewer, screen]);

  const tokens = useMemo(() => resolveDesignTokens(activeTheme), [activeTheme]);
  const legacyPalette = useMemo(() => getThemePalette(activeTheme), [activeTheme]);

  // Global Ctrl+C and Ctrl+K command palette shortcut
  useInput(
    (input, key) => {
      if (key.ctrl && input === 'c') {
        onExit?.();
        return;
      }
      if (viewer && columns >= 80 && rows >= 24 && key.ctrl && input === 'k') {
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

  // Live focus timer in Top HUD (updates once per second only when actively focusing)
  const activeFocusSummary = useMemo(() => {
    if (!focusService || !viewer || viewer.isGuest || !viewer.memberId) return null;
    void focusTick;
    try {
      const st = focusService.getFocusStatus(viewer.memberId);
      return st.activeSession ? st : null;
    } catch {
      return null;
    }
  }, [focusService, viewer, focusTick, screen]);

  useEffect(() => {
    if (!activeFocusSummary) return;
    const timer = setInterval(() => setFocusTick(t => t + 1), 1000);
    timer.unref?.();
    return () => clearInterval(timer);
  }, [Boolean(activeFocusSummary)]);

  const focusTimerText = activeFocusSummary
    ? `${formatDurationHms(activeFocusSummary.todayTotalSeconds)} 집중중`
    : null;

  const liveOverview = useMemo(() => {
    if (!presenceService) return null;
    void presenceTick;
    return presenceService.getLobbyOverview();
  }, [presenceService, presenceTick]);

  const effectiveOnlineAvatars: readonly RemoteAvatar[] = useMemo(() => {
    if (onlineAvatars.length > 0 || !liveOverview) return onlineAvatars;
    return liveOverview.activeAvatars
      .filter(a => a.memberId !== null && a.nickname !== null && a.memberId !== viewer?.memberId)
      .map(a => ({
        sessionId: a.sessionId,
        memberId: a.memberId,
        nickname: a.nickname!,
        x: a.worldX,
        y: a.worldY,
        spaceId: a.spaceId,
        away: a.status === 'away',
      }));
  }, [onlineAvatars, liveOverview, viewer?.memberId]);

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
  const prevTerminalBucketRef = useRef<'wide' | 'compact'>(
    columns >= 120 && rows >= 30 ? 'wide' : 'compact',
  );
  const [listCursor, setListCursor] = useState(0);

  // Auto-fallback to list mode when terminal shrinks below 120x30, and restore map when grown back
  useEffect(() => {
    if (columns < 80 || rows < 24) return;
    const bucket: 'wide' | 'compact' = columns >= 120 && rows >= 30 ? 'wide' : 'compact';
    if (bucket !== prevTerminalBucketRef.current) {
      prevTerminalBucketRef.current = bucket;
      setViewMode(bucket === 'wide' ? 'map' : 'list');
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

  const stageDims = computeStageDimensions(columns, rows, {
    railVisible,
    inspectorVisible: inspectorVisible && screen.kind === 'world',
    hasNotice: Boolean(statusNotice?.message),
  });

  const [playerPos, setPlayerPos] = useState<{ x: number; y: number }>(() => worldMap.defaultSpawn);
  const viewportWidth = Math.max(20, stageDims.stageWidth - 4);
  const viewportHeight = Math.max(10, stageDims.stageHeight - 4);
  const [camera, setCamera] = useState<CameraViewport>(() =>
    computeCameraViewport(worldMap, worldMap.defaultSpawn, viewportWidth, viewportHeight),
  );

  useEffect(() => {
    setCamera(prev =>
      computeCameraViewport(worldMap, playerPos, viewportWidth, viewportHeight, prev),
    );
  }, [worldMap, playerPos, viewportWidth, viewportHeight]);

  const adjacent = useMemo(
    () => getAdjacentSpace(worldMap, playerPos.x, playerPos.y),
    [worldMap, playerPos],
  );

  const listItems: ListEntryItem[] = useMemo(() => {
    const items: ListEntryItem[] = PUBLIC_SPACES.map(pub => ({
      id: pub.id,
      label: `[공용] ${pub.title} (${pub.shortLabel})`,
      description: pub.description,
      badge: pub.subtitle,
      target: { kind: 'space', spaceId: pub.id },
    }));

    if (recruitmentService) {
      items.push({
        id: 'space:recruitment',
        label: '[공용] 프로젝트·해커톤 모집',
        description: '팀원 모집 · 마감 필터 · 북마크',
        badge: '모집',
        target: { kind: 'space', spaceId: 'space:recruitment' },
      });
    }

    if (myPersonalSpace) {
      items.push({
        id: `my:${myPersonalSpace.spaceId}`,
        label: `[내 터미널] @${myPersonalSpace.nickname}`,
        description:
          myPersonalSpace.currentStatus ||
          myPersonalSpace.introduction ||
          '내 프로필 및 방명록 관리',
        badge: myPersonalSpace.colorTheme,
        target: { kind: 'space', spaceId: myPersonalSpace.spaceId },
      });
    }

    for (const ps of personalSpaces) {
      if (viewer?.memberId && ps.memberId === viewer.memberId) continue;
      items.push({
        id: ps.spaceId,
        label: `[개인] @${ps.nickname}`,
        description: ps.currentStatus || ps.introduction || '개인 터미널 공간',
        badge: ps.colorTheme,
        target: { kind: 'space', spaceId: ps.spaceId },
      });
    }

    items.push({
      id: 'archived-guestbook',
      label: '[보관] 탈퇴한 사용자의 공간',
      description: '탈퇴 회원의 공간에 남겨진 방명록 보관 목록 (읽기 전용)',
      badge: '보관',
      target: { kind: 'archived-guestbook' },
    });

    return items;
  }, [personalSpaces, myPersonalSpace, viewer, recruitmentService]);

  useEffect(() => {
    setListCursor(c => Math.max(0, Math.min(c, Math.max(0, listItems.length - 1))));
  }, [listItems.length]);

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

  // Persistent Left Navigation Rail items
  const railEntries: Array<RailNavItem & { onActivate: () => void }> = useMemo(() => {
    const entries: Array<RailNavItem & { onActivate: () => void }> = [
      {
        id: 'world',
        shortcut: 'M',
        label: viewMode === 'map' ? '2.5D 월드맵' : '목록 탐색',
        active: screen.kind === 'world',
        onActivate: () => {
          if (screen.kind === 'world') {
            setViewMode(prev => (prev === 'map' ? 'list' : 'map'));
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
      .filter(e => !e.disabled)
      .map(e => ({
        id: `nav:${e.id}`,
        label: e.label,
        description: e.id === 'world' ? '월드로 돌아가거나 2.5D 맵/목록 전환' : `${e.label} 화면으로 즉시 이동`,
        shortcut: e.shortcut,
        category: '공간',
        onSelect: e.onActivate,
      }));

    cmds.push(
      {
        id: 'action:toggle-mode',
        label: viewMode === 'map' ? '목록 탐색 모드로 전환' : '2.5D 월드맵 모드로 전환',
        description: '월드 화면 표시 방식 변경',
        shortcut: 'm',
        category: '보기',
        onSelect: () => {
          setScreen({ kind: 'world' });
          setViewMode(prev => (prev === 'map' ? 'list' : 'map'));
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
        description: '차콜 바탕 + 구리/테라코타 포인트',
        category: '테마',
        onSelect: () => setThemeOverride('dark'),
      },
      {
        id: 'theme:light',
        label: '테마: 라이트 (Archival Paper & Sienna)',
        description: '웜 페이퍼 바탕 + 번트 시에나 잉크',
        category: '테마',
        onSelect: () => setThemeOverride('light'),
      },
      {
        id: 'theme:green',
        label: '테마: 그린 (P1 Phosphor CRT)',
        description: '정제된 클래식 그린 포스포 CRT',
        category: '테마',
        onSelect: () => setThemeOverride('green'),
      },
      {
        id: 'theme:amber',
        label: '테마: 앰버 (P3 Amber CRT)',
        description: '정제된 클래식 앰버 포스포 CRT',
        category: '테마',
        onSelect: () => setThemeOverride('amber'),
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

  // Help modal input handler
  useInput(
    (input, key) => {
      if (key.escape || input === '?') {
        setHelpVisible(false);
      }
    },
    { isActive: !isTooSmall && viewer !== null && helpVisible && !paletteOpen },
  );

  // World-level keyboard navigation (active only on world screen when no modal is open)
  useInput(
    (input, key) => {
      if (isTooSmall || !viewer || screen.kind !== 'world' || paletteOpen || helpVisible) return;

      if (key.tab) {
        if (resolveBreakpoint(columns) === 'narrow') {
          setRailVisible(prev => !prev);
          setRailFocused(prev => !prev);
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
        setViewMode(prev => (prev === 'map' ? 'list' : 'map'));
        return;
      }

      // Direct jump keys (Posting pattern: 1-7, p, a, g)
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
        entry?.onActivate();
        return;
      }

      if (input === 'p' || input === 'P') {
        railEntries.find(e => e.id === 'personal')?.onActivate();
        return;
      }

      if (input === 'a' || input === 'A') {
        railEntries.find(e => e.id === 'account')?.onActivate();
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

      // If Left Rail is focused, navigate the rail
      if (railFocused) {
        if (key.escape) {
          setRailFocused(false);
          return;
        }
        if (key.upArrow || input === 'k') {
          setRailCursor(c => Math.max(0, c - 1));
          return;
        }
        if (key.downArrow || input === 'j') {
          setRailCursor(c => Math.min(Math.max(0, railEntries.length - 1), c + 1));
          return;
        }
        if (key.return) {
          railEntries[railCursor]?.onActivate();
          return;
        }
        return;
      }

      // Main Stage navigation (2.5D map or space list)
      if (viewMode === 'map') {
        let dx = 0;
        let dy = 0;
        if (key.upArrow || input === 'k') dy = -1;
        else if (key.downArrow || input === 'j') dy = 1;
        else if (key.leftArrow || input === 'h') dx = -1;
        else if (key.rightArrow || input === 'l') dx = 1;

        if (dx !== 0 || dy !== 0) {
          const moved = moveAvatar(worldMap, playerPos, dx, dy);
          if (moved.moved) {
            const nextPos = { x: moved.x, y: moved.y };
            setPlayerPos(nextPos);
            setCamera(prev =>
              computeCameraViewport(worldMap, nextPos, viewportWidth, viewportHeight, prev),
            );
            if (presenceService && effectiveSessionId) {
              try {
                presenceService.moveAvatar(effectiveSessionId, moved.x, moved.y);
              } catch {
                // Ignore stale session during local transitions
              }
            }
            onMoveAvatar?.(moved.x, moved.y);
          }
          return;
        }

        if (key.return && adjacent) {
          enterTarget({ kind: 'space', spaceId: adjacent.space.id });
          return;
        }
      } else {
        if (key.upArrow || input === 'k') {
          setListCursor(c => Math.max(0, c - 1));
          return;
        }
        if (key.downArrow || input === 'j') {
          setListCursor(c => Math.min(Math.max(0, listItems.length - 1), c + 1));
          return;
        }
        if (key.return) {
          const item = listItems[listCursor];
          if (item) enterTarget(item.target);
          return;
        }
      }
    },
    { isActive: !isTooSmall && viewer !== null && screen.kind === 'world' && !paletteOpen && !helpVisible },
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
        backgroundColor={tokens.bg.base}
        padding={1}
        justifyContent="center"
      >
        <Panel tokens={tokens} title="화면 크기 안내" focused>
          <StatusBadge
            tokens={tokens}
            tone="error"
            label="터미널 창을 80×24 이상으로 확대해 주세요"
          />
          <Text color={tokens.fg.primary}>
            현재 크기: {columns}×{rows} (권장 120×30 {GLYPHS.dot} 최소 80×24)
          </Text>
          <Text color={tokens.fg.muted}>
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
        theme={legacyPalette}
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
            onBack={handleBackToWorld}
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
            onBack={handleBackToWorld}
            onOpenRecruitment={
              recruitmentService
                ? () => enterTarget({ kind: 'space', spaceId: 'space:recruitment' })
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
            active={!paletteOpen && !helpVisible}
            onBack={handleBackToWorld}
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
            active={!paletteOpen && !helpVisible}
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
            active={!paletteOpen && !helpVisible}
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
          <Text color={tokens.fg.primary}>
            {pub?.description ?? '해당 공간 어댑터가 연결되면 상세 화면이 표시됩니다.'}
          </Text>
          <Box marginTop={1}>
            <Text color={tokens.fg.muted}>Esc를 누르면 월드로 복귀합니다.</Text>
          </Box>
        </Panel>
      );
    }

    // World Stage: 2.5D Map OR Space List
    if (viewMode === 'map') {
      const mapLines = renderWorldMapLines(worldMap, {
        playerX: playerPos.x,
        playerY: playerPos.y,
        playerNickname: viewer.nickname,
        remoteAvatars: effectiveOnlineAvatars,
        camera,
        counts: worldCounts,
      });

      return (
        <Panel
          tokens={tokens}
          title="2.5D WORLD MAP"
          shortcut="M"
          subtitle={
            adjacent
              ? `인접: [${adjacent.space.label}] ${adjacent.space.title} · Enter 입장`
              : `좌표 (${playerPos.x}, ${playerPos.y})`
          }
          focused={!railFocused}
          flexGrow={1}
          paddingX={1}
        >
          {mapLines.map((line, idx) => (
            <Text key={idx} color={tokens.fg.primary} wrap="truncate-end">
              {line}
            </Text>
          ))}
        </Panel>
      );
    }

    const visibleRows = Math.max(4, stageDims.stageHeight - 4);
    const startIdx = Math.max(
      0,
      Math.min(listCursor - Math.floor(visibleRows / 2), Math.max(0, listItems.length - visibleRows)),
    );
    const visibleItems = listItems.slice(startIdx, startIdx + visibleRows);

    return (
      <Panel
        tokens={tokens}
        title="목록 탐색"
        shortcut="M"
        subtitle="공용 공간 · 개인 터미널"
        rightMeta={`${listCursor + 1}/${listItems.length}`}
        focused={!railFocused}
        flexGrow={1}
        paddingX={1}
      >
        {visibleItems.map((item, idx) => {
          const actualIdx = startIdx + idx;
          return (
            <ListRow
              key={item.id}
              tokens={tokens}
              selected={actualIdx === listCursor}
              primary={item.label}
              secondary={item.description}
              right={item.badge}
              width={stageDims.stageWidth - 4}
            />
          );
        })}
      </Panel>
    );
  };

  // Context Inspector (Right panel on wide terminals when on World view)
  const renderInspector = (): ReactNode => {
    if (screen.kind !== 'world') return null;

    const selectedEntry = viewMode === 'list' ? listItems[listCursor] : null;
    const onlineMembers = liveOverview?.onlineMembers ?? [];
    const awayMembers = liveOverview?.awayMembers ?? [];

    return (
      <Box flexDirection="column" flexGrow={1}>
        {viewMode === 'map' ? (
          adjacent ? (
            <Box flexDirection="column">
              <Text bold color={tokens.accent.primary}>
                [{adjacent.space.label}] {adjacent.space.title}
              </Text>
              <Text color={tokens.fg.secondary} wrap="wrap">
                {adjacent.space.description}
              </Text>
              <Box marginTop={1}>
                <StatusBadge tokens={tokens} tone="success" label="Enter로 즉시 입장" />
              </Box>
            </Box>
          ) : (
            <Box flexDirection="column">
              <Text color={tokens.fg.secondary}>건물 문([문]) 근처로 이동하세요</Text>
              <Text color={tokens.fg.muted}>또는 1-7 숫자키로 즉시 이동</Text>
            </Box>
          )
        ) : selectedEntry ? (
          <Box flexDirection="column">
            <Text bold color={tokens.accent.primary} wrap="truncate-end">
              {selectedEntry.label}
            </Text>
            <Text color={tokens.fg.secondary} wrap="wrap">
              {selectedEntry.description}
            </Text>
            <Box marginTop={1}>
              <StatusBadge tokens={tokens} tone="accent" label="Enter로 열기" />
            </Box>
          </Box>
        ) : null}

        <Box marginTop={1}>
          <Divider tokens={tokens} label="접속자" width={26} />
        </Box>
        {onlineMembers.length === 0 && awayMembers.length === 0 ? (
          <Text color={tokens.fg.muted}>
            {GLYPHS.online} @{viewer.nickname} (현재 세션)
          </Text>
        ) : (
          <>
            {onlineMembers.slice(0, 6).map(m => (
              <Text key={m.memberId} color={tokens.status.success} wrap="truncate-end">
                {GLYPHS.online} @{truncateByWidth(m.nickname, 20)}
              </Text>
            ))}
            {awayMembers.slice(0, 3).map(m => (
              <Text key={m.memberId} color={tokens.status.warning} wrap="truncate-end">
                {GLYPHS.away} @{truncateByWidth(m.nickname, 20)} (자리비움)
              </Text>
            ))}
          </>
        )}

        <Box marginTop={1}>
          <Divider tokens={tokens} label="단축키" width={26} />
        </Box>
        <Text color={tokens.fg.muted}>1-7 공간 즉시 점프</Text>
        <Text color={tokens.fg.muted}>Ctrl+K 커맨드 팔레트</Text>
        <Text color={tokens.fg.muted}>Tab 레일 포커스 전환</Text>
        <Text color={tokens.fg.muted}>[ 레일 · i 인스펙터</Text>
      </Box>
    );
  };

  // Overlay modal: Command Palette or Help
  const overlayNode = paletteOpen ? (
    <CommandPalette
      tokens={tokens}
      commands={paletteCommands}
      width={columns}
      height={rows}
      onClose={() => setPaletteOpen(false)}
    />
  ) : helpVisible ? (
    <Box
      flexDirection="column"
      alignItems="center"
      justifyContent="center"
      width={columns}
      height={rows}
      backgroundColor={tokens.bg.base}
    >
      <Panel
        tokens={tokens}
        title="TERMINAL WORLD 조작 도움말"
        shortcut="?"
        focused
        width={Math.min(68, columns - 4)}
        paddingX={2}
        paddingY={1}
      >
        <Text bold color={tokens.accent.primary}>
          워크벤치 전역 조작
        </Text>
        <Text color={tokens.fg.primary}>• 1~7 : 로비·카페·집중실·RoofTop·Living·OSS·모집 즉시 점프</Text>
        <Text color={tokens.fg.primary}>• Ctrl+K : 커맨드 팔레트 열기 (어느 화면에서나 빠른 이동)</Text>
        <Text color={tokens.fg.primary}>• Tab / [ : 좌측 공간 레일 포커스 전환 또는 접기/펼치기</Text>
        <Text color={tokens.fg.primary}>• i : 우측 컨텍스트 인스펙터 표시 전환 (와이드 화면)</Text>
        <Text color={tokens.fg.primary}>• m : 2.5D 월드맵 ↔ 목록 탐색 전환 (80×24는 목록 기본)</Text>
        <Box marginTop={1}>
          <Text bold color={tokens.accent.primary}>
            월드 & 계정
          </Text>
        </Box>
        <Text color={tokens.fg.primary}>• 방향키 / hjkl : 아바타 1타일 이동 또는 목록 선택</Text>
        <Text color={tokens.fg.primary}>• Enter : 인접 공간 / 선택 공간 입장 (Esc 월드로 복귀)</Text>
        <Text color={tokens.fg.primary}>• p : 내 개인공간 · a : 계정/보안 · g : 관리자 · Ctrl+C : 종료</Text>
        <Box marginTop={1}>
          <Text color={tokens.fg.muted}>Esc 또는 ? 를 누르면 도움말이 닫힙니다.</Text>
        </Box>
      </Panel>
    </Box>
  ) : null;

  const worldHints: KeyHint[] =
    screen.kind === 'world'
      ? [
          { key: '1-7', label: '공간점프' },
          { key: 'Tab', label: '레일' },
          { key: 'm', label: viewMode === 'map' ? '목록' : '2.5D맵' },
          { key: 'Enter', label: '입장' },
          { key: 'Ctrl+K', label: '팔레트' },
          { key: '?', label: '도움말' },
        ]
      : [
          { key: 'Esc', label: '월드복귀' },
          { key: 'Ctrl+K', label: '빠른이동' },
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
        focusTimerText,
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
      footerRight={
        screen.kind === 'world' && viewMode === 'map'
          ? `(${playerPos.x},${playerPos.y})`
          : undefined
      }
      overlay={overlayNode}
    >
      {renderMainStage()}
    </WorkbenchShell>
  );
}
