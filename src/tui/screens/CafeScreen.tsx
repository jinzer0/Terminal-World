import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Text, useInput } from 'ink';
import type { MemberRecord } from '../../core/auth-service.js';
import type {
  BoardRecord,
  BoardService,
  PostDetail,
  PostRecord,
} from '../../core/board-service.js';
import { ServiceError } from '../../core/errors.js';
import type { ServiceTheme } from '../../service/validation.js';
import {
  ActionButton,
  Divider,
  EmptyState,
  ListRow,
  NoticeBanner,
  Panel,
} from '../design/primitives.js';
import { GLYPHS, resolveDesignTokens, truncateByWidth } from '../design/tokens.js';

export interface CafeScreenProps {
  boardService: BoardService;
  currentMember: MemberRecord | null;
  initialBoardId?: string;
  theme?: ServiceTheme;
  width?: number;
  height?: number;
  active?: boolean;
  onBack: () => void;
  onOpenRecruitment?: () => void;
  onReportTarget?: (targetKind: 'post' | 'comment', targetId: string, summary: string) => void;
}

type CafeMode = 'boards' | 'posts' | 'detail' | 'createPost' | 'editPost' | 'createComment';

function formatError(err: unknown): string {
  if (err instanceof ServiceError) return err.message;
  if (err instanceof Error) return err.message;
  return '요청을 처리하지 못했어요.';
}

export function CafeScreen({
  boardService,
  currentMember,
  initialBoardId,
  theme = 'dark',
  width = 96,
  height = 26,
  active = true,
  onBack,
  onOpenRecruitment,
  onReportTarget,
}: CafeScreenProps) {
  const tokens = useMemo(() => resolveDesignTokens(theme), [theme]);
  const [boards, setBoards] = useState<BoardRecord[]>([]);
  const [boardIndex, setBoardIndex] = useState(0);
  const [mode, setMode] = useState<CafeMode>(initialBoardId ? 'posts' : 'boards');
  const [posts, setPosts] = useState<PostRecord[]>([]);
  const [postIndex, setPostIndex] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [detail, setDetail] = useState<PostDetail | null>(null);
  const [commentIndex, setCommentIndex] = useState(0);
  const [formField, setFormField] = useState<'title' | 'body'>('title');
  const [draftTitle, setDraftTitle] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [draftComment, setDraftComment] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    const loadedBoards = boardService.listBoards();
    setBoards(loadedBoards);
    if (initialBoardId) {
      const idx = loadedBoards.findIndex(b => b.id === initialBoardId);
      if (idx >= 0) setBoardIndex(idx);
    }
  }, [boardService, initialBoardId]);

  const activeBoard = boards[boardIndex] ?? null;

  const loadPosts = useCallback(
    (boardId: string, cursor: string | null = null) => {
      try {
        const page = boardService.listPosts({ boardId, cursor, limit: 15 });
        setPosts(page.items);
        setNextCursor(page.cursor);
        setHasMore(page.hasMore);
        setPostIndex(0);
        setErrorMessage('');
      } catch (err) {
        setErrorMessage(formatError(err));
      }
    },
    [boardService],
  );

  useEffect(() => {
    if (mode === 'posts' && activeBoard) {
      loadPosts(activeBoard.id, null);
    }
  }, [mode, activeBoard, loadPosts]);

  const reloadDetail = useCallback(
    (postId: string) => {
      try {
        const loaded = boardService.getPost(postId);
        setDetail(loaded);
        setCommentIndex(prev => Math.max(0, Math.min(prev, Math.max(0, loaded.comments.length - 1))));
        setErrorMessage('');
      } catch (err) {
        setErrorMessage(formatError(err));
      }
    },
    [boardService],
  );

  useInput(
    (input, key) => {
    if (mode === 'createPost' || mode === 'editPost') {
      if (key.escape) {
        setMode(mode === 'editPost' ? 'detail' : 'posts');
        setErrorMessage('');
        return;
      }
      if (key.tab) {
        setFormField(prev => (prev === 'title' ? 'body' : 'title'));
        return;
      }
      if (key.ctrl && input === 's') {
        if (!currentMember || !activeBoard) {
          setErrorMessage('로그인이 필요해요.');
          return;
        }
        try {
          if (mode === 'createPost') {
            const created = boardService.createPost(currentMember.id, {
              boardId: activeBoard.id,
              title: draftTitle,
              body: draftBody,
            });
            setStatusMessage('게시글을 등록했어요.');
            reloadDetail(created.id);
            setMode('detail');
          } else if (detail) {
            boardService.updatePost(currentMember.id, detail.id, {
              title: draftTitle,
              body: draftBody,
            });
            setStatusMessage('게시글을 수정했어요.');
            reloadDetail(detail.id);
            setMode('detail');
          }
        } catch (err) {
          setErrorMessage(formatError(err));
        }
        return;
      }
      if (key.backspace || key.delete) {
        if (formField === 'title') setDraftTitle(prev => prev.slice(0, -1));
        else setDraftBody(prev => prev.slice(0, -1));
        return;
      }
      if (key.return) {
        if (formField === 'title') setFormField('body');
        else setDraftBody(prev => `${prev}\n`);
        return;
      }
      if (input && !key.ctrl && !key.meta) {
        if (formField === 'title') setDraftTitle(prev => prev + input);
        else setDraftBody(prev => prev + input);
      }
      return;
    }

    if (mode === 'createComment') {
      if (key.escape) {
        setMode('detail');
        setErrorMessage('');
        return;
      }
      if (key.ctrl && input === 's') {
        if (!currentMember || !detail) {
          setErrorMessage('로그인이 필요해요.');
          return;
        }
        try {
          boardService.createComment(currentMember.id, {
            postId: detail.id,
            body: draftComment,
          });
          setDraftComment('');
          setStatusMessage('댓글을 등록했어요.');
          reloadDetail(detail.id);
          setMode('detail');
        } catch (err) {
          setErrorMessage(formatError(err));
        }
        return;
      }
      if (key.backspace || key.delete) {
        setDraftComment(prev => prev.slice(0, -1));
        return;
      }
      if (key.return) {
        setDraftComment(prev => `${prev}\n`);
        return;
      }
      if (input && !key.ctrl && !key.meta) {
        setDraftComment(prev => prev + input);
      }
      return;
    }

    if (mode === 'detail' && detail) {
      if (key.escape) {
        setMode('posts');
        if (activeBoard) loadPosts(activeBoard.id, null);
        return;
      }
      if (key.upArrow || input === 'k') {
        setCommentIndex(prev => Math.max(0, prev - 1));
        return;
      }
      if (key.downArrow || input === 'j') {
        setCommentIndex(prev => Math.min(Math.max(0, detail.comments.length - 1), prev + 1));
        return;
      }
      if (input === 'c') {
        if (!currentMember) {
          setErrorMessage('로그인한 회원만 댓글을 작성할 수 있어요.');
          return;
        }
        setDraftComment('');
        setMode('createComment');
        return;
      }
      if (input === 'e') {
        if (!currentMember || detail.authorMemberId !== currentMember.id) {
          setErrorMessage('본인이 작성한 글만 수정할 수 있어요.');
          return;
        }
        setDraftTitle(detail.title);
        setDraftBody(detail.body);
        setFormField('title');
        setMode('editPost');
        return;
      }
      if (input === 'd') {
        if (!currentMember) {
          setErrorMessage('로그인이 필요해요.');
          return;
        }
        try {
          boardService.deletePost(currentMember.id, detail.id);
          setDetail(null);
          setStatusMessage('게시글을 삭제했어요.');
          setMode('posts');
          if (activeBoard) loadPosts(activeBoard.id, null);
        } catch (err) {
          setErrorMessage(formatError(err));
        }
        return;
      }
      if (input === 'r' && onReportTarget) {
        if (!currentMember) {
          setErrorMessage('로그인한 회원만 신고할 수 있어요.');
          return;
        }
        onReportTarget('post', detail.id, `[게시글] ${detail.title}`);
        return;
      }
      if (input === 'R' && onReportTarget) {
        const comment = detail.comments[commentIndex];
        if (!comment) return;
        if (!currentMember) {
          setErrorMessage('로그인한 회원만 신고할 수 있어요.');
          return;
        }
        onReportTarget('comment', comment.id, `[댓글] @${comment.authorNickname}: ${comment.body}`);
        return;
      }
      if (input === 'x') {
        const comment = detail.comments[commentIndex];
        if (!comment) return;
        if (!currentMember) {
          setErrorMessage('로그인이 필요해요.');
          return;
        }
        try {
          boardService.deleteComment(currentMember.id, comment.id);
          setStatusMessage('댓글을 삭제했어요.');
          reloadDetail(detail.id);
        } catch (err) {
          setErrorMessage(formatError(err));
        }
      }
      return;
    }

    if (mode === 'posts') {
      if (key.escape) {
        setMode('boards');
        setErrorMessage('');
        return;
      }
      if (key.upArrow || input === 'k') {
        setPostIndex(prev => Math.max(0, prev - 1));
        return;
      }
      if (key.downArrow || input === 'j') {
        setPostIndex(prev => Math.min(Math.max(0, posts.length - 1), prev + 1));
        return;
      }
      if (key.return) {
        const target = posts[postIndex];
        if (!target) return;
        reloadDetail(target.id);
        setMode('detail');
        return;
      }
      if (input === 'n' && hasMore && activeBoard) {
        loadPosts(activeBoard.id, nextCursor);
        return;
      }
      if (input === 'p' && activeBoard) {
        loadPosts(activeBoard.id, null);
        return;
      }
      if (input === 'w') {
        if (!currentMember) {
          setErrorMessage('로그인한 회원만 글을 작성할 수 있어요.');
          return;
        }
        setDraftTitle('');
        setDraftBody('');
        setFormField('title');
        setMode('createPost');
        return;
      }
      if (input === 'r' && onOpenRecruitment && activeBoard?.id === 'recruitment') {
        onOpenRecruitment();
      }
      return;
    }

    // mode === 'boards'
    if (key.escape) {
      onBack();
      return;
    }
    if (key.upArrow || input === 'k') {
      setBoardIndex(prev => Math.max(0, prev - 1));
      return;
    }
    if (key.downArrow || input === 'j') {
      setBoardIndex(prev => Math.min(Math.max(0, boards.length - 1), prev + 1));
      return;
    }
    if (key.return && activeBoard) {
      if (activeBoard.id === 'recruitment' && onOpenRecruitment) {
        onOpenRecruitment();
        return;
      }
      setMode('posts');
    }
  }, { isActive: active });

  const splitBoards = width >= 88 && (mode === 'boards' || mode === 'posts');
  const boardRailWidth = splitBoards ? 26 : width;

  return (
    <Box flexDirection="column" width={width} height={height} overflow="hidden">
      <Box flexDirection="row" flexGrow={1} overflow="hidden">
        {(mode === 'boards' || splitBoards) && (
          <Panel
            tokens={tokens}
            title="CAFE · 게시판"
            rightMeta={`${boards.length}개`}
            focused={mode === 'boards'}
            width={splitBoards ? boardRailWidth : undefined}
            flexGrow={splitBoards ? 0 : 1}
          >
            {boards.map((board, idx) => (
              <ListRow
                key={board.id}
                tokens={tokens}
                selected={idx === boardIndex}
                primary={board.name}
                secondary={splitBoards ? undefined : board.description}
                right={splitBoards ? undefined : board.id}
                width={boardRailWidth - 4}
                onClick={() => {
                  setBoardIndex(idx);
                  if (board.id === 'recruitment' && onOpenRecruitment) {
                    onOpenRecruitment();
                  } else {
                    setMode('posts');
                  }
                }}
              />
            ))}
            {mode === 'boards' && (
              <Box marginTop={1}>
                <Text color={tokens.fg.muted} wrap="truncate-end">
                  ↑↓ 선택 {GLYPHS.separator} Enter 입장 {GLYPHS.separator} Esc 복귀
                </Text>
              </Box>
            )}
          </Panel>
        )}

        {mode === 'boards' && splitBoards && activeBoard && (
          <Panel
            tokens={tokens}
            title={activeBoard.name}
            subtitle={activeBoard.id}
            focused={false}
            flexGrow={1}
          >
            <Text color={tokens.fg.secondary} wrap="wrap">
              {activeBoard.description}
            </Text>
            <Box marginTop={1}>
              <Text color={tokens.accent.primary}>
                {GLYPHS.pointer} Enter 키를 눌러 게시글 목록으로 이동하세요.
              </Text>
            </Box>
          </Panel>
        )}

        {mode === 'posts' && activeBoard && (
          <Panel
            tokens={tokens}
            title={`CAFE › ${activeBoard.name}`}
            rightMeta={`${posts.length}건`}
            focused
            flexGrow={1}
          >
            {posts.length === 0 ? (
              <EmptyState
                tokens={tokens}
                title="게시글이 없어요."
                hint="w 키를 눌러 첫 게시글을 작성해 보세요."
              />
            ) : (
              posts.slice(0, Math.max(4, height - 8)).map((post, idx) => (
                <ListRow
                  key={post.id}
                  tokens={tokens}
                  selected={idx === postIndex}
                  primary={post.title}
                  secondary={`@${post.authorNickname}`}
                  right={`댓글 ${post.commentCount}`}
                  width={(splitBoards ? width - boardRailWidth : width) - 4}
                  onClick={() => {
                    setPostIndex(idx);
                    try {
                      setDetail(boardService.getPost(post.id));
                      setCommentIndex(0);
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
                shortcut="w"
                label="글쓰기"
                onClick={() => {
                  if (!currentMember) {
                    setErrorMessage('로그인한 회원만 글을 작성할 수 있어요.');
                    return;
                  }
                  setDraftTitle('');
                  setDraftBody('');
                  setFormField('title');
                  setMode('createPost');
                }}
              />
              {hasMore ? (
                <ActionButton
                  tokens={tokens}
                  shortcut="n"
                  label="다음"
                  onClick={() => activeBoard && loadPosts(activeBoard.id, nextCursor)}
                />
              ) : null}
              <ActionButton
                tokens={tokens}
                shortcut="Esc"
                label="게시판"
                onClick={() => setMode('boards')}
              />
            </Box>
          </Panel>
        )}

        {mode === 'detail' && detail && (
          <Panel
            tokens={tokens}
            title={truncateByWidth(detail.title, Math.max(20, width - 24))}
            rightMeta={`@${detail.authorNickname}`}
            focused
            flexGrow={1}
          >
            <Text color={tokens.fg.muted}>작성 시각: {detail.createdAt}</Text>
            <Divider tokens={tokens} width={Math.max(20, width - 6)} />
            <Box marginY={1}>
              <Text color={tokens.fg.primary} wrap="wrap">
                {detail.body}
              </Text>
            </Box>
            <Divider tokens={tokens} label={`댓글 (${detail.comments.length})`} width={Math.max(20, width - 6)} />
            <Box flexDirection="column" flexGrow={1} overflow="hidden">
              {detail.comments.length === 0 ? (
                <Text color={tokens.fg.muted}>등록된 댓글이 없어요.</Text>
              ) : (
                detail.comments.slice(0, Math.max(3, height - 14)).map((comment, idx) => (
                  <ListRow
                    key={comment.id}
                    tokens={tokens}
                    selected={idx === commentIndex}
                    primary={`@${comment.authorNickname}: ${comment.body}`}
                    width={width - 4}
                    onClick={() => setCommentIndex(idx)}
                  />
                ))
              )}
            </Box>
            <Box flexDirection="row" gap={1}>
              <ActionButton
                tokens={tokens}
                shortcut="c"
                label="댓글"
                onClick={() => {
                  if (!currentMember) {
                    setErrorMessage('로그인한 회원만 댓글을 작성할 수 있어요.');
                    return;
                  }
                  setDraftComment('');
                  setMode('createComment');
                }}
              />
              {onReportTarget ? (
                <ActionButton
                  tokens={tokens}
                  shortcut="r"
                  label="글신고"
                  onClick={() => {
                    if (!currentMember) {
                      setErrorMessage('로그인한 회원만 신고할 수 있어요.');
                      return;
                    }
                    onReportTarget('post', detail.id, `[게시글] ${detail.title}`);
                  }}
                />
              ) : null}
              <ActionButton
                tokens={tokens}
                shortcut="Esc"
                label="목록"
                onClick={() => {
                  setDetail(null);
                  setMode('posts');
                }}
              />
            </Box>
          </Panel>
        )}

        {(mode === 'createPost' || mode === 'editPost') && (
          <Panel
            tokens={tokens}
            title={mode === 'createPost' ? '새 게시글 작성' : '게시글 수정'}
            subtitle="편집 모드"
            focused
            flexGrow={1}
          >
            <Text
              color={formField === 'title' ? tokens.accent.primary : tokens.fg.secondary}
              bold={formField === 'title'}
            >
              {formField === 'title' ? GLYPHS.pointer : ' '} 제목: {draftTitle}
              {formField === 'title' ? '█' : ''}
            </Text>
            <Box marginTop={1}>
              <Text
                color={formField === 'body' ? tokens.accent.primary : tokens.fg.secondary}
                bold={formField === 'body'}
              >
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

        {mode === 'createComment' && (
          <Panel tokens={tokens} title="댓글 작성" subtitle="편집 모드" focused flexGrow={1}>
            <Text color={tokens.accent.primary} bold>
              {GLYPHS.pointer} 내용: {draftComment}█
            </Text>
            <Box marginTop={1}>
              <Text color={tokens.fg.muted}>
                Ctrl+S 저장 {GLYPHS.separator} Esc 취소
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
