import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Text, useInput } from 'ink';
import type { MemberRecord } from '../../core/auth-service.js';
import type {
  BoardRecord,
  BoardService,
  CommentRecord,
  PostDetail,
  PostRecord,
} from '../../core/board-service.js';
import { ServiceError } from '../../core/errors.js';
import { ConfirmDialog } from '../components/ConfirmDialog.js';
import { MarkdownLineView } from '../components/MarkdownPreview.js';
import { MultilineInput } from '../components/MultilineInput.js';
import { TextInput } from '../components/TextInput.js';
import { formatKstShort, wrapLinesByWidth } from '../design/format.js';
import { ClickableBox, ModalBackdrop } from '../design/pointer.js';
import {
  ActionButton,
  computeScrollWindow,
  Divider,
  EmptyState,
  ListRow,
  NoticeBanner,
  Panel,
  PillButton,
  PillTag,
} from '../design/primitives.js';
import {
  GLYPHS,
  LAYOUT,
  resolveDesignTokens,
  truncateByWidth,
  type TuiThemeId,
} from '../design/tokens.js';
import { buildRawMarkdownLines, parseMarkdownToLines } from '../markdown/parser.js';

export interface CafeScreenProps {
  boardService: BoardService;
  currentMember: MemberRecord | null;
  initialBoardId?: string;
  theme?: TuiThemeId;
  width?: number;
  height?: number;
  active?: boolean;
  onBack: () => void;
  onOpenRecruitment?: () => void;
  onReportTarget?: (targetKind: 'post' | 'comment', targetId: string, summary: string) => void;
}

type CafeMode = 'boards' | 'posts' | 'detail' | 'createPost' | 'editPost' | 'createComment';

type CafeConfirmAction =
  | { kind: 'deletePost'; postId: string; title: string }
  | { kind: 'deleteComment'; commentId: string; authorNickname: string };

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
  const [previewPosts, setPreviewPosts] = useState<PostRecord[]>([]);
  const [postIndex, setPostIndex] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [detail, setDetail] = useState<PostDetail | null>(null);
  const [detailBodyScroll, setDetailBodyScroll] = useState(0);
  const [detailFocus, setDetailFocus] = useState<'body' | 'comments'>('comments');
  const [detailViewMode, setDetailViewMode] = useState<'preview' | 'raw'>('preview');
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [commentIndex, setCommentIndex] = useState(0);
  const [confirmAction, setConfirmAction] = useState<CafeConfirmAction | null>(null);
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
  const splitBoards = width >= LAYOUT.splitThreshold && (mode === 'boards' || mode === 'posts');
  const boardRailWidth = splitBoards ? 26 : width;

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
        setStatusMessage('');
        setErrorMessage(formatError(err));
      }
    },
    [boardService],
  );

  useEffect(() => {
    if (!activeBoard) return;
    if (mode === 'posts') {
      loadPosts(activeBoard.id, null);
    } else if (mode === 'boards' && splitBoards) {
      try {
        const preview = boardService.listPosts({ boardId: activeBoard.id, limit: 5 });
        setPreviewPosts(preview.items);
      } catch {
        setPreviewPosts([]);
      }
    }
  }, [mode, activeBoard, splitBoards, loadPosts, boardService]);

  const reloadDetail = useCallback(
    (postId: string, resetScroll = false) => {
      try {
        const loaded = boardService.getPost(postId);
        setDetail(loaded);
        if (resetScroll) setDetailBodyScroll(0);
        setCommentIndex(prev => Math.max(0, Math.min(prev, Math.max(0, loaded.comments.length - 1))));
        setErrorMessage('');
      } catch (err) {
        setStatusMessage('');
        setErrorMessage(formatError(err));
      }
    },
    [boardService],
  );

  const canEditPost = Boolean(
    currentMember && detail && detail.authorMemberId === currentMember.id,
  );
  const canDeletePost = Boolean(
    currentMember &&
      detail &&
      (detail.authorMemberId === currentMember.id || currentMember.role === 'admin'),
  );
  const canDeleteComment = useCallback(
    (comment: CommentRecord | undefined) =>
      Boolean(
        currentMember &&
          comment &&
          (comment.authorMemberId === currentMember.id || currentMember.role === 'admin'),
      ),
    [currentMember],
  );

  const filteredPosts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return posts;
    return posts.filter(
      p =>
        p.title.toLowerCase().includes(q) ||
        p.authorNickname.toLowerCase().includes(q) ||
        p.body.toLowerCase().includes(q),
    );
  }, [posts, searchQuery]);

  const hasBanner = Boolean(errorMessage || statusMessage);
  const postsVisibleCount = Math.max(3, height - 5 - (searching || searchQuery ? 1 : 0) - (hasBanner ? 1 : 0));
  const postsWindow = computeScrollWindow(filteredPosts.length, postIndex, postsVisibleCount);

  const detailReadingWidth = Math.min(LAYOUT.maxReadingWidth, Math.max(20, width - 4));
  const detailContentHeight = Math.max(7, height - 5 - (hasBanner ? 1 : 0));
  const detailMdLines = useMemo(() => {
    if (!detail) return [];
    return detailViewMode === 'raw'
      ? buildRawMarkdownLines(detail.body, detailReadingWidth)
      : parseMarkdownToLines(detail.body, detailReadingWidth, { noColor: tokens.noColor });
  }, [detail, detailReadingWidth, detailViewMode, tokens.noColor]);
  const minCommentsHeight = detail && detail.comments.length === 0 ? 4 : 5;
  const maxDetailBodyLines = Math.max(
    3,
    Math.min(
      detailMdLines.length,
      detail && detail.comments.length === 0
        ? detailContentHeight - minCommentsHeight
        : Math.max(3, Math.floor(detailContentHeight * 0.48)),
    ),
  );
  const detailBodyTruncated = detailMdLines.length > maxDetailBodyLines;
  const maxDetailBodyScroll = Math.max(0, detailMdLines.length - maxDetailBodyLines);
  const clampedBodyScroll = Math.max(0, Math.min(detailBodyScroll, maxDetailBodyScroll));
  const renderedBodyLines = detailBodyTruncated
    ? detailMdLines.slice(
        clampedBodyScroll,
        clampedBodyScroll + Math.max(1, maxDetailBodyLines - 1),
      )
    : detailMdLines;
  const actualBodyHeight = Math.max(
    1,
    renderedBodyLines.length + (detailBodyTruncated ? 1 : 0),
  );
  const commentsAreaHeight = Math.max(3, detailContentHeight - actualBodyHeight);
  // Build wrapped multi-line visual rows for comments so long comments are fully readable!
  const commentVisualRows = useMemo(() => {
    if (!detail) return [];
    const wrapW = Math.max(16, detailReadingWidth - 6);
    const out: Array<
      | { kind: 'hdr'; idx: number; key: string; author: string; time: string }
      | { kind: 'line'; idx: number; key: string; text: string }
    > = [];
    detail.comments.forEach((c, idx) => {
      out.push({
        kind: 'hdr',
        idx,
        key: `ch:${c.id}`,
        author: c.authorNickname,
        time: formatKstShort(c.createdAt),
      });
      const wrapped = wrapLinesByWidth(c.body, wrapW);
      wrapped.forEach((line, li) => {
        out.push({ kind: 'line', idx, key: `cl:${c.id}:${li}`, text: line });
      });
    });
    return out;
  }, [detail, detailReadingWidth]);

  const visibleCommentRows = useMemo(() => {
    if (commentVisualRows.length <= commentsAreaHeight) return commentVisualRows;
    let anchor = 0;
    for (let i = 0; i < commentVisualRows.length; i++) {
      if (commentVisualRows[i]!.idx === commentIndex) {
        anchor = i;
        break;
      }
    }
    const maxStart = Math.max(0, commentVisualRows.length - commentsAreaHeight);
    const start = Math.max(0, Math.min(anchor - 1, maxStart));
    return commentVisualRows.slice(start, start + commentsAreaHeight);
  }, [commentVisualRows, commentsAreaHeight, commentIndex]);

  const submitPostForm = useCallback(() => {
    if (!currentMember || !activeBoard) {
      setStatusMessage('');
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
        reloadDetail(created.id, true);
        setMode('detail');
      } else if (detail) {
        boardService.updatePost(currentMember.id, detail.id, {
          title: draftTitle,
          body: draftBody,
        });
        setStatusMessage('게시글을 수정했어요.');
        reloadDetail(detail.id, true);
        setMode('detail');
      }
    } catch (err) {
      setStatusMessage('');
      setErrorMessage(formatError(err));
    }
  }, [activeBoard, boardService, currentMember, detail, draftBody, draftTitle, mode, reloadDetail]);

  const submitCommentForm = useCallback(() => {
    if (!currentMember || !detail) {
      setStatusMessage('');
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
      setStatusMessage('');
      setErrorMessage(formatError(err));
    }
  }, [boardService, currentMember, detail, draftComment, reloadDetail]);

  const executeConfirmAction = useCallback(() => {
    if (!confirmAction || !currentMember) {
      setConfirmAction(null);
      return;
    }
    try {
      if (confirmAction.kind === 'deletePost') {
        boardService.deletePost(currentMember.id, confirmAction.postId);
        setDetail(null);
        setStatusMessage('게시글을 삭제했어요.');
        setErrorMessage('');
        setMode('posts');
        if (activeBoard) loadPosts(activeBoard.id, null);
      } else {
        boardService.deleteComment(currentMember.id, confirmAction.commentId);
        setStatusMessage('댓글을 삭제했어요.');
        setErrorMessage('');
        if (detail) reloadDetail(detail.id);
      }
    } catch (err) {
      setStatusMessage('');
      setErrorMessage(formatError(err));
    } finally {
      setConfirmAction(null);
    }
  }, [activeBoard, boardService, confirmAction, currentMember, detail, loadPosts, reloadDetail]);

  const openCreatePost = useCallback(() => {
    if (!currentMember) {
      setStatusMessage('');
      setErrorMessage('로그인한 회원만 글을 작성할 수 있어요.');
      return;
    }
    setDraftTitle('');
    setDraftBody('');
    setFormField('title');
    setErrorMessage('');
    setMode('createPost');
  }, [currentMember]);

  const openCreateComment = useCallback(() => {
    if (!currentMember) {
      setStatusMessage('');
      setErrorMessage('로그인한 회원만 댓글을 작성할 수 있어요.');
      return;
    }
    setDraftComment('');
    setErrorMessage('');
    setMode('createComment');
  }, [currentMember]);

  const openEditPost = useCallback(() => {
    if (!detail) return;
    if (!currentMember || detail.authorMemberId !== currentMember.id) {
      setStatusMessage('');
      setErrorMessage('본인이 작성한 글만 수정할 수 있어요.');
      return;
    }
    setDraftTitle(detail.title);
    setDraftBody(detail.body);
    setFormField('title');
    setErrorMessage('');
    setMode('editPost');
  }, [currentMember, detail]);

  const requestDeletePost = useCallback(() => {
    if (!detail) return;
    if (!currentMember) {
      setStatusMessage('');
      setErrorMessage('로그인이 필요해요.');
      return;
    }
    if (!canDeletePost) {
      setStatusMessage('');
      setErrorMessage('본인이 작성한 글만 삭제할 수 있어요.');
      return;
    }
    setConfirmAction({ kind: 'deletePost', postId: detail.id, title: detail.title });
  }, [canDeletePost, currentMember, detail]);

  const requestDeleteComment = useCallback(
    (comment: CommentRecord | undefined) => {
      if (!comment) return;
      if (!currentMember) {
        setStatusMessage('');
        setErrorMessage('로그인이 필요해요.');
        return;
      }
      if (!canDeleteComment(comment)) {
        setStatusMessage('');
        setErrorMessage('본인이 작성한 댓글만 삭제할 수 있어요.');
        return;
      }
      setConfirmAction({
        kind: 'deleteComment',
        commentId: comment.id,
        authorNickname: comment.authorNickname,
      });
    },
    [canDeleteComment, currentMember],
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
          submitPostForm();
          return;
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
          submitCommentForm();
          return;
        }
        return;
      }

      if (mode === 'detail' && detail) {
        if (key.escape) {
          setMode('posts');
          if (activeBoard) loadPosts(activeBoard.id, null);
          return;
        }
        if (key.tab) {
          setDetailFocus(prev => (prev === 'body' ? 'comments' : 'body'));
          return;
        }
        if (input === 'v') {
          setDetailViewMode(prev => (prev === 'preview' ? 'raw' : 'preview'));
          setDetailBodyScroll(0);
          return;
        }
        if (key.upArrow || input === 'k') {
          if (detailFocus === 'body') {
            setDetailBodyScroll(prev => Math.max(0, prev - 1));
          } else {
            setCommentIndex(prev => Math.max(0, prev - 1));
          }
          return;
        }
        if (key.downArrow || input === 'j') {
          if (detailFocus === 'body') {
            setDetailBodyScroll(prev => Math.min(maxDetailBodyScroll, prev + 1));
          } else {
            setCommentIndex(prev => Math.min(Math.max(0, detail.comments.length - 1), prev + 1));
          }
          return;
        }
        if (key.pageUp) {
          setDetailBodyScroll(prev => Math.max(0, prev - Math.max(1, maxDetailBodyLines - 1)));
          return;
        }
        if (key.pageDown) {
          setDetailBodyScroll(prev =>
            Math.min(maxDetailBodyScroll, prev + Math.max(1, maxDetailBodyLines - 1)),
          );
          return;
        }
        if (input === 'c') {
          openCreateComment();
          return;
        }
        if (input === 'e') {
          openEditPost();
          return;
        }
        if (input === 'd') {
          requestDeletePost();
          return;
        }
        if (input === 'r' && onReportTarget) {
          if (!currentMember) {
            setStatusMessage('');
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
            setStatusMessage('');
            setErrorMessage('로그인한 회원만 신고할 수 있어요.');
            return;
          }
          onReportTarget('comment', comment.id, `[댓글] @${comment.authorNickname}: ${comment.body}`);
          return;
        }
        if (input === 'x') {
          requestDeleteComment(detail.comments[commentIndex]);
        }
        return;
      }

      if (mode === 'posts') {
        if (searching) return;
        if (key.escape) {
          if (searchQuery) {
            setSearchQuery('');
            setPostIndex(0);
            return;
          }
          setMode('boards');
          setErrorMessage('');
          return;
        }
        if (input === '/') {
          setSearching(true);
          return;
        }
        if (splitBoards && (key.tab || key.leftArrow || input === 'h')) {
          setMode('boards');
          setErrorMessage('');
          return;
        }
        if (key.upArrow || input === 'k') {
          setPostIndex(prev => Math.max(0, prev - 1));
          return;
        }
        if (key.downArrow || input === 'j') {
          setPostIndex(prev => Math.min(Math.max(0, filteredPosts.length - 1), prev + 1));
          return;
        }
        if (key.return) {
          const target = filteredPosts[postIndex];
          if (!target) return;
          reloadDetail(target.id, true);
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
          openCreatePost();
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
      if (splitBoards && (key.tab || key.rightArrow || input === 'l') && activeBoard) {
        setMode('posts');
        setErrorMessage('');
        return;
      }
      if (key.return && activeBoard) {
        if (activeBoard.id === 'recruitment' && onOpenRecruitment) {
          onOpenRecruitment();
          return;
        }
        setMode('posts');
      }
    },
    { isActive: active && !confirmAction },
  );

  if (confirmAction) {
    return (
      <ModalBackdrop
        width={width}
        height={height}
        backgroundColor={tokens.surface.canvas}
        onDismiss={() => setConfirmAction(null)}
      >
        <ClickableBox zIndex={110} onClick={() => {}} onWheel={() => {}}>
          <ConfirmDialog
            tokens={tokens}
            active={active}
            destructive
            width={Math.min(56, Math.max(36, width - 6))}
            title={confirmAction.kind === 'deletePost' ? '게시글 삭제 확인' : '댓글 삭제 확인'}
            message={
              confirmAction.kind === 'deletePost'
                ? `"${truncateByWidth(confirmAction.title, 36)}" 게시글을 삭제할까요? 삭제 후 복구되지 않습니다.`
                : `@${confirmAction.authorNickname}님의 댓글을 삭제할까요? 삭제 후 복구되지 않습니다.`
            }
            confirmLabel="삭제"
            cancelLabel="취소"
            onConfirm={executeConfirmAction}
            onCancel={() => setConfirmAction(null)}
          />
        </ClickableBox>
      </ModalBackdrop>
    );
  }

  const selectedComment = detail?.comments[commentIndex];
  const formBodyHeight = Math.max(4, height - 9 - (hasBanner ? 1 : 0));
  const formInnerWidth = Math.max(24, width - 4);

  return (
    <Box flexDirection="column" width={width} height={height} overflow="hidden">
      <Box flexDirection="row" flexGrow={1} overflow="hidden">
        {(mode === 'boards' || splitBoards) && (
          <Panel
            tokens={tokens}
            title="CAFE · 게시판"
            focused={mode === 'boards'}
            width={splitBoards ? boardRailWidth : undefined}
            flexGrow={splitBoards ? 0 : 1}
          >
            <Box justifyContent="space-between" overflow="hidden">
              <Text color={tokens.ink.ink3} wrap="truncate-end">
                커뮤니티 공간
              </Text>
              <PillTag tokens={tokens} tone="accent" label={`게시판 ${boards.length}개`} />
            </Box>
            <Box flexDirection="column" flexGrow={1} overflow="hidden">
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
            </Box>
            {mode === 'boards' && (
              <Box marginTop={1} overflow="hidden">
                <Text color={tokens.ink.ink4} wrap="truncate-end">
                  {splitBoards
                    ? `↑↓ · Enter/Tab · Esc`
                    : `↑↓ 선택 ${GLYPHS.separator} Enter 입장 ${GLYPHS.separator} Esc 복귀`}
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
            <Box justifyContent="space-between" overflow="hidden">
              <Text color={tokens.ink.ink2} wrap="truncate-end">
                {activeBoard.description}
              </Text>
              <Box flexDirection="row" gap={1} flexShrink={0}>
                <PillTag tokens={tokens} tone="muted" label={activeBoard.id} />
                <PillTag tokens={tokens} tone="accent" label={`글 ${previewPosts.length}건`} />
              </Box>
            </Box>
            <Divider
              tokens={tokens}
              label="최신 게시글 (최대 5건)"
              width={Math.max(16, width - boardRailWidth - 6)}
            />
            <Box flexDirection="column" flexGrow={1} overflow="hidden">
              {previewPosts.length === 0 ? (
                <EmptyState
                  tokens={tokens}
                  title="아직 게시글이 없어요."
                  hint="Enter 또는 → 키로 입장해 첫 글을 작성해 보세요."
                />
              ) : (
                previewPosts.slice(0, 5).map(post => (
                  <ListRow
                    key={post.id}
                    tokens={tokens}
                    selected={false}
                    primary={post.title}
                    secondary={`@${post.authorNickname}`}
                    right={`댓글 ${post.commentCount}`}
                    width={width - boardRailWidth - 4}
                    onClick={() => {
                      reloadDetail(post.id, true);
                      setMode('detail');
                    }}
                  />
                ))
              )}
            </Box>
            <Box marginTop={1} flexDirection="row" gap={1} overflow="hidden">
              <PillButton
                tokens={tokens}
                shortcut="Enter/→"
                label="글목록"
                primary
                onClick={() => setMode('posts')}
              />
              {activeBoard.id === 'recruitment' && onOpenRecruitment ? (
                <ActionButton
                  tokens={tokens}
                  shortcut="Enter"
                  label="모집공간"
                  onClick={onOpenRecruitment}
                />
              ) : null}
              <ActionButton tokens={tokens} shortcut="Esc" label="복귀" onClick={onBack} />
            </Box>
          </Panel>
        )}

        {mode === 'posts' && activeBoard && (
          <Panel
            tokens={tokens}
            title={`CAFE › ${activeBoard.name}`}
            rightMeta={
              posts.length > 0
                ? `${postsWindow.positionLabel}${hasMore ? ' · 더 있음' : ''}`
                : '0건'
            }
            focused
            flexGrow={1}
          >
            <Box justifyContent="space-between" overflow="hidden">
              <Text color={tokens.ink.ink3} wrap="truncate-end">
                {activeBoard.description}
              </Text>
              <PillTag
                tokens={tokens}
                tone="accent"
                label={`게시글 ${filteredPosts.length}건${hasMore ? '+' : ''}`}
              />
            </Box>
            {searching || searchQuery ? (
              <TextInput
                value={searchQuery}
                onChange={next => {
                  setSearchQuery(next);
                  setPostIndex(0);
                }}
                focused={active && searching && !confirmAction}
                prefix="/ 검색: "
                placeholder="제목, 작성자, 본문 키워드..."
                rightHint="Enter 적용 · Esc 닫기"
                width={(splitBoards ? width - boardRailWidth : width) - 4}
                tokens={tokens}
                onFocus={() => setSearching(true)}
                onSubmit={() => setSearching(false)}
                onEscape={() => {
                  setSearching(false);
                  if (!searchQuery.trim()) setSearchQuery('');
                }}
              />
            ) : null}
            <ClickableBox
              flexDirection="column"
              height={postsVisibleCount}
              overflow="hidden"
              onWheel={dir => {
                setPostIndex(prev =>
                  Math.max(0, Math.min(Math.max(0, filteredPosts.length - 1), prev + dir)),
                );
              }}
            >
              {filteredPosts.length === 0 ? (
                <EmptyState
                  tokens={tokens}
                  title={searchQuery ? `"${searchQuery}" 검색 결과가 없어요.` : '게시글이 없어요.'}
                  hint={
                    searchQuery
                      ? 'Esc 키로 검색 필터를 초기화할 수 있습니다.'
                      : 'w 키를 눌러 첫 게시글을 작성해 보세요.'
                  }
                />
              ) : (
                filteredPosts.slice(postsWindow.start, postsWindow.end).map((post, idx) => {
                  const actualIdx = postsWindow.start + idx;
                  return (
                    <ListRow
                      key={post.id}
                      tokens={tokens}
                      selected={actualIdx === postIndex}
                      primary={post.title}
                      secondary={`@${post.authorNickname}`}
                      right={`댓글 ${post.commentCount} · ${formatKstShort(post.createdAt)}`}
                      width={(splitBoards ? width - boardRailWidth : width) - 4}
                      onClick={() => {
                        setPostIndex(actualIdx);
                        reloadDetail(post.id, true);
                        setMode('detail');
                      }}
                    />
                  );
                })
              )}
            </ClickableBox>
            <Box marginTop={1} flexDirection="row" gap={1} overflow="hidden">
              <PillButton
                tokens={tokens}
                shortcut="w"
                label="글쓰기"
                primary
                onClick={openCreatePost}
              />
              <ActionButton
                tokens={tokens}
                shortcut="/"
                label="검색"
                active={searching || Boolean(searchQuery)}
                onClick={() => setSearching(true)}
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
                shortcut="p"
                label="첫페이지"
                onClick={() => activeBoard && loadPosts(activeBoard.id, null)}
              />
              {onOpenRecruitment && activeBoard.id === 'recruitment' ? (
                <ActionButton
                  tokens={tokens}
                  shortcut="r"
                  label="모집"
                  tone="accent"
                  onClick={onOpenRecruitment}
                />
              ) : null}
              <ActionButton
                tokens={tokens}
                shortcut={splitBoards ? '←/Esc' : 'Esc'}
                label="게시판"
                onClick={() => setMode('boards')}
              />
            </Box>
          </Panel>
        )}

        {mode === 'detail' && detail && (
          <Panel
            tokens={tokens}
            title={truncateByWidth(detail.title, Math.max(20, width - 30))}
            rightMeta={`@${detail.authorNickname} · ${detailViewMode === 'preview' ? 'MD' : 'Raw'} · Tab 영역`}
            focused
            flexGrow={1}
          >
            <Box justifyContent="space-between" overflow="hidden">
              <Text color={tokens.ink.ink3} wrap="truncate-end">
                작성: {formatKstShort(detail.createdAt)} KST
              </Text>
              <Box flexDirection="row" gap={1} flexShrink={0}>
                {activeBoard ? <PillTag tokens={tokens} tone="muted" label={activeBoard.name} /> : null}
                <PillTag tokens={tokens} tone="accent" label={`댓글 ${detail.comments.length}개`} />
              </Box>
            </Box>
            <Divider tokens={tokens} width={Math.max(20, detailReadingWidth)} />
            <ClickableBox
              flexDirection="column"
              width={detailReadingWidth}
              height={actualBodyHeight}
              overflow="hidden"
              onClick={() => setDetailFocus('body')}
              onWheel={dir => {
                setDetailBodyScroll(prev =>
                  Math.max(0, Math.min(maxDetailBodyScroll, prev + dir)),
                );
              }}
            >
              {renderedBodyLines.map((line, i) => (
                <MarkdownLineView key={clampedBodyScroll + i} line={line} tokens={tokens} />
              ))}
              {detailBodyTruncated ? (
                <Text color={tokens.ink.ink4} wrap="truncate-end">
                  … (본문 {clampedBodyScroll + 1}-
                  {Math.min(detailMdLines.length, clampedBodyScroll + renderedBodyLines.length)}/
                  {detailMdLines.length}줄 · {detailFocus === 'body' ? '↑↓' : 'PgUp/PgDn'} 스크롤)
                </Text>
              ) : null}
            </ClickableBox>
            <Box justifyContent="space-between" overflow="hidden">
              <Box flexDirection="row" gap={1}>
                <Text
                  bold
                  color={detailFocus === 'comments' ? tokens.accent.primary : tokens.ink.ink2}
                >
                  {detailFocus === 'comments' ? `${GLYPHS.accentBar} ` : '  '}댓글
                </Text>
                <PillTag tokens={tokens} tone="accent" label={`${detail.comments.length}개`} />
              </Box>
              {detail.comments.length > 0 ? (
                <Text color={tokens.ink.ink4} wrap="truncate-end">
                  Tab 본문/댓글 · {commentIndex + 1}/{detail.comments.length}
                </Text>
              ) : null}
            </Box>
            <ClickableBox
              flexDirection="column"
              height={commentsAreaHeight}
              width={detailReadingWidth}
              overflow="hidden"
              onClick={() => setDetailFocus('comments')}
              onWheel={dir => {
                setCommentIndex(prev =>
                  Math.max(0, Math.min(Math.max(0, detail.comments.length - 1), prev + dir)),
                );
              }}
            >
              {detail.comments.length === 0 ? (
                <EmptyState
                  tokens={tokens}
                  title="등록된 댓글이 없어요."
                  hint={currentMember ? 'c 키를 눌러 첫 댓글을 작성해 보세요.' : undefined}
                />
              ) : (
                visibleCommentRows.map(row => {
                  const isSelected = detailFocus === 'comments' && row.idx === commentIndex;
                  const bg =
                    isSelected && !tokens.noColor ? tokens.surface.active : undefined;
                  const lead = isSelected ? `${GLYPHS.accentBar} ` : '  ';
                  if (row.kind === 'hdr') {
                    return (
                      <ClickableBox
                        key={row.key}
                        flexDirection="row"
                        justifyContent="space-between"
                        width={detailReadingWidth}
                        backgroundColor={bg}
                        overflow="hidden"
                        onClick={() => {
                          setDetailFocus('comments');
                          setCommentIndex(row.idx);
                        }}
                      >
                        <Text
                          bold
                          inverse={isSelected && tokens.noColor}
                          color={isSelected ? tokens.accent.primary : tokens.ink.ink2}
                        >
                          {lead}@{row.author}
                        </Text>
                        <Text color={tokens.ink.ink4}>{row.time}</Text>
                      </ClickableBox>
                    );
                  }
                  return (
                    <ClickableBox
                      key={row.key}
                      flexDirection="row"
                      width={detailReadingWidth}
                      backgroundColor={bg}
                      overflow="hidden"
                      onClick={() => {
                        setDetailFocus('comments');
                        setCommentIndex(row.idx);
                      }}
                    >
                      <Text
                        color={isSelected ? tokens.ink.ink1 : tokens.ink.ink2}
                        wrap="truncate-end"
                      >
                        {lead}
                        {'  '}
                        {row.text}
                      </Text>
                    </ClickableBox>
                  );
                })
              )}
            </ClickableBox>
            <Box flexDirection="row" gap={1} overflow="hidden">
              <PillButton
                tokens={tokens}
                shortcut="c"
                label="댓글 작성"
                primary
                onClick={openCreateComment}
              />
              <ActionButton
                tokens={tokens}
                shortcut="v"
                label={detailViewMode === 'preview' ? 'Raw' : 'MD'}
                onClick={() => {
                  setDetailViewMode(prev => (prev === 'preview' ? 'raw' : 'preview'));
                  setDetailBodyScroll(0);
                }}
              />
              {canEditPost ? (
                <ActionButton
                  tokens={tokens}
                  shortcut="e"
                  label="수정"
                  onClick={openEditPost}
                />
              ) : null}
              {canDeletePost ? (
                <ActionButton
                  tokens={tokens}
                  shortcut="d"
                  label="삭제"
                  tone="danger"
                  onClick={requestDeletePost}
                />
              ) : null}
              {selectedComment && canDeleteComment(selectedComment) ? (
                <ActionButton
                  tokens={tokens}
                  shortcut="x"
                  label="댓글삭제"
                  tone="danger"
                  onClick={() => requestDeleteComment(selectedComment)}
                />
              ) : null}
              {onReportTarget ? (
                <ActionButton
                  tokens={tokens}
                  shortcut="r"
                  label="글신고"
                  onClick={() => {
                    if (!currentMember) {
                      setStatusMessage('');
                      setErrorMessage('로그인한 회원만 신고할 수 있어요.');
                      return;
                    }
                    onReportTarget('post', detail.id, `[게시글] ${detail.title}`);
                  }}
                />
              ) : null}
              {onReportTarget && selectedComment ? (
                <ActionButton
                  tokens={tokens}
                  shortcut="R"
                  label="댓글신고"
                  onClick={() => {
                    if (!currentMember) {
                      setStatusMessage('');
                      setErrorMessage('로그인한 회원만 신고할 수 있어요.');
                      return;
                    }
                    onReportTarget(
                      'comment',
                      selectedComment.id,
                      `[댓글] @${selectedComment.authorNickname}: ${selectedComment.body}`,
                    );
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
                  if (activeBoard) loadPosts(activeBoard.id, null);
                }}
              />
            </Box>
          </Panel>
        )}

        {(mode === 'createPost' || mode === 'editPost') && (
          <Panel
            tokens={tokens}
            title={mode === 'createPost' ? '새 게시글 작성' : '게시글 수정'}
            subtitle="편집 모드 (Markdown 지원)"
            focused
            flexGrow={1}
          >
            <Text color={formField === 'title' ? tokens.accent.primary : tokens.ink.ink3} bold={formField === 'title'}>
              제목
            </Text>
            <TextInput
              value={draftTitle}
              onChange={setDraftTitle}
              focused={active && !confirmAction && formField === 'title'}
              placeholder="게시글 제목을 입력하세요"
              maxLength={120}
              showCounter
              width={formInnerWidth}
              tokens={tokens}
              onFocus={() => setFormField('title')}
              onSubmit={() => setFormField('body')}
            />
            <Box marginTop={1} flexDirection="column">
              <Text
                color={formField === 'body' ? tokens.accent.primary : tokens.ink.ink3}
                bold={formField === 'body'}
              >
                본문 (Enter 줄바꿈 · Ctrl+S 저장)
              </Text>
              <MultilineInput
                value={draftBody}
                onChange={setDraftBody}
                focused={active && !confirmAction && formField === 'body'}
                maxLength={5000}
                visibleLines={formBodyHeight}
                width={formInnerWidth}
                tokens={tokens}
                onFocus={() => setFormField('body')}
                onSaveShortcut={submitPostForm}
              />
            </Box>
            <Box marginTop={1} flexDirection="row" gap={1} overflow="hidden">
              <ActionButton
                tokens={tokens}
                shortcut="Tab"
                label="필드 전환"
                onClick={() => setFormField(prev => (prev === 'title' ? 'body' : 'title'))}
              />
              <PillButton
                tokens={tokens}
                shortcut="Ctrl+S"
                label="저장"
                primary
                onClick={submitPostForm}
              />
              <ActionButton
                tokens={tokens}
                shortcut="Esc"
                label="취소"
                onClick={() => {
                  setMode(mode === 'editPost' ? 'detail' : 'posts');
                  setErrorMessage('');
                }}
              />
            </Box>
          </Panel>
        )}

        {mode === 'createComment' && (
          <Panel tokens={tokens} title="댓글 작성" subtitle="편집 모드" focused flexGrow={1}>
            <Text color={tokens.accent.primary} bold>
              댓글 내용 (Enter 줄바꿈 · Ctrl+S 저장)
            </Text>
            <MultilineInput
              value={draftComment}
              onChange={setDraftComment}
              focused={active && !confirmAction}
              maxLength={1000}
              visibleLines={Math.max(4, height - 8 - (hasBanner ? 1 : 0))}
              width={formInnerWidth}
              tokens={tokens}
              onSaveShortcut={submitCommentForm}
            />
            <Box marginTop={1} flexDirection="row" gap={1} overflow="hidden">
              <PillButton
                tokens={tokens}
                shortcut="Ctrl+S"
                label="저장"
                primary
                onClick={submitCommentForm}
              />
              <ActionButton
                tokens={tokens}
                shortcut="Esc"
                label="취소"
                onClick={() => {
                  setMode('detail');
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
