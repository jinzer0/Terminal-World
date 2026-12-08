import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Text, useInput } from 'ink';
import type { MemberRecord } from '../../core/auth-service.js';
import { ServiceError } from '../../core/errors.js';
import type { NoticeRecord, NoticeService } from '../../core/notice-service.js';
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
import { GLYPHS, resolveDesignTokens, truncateByWidth } from '../design/tokens.js';

export interface LobbyPresenceSummary {
  onlineMembers: Array<{ memberId: string; nickname: string }>;
  awayMembers: Array<{ memberId: string; nickname: string }>;
  guestCount: number;
}

export interface LobbyScreenProps {
  noticeService: NoticeService;
  currentMember: MemberRecord | null;
  presence?: LobbyPresenceSummary;
  theme?: ServiceTheme;
  width?: number;
  height?: number;
  onBack: () => void;
}

type LobbyMode = 'list' | 'detail' | 'create' | 'edit';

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
  onBack,
}: LobbyScreenProps) {
  const tokens = useMemo(() => resolveDesignTokens(theme), [theme]);
  const [mode, setMode] = useState<LobbyMode>('list');
  const [notices, setNotices] = useState<NoticeRecord[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [selectedNotice, setSelectedNotice] = useState<NoticeRecord | null>(null);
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

  useEffect(() => {
    refreshNotices();
  }, [refreshNotices]);

  const isAdmin = currentMember?.role === 'admin';

  useInput((input, key) => {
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
        if (!currentMember) {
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
            setStatusMessage('공지를 수정했어요.');
            setErrorMessage('');
            setMode('detail');
            refreshNotices();
          }
        } catch (err) {
          setErrorMessage(formatError(err));
        }
        return;
      }
      if (key.backspace || key.delete) {
        if (formField === 'title') {
          setDraftTitle(prev => prev.slice(0, -1));
        } else {
          setDraftBody(prev => prev.slice(0, -1));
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
          setDraftTitle(prev => prev + input);
        } else {
          setDraftBody(prev => prev + input);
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
      if (isAdmin && currentMember && selectedNotice) {
        if (input === 'e') {
          setDraftTitle(selectedNotice.title);
          setDraftBody(selectedNotice.body);
          setFormField('title');
          setMode('edit');
          setErrorMessage('');
          return;
        }
        if (input === 'x') {
          try {
            const ended = noticeService.endNotice(currentMember.id, selectedNotice.id);
            setSelectedNotice(ended);
            setStatusMessage('공지 게시를 종료했어요.');
            setErrorMessage('');
            refreshNotices();
          } catch (err) {
            setErrorMessage(formatError(err));
          }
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
      try {
        setSelectedNotice(noticeService.getNotice(target.id));
        setMode('detail');
        setErrorMessage('');
      } catch (err) {
        setErrorMessage(formatError(err));
      }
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
      setDraftTitle('');
      setDraftBody('');
      setFormField('title');
      setMode('create');
      setErrorMessage('');
    }
  });

  const previewNotice = notices[selectedIndex] ?? null;
  const splitMode = width >= 88 && mode === 'list';
  const listWidth = splitMode ? Math.floor(width * 0.52) : width;

  return (
    <Box flexDirection="column" width={width} height={height} overflow="hidden">
      {/* Top Presence Summary Strip */}
      <Panel
        tokens={tokens}
        title="LOBBY · 접속 현황"
        rightMeta={`온라인 ${presence.onlineMembers.length} · 자리비움 ${presence.awayMembers.length} · 게스트 ${presence.guestCount}`}
        focused={false}
        paddingX={1}
      >
        <Box justifyContent="space-between">
          <Text color={tokens.fg.secondary} wrap="truncate-end">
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
      </Panel>

      {/* Main Content Area */}
      <Box flexDirection="row" flexGrow={1} overflow="hidden">
        {mode === 'list' && (
          <>
            <Panel
              tokens={tokens}
              title={`공지사항 (${includeEnded ? '종료 포함' : '게시 중'})`}
              rightMeta={`${notices.length}건`}
              focused
              width={splitMode ? listWidth : undefined}
              flexGrow={splitMode ? 0 : 1}
            >
              {notices.length === 0 ? (
                <EmptyState
                  tokens={tokens}
                  title="등록된 공지가 없어요."
                  hint={isAdmin ? 'n 키를 눌러 새 공지를 작성할 수 있습니다.' : 'a 키로 종료된 공지를 확인할 수 있습니다.'}
                />
              ) : (
                notices.slice(0, Math.max(4, height - 10)).map((notice, idx) => (
                  <ListRow
                    key={notice.id}
                    tokens={tokens}
                    selected={idx === selectedIndex}
                    primary={notice.title}
                    secondary={notice.authorNickname}
                    right={notice.publicationState === 'published' ? '게시' : '종료'}
                    width={listWidth - 4}
                    onClick={() => {
                      setSelectedIndex(idx);
                      try {
                        setSelectedNotice(noticeService.getNotice(notice.id));
                        setMode('detail');
                        setErrorMessage('');
                      } catch (err) {
                        setErrorMessage(formatError(err));
                      }
                    }}
                  />
                ))
              )}
              <Box marginTop={1} flexDirection="row" gap={1}>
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
                    onClick={() => {
                      setDraftTitle('');
                      setDraftBody('');
                      setFormField('title');
                      setMode('create');
                      setErrorMessage('');
                    }}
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
                  <Box flexDirection="column">
                    <Box justifyContent="space-between">
                      <Text bold color={tokens.accent.primary} wrap="truncate-end">
                        {truncateByWidth(previewNotice.title, width - listWidth - 12)}
                      </Text>
                      <StatusBadge
                        tokens={tokens}
                        tone={previewNotice.publicationState === 'published' ? 'success' : 'muted'}
                        label={previewNotice.publicationState === 'published' ? '게시 중' : '종료'}
                      />
                    </Box>
                    <Text color={tokens.fg.muted}>
                      @{previewNotice.authorNickname} {GLYPHS.dot} {previewNotice.createdAt}
                    </Text>
                    <Divider tokens={tokens} width={Math.max(16, width - listWidth - 6)} />
                    <Text color={tokens.fg.primary} wrap="wrap">
                      {previewNotice.body}
                    </Text>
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
            title={selectedNotice.title}
            subtitle={selectedNotice.publicationState === 'published' ? '게시 중' : '종료'}
            rightMeta={`@${selectedNotice.authorNickname}`}
            focused
            flexGrow={1}
          >
            <Text color={tokens.fg.muted}>작성 시각: {selectedNotice.createdAt}</Text>
            <Divider tokens={tokens} width={Math.max(20, width - 6)} />
            <Box flexGrow={1} marginY={1}>
              <Text color={tokens.fg.primary} wrap="wrap">
                {selectedNotice.body}
              </Text>
            </Box>
            <Text color={tokens.fg.muted}>
              {isAdmin ? `e 수정 ${GLYPHS.separator} x 게시 종료 ${GLYPHS.separator} ` : ''}Esc 목록으로
            </Text>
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
            <Text color={formField === 'title' ? tokens.accent.primary : tokens.fg.secondary} bold={formField === 'title'}>
              {formField === 'title' ? GLYPHS.pointer : ' '} 제목: {draftTitle}
              {formField === 'title' ? '█' : ''}
            </Text>
            <Box marginTop={1}>
              <Text color={formField === 'body' ? tokens.accent.primary : tokens.fg.secondary} bold={formField === 'body'}>
                {formField === 'body' ? GLYPHS.pointer : ' '} 본문: {draftBody}
                {formField === 'body' ? '█' : ''}
              </Text>
            </Box>
            <Box marginTop={1}>
              <Text color={tokens.fg.muted}>
                Tab 필드 전환 {GLYPHS.separator} Ctrl+S 저장 {GLYPHS.separator} Esc 취소
              </Text>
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
