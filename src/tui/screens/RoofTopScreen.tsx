import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, Text, useInput, usePaste } from 'ink';
import type { ChatMessageRecord, ChatService } from '../../core/chat-service.js';
import { KST_OFFSET_MS } from '../../core/clock.js';
import { generateId } from '../../core/crypto.js';
import { toServiceError } from '../../core/errors.js';
import type { RealtimeHub } from '../../core/realtime-hub.js';
import { ClickableBox } from '../design/pointer.js';
import {
  ActionButton,
  computeScrollWindow,
  EmptyState,
  NoticeBanner,
  Panel,
} from '../design/primitives.js';
import {
  displayWidth,
  dropLastGrapheme,
  GLYPHS,
  resolveDesignTokens,
  sanitizeDisplayText,
  sliceByWidth,
  splitGraphemes,
  truncateByWidth,
  type SemanticTokens,
  type TuiThemeId,
} from '../design/tokens.js';

export interface RoofTopActor {
  memberId: string | null;
  nickname: string | null;
  role: 'member' | 'admin' | 'guest';
}

export interface RoofTopScreenProps {
  chatService: ChatService;
  hub?: RealtimeHub;
  actor: RoofTopActor;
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

const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/gu;

function sanitizeChatInput(raw: string): string {
  return raw.replace(/\r\n?/g, ' ').replace(CONTROL_CHARS, '').normalize('NFC');
}

function wrapLinesByWidth(raw: string, maxWidth: number): string[] {
  const safe = sanitizeDisplayText(raw);
  const budget = Math.max(4, maxWidth);
  const out: string[] = [];
  for (const paragraph of safe.replace(/\r\n?/g, '\n').split('\n')) {
    if (!paragraph) {
      out.push('');
      continue;
    }
    let line = '';
    let used = 0;
    for (const seg of splitGraphemes(paragraph)) {
      const w = displayWidth(seg);
      if (used + w > budget && line) {
        out.push(line);
        line = seg;
        used = w;
      } else {
        line += seg;
        used += w;
      }
    }
    out.push(line);
  }
  return out;
}

function tailByWidth(raw: string, maxWidth: number): string {
  const safe = sanitizeDisplayText(raw);
  if (maxWidth <= 0) return '';
  if (displayWidth(safe) <= maxWidth) return safe;
  if (maxWidth === 1) return '…';
  const budget = maxWidth - 1;
  const segments = splitGraphemes(safe);
  let used = 0;
  let keptCount = 0;
  for (let i = segments.length - 1; i >= 0; i--) {
    const w = displayWidth(segments[i]!);
    if (used + w > budget) break;
    used += w;
    keptCount++;
  }
  const droppedWidth = segments
    .slice(0, segments.length - keptCount)
    .reduce((sum, seg) => sum + displayWidth(seg), 0);
  return `…${sliceByWidth(safe, droppedWidth, budget)}`;
}

function formatKstHm(iso: string): string {
  const kst = new Date(new Date(iso).getTime() + KST_OFFSET_MS);
  const hh = String(kst.getUTCHours()).padStart(2, '0');
  const mm = String(kst.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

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

export function RoofTopScreen({
  chatService,
  hub,
  actor,
  theme = 'dark',
  width = 80,
  height = 22,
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
  const [composing, setComposing] = useState(false);
  const [draft, setDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [notice, setNotice] = useState<RoofTopNotice>(null);
  const pendingKeyRef = useRef<string | null>(null);
  const loadedServiceRef = useRef(chatService);

  const isGuest = actor.role === 'guest' || !actor.memberId;
  const isAdmin = actor.role === 'admin' && Boolean(actor.memberId);

  const reloadMessages = useCallback(() => {
    const next = chatService.listRecentMessages();
    setMessages(next);
    setSelectedIndex(prev => Math.max(0, Math.min(prev, Math.max(0, next.length - 1))));
  }, [chatService]);

  useEffect(() => {
    if (loadedServiceRef.current !== chatService) {
      loadedServiceRef.current = chatService;
      reloadMessages();
    }
  }, [chatService, reloadMessages]);

  useEffect(() => {
    if (!hub) return;
    const unsubMsg = hub.subscribe('chat.message', event => {
      const p = event.payload;
      setMessages(prev => {
        if (prev.some(m => m.id === p.id)) return prev;
        const next: ChatMessageRecord[] = [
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
        ].slice(-100);
        setSelectedIndex(Math.max(0, next.length - 1));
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

  const submitMessage = useCallback(() => {
    if (isGuest || !actor.memberId) {
      setNotice({ tone: 'warning', message: '게스트는 RoofTop 채팅을 보낼 수 없어요.' });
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
      setComposing(false);
      setNotice(
        sent.deduplicated
          ? { tone: 'info', message: '중복 전송이 방지되었어요.' }
          : null,
      );
      reloadMessages();
    } catch (error) {
      const err = toServiceError(error);
      setNotice({ tone: 'error', message: `${err.message} (재전송 시 동일 키로 중복 방지)` });
    }
  }, [actor.memberId, chatService, draft, isGuest, reloadMessages]);

  usePaste(
    pasted => {
      if (!composing || confirmDeleteId) return;
      const clean = sanitizeChatInput(pasted);
      if (clean) {
        setDraft(prev => prev + clean);
        setNotice(null);
      }
    },
    { isActive: active && composing && !confirmDeleteId },
  );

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
        if (key.escape) {
          pendingKeyRef.current = null;
          setComposing(false);
          setDraft('');
          setNotice(null);
          return;
        }
        if (key.return) {
          submitMessage();
          return;
        }
        if (key.backspace || key.delete) {
          setDraft(prev => dropLastGrapheme(prev));
          return;
        }
        if (input && !key.ctrl && !key.meta && !key.tab) {
          const clean = sanitizeChatInput(input);
          if (clean) {
            setDraft(prev => prev + clean);
            setNotice(null);
          }
        }
        return;
      }

      if (key.escape) {
        onBack?.();
        return;
      }
      if (key.upArrow || input === 'k') {
        setSelectedIndex(prev => Math.max(0, prev - 1));
        return;
      }
      if (key.downArrow || input === 'j') {
        setSelectedIndex(prev => Math.min(Math.max(0, messages.length - 1), prev + 1));
        return;
      }
      if (key.pageUp) {
        setSelectedIndex(prev => Math.max(0, prev - 10));
        return;
      }
      if (key.pageDown) {
        setSelectedIndex(prev => Math.min(Math.max(0, messages.length - 1), prev + 10));
        return;
      }
      if (input === 'c' || input === 'i' || key.return) {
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

  const selectedMsg = messages[selectedIndex] ?? null;
  const rowWidth = Math.max(20, width - 2);
  const rowLeftBudget = Math.max(10, rowWidth - 13);
  const selectedRowText = selectedMsg
    ? `@${selectedMsg.authorNickname}: ${selectedMsg.body}`
    : '';
  const showLongPreview = Boolean(
    selectedMsg &&
      (selectedMsg.body.includes('\n') || displayWidth(selectedRowText) > rowLeftBudget),
  );
  const previewStripLines = showLongPreview
    ? wrapLinesByWidth(selectedRowText, Math.max(16, width - 4)).slice(0, 2)
    : [];
  const previewRows = showLongPreview ? Math.max(1, previewStripLines.length) : 0;
  const bottomBarRows = 1;
  const hasNotice = Boolean(notice);
  const listHeight = Math.max(3, height - 1 - bottomBarRows - previewRows - (hasNotice ? 1 : 0));

  const scrollWindow = computeScrollWindow(messages.length, selectedIndex, listHeight);
  const actorLabel = actor.nickname ? `@${actor.nickname}` : '게스트(읽기 전용)';
  const rightMeta =
    messages.length > 0
      ? `${actorLabel} · ${scrollWindow.positionLabel}`
      : `${actorLabel} · 0건`;

  const composerHint = rowWidth >= 46 ? 'Enter 전송 · Esc 취소' : 'Enter·Esc';
  const composerHintWidth = displayWidth(composerHint);
  const draftBudget = Math.max(6, rowWidth - 2 - 2 - 1 - composerHintWidth - 2);
  const clippedDraft = tailByWidth(draft, draftBudget);

  return (
    <Box flexDirection="column" width={width} height={height} overflow="hidden">
      <Panel
        tokens={tokens}
        title="RoofTop · 실시간 채팅"
        subtitle={width >= 88 ? '최근 100건 · 14일 보관' : undefined}
        rightMeta={rightMeta}
        focused={!composing}
        flexGrow={1}
      >
        <ClickableBox
          flexDirection="column"
          height={listHeight}
          overflow="hidden"
          onWheel={dir => {
            setSelectedIndex(prev =>
              Math.max(0, Math.min(Math.max(0, messages.length - 1), prev + dir)),
            );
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
            messages.slice(scrollWindow.start, scrollWindow.end).map((msg, idx) => {
              const actualIndex = scrollWindow.start + idx;
              const selected = actualIndex === selectedIndex;
              const isSelf = Boolean(actor.memberId && msg.authorMemberId === actor.memberId);
              const dotColor = resolveAuthorDotColor(
                tokens,
                msg.authorMemberId || msg.authorNickname,
                isSelf,
              );
              const authorHandle = truncateByWidth(`@${msg.authorNickname}`, 20);
              const timestamp = formatKstHm(msg.sentAt);
              const bodySource = sanitizeDisplayText(msg.body).replace(/\s+/g, ' ');
              const prefixWidth = 2 + 2 + displayWidth(authorHandle) + 1;
              const timestampWidth = displayWidth(timestamp) + 1;
              const bodyBudget = Math.max(4, rowWidth - prefixWidth - timestampWidth);
              const clippedBody = truncateByWidth(bodySource, bodyBudget);

              return (
                <ClickableBox
                  key={msg.id}
                  flexDirection="row"
                  justifyContent="space-between"
                  width={rowWidth}
                  backgroundColor={selected && !tokens.noColor ? tokens.surface.active : undefined}
                  overflow="hidden"
                  onClick={() => setSelectedIndex(actualIndex)}
                >
                  <Box flexDirection="row" overflow="hidden">
                    <Text
                      bold={selected}
                      inverse={selected && tokens.noColor}
                      color={selected ? tokens.accent.primary : tokens.ink.ink4}
                    >
                      {selected ? `${GLYPHS.accentBar} ` : '  '}
                    </Text>
                    <Text color={dotColor}>{GLYPHS.online} </Text>
                    <Text
                      bold
                      inverse={selected && tokens.noColor}
                      color={selected ? tokens.accent.primary : tokens.ink.ink1}
                    >
                      {authorHandle}
                    </Text>
                    <Text
                      inverse={selected && tokens.noColor}
                      color={selected ? tokens.ink.ink1 : tokens.ink.ink2}
                      wrap="truncate-end"
                    >
                      {' '}
                      {clippedBody}
                    </Text>
                  </Box>
                  <Box flexShrink={0}>
                    <Text color={selected ? tokens.ink.ink3 : tokens.ink.ink4}>
                      {' '}
                      {timestamp}
                    </Text>
                  </Box>
                </ClickableBox>
              );
            })
          )}
        </ClickableBox>

        {showLongPreview ? (
          <Box
            flexDirection="column"
            height={previewRows}
            paddingX={1}
            backgroundColor={tokens.surface.card}
            overflow="hidden"
          >
            {previewStripLines.map((line, i) => (
              <Text key={i} color={tokens.ink.ink2} wrap="truncate-end">
                {i === 0 ? `${GLYPHS.accentBar} ` : '  '}
                {truncateByWidth(line, Math.max(12, width - 6))}
              </Text>
            ))}
          </Box>
        ) : null}

        {confirmDeleteId ? (
          <NoticeBanner
            tokens={tokens}
            tone="error"
            message="선택한 메시지를 삭제할까요? [Enter/y] 확인 · [Esc/n] 취소"
          />
        ) : composing ? (
          <Box
            flexDirection="row"
            justifyContent="space-between"
            width={rowWidth}
            paddingX={1}
            backgroundColor={tokens.noColor ? undefined : tokens.surface.active}
            overflow="hidden"
          >
            <Box flexDirection="row" overflow="hidden">
              <Text color={tokens.accent.primary} bold>
                {GLYPHS.accentBar}{' '}
              </Text>
              <Text color={tokens.ink.ink1} wrap="truncate-end">
                {clippedDraft}
                <Text color={tokens.accent.primary}>█</Text>
              </Text>
            </Box>
            <Box flexShrink={0}>
              <Text color={tokens.ink.ink4}>
                {'  '}
                {composerHint}
              </Text>
            </Box>
          </Box>
        ) : (
          <Box flexDirection="row" gap={1} overflow="hidden">
            {!isGuest ? (
              <ActionButton
                tokens={tokens}
                shortcut="Enter/c"
                label="작성"
                active
                onClick={() => {
                  setComposing(true);
                  setNotice(null);
                }}
              />
            ) : (
              <Text color={tokens.ink.ink4}>게스트 읽기 전용</Text>
            )}
            {isAdmin && messages[selectedIndex] ? (
              <ActionButton
                tokens={tokens}
                shortcut="d"
                label="삭제"
                tone="danger"
                onClick={() => {
                  const target = messages[selectedIndex];
                  if (target) setConfirmDeleteId(target.id);
                }}
              />
            ) : null}
            {!isGuest && onReportMessage && messages[selectedIndex] ? (
              <ActionButton
                tokens={tokens}
                shortcut="r"
                label="신고"
                onClick={() => {
                  const target = messages[selectedIndex];
                  if (target) onReportMessage(target.id, target.authorNickname);
                }}
              />
            ) : null}
            {onBack ? <ActionButton tokens={tokens} shortcut="Esc" label="복귀" onClick={onBack} /> : null}
          </Box>
        )}
      </Panel>

      {notice ? <NoticeBanner tokens={tokens} tone={notice.tone} message={notice.message} /> : null}
    </Box>
  );
}
