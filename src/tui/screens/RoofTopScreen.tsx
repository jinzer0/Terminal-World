import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, Text, useInput } from 'ink';
import type { ChatMessageRecord, ChatService } from '../../core/chat-service.js';
import { generateId } from '../../core/crypto.js';
import { toServiceError } from '../../core/errors.js';
import type { RealtimeHub } from '../../core/realtime-hub.js';
import { TextInput } from '../components/TextInput.js';
import {
  formatKstDate,
  formatKstDateHeader,
  formatKstHm,
  wrapLinesByWidth,
} from '../design/format.js';
import { ClickableBox } from '../design/pointer.js';
import {
  ActionButton,
  Divider,
  EmptyState,
  NoticeBanner,
  Panel,
} from '../design/primitives.js';
import {
  GLYPHS,
  resolveDesignTokens,
  truncateByWidth,
  type SemanticTokens,
  type TuiThemeId,
} from '../design/tokens.js';

export interface RoofTopActor {
  memberId: string | null;
  nickname: string | null;
  role: 'member' | 'admin' | 'guest';
}

export interface RoofTopParticipant {
  memberId: string;
  nickname: string;
  away?: boolean;
}

export interface RoofTopScreenProps {
  chatService: ChatService;
  hub?: RealtimeHub;
  actor: RoofTopActor;
  participants?: readonly RoofTopParticipant[];
  theme?: TuiThemeId;
  width?: number;
  height?: number;
  active?: boolean;
  onBack?: () => void;
  onReportMessage?: (messageId: string, authorNickname: string) => void;
}

type RoofTopNotice = {
  tone: 'success' | 'warning' | 'error' | 'info';
  message: string;
} | null;

type ChatVisualRow =
  | { kind: 'date'; key: string; label: string }
  | {
      kind: 'header';
      key: string;
      msgIndex: number;
      msgId: string;
      authorNickname: string;
      authorKey: string;
      isSelf: boolean;
      timestamp: string;
    }
  | {
      kind: 'body';
      key: string;
      msgIndex: number;
      msgId: string;
      isSelf: boolean;
      text: string;
    };

const MAX_CHAT_CHARS = 500;
const SIDEBAR_WIDTH = 22;

function resolveAuthorDotColor(
  tokens: SemanticTokens,
  authorKey: string,
  isSelf: boolean,
): string | undefined {
  if (tokens.noColor) return undefined;
  if (isSelf) return tokens.accent.primary;
  const palette = [
    tokens.accent.secondary,
    tokens.status.success,
    tokens.status.info,
    tokens.status.warning,
    tokens.accent.primary,
  ].filter((color): color is string => Boolean(color));
  if (palette.length === 0) return tokens.ink.ink3;
  let hash = 0;
  for (let i = 0; i < authorKey.length; i++) {
    hash = (hash * 31 + authorKey.charCodeAt(i)) >>> 0;
  }
  return palette[hash % palette.length];
}

function buildChatRows(
  messages: readonly ChatMessageRecord[],
  actorMemberId: string | null,
  bodyWidth: number,
): ChatVisualRow[] {
  const rows: ChatVisualRow[] = [];
  let prevDate = '';
  let prevAuthorKey = '';
  let prevSentMs = 0;

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i]!;
    const dateKey = formatKstDate(msg.sentAt);
    const sentMs = new Date(msg.sentAt).getTime();
    const authorKey = msg.authorMemberId || msg.authorNickname;
    const isSelf = Boolean(actorMemberId && msg.authorMemberId === actorMemberId);

    if (dateKey !== prevDate) {
      rows.push({
        kind: 'date',
        key: `date:${dateKey}:${i}`,
        label: formatKstDateHeader(msg.sentAt),
      });
      prevDate = dateKey;
      prevAuthorKey = '';
    }

    const withinGroupWindow =
      prevAuthorKey === authorKey &&
      !Number.isNaN(sentMs) &&
      !Number.isNaN(prevSentMs) &&
      sentMs - prevSentMs <= 5 * 60_000;

    if (!withinGroupWindow) {
      rows.push({
        kind: 'header',
        key: `hdr:${msg.id}`,
        msgIndex: i,
        msgId: msg.id,
        authorNickname: msg.authorNickname,
        authorKey,
        isSelf,
        timestamp: formatKstHm(msg.sentAt),
      });
    }

    const wrapped = wrapLinesByWidth(msg.body, Math.max(12, bodyWidth));
    for (let li = 0; li < wrapped.length; li++) {
      rows.push({
        kind: 'body',
        key: `body:${msg.id}:${li}`,
        msgIndex: i,
        msgId: msg.id,
        isSelf,
        text: wrapped[li] ?? '',
      });
    }

    prevAuthorKey = authorKey;
    prevSentMs = sentMs;
  }

  return rows;
}

export function RoofTopScreen({
  chatService,
  hub,
  actor,
  participants,
  theme = 'dark',
  width = 90,
  height = 26,
  active = true,
  onBack,
  onReportMessage,
}: RoofTopScreenProps) {
  const tokens = useMemo(() => resolveDesignTokens(theme), [theme]);
  const initialMessages = useMemo(() => chatService.listRecentMessages(), [chatService]);
  const [messages, setMessages] = useState<ChatMessageRecord[]>(initialMessages);
  const [selectedIndex, setSelectedIndex] = useState<number>(() =>
    Math.max(0, initialMessages.length - 1),
  );
  const [autoFollow, setAutoFollow] = useState(true);
  const [unreadCount, setUnreadCount] = useState(0);
  const [composing, setComposing] = useState(false);
  const [draft, setDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [notice, setNotice] = useState<RoofTopNotice>(null);
  const pendingKeyRef = useRef<string | null>(null);
  const loadedServiceRef = useRef(chatService);
  const autoFollowRef = useRef(autoFollow);
  autoFollowRef.current = autoFollow;

  const isGuest = actor.role === 'guest' || !actor.memberId;
  const isAdmin = actor.role === 'admin' && Boolean(actor.memberId);

  const reloadMessages = useCallback(
    (jumpToLatest = false) => {
      const next = chatService.listRecentMessages();
      setMessages(next);
      setSelectedIndex(prev =>
        jumpToLatest
          ? Math.max(0, next.length - 1)
          : Math.max(0, Math.min(prev, Math.max(0, next.length - 1))),
      );
      if (jumpToLatest) {
        setAutoFollow(true);
        setUnreadCount(0);
      }
    },
    [chatService],
  );

  useEffect(() => {
    if (loadedServiceRef.current !== chatService) {
      loadedServiceRef.current = chatService;
      reloadMessages(true);
    }
  }, [chatService, reloadMessages]);

  useEffect(() => {
    if (!hub) return;
    const unsubMsg = hub.subscribe('chat.message', event => {
      const p = event.payload;
      setMessages(prev => {
        if (prev.some(m => m.id === p.id)) return prev;
        const combined: ChatMessageRecord[] = [
          ...prev,
          {
            id: p.id,
            roomId: p.roomId,
            authorMemberId: p.authorMemberId,
            authorNickname: p.authorNickname,
            body: p.body,
            sentAt: p.sentAt,
            expiresAt: p.expiresAt,
            deletedAt: null,
          },
        ];
        const dropped = Math.max(0, combined.length - 100);
        const next = dropped > 0 ? combined.slice(dropped) : combined;
        if (autoFollowRef.current) {
          setSelectedIndex(Math.max(0, next.length - 1));
          setUnreadCount(0);
        } else {
          if (dropped > 0) {
            setSelectedIndex(idx => Math.max(0, idx - dropped));
          }
          setUnreadCount(c => c + 1);
        }
        return next;
      });
    });

    const unsubDel = hub.subscribe('chat.deleted', event => {
      const deletedId = event.payload.id;
      setMessages(prev => {
        const next = prev.filter(m => m.id !== deletedId);
        setSelectedIndex(idx => Math.max(0, Math.min(idx, Math.max(0, next.length - 1))));
        return next;
      });
    });

    return () => {
      unsubMsg();
      unsubDel();
    };
  }, [hub]);

  const jumpToBottom = useCallback(() => {
    setSelectedIndex(Math.max(0, messages.length - 1));
    setAutoFollow(true);
    setUnreadCount(0);
  }, [messages.length]);

  const submitMessage = useCallback(() => {
    if (isGuest || !actor.memberId) {
      setNotice({ tone: 'warning', message: '게스트는 RoofTop 채팅을 보낼 수 없어요.' });
      return;
    }
    if (!draft.trim()) {
      return;
    }
    const idempotencyKey = pendingKeyRef.current ?? generateId();
    pendingKeyRef.current = idempotencyKey;
    try {
      const sent = chatService.sendMessage({
        memberId: actor.memberId,
        body: draft,
        idempotencyKey,
      });
      pendingKeyRef.current = null;
      setDraft('');
      // Stay in composing mode for fluid continuous chatting!
      setNotice(
        sent.deduplicated
          ? { tone: 'info', message: '중복 전송이 방지되었어요.' }
          : null,
      );
      reloadMessages(true);
    } catch (error) {
      const err = toServiceError(error);
      setNotice({ tone: 'error', message: err.message });
    }
  }, [actor.memberId, chatService, draft, isGuest, reloadMessages]);

  useInput(
    (input, key) => {
      if (confirmDeleteId) {
        if (key.return || input === 'y' || input === 'Y') {
          if (actor.memberId && isAdmin) {
            try {
              chatService.deleteMessage(actor.memberId, confirmDeleteId, '관리자 화면 삭제');
              setNotice({ tone: 'success', message: '메시지를 삭제했어요.' });
            } catch (error) {
              setNotice({ tone: 'error', message: toServiceError(error).message });
            }
          }
          setConfirmDeleteId(null);
          return;
        }
        if (key.escape || input === 'n' || input === 'N') {
          setConfirmDeleteId(null);
          setNotice({ tone: 'info', message: '삭제를 취소했어요.' });
        }
        return;
      }

      if (composing) {
        if (key.tab) {
          setComposing(false);
          return;
        }
        return;
      }

      if (key.escape) {
        onBack?.();
        return;
      }
      if (key.upArrow || input === 'k') {
        setSelectedIndex(prev => {
          const next = Math.max(0, prev - 1);
          if (next < messages.length - 1) setAutoFollow(false);
          return next;
        });
        return;
      }
      if (key.downArrow || input === 'j') {
        setSelectedIndex(prev => {
          const next = Math.min(Math.max(0, messages.length - 1), prev + 1);
          if (next >= messages.length - 1) {
            setAutoFollow(true);
            setUnreadCount(0);
          }
          return next;
        });
        return;
      }
      if (key.pageUp) {
        setSelectedIndex(prev => {
          const next = Math.max(0, prev - 10);
          if (next < messages.length - 1) setAutoFollow(false);
          return next;
        });
        return;
      }
      if (key.pageDown) {
        setSelectedIndex(prev => {
          const next = Math.min(Math.max(0, messages.length - 1), prev + 10);
          if (next >= messages.length - 1) {
            setAutoFollow(true);
            setUnreadCount(0);
          }
          return next;
        });
        return;
      }
      if (key.end || input === 'G') {
        jumpToBottom();
        return;
      }
      if (input === 'c' || input === 'i' || key.return || key.tab) {
        if (isGuest) {
          setNotice({
            tone: 'warning',
            message: '게스트는 읽기 전용이에요. 로그인 후 채팅할 수 있어요.',
          });
          return;
        }
        setComposing(true);
        setNotice(null);
        return;
      }
      if (input === 'd' && isAdmin) {
        const target = messages[selectedIndex];
        if (target) {
          setConfirmDeleteId(target.id);
        }
        return;
      }
      if (input === 'r' && !isGuest && onReportMessage) {
        const target = messages[selectedIndex];
        if (target) {
          onReportMessage(target.id, target.authorNickname);
        }
      }
    },
    { isActive: active },
  );

  const showSidebar = Boolean(participants && width >= 96);
  const feedPanelWidth = showSidebar ? Math.max(40, width - SIDEBAR_WIDTH) : width;
  const rowWidth = Math.max(24, feedPanelWidth - 2);
  const bodyWrapWidth = Math.max(16, rowWidth - 6);

  const visualRows = useMemo(
    () => buildChatRows(messages, actor.memberId, bodyWrapWidth),
    [messages, actor.memberId, bodyWrapWidth],
  );

  const hasNotice = Boolean(notice);
  const showUnreadPill = unreadCount > 0 && !autoFollow;
  const composerRows = 1;
  const actionBarRows = 1;
  const feedHeight = Math.max(
    4,
    height - 1 - composerRows - actionBarRows - (showUnreadPill ? 1 : 0) - (hasNotice ? 1 : 0),
  );

  // Determine visible visual rows anchored to selectedIndex (or bottom when autoFollowing)
  const visibleRows = useMemo(() => {
    if (visualRows.length <= feedHeight) return visualRows;
    if (autoFollow) {
      return visualRows.slice(visualRows.length - feedHeight);
    }
    // Keep selected message's rows inside the viewport
    let anchorRow = visualRows.length - 1;
    for (let i = visualRows.length - 1; i >= 0; i--) {
      const r = visualRows[i]!;
      if (r.kind !== 'date' && r.msgIndex === selectedIndex) {
        anchorRow = i;
        break;
      }
    }
    const half = Math.floor(feedHeight / 2);
    const maxStart = Math.max(0, visualRows.length - feedHeight);
    const start = Math.max(0, Math.min(anchorRow - half, maxStart));
    return visualRows.slice(start, start + feedHeight);
  }, [visualRows, feedHeight, autoFollow, selectedIndex]);

  const actorLabel = actor.nickname ? `@${actor.nickname}` : '게스트(읽기 전용)';
  const rightMeta =
    messages.length > 0
      ? `${actorLabel} · ${selectedIndex + 1}/${messages.length}${autoFollow ? ' · LIVE' : ''}`
      : `${actorLabel} · 0건`;

  const selectedMsg = messages[selectedIndex] ?? null;

  return (
    <Box flexDirection="column" width={width} height={height} overflow="hidden">
      <Box flexDirection="row" flexGrow={1} overflow="hidden">
        <Panel
          tokens={tokens}
          title="RoofTop · 실시간 채팅"
          subtitle={feedPanelWidth >= 72 ? '최근 100건 · 14일 보관' : undefined}
          rightMeta={rightMeta}
          focused={!composing}
          width={showSidebar ? feedPanelWidth : undefined}
          flexGrow={showSidebar ? 0 : 1}
        >
          {/* Bottom-anchored multi-line chat timeline */}
          <ClickableBox
            flexDirection="column"
            height={feedHeight}
            justifyContent={messages.length === 0 ? 'flex-start' : 'flex-end'}
            overflow="hidden"
            onWheel={dir => {
              setSelectedIndex(prev => {
                const next = Math.max(0, Math.min(Math.max(0, messages.length - 1), prev + dir));
                if (next < messages.length - 1) setAutoFollow(false);
                else {
                  setAutoFollow(true);
                  setUnreadCount(0);
                }
                return next;
              });
            }}
          >
            {messages.length === 0 ? (
              <EmptyState
                tokens={tokens}
                title="아직 RoofTop 메시지가 없어요."
                hint={
                  isGuest
                    ? '로그인 후 채팅에 참여할 수 있습니다.'
                    : 'Enter 또는 c 키를 눌러 첫 인사를 남겨보세요.'
                }
              />
            ) : (
              visibleRows.map(row => {
                if (row.kind === 'date') {
                  const sideLen = Math.max(3, Math.floor((rowWidth - row.label.length - 4) / 2));
                  return (
                    <Box key={row.key} justifyContent="center" overflow="hidden">
                      <Text color={tokens.ink.ink4} wrap="truncate-end">
                        {'─'.repeat(sideLen)} {row.label} {'─'.repeat(sideLen)}
                      </Text>
                    </Box>
                  );
                }

                const isSelected = !composing && row.msgIndex === selectedIndex;
                const rowBg = tokens.noColor
                  ? undefined
                  : isSelected
                    ? tokens.surface.active
                    : row.isSelf
                      ? tokens.surface.card
                      : undefined;
                const leadBar = isSelected
                  ? `${GLYPHS.accentBar} `
                  : row.isSelf
                    ? `${GLYPHS.accentBar} `
                    : '  ';
                const leadColor = isSelected
                  ? tokens.accent.primary
                  : row.isSelf
                    ? tokens.accent.secondary
                    : tokens.ink.ink5;

                if (row.kind === 'header') {
                  const dotColor = resolveAuthorDotColor(tokens, row.authorKey, row.isSelf);
                  const authorHandle = truncateByWidth(`@${row.authorNickname}`, 22);
                  return (
                    <ClickableBox
                      key={row.key}
                      flexDirection="row"
                      justifyContent="space-between"
                      width={rowWidth}
                      backgroundColor={rowBg}
                      overflow="hidden"
                      onClick={() => {
                        setComposing(false);
                        setSelectedIndex(row.msgIndex);
                        if (row.msgIndex < messages.length - 1) setAutoFollow(false);
                      }}
                    >
                      <Box flexDirection="row" overflow="hidden">
                        <Text color={leadColor} bold={isSelected}>
                          {leadBar}
                        </Text>
                        <Text color={dotColor}>{GLYPHS.online} </Text>
                        <Text
                          bold
                          inverse={isSelected && tokens.noColor}
                          color={
                            isSelected || row.isSelf ? tokens.accent.primary : tokens.ink.ink1
                          }
                        >
                          {authorHandle}
                        </Text>
                        {row.isSelf ? (
                          <Text color={tokens.ink.ink4}> (나)</Text>
                        ) : null}
                      </Box>
                      <Box flexShrink={0}>
                        <Text color={tokens.ink.ink4}>{row.timestamp} </Text>
                      </Box>
                    </ClickableBox>
                  );
                }

                return (
                  <ClickableBox
                    key={row.key}
                    flexDirection="row"
                    width={rowWidth}
                    backgroundColor={rowBg}
                    overflow="hidden"
                    onClick={() => {
                      setComposing(false);
                      setSelectedIndex(row.msgIndex);
                      if (row.msgIndex < messages.length - 1) setAutoFollow(false);
                    }}
                  >
                    <Text color={leadColor} bold={isSelected}>
                      {leadBar}
                    </Text>
                    <Text
                      inverse={isSelected && tokens.noColor}
                      color={isSelected || row.isSelf ? tokens.ink.ink1 : tokens.ink.ink2}
                      wrap="truncate-end"
                    >
                      {'  '}
                      {row.text}
                    </Text>
                  </ClickableBox>
                );
              })
            )}
          </ClickableBox>

          {/* Unread new messages pill when scrolled up */}
          {showUnreadPill ? (
            <ClickableBox
              onClick={jumpToBottom}
              justifyContent="center"
              backgroundColor={tokens.noColor ? undefined : tokens.surface.active}
              overflow="hidden"
            >
              <Text bold color={tokens.accent.primary}>
                ↓ 새 메시지 {unreadCount}건 (End/G 키로 맨 아래로 이동)
              </Text>
            </ClickableBox>
          ) : null}

          {/* Delete confirm or Persistent Chat Composer */}
          {confirmDeleteId ? (
            <NoticeBanner
              tokens={tokens}
              tone="error"
              message="선택한 메시지를 삭제할까요? [Enter/y] 확인 · [Esc/n] 취소"
            />
          ) : isGuest ? (
            <Box
              paddingX={1}
              backgroundColor={tokens.noColor ? undefined : tokens.surface.card}
              overflow="hidden"
            >
              <Text color={tokens.ink.ink4} wrap="truncate-end">
                {GLYPHS.info} 게스트 읽기 전용 모드 · 로그인 후 RoofTop 채팅에 참여할 수 있습니다.
              </Text>
            </Box>
          ) : (
            <TextInput
              value={draft}
              onChange={next => {
                setDraft(next);
                setNotice(null);
              }}
              focused={active && composing && !confirmDeleteId}
              placeholder="Enter 또는 c 를 눌러 메시지 입력 (전송 후에도 연속 입력)..."
              prefix={composing ? `${GLYPHS.accentBar} › ` : '  › '}
              rightHint={
                composing
                  ? rowWidth >= 56
                    ? 'Enter 전송 · Esc 탐색'
                    : 'Enter·Esc'
                  : 'Enter 입력'
              }
              maxLength={MAX_CHAT_CHARS}
              showCounter={composing}
              width={rowWidth}
              tokens={tokens}
              onFocus={() => {
                setComposing(true);
                setNotice(null);
              }}
              onSubmit={submitMessage}
              onEscape={() => {
                pendingKeyRef.current = null;
                setComposing(false);
                setNotice(null);
              }}
            />
          )}

          {/* Compact Action Strip */}
          <Box flexDirection="row" justifyContent="space-between" overflow="hidden">
            <Box flexDirection="row" gap={1} overflow="hidden">
              {!isGuest ? (
                <ActionButton
                  tokens={tokens}
                  shortcut={composing ? 'Esc' : 'Enter/c'}
                  label={composing ? '메시지 탐색' : '입력'}
                  active={!composing}
                  onClick={() => {
                    setComposing(prev => !prev);
                    setNotice(null);
                  }}
                />
              ) : null}
              {isAdmin && selectedMsg ? (
                <ActionButton
                  tokens={tokens}
                  shortcut="d"
                  label="삭제"
                  tone="danger"
                  onClick={() => setConfirmDeleteId(selectedMsg.id)}
                />
              ) : null}
              {!isGuest && onReportMessage && selectedMsg ? (
                <ActionButton
                  tokens={tokens}
                  shortcut="r"
                  label="신고"
                  onClick={() => onReportMessage(selectedMsg.id, selectedMsg.authorNickname)}
                />
              ) : null}
              {onBack ? <ActionButton tokens={tokens} shortcut="Esc" label="복귀" onClick={onBack} /> : null}
            </Box>
            {!composing && messages.length > 0 ? (
              <Text color={tokens.ink.ink4} wrap="truncate-end">
                ↑↓ 선택 · End 최신
              </Text>
            ) : null}
          </Box>
        </Panel>

        {/* Wide/Ultrawide Participant Sidebar */}
        {showSidebar && participants ? (
          <Box
            flexDirection="column"
            width={SIDEBAR_WIDTH}
            height={height - (hasNotice ? 1 : 0)}
            backgroundColor={tokens.surface.rail}
            paddingX={1}
            paddingY={0}
            flexShrink={0}
            overflow="hidden"
          >
            <Text bold color={tokens.ink.ink3}>
              접속 참여자 ({participants.length})
            </Text>
            <Divider tokens={tokens} width={SIDEBAR_WIDTH - 2} />
            {participants.length === 0 ? (
              <Text color={tokens.ink.ink4}>접속자 정보 없음</Text>
            ) : (
              participants.slice(0, Math.max(4, height - 5)).map(p => {
                const isMe = Boolean(actor.memberId && p.memberId === actor.memberId);
                return (
                  <Text
                    key={p.memberId}
                    color={
                      isMe
                        ? tokens.accent.primary
                        : p.away
                          ? tokens.status.warning
                          : tokens.status.success
                    }
                    bold={isMe}
                    wrap="truncate-end"
                  >
                    {p.away ? GLYPHS.away : GLYPHS.online}{' '}
                    {truncateByWidth(`@${p.nickname}${isMe ? ' (나)' : ''}`, SIDEBAR_WIDTH - 4)}
                  </Text>
                );
              })
            )}
          </Box>
        ) : null}
      </Box>

      {notice ? <NoticeBanner tokens={tokens} tone={notice.tone} message={notice.message} /> : null}
    </Box>
  );
}
