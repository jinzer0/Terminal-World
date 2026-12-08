import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, Text, useInput, usePaste } from 'ink';
import type { MemberRecord } from '../../core/auth-service.js';
import { ServiceError } from '../../core/errors.js';
import type { NoticeRecord, NoticeService } from '../../core/notice-service.js';
import { ConfirmDialog } from '../components/ConfirmDialog.js';
import { ClickableBox, ModalBackdrop } from '../design/pointer.js';
import {
  ActionButton,
  computeScrollWindow,
  Divider,
  EmptyState,
  ListRow,
  NoticeBanner,
  Panel,
  PillTag,
  StatusBadge,
} from '../design/primitives.js';
import {
  displayWidth,
  dropLastGrapheme,
  GLYPHS,
  LAYOUT,
  resolveDesignTokens,
  sanitizeDisplayText,
  sliceByWidth,
  splitGraphemes,
  truncateByWidth,
  type TuiThemeId,
} from '../design/tokens.js';

export interface LobbyPresenceSummary {
  onlineMembers: Array<{ memberId: string; nickname: string }>;
  awayMembers: Array<{ memberId: string; nickname: string }>;
  guestCount: number;
}

export interface LobbyScreenProps {
  noticeService: NoticeService;
  currentMember: MemberRecord | null;
  presence?: LobbyPresenceSummary;
  theme?: TuiThemeId;
  width?: number;
  height?: number;
  active?: boolean;
  onBack: () => void;
}

type LobbyMode = 'list' | 'detail' | 'create' | 'edit';

const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/gu;
const MULTILINE_CONTROL_CHARS = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/gu;

function sanitizeSingleLineInput(raw: string): string {
  return raw.replace(/\r\n?/g, ' ').replace(CONTROL_CHARS, '').normalize('NFC');
}

function sanitizeMultilineInput(raw: string): string {
  return raw.replace(/\r\n?/g, '\n').replace(MULTILINE_CONTROL_CHARS, '').normalize('NFC');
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

function formatError(err: unknown): string {
  if (err instanceof ServiceError) return err.message;
  if (err instanceof Error) return err.message;
  return '요청을 처리하지 못했어요.';
}

export function LobbyScreen({
  noticeService,
  currentMember,
  presence = { onlineMembers: [], awayMembers: [], guestCount: 0 },
  theme = 'dark',
  width = 96,
  height = 26,
  active = true,
  onBack,
}: LobbyScreenProps) {
  const tokens = useMemo(() => resolveDesignTokens(theme), [theme]);
  const [mode, setMode] = useState<LobbyMode>('list');
  const [notices, setNotices] = useState<NoticeRecord[]>(() => {
    try {
      return noticeService.listNotices({ includeEnded: false, limit: 50 }).items;
    } catch {
      return [];
    }
  });
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [selectedNotice, setSelectedNotice] = useState<NoticeRecord | null>(null);
  const [detailScrollOffset, setDetailScrollOffset] = useState(0);
  const [confirmEndOpen, setConfirmEndOpen] = useState(false);
  const [includeEnded, setIncludeEnded] = useState(false);
  const [formField, setFormField] = useState<'title' | 'body'>('title');
  const [draftTitle, setDraftTitle] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  const refreshNotices = useCallback(() => {
    try {
      const page = noticeService.listNotices({ includeEnded, limit: 50 });
      setNotices(page.items);
      setSelectedIndex(prev => Math.max(0, Math.min(prev, Math.max(0, page.items.length - 1))));
      setErrorMessage('');
    } catch (err) {
      setErrorMessage(formatError(err));
    }
  }, [noticeService, includeEnded]);

  const mountedRef = useRef(false);
  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      return;
    }
    refreshNotices();
  }, [refreshNotices]);

  const isAdmin = currentMember?.role === 'admin';
  const hasBanner = Boolean(errorMessage || statusMessage);
  const mainHeight = Math.max(8, height - 2 - (hasBanner ? 1 : 0));
  const splitMode = width >= LAYOUT.splitThreshold && mode === 'list';
  const listWidth = splitMode ? Math.floor(width * 0.52) : width;
  const listVisibleCount = Math.max(3, mainHeight - 3);
  const noticeWindow = computeScrollWindow(notices.length, selectedIndex, listVisibleCount);

  const detailReadingWidth = Math.min(LAYOUT.maxReadingWidth, Math.max(20, width - 4));
  const detailBodyHeight = Math.max(3, mainHeight - 5);
  const detailLines = useMemo(
    () => (selectedNotice ? wrapLinesByWidth(selectedNotice.body, detailReadingWidth) : []),
    [selectedNotice, detailReadingWidth],
  );
  const maxDetailScroll = Math.max(0, detailLines.length - detailBodyHeight);
  const clampedDetailScroll = Math.max(0, Math.min(detailScrollOffset, maxDetailScroll));

  const saveNoticeForm = useCallback(() => {
    if (!currentMember) {
      setStatusMessage('');
      setErrorMessage('로그인이 필요해요.');
      return;
    }
    try {
      if (mode === 'create') {
        const created = noticeService.createNotice(currentMember.id, {
          title: draftTitle,
          body: draftBody,
        });
        setSelectedNotice(created);
        setDetailScrollOffset(0);
        setStatusMessage('공지를 게시했어요.');
        setErrorMessage('');
        setMode('detail');
        refreshNotices();
      } else if (selectedNotice) {
        const updated = noticeService.updateNotice(currentMember.id, selectedNotice.id, {
          title: draftTitle,
          body: draftBody,
        });
        setSelectedNotice(updated);
        setDetailScrollOffset(0);
        setStatusMessage('공지를 수정했어요.');
        setErrorMessage('');
        setMode('detail');
        refreshNotices();
      }
    } catch (err) {
      setStatusMessage('');
      setErrorMessage(formatError(err));
    }
  }, [currentMember, draftBody, draftTitle, mode, noticeService, refreshNotices, selectedNotice]);

  const openNoticeDetail = useCallback(
    (noticeId: string) => {
      try {
        setSelectedNotice(noticeService.getNotice(noticeId));
        setDetailScrollOffset(0);
        setMode('detail');
        setErrorMessage('');
      } catch (err) {
        setStatusMessage('');
        setErrorMessage(formatError(err));
      }
    },
    [noticeService],
  );

  const openCreateForm = useCallback(() => {
    setDraftTitle('');
    setDraftBody('');
    setFormField('title');
    setMode('create');
    setErrorMessage('');
    setStatusMessage('');
  }, []);

  const openEditForm = useCallback((notice: NoticeRecord) => {
    setDraftTitle(notice.title);
    setDraftBody(notice.body);
    setFormField('title');
    setMode('edit');
    setErrorMessage('');
    setStatusMessage('');
  }, []);

  const confirmEndNotice = useCallback(() => {
    if (!currentMember || !selectedNotice) {
      setConfirmEndOpen(false);
      return;
    }
    try {
      const ended = noticeService.endNotice(currentMember.id, selectedNotice.id);
      setSelectedNotice(ended);
      setStatusMessage('공지 게시를 종료했어요.');
      setErrorMessage('');
      refreshNotices();
    } catch (err) {
      setStatusMessage('');
      setErrorMessage(formatError(err));
    } finally {
      setConfirmEndOpen(false);
    }
  }, [currentMember, noticeService, refreshNotices, selectedNotice]);

  usePaste(
    pasted => {
      if (mode !== 'create' && mode !== 'edit') return;
      if (formField === 'title') {
        const clean = sanitizeSingleLineInput(pasted);
        if (clean) setDraftTitle(prev => prev + clean);
      } else {
        const clean = sanitizeMultilineInput(pasted);
        if (clean) setDraftBody(prev => prev + clean);
      }
    },
    { isActive: active && !confirmEndOpen && (mode === 'create' || mode === 'edit') },
  );

  useInput(
    (input, key) => {
      if (mode === 'create' || mode === 'edit') {
        if (key.escape) {
          setMode(selectedNotice && mode === 'edit' ? 'detail' : 'list');
          setErrorMessage('');
          return;
        }
        if (key.tab) {
          setFormField(prev => (prev === 'title' ? 'body' : 'title'));
          return;
        }
        if (key.ctrl && input === 's') {
          saveNoticeForm();
          return;
        }
        if (key.backspace || key.delete) {
          if (formField === 'title') {
            setDraftTitle(prev => dropLastGrapheme(prev));
          } else {
            setDraftBody(prev => dropLastGrapheme(prev));
          }
          return;
        }
        if (key.return) {
          if (formField === 'title') {
            setFormField('body');
          } else {
            setDraftBody(prev => `${prev}\n`);
          }
          return;
        }
        if (input && !key.ctrl && !key.meta) {
          if (formField === 'title') {
            const clean = sanitizeSingleLineInput(input);
            if (clean) setDraftTitle(prev => prev + clean);
          } else {
            const clean = sanitizeMultilineInput(input);
            if (clean) setDraftBody(prev => prev + clean);
          }
        }
        return;
      }

      if (mode === 'detail') {
        if (key.escape) {
          setMode('list');
          setErrorMessage('');
          return;
        }
        if (key.upArrow || input === 'k') {
          setDetailScrollOffset(prev => Math.max(0, prev - 1));
          return;
        }
        if (key.downArrow || input === 'j') {
          setDetailScrollOffset(prev => Math.min(maxDetailScroll, prev + 1));
          return;
        }
        if (key.pageUp) {
          setDetailScrollOffset(prev => Math.max(0, prev - detailBodyHeight));
          return;
        }
        if (key.pageDown) {
          setDetailScrollOffset(prev => Math.min(maxDetailScroll, prev + detailBodyHeight));
          return;
        }
        if (isAdmin && currentMember && selectedNotice) {
          if (input === 'e') {
            openEditForm(selectedNotice);
            return;
          }
          if (input === 'x') {
            if (selectedNotice.publicationState === 'ended') {
              setStatusMessage('');
              setErrorMessage('이미 종료된 공지예요.');
              return;
            }
            setConfirmEndOpen(true);
          }
        }
        return;
      }

      if (key.escape) {
        onBack();
        return;
      }
      if (key.upArrow || input === 'k') {
        setSelectedIndex(prev => Math.max(0, prev - 1));
        return;
      }
      if (key.downArrow || input === 'j') {
        setSelectedIndex(prev => Math.min(Math.max(0, notices.length - 1), prev + 1));
        return;
      }
      if (key.return) {
        const target = notices[selectedIndex];
        if (!target) return;
        openNoticeDetail(target.id);
        return;
      }
      if (input === 'r') {
        refreshNotices();
        setStatusMessage('공지 목록을 새로고침했어요.');
        return;
      }
      if (input === 'a') {
        setIncludeEnded(prev => !prev);
        return;
      }
      if (input === 'n' && isAdmin) {
        openCreateForm();
      }
    },
    { isActive: active && !confirmEndOpen },
  );

  if (confirmEndOpen && selectedNotice) {
    return (
      <ModalBackdrop
        width={width}
        height={height}
        backgroundColor={tokens.surface.canvas}
        onDismiss={() => setConfirmEndOpen(false)}
      >
        <ClickableBox zIndex={110} onClick={() => {}} onWheel={() => {}}>
          <ConfirmDialog
            tokens={tokens}
            active={active}
            destructive
            width={Math.min(56, Math.max(36, width - 6))}
            title="공지 게시 종료 확인"
            message={`"${truncateByWidth(selectedNotice.title, 36)}" 공지의 게시를 종료할까요?`}
            confirmLabel="게시 종료"
            cancelLabel="취소"
            onConfirm={confirmEndNotice}
            onCancel={() => setConfirmEndOpen(false)}
          />
        </ClickableBox>
      </ModalBackdrop>
    );
  }

  const previewNotice = notices[selectedIndex] ?? null;
  const previewInnerWidth = Math.max(16, width - listWidth - 4);
  const previewBodyHeight = Math.max(3, mainHeight - 4);
  const previewLines = previewNotice
    ? wrapLinesByWidth(previewNotice.body, previewInnerWidth)
    : [];
  const previewOverflowCount = Math.max(0, previewLines.length - previewBodyHeight);
  const renderedPreviewLines =
    previewOverflowCount > 0
      ? previewLines.slice(0, Math.max(1, previewBodyHeight - 1))
      : previewLines;

  const formBodyHeight = Math.max(3, mainHeight - 6);
  const formInnerWidth = Math.max(16, width - 8);
  const formBodyLines = wrapLinesByWidth(
    `${draftBody}${formField === 'body' ? '█' : ''}`,
    formInnerWidth,
  );
  const visibleFormBodyLines = formBodyLines.slice(-formBodyHeight);

  return (
    <Box flexDirection="column" width={width} height={height} overflow="hidden">
      {/* Top Presence Summary Strip */}
      <Box
        flexDirection="column"
        flexShrink={0}
        width={width}
        paddingX={1}
        backgroundColor={tokens.surface.rail}
        overflow="hidden"
      >
        <Box justifyContent="space-between" overflow="hidden">
          <Text bold color={tokens.ink.ink2} wrap="truncate-end">
            {GLYPHS.accentBar} LOBBY · 접속 현황
          </Text>
          <Box flexDirection="row" gap={1} flexShrink={0} overflow="hidden">
            <PillTag
              tokens={tokens}
              tone="success"
              label={`${GLYPHS.online} 온라인 ${presence.onlineMembers.length}`}
            />
            <PillTag
              tokens={tokens}
              tone={presence.awayMembers.length > 0 ? 'warning' : 'muted'}
              label={`${GLYPHS.away} 자리비움 ${presence.awayMembers.length}`}
            />
            <PillTag
              tokens={tokens}
              tone="muted"
              label={`게스트 ${presence.guestCount}`}
            />
          </Box>
        </Box>
        <Box justifyContent="space-between" overflow="hidden">
          <Text color={tokens.ink.ink2} wrap="truncate-end">
            {presence.onlineMembers.length > 0
              ? `${GLYPHS.online} ${presence.onlineMembers.map(m => `@${m.nickname}`).join(', ')}`
              : `${GLYPHS.info} 현재 온라인 회원이 없습니다.`}
          </Text>
          {presence.awayMembers.length > 0 ? (
            <Text color={tokens.status.warning} wrap="truncate-end">
              {GLYPHS.away} {presence.awayMembers.map(m => `@${m.nickname}`).join(', ')}
            </Text>
          ) : null}
        </Box>
      </Box>

      {/* Main Content Area */}
      <Box flexDirection="row" flexGrow={1} overflow="hidden">
        {mode === 'list' && (
          <>
            <Panel
              tokens={tokens}
              title={`공지사항 (${includeEnded ? '종료 포함' : '게시 중'})`}
              rightMeta={notices.length > 0 ? noticeWindow.positionLabel : '0건'}
              focused
              width={splitMode ? listWidth : undefined}
              flexGrow={splitMode ? 0 : 1}
            >
              <ClickableBox
                flexDirection="column"
                height={listVisibleCount}
                overflow="hidden"
                onWheel={dir => {
                  setSelectedIndex(prev =>
                    Math.max(0, Math.min(Math.max(0, notices.length - 1), prev + dir)),
                  );
                }}
              >
                {notices.length === 0 ? (
                  <EmptyState
                    tokens={tokens}
                    title="등록된 공지가 없어요."
                    hint={
                      isAdmin
                        ? 'n 키를 눌러 새 공지를 작성할 수 있습니다.'
                        : 'a 키로 종료된 공지를 확인할 수 있습니다.'
                    }
                  />
                ) : (
                  notices.slice(noticeWindow.start, noticeWindow.end).map((notice, idx) => {
                    const actualIdx = noticeWindow.start + idx;
                    return (
                      <ListRow
                        key={notice.id}
                        tokens={tokens}
                        selected={actualIdx === selectedIndex}
                        primary={notice.title}
                        secondary={notice.authorNickname}
                        right={notice.publicationState === 'published' ? '게시' : '종료'}
                        width={listWidth - 4}
                        onClick={() => {
                          setSelectedIndex(actualIdx);
                          openNoticeDetail(notice.id);
                        }}
                      />
                    );
                  })
                )}
              </ClickableBox>
              <Box marginTop={1} flexDirection="row" gap={1} overflow="hidden">
                <ActionButton
                  tokens={tokens}
                  shortcut="a"
                  label={includeEnded ? '게시중만' : '종료포함'}
                  onClick={() => setIncludeEnded(prev => !prev)}
                />
                <ActionButton
                  tokens={tokens}
                  shortcut="r"
                  label="새로고침"
                  onClick={() => {
                    refreshNotices();
                    setStatusMessage('공지 목록을 새로고침했어요.');
                  }}
                />
                {isAdmin ? (
                  <ActionButton
                    tokens={tokens}
                    shortcut="n"
                    label="새 공지"
                    onClick={openCreateForm}
                  />
                ) : null}
                <ActionButton tokens={tokens} shortcut="Esc" label="복귀" onClick={onBack} />
              </Box>
            </Panel>

            {splitMode && (
              <Panel
                tokens={tokens}
                title="공지 미리보기"
                focused={false}
                flexGrow={1}
              >
                {previewNotice ? (
                  <Box flexDirection="column" overflow="hidden">
                    <Box justifyContent="space-between" overflow="hidden">
                      <Text bold color={tokens.accent.primary} wrap="truncate-end">
                        {truncateByWidth(previewNotice.title, Math.max(12, width - listWidth - 14))}
                      </Text>
                      <StatusBadge
                        tokens={tokens}
                        tone={previewNotice.publicationState === 'published' ? 'success' : 'muted'}
                        label={previewNotice.publicationState === 'published' ? '게시 중' : '종료'}
                      />
                    </Box>
                    <Text color={tokens.ink.ink3} wrap="truncate-end">
                      @{previewNotice.authorNickname} {GLYPHS.dot} {previewNotice.createdAt}
                    </Text>
                    <Divider tokens={tokens} width={Math.max(16, width - listWidth - 6)} />
                    <Box flexDirection="column" height={previewBodyHeight} overflow="hidden">
                      {renderedPreviewLines.map((line, i) => (
                        <Text key={i} color={tokens.ink.ink1} wrap="truncate-end">
                          {line || ' '}
                        </Text>
                      ))}
                      {previewOverflowCount > 0 ? (
                        <Text color={tokens.ink.ink4} wrap="truncate-end">
                          … (+{previewLines.length - renderedPreviewLines.length}줄 더 있음 · Enter 전체 보기)
                        </Text>
                      ) : null}
                    </Box>
                  </Box>
                ) : (
                  <EmptyState tokens={tokens} title="선택된 공지가 없습니다." />
                )}
              </Panel>
            )}
          </>
        )}

        {mode === 'detail' && selectedNotice && (
          <Panel
            tokens={tokens}
            title={truncateByWidth(selectedNotice.title, Math.max(20, width - 34))}
            subtitle={selectedNotice.publicationState === 'published' ? '게시 중' : '종료'}
            rightMeta={
              detailLines.length > detailBodyHeight
                ? `@${selectedNotice.authorNickname} · ${clampedDetailScroll + 1}-${Math.min(detailLines.length, clampedDetailScroll + detailBodyHeight)}/${detailLines.length}줄 ↑↓`
                : `@${selectedNotice.authorNickname}`
            }
            focused
            flexGrow={1}
          >
            <Text color={tokens.ink.ink3} wrap="truncate-end">
              작성 시각: {selectedNotice.createdAt}
              {selectedNotice.endedAt ? ` ${GLYPHS.dot} 종료: ${selectedNotice.endedAt}` : ''}
            </Text>
            <Divider tokens={tokens} width={Math.max(20, width - 6)} />
            <ClickableBox
              flexDirection="column"
              height={detailBodyHeight}
              width={detailReadingWidth}
              overflow="hidden"
              onWheel={dir => {
                setDetailScrollOffset(prev => Math.max(0, Math.min(maxDetailScroll, prev + dir)));
              }}
            >
              {detailLines
                .slice(clampedDetailScroll, clampedDetailScroll + detailBodyHeight)
                .map((line, idx) => (
                  <Text key={clampedDetailScroll + idx} color={tokens.ink.ink1} wrap="truncate-end">
                    {line || ' '}
                  </Text>
                ))}
            </ClickableBox>
            <Box marginTop={1} flexDirection="row" gap={1} overflow="hidden">
              {isAdmin && currentMember ? (
                <ActionButton
                  tokens={tokens}
                  shortcut="e"
                  label="수정"
                  onClick={() => openEditForm(selectedNotice)}
                />
              ) : null}
              {isAdmin && currentMember && selectedNotice.publicationState === 'published' ? (
                <ActionButton
                  tokens={tokens}
                  shortcut="x"
                  label="게시 종료"
                  tone="danger"
                  onClick={() => setConfirmEndOpen(true)}
                />
              ) : null}
              <ActionButton
                tokens={tokens}
                shortcut="Esc"
                label="목록으로"
                onClick={() => {
                  setMode('list');
                  setErrorMessage('');
                }}
              />
            </Box>
          </Panel>
        )}

        {(mode === 'create' || mode === 'edit') && (
          <Panel
            tokens={tokens}
            title={mode === 'create' ? '새 공지 작성' : '공지 수정'}
            subtitle="편집 모드"
            focused
            flexGrow={1}
          >
            <ClickableBox
              onClick={() => setFormField('title')}
              backgroundColor={
                formField === 'title' && !tokens.noColor ? tokens.surface.active : undefined
              }
            >
              <Text
                color={formField === 'title' ? tokens.accent.primary : tokens.ink.ink2}
                bold={formField === 'title'}
                inverse={formField === 'title' && tokens.noColor}
                wrap="truncate-end"
              >
                {formField === 'title' ? `${GLYPHS.pointer} ${GLYPHS.accentBar} ` : '    '}
                제목: {tailByWidth(draftTitle, Math.max(12, width - 16))}
                {formField === 'title' ? '█' : ''}
              </Text>
            </ClickableBox>
            <Box marginTop={1} flexDirection="column">
              <ClickableBox
                onClick={() => setFormField('body')}
                backgroundColor={
                  formField === 'body' && !tokens.noColor ? tokens.surface.active : undefined
                }
              >
                <Text
                  color={formField === 'body' ? tokens.accent.primary : tokens.ink.ink2}
                  bold={formField === 'body'}
                  inverse={formField === 'body' && tokens.noColor}
                >
                  {formField === 'body' ? `${GLYPHS.pointer} ${GLYPHS.accentBar} ` : '    '}
                  본문:
                </Text>
              </ClickableBox>
              <Box
                flexDirection="column"
                height={formBodyHeight}
                paddingLeft={4}
                overflow="hidden"
              >
                {visibleFormBodyLines.map((line, i) => (
                  <Text
                    key={i}
                    color={formField === 'body' ? tokens.ink.ink1 : tokens.ink.ink3}
                    wrap="truncate-end"
                  >
                    {line || ' '}
                  </Text>
                ))}
              </Box>
            </Box>
            <Box marginTop={1} flexDirection="row" gap={1} overflow="hidden">
              <ActionButton
                tokens={tokens}
                shortcut="Tab"
                label="필드 전환"
                onClick={() => setFormField(prev => (prev === 'title' ? 'body' : 'title'))}
              />
              <ActionButton
                tokens={tokens}
                shortcut="Ctrl+S"
                label="저장"
                tone="accent"
                active
                onClick={saveNoticeForm}
              />
              <ActionButton
                tokens={tokens}
                shortcut="Esc"
                label="취소"
                onClick={() => {
                  setMode(selectedNotice && mode === 'edit' ? 'detail' : 'list');
                  setErrorMessage('');
                }}
              />
            </Box>
          </Panel>
        )}
      </Box>

      {errorMessage ? (
        <NoticeBanner tokens={tokens} tone="error" message={errorMessage} />
      ) : statusMessage ? (
        <NoticeBanner tokens={tokens} tone="success" message={statusMessage} />
      ) : null}
    </Box>
  );
}
