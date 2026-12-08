import { useEffect, useMemo, useState } from 'react';
import { Box, Text, useInput, usePaste } from 'ink';
import { toServiceError } from '../../core/errors.js';
import {
  ARCHIVED_SPACE_LABEL,
  type GuestbookEntryRecord,
  type GuestbookService,
} from '../../core/guestbook-service.js';
import type {
  PersonalSpaceDetail,
  ProfilePreviewResult,
  ProfileService,
} from '../../core/profile-service.js';
import type { ServiceTheme } from '../../service/validation.js';
import { inputActions } from '../../ui/Input.js';
import { ConfirmDialog } from '../components/ConfirmDialog.js';
import { MultilineInput } from '../components/MultilineInput.js';
import { PreviewPane } from '../components/PreviewPane.js';
import { ClickableBox } from '../design/pointer.js';
import {
  ActionButton,
  computeScrollWindow,
  Divider,
  EmptyState,
  KeyHintBar,
  KeyValueRow,
  ListRow,
  NoticeBanner,
  Panel,
  PillTag,
  SectionHeader,
  type KeyHint,
} from '../design/primitives.js';
import {
  displayWidth,
  dropLastGrapheme,
  GLYPHS,
  resolveDesignTokens,
  sliceByWidth,
  THEME_LABELS,
  THEME_ORDER,
  truncateByWidth,
  type SemanticTokens,
  type TuiThemeId,
} from '../design/tokens.js';

export interface SpaceViewer {
  isGuest: boolean;
  memberId: string | null;
  nickname: string;
  role: 'member' | 'admin' | 'guest';
}

export interface PersonalSpaceScreenProps {
  profileService: ProfileService;
  guestbookService: GuestbookService;
  viewer: SpaceViewer;
  spaceIdentifier?: string;
  mode?: 'space' | 'archived';
  theme?: TuiThemeId;
  width: number;
  height: number;
  active?: boolean;
  onBack: () => void;
  onReportTarget?: (targetKind: 'guestbook', targetId: string) => void;
}

type SubView = 'browse' | 'write-gb' | 'edit-gb' | 'delete-gb' | 'edit-profile' | 'preview-profile';
type EditField = 'status' | 'intro' | 'stack' | 'url' | 'ascii' | 'theme' | 'preview' | 'save' | 'cancel';

const EDIT_FIELDS: readonly EditField[] = [
  'status',
  'intro',
  'stack',
  'url',
  'ascii',
  'theme',
  'preview',
  'save',
  'cancel',
];

const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/gu;

function InlineLineInput({
  label,
  value,
  onChange,
  focused,
  placeholder,
  width,
  maxLength,
  compact = false,
  tokens,
  onFocus,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  focused: boolean;
  placeholder: string;
  width: number;
  maxLength?: number;
  compact?: boolean;
  tokens: SemanticTokens;
  onFocus?: () => void;
}) {
  const appendText = (chunk: string) => {
    const clean = chunk.replace(CONTROL_CHARS, '').normalize('NFC');
    if (!clean) return;
    if (maxLength === undefined) {
      onChange(value + clean);
      return;
    }
    const currentLen = Array.from(value).length;
    const remaining = Math.max(0, maxLength - currentLen);
    if (remaining <= 0) return;
    const clipped = Array.from(clean).slice(0, remaining).join('');
    if (clipped) onChange(value + clipped);
  };

  usePaste(
    pasted => {
      if (!focused) return;
      appendText(pasted);
    },
    { isActive: focused },
  );

  useInput(
    (input, key) => {
      if (!focused) return;
      for (const action of inputActions(input, key)) {
        if (action.kind === 'backspace' || action.kind === 'delete') {
          if (value.length > 0) {
            onChange(dropLastGrapheme(value));
          }
          return;
        }
        if (action.kind === 'text') {
          appendText(action.text);
        }
      }
    },
    { isActive: focused },
  );

  if (compact) {
    const labelText = `${label}: `;
    const labelCols = displayWidth(labelText) + 3;
    const innerCols = Math.max(8, width - labelCols - 2);
    const valWidth = displayWidth(value);
    const clippedVal =
      valWidth > innerCols - (focused ? 1 : 0)
        ? sliceByWidth(
            value,
            Math.max(0, valWidth - (innerCols - (focused ? 1 : 0))),
            innerCols - (focused ? 1 : 0),
          )
        : value;

    return (
      <ClickableBox
        onClick={onFocus}
        flexDirection="row"
        width={width}
        backgroundColor={focused && !tokens.noColor ? tokens.surface.active : tokens.surface.card}
        paddingX={1}
        overflow="hidden"
      >
        <Text color={focused ? tokens.accent.primary : tokens.ink.ink3} bold={focused}>
          {focused ? `${GLYPHS.accentBar} ` : '  '}
          {labelText}
        </Text>
        {!value && !focused ? (
          <Text color={tokens.ink.ink4} wrap="truncate-end">
            {truncateByWidth(placeholder, innerCols)}
          </Text>
        ) : (
          <Box overflow="hidden">
            <Text color={tokens.ink.ink1} wrap="truncate-end">
              {clippedVal}
            </Text>
            {focused ? (
              <Text inverse color={tokens.accent.primary}>
                {' '}
              </Text>
            ) : null}
          </Box>
        )}
      </ClickableBox>
    );
  }

  const innerCols = Math.max(8, width - 4);
  const valWidth = displayWidth(value);
  const clippedVal =
    valWidth > innerCols - (focused ? 1 : 0)
      ? sliceByWidth(
          value,
          Math.max(0, valWidth - (innerCols - (focused ? 1 : 0))),
          innerCols - (focused ? 1 : 0),
        )
      : value;

  return (
    <Box flexDirection="column">
      <Text color={focused ? tokens.accent.primary : tokens.ink.ink3} bold={focused} wrap="truncate-end">
        {truncateByWidth(label, width)}
      </Text>
      <ClickableBox
        onClick={onFocus}
        width={width}
        borderStyle="round"
        borderColor={focused ? tokens.border.active : tokens.border.inactive}
        borderBackgroundColor={tokens.surface.canvas}
        backgroundColor={tokens.surface.canvas}
        paddingX={1}
        overflow="hidden"
      >
        {!value && !focused ? (
          <Text color={tokens.ink.ink4} wrap="truncate-end">
            {truncateByWidth(placeholder, innerCols)}
          </Text>
        ) : (
          <Box overflow="hidden">
            <Text color={tokens.ink.ink1} wrap="truncate-end">
              {clippedVal}
            </Text>
            {focused ? (
              <Text inverse color={tokens.accent.primary}>
                {' '}
              </Text>
            ) : null}
          </Box>
        )}
      </ClickableBox>
    </Box>
  );
}

export function PersonalSpaceScreen({
  profileService,
  guestbookService,
  viewer,
  spaceIdentifier,
  mode = 'space',
  theme,
  width,
  height,
  active = true,
  onBack,
  onReportTarget,
}: PersonalSpaceScreenProps) {
  const isArchived = mode === 'archived';
  const [detail, setDetail] = useState<PersonalSpaceDetail | null>(null);
  const [entries, setEntries] = useState<GuestbookEntryRecord[]>([]);
  const [cursor, setCursor] = useState(0);
  const [subView, setSubView] = useState<SubView>('browse');
  const [gbDraft, setGbDraft] = useState('');
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Profile editor draft states (preserved across resizes)
  const [editFieldIdx, setEditFieldIdx] = useState(0);
  const [draftStatus, setDraftStatus] = useState('');
  const [draftIntro, setDraftIntro] = useState('');
  const [draftStack, setDraftStack] = useState('');
  const [draftUrl, setDraftUrl] = useState('');
  const [draftAscii, setDraftAscii] = useState('');
  const [draftTheme, setDraftTheme] = useState<ServiceTheme>('dark');
  const [previewResult, setPreviewResult] = useState<ProfilePreviewResult | null>(null);

  const reload = () => {
    try {
      if (isArchived) {
        setDetail(null);
        const list = guestbookService.listArchivedEntries();
        setEntries(list);
        setCursor(c => Math.max(0, Math.min(c, Math.max(0, list.length - 1))));
      } else if (spaceIdentifier) {
        const loaded = profileService.getPersonalSpaceDetail(spaceIdentifier);
        const list = guestbookService.listEntries(loaded.personalSpace.id);
        setDetail(loaded);
        setEntries(list);
        setCursor(c => Math.max(0, Math.min(c, Math.max(0, list.length - 1))));
      }
      setError('');
    } catch (err) {
      setError(toServiceError(err).message);
    }
  };

  useEffect(() => {
    reload();
  }, [spaceIdentifier, mode]);

  const tokens = useMemo(
    () => resolveDesignTokens(theme ?? detail?.personalSpace.colorTheme ?? 'dark'),
    [theme, detail?.personalSpace.colorTheme],
  );
  const isOwner = Boolean(!isArchived && detail && !viewer.isGuest && viewer.memberId === detail.member.id);
  const selectedEntry = entries[cursor] ?? null;

  const canEditSelected = Boolean(
    selectedEntry && !viewer.isGuest && viewer.memberId && selectedEntry.authorMemberId === viewer.memberId,
  );
  const canDeleteSelected = Boolean(
    selectedEntry &&
      !viewer.isGuest &&
      viewer.memberId &&
      (selectedEntry.authorMemberId === viewer.memberId || viewer.role === 'admin'),
  );
  const canReportSelected = Boolean(!isArchived && selectedEntry && !viewer.isGuest && onReportTarget);

  const buildDraftPatch = () => ({
    currentStatus: draftStatus,
    introduction: draftIntro,
    technologyStack: draftStack
      .split(',')
      .map(s => s.trim())
      .filter(Boolean),
    projectUrl: draftUrl,
    asciiArt: draftAscii,
    colorTheme: draftTheme,
  });

  const openProfileEditor = () => {
    if (!detail) return;
    setDraftStatus(detail.profile.currentStatus);
    setDraftIntro(detail.profile.introduction);
    setDraftStack(detail.profile.technologyStack.join(', '));
    setDraftUrl(detail.profile.projectUrl);
    setDraftAscii(detail.personalSpace.asciiArt);
    setDraftTheme(detail.personalSpace.colorTheme);
    setEditFieldIdx(0);
    setPreviewResult(null);
    setError('');
    setNotice('');
    setSubView('edit-profile');
  };

  const handlePreviewProfile = () => {
    if (!viewer.memberId) return;
    try {
      const result = profileService.previewProfileUpdate(viewer.memberId, buildDraftPatch());
      setPreviewResult(result);
      setError('');
      setSubView('preview-profile');
    } catch (err) {
      setError(toServiceError(err).message);
    }
  };

  const handleSaveProfile = () => {
    if (!viewer.memberId) return;
    try {
      const updated = profileService.updateProfile(viewer.memberId, buildDraftPatch());
      setDetail(updated);
      setSubView('browse');
      setPreviewResult(null);
      setError('');
      setNotice('프로필과 개인 공간 테마가 저장되었습니다.');
    } catch (err) {
      setError(toServiceError(err).message);
    }
  };

  const handleSubmitGuestbook = () => {
    if (!viewer.memberId) {
      setError('로그인한 회원만 방명록을 작성·수정할 수 있어요.');
      return;
    }
    try {
      if (subView === 'write-gb' && detail) {
        guestbookService.createEntry(viewer.memberId, detail.personalSpace.id, gbDraft);
        setNotice('방명록을 남겼습니다.');
      } else if (subView === 'edit-gb' && editingEntryId) {
        guestbookService.updateEntry(viewer.memberId, editingEntryId, gbDraft);
        setNotice('방명록을 수정했습니다.');
      }
      setGbDraft('');
      setEditingEntryId(null);
      setSubView('browse');
      reload();
    } catch (err) {
      setError(toServiceError(err).message);
    }
  };

  const handleConfirmDelete = () => {
    if (!viewer.memberId || !selectedEntry) return;
    try {
      const res = guestbookService.deleteEntry(viewer.memberId, selectedEntry.id);
      setSubView('browse');
      setNotice(res.byAdmin ? '관리자 권한으로 방명록을 삭제했습니다.' : '방명록을 삭제했습니다.');
      reload();
    } catch (err) {
      setSubView('browse');
      setError(toServiceError(err).message);
    }
  };

  const startWriteGuestbook = () => {
    if (isArchived) return;
    if (viewer.isGuest || !viewer.memberId) {
      setError('게스트는 방명록을 작성할 수 없습니다. 로그인 후 이용해 주세요.');
      return;
    }
    setGbDraft('');
    setEditingEntryId(null);
    setError('');
    setSubView('write-gb');
  };

  useInput(
    (input, key) => {
      if (subView === 'delete-gb') return;

      if (subView === 'preview-profile') {
        if (key.escape || input === 'p') {
          setSubView('edit-profile');
          return;
        }
        if (key.return) {
          handleSaveProfile();
        }
        return;
      }

      if (subView === 'edit-profile') {
        const currentField = EDIT_FIELDS[editFieldIdx] ?? 'status';
        if (key.escape) {
          setSubView('browse');
          setError('');
          setNotice('프로필 편집을 취소했습니다.');
          return;
        }
        if (key.ctrl && input === 's') {
          handleSaveProfile();
          return;
        }
        if (key.tab) {
          const delta = key.shift ? -1 : 1;
          setEditFieldIdx(prev => (prev + delta + EDIT_FIELDS.length) % EDIT_FIELDS.length);
          return;
        }
        if (currentField === 'theme' && (key.leftArrow || key.rightArrow || input === ' ')) {
          const idx = THEME_ORDER.indexOf(draftTheme);
          const delta = key.leftArrow ? -1 : 1;
          setDraftTheme(THEME_ORDER[(idx + delta + THEME_ORDER.length) % THEME_ORDER.length]!);
          return;
        }
        if (key.return) {
          if (currentField === 'preview') handlePreviewProfile();
          else if (currentField === 'save') handleSaveProfile();
          else if (currentField === 'cancel') {
            setSubView('browse');
            setError('');
            setNotice('프로필 편집을 취소했습니다.');
          }
        }
        return;
      }

      if (subView === 'write-gb' || subView === 'edit-gb') {
        if (key.escape) {
          setSubView('browse');
          setEditingEntryId(null);
          setError('');
          return;
        }
        if (key.ctrl && input === 's') {
          handleSubmitGuestbook();
        }
        return;
      }

      // browse mode
      if (key.escape) {
        onBack();
        return;
      }
      if (key.upArrow || input === 'k') {
        setCursor(c => Math.max(0, c - 1));
        return;
      }
      if (key.downArrow || input === 'j') {
        setCursor(c => Math.min(Math.max(0, entries.length - 1), c + 1));
        return;
      }
      if (input === 'e' && isOwner) {
        openProfileEditor();
        return;
      }
      if (input === 'w' && !isArchived) {
        startWriteGuestbook();
        return;
      }
      if (input === 'u' && canEditSelected && selectedEntry) {
        setGbDraft(selectedEntry.body);
        setEditingEntryId(selectedEntry.id);
        setError('');
        setSubView('edit-gb');
        return;
      }
      if (input === 'd' && canDeleteSelected && selectedEntry) {
        setError('');
        setSubView('delete-gb');
        return;
      }
      if (input === 'r' && canReportSelected && selectedEntry) {
        onReportTarget?.('guestbook', selectedEntry.id);
      }
    },
    { isActive: active },
  );

  const innerWidth = Math.max(24, width - 4);
  const isCompact = height < 28;

  if (subView === 'preview-profile' && previewResult) {
    return (
      <Box
        flexDirection="column"
        width={width}
        height={height}
        backgroundColor={tokens.surface.canvas}
        paddingX={1}
        overflow="hidden"
      >
        <PreviewPane preview={previewResult} width={Math.min(76, width - 2)} />
        <Box marginTop={1} gap={2} flexDirection="row">
          <ActionButton
            tokens={tokens}
            shortcut="Enter"
            label="저장 확정"
            active
            tone="accent"
            onClick={handleSaveProfile}
          />
          <ActionButton
            tokens={tokens}
            shortcut="Esc/p"
            label="편집 화면으로 복귀"
            onClick={() => setSubView('edit-profile')}
          />
        </Box>
      </Box>
    );
  }

  if (subView === 'edit-profile') {
    const activeField = EDIT_FIELDS[editFieldIdx]!;
    const editorWidth = Math.min(72, Math.max(36, innerWidth));
    const compactLineFields = height < 37;
    const multilineVisible = isCompact ? 3 : 6;
    const editHints: KeyHint[] = [
      { key: 'Tab', label: '항목 이동' },
      { key: 'Ctrl+S', label: '저장', onClick: handleSaveProfile },
      { key: 'Esc', label: '취소', onClick: () => setSubView('browse') },
    ];

    return (
      <Panel
        tokens={tokens}
        variant="editorial"
        title="프로필 · 개인 공간 편집"
        subtitle={`@${detail?.member.nickname ?? viewer.nickname}`}
        rightMeta="Tab 이동 · Ctrl+S 저장 · Esc 취소"
        focused
        width={width}
        height={height}
        paddingX={1}
        paddingY={0}
      >
        <Box flexDirection="column" flexGrow={1} overflow="hidden" gap={0}>
          <InlineLineInput
            label="한 줄 상태 (최대 80자)"
            value={draftStatus}
            onChange={setDraftStatus}
            focused={active && activeField === 'status'}
            placeholder="현재 상태를 입력하세요"
            width={editorWidth}
            maxLength={80}
            compact={compactLineFields}
            tokens={tokens}
            onFocus={() => setEditFieldIdx(EDIT_FIELDS.indexOf('status'))}
          />

          <Text
            color={activeField === 'intro' ? tokens.accent.primary : tokens.ink.ink3}
            bold={activeField === 'intro'}
            wrap="truncate-end"
          >
            자기소개 (최대 500자)
          </Text>
          <MultilineInput
            value={draftIntro}
            onChange={setDraftIntro}
            focused={active && activeField === 'intro'}
            maxLength={500}
            visibleLines={multilineVisible}
            width={editorWidth}
            tokens={tokens}
            onFocus={() => setEditFieldIdx(EDIT_FIELDS.indexOf('intro'))}
            onSaveShortcut={handleSaveProfile}
          />

          <InlineLineInput
            label="기술 스택 (쉼표 구분, 최대 10개 · 각 20자)"
            value={draftStack}
            onChange={setDraftStack}
            focused={active && activeField === 'stack'}
            placeholder="TypeScript, Node.js, SQLite"
            width={editorWidth}
            maxLength={220}
            compact={compactLineFields}
            tokens={tokens}
            onFocus={() => setEditFieldIdx(EDIT_FIELDS.indexOf('stack'))}
          />

          <InlineLineInput
            label="프로젝트 URL (HTTPS)"
            value={draftUrl}
            onChange={setDraftUrl}
            focused={active && activeField === 'url'}
            placeholder="https://github.com/..."
            width={editorWidth}
            maxLength={2048}
            compact={compactLineFields}
            tokens={tokens}
            onFocus={() => setEditFieldIdx(EDIT_FIELDS.indexOf('url'))}
          />

          <Text
            color={activeField === 'ascii' ? tokens.accent.primary : tokens.ink.ink3}
            bold={activeField === 'ascii'}
            wrap="truncate-end"
          >
            ASCII 아트 (40열 × 12줄 · 출력 가능 ASCII)
          </Text>
          <MultilineInput
            value={draftAscii}
            onChange={setDraftAscii}
            focused={active && activeField === 'ascii'}
            asciiMode
            asciiMaxCols={40}
            asciiMaxLines={12}
            visibleLines={multilineVisible}
            width={editorWidth}
            tokens={tokens}
            onFocus={() => setEditFieldIdx(EDIT_FIELDS.indexOf('ascii'))}
            onSaveShortcut={handleSaveProfile}
          />

          <Box flexDirection="row" gap={1} overflow="hidden">
            <Text
              color={activeField === 'theme' ? tokens.accent.primary : tokens.ink.ink3}
              bold={activeField === 'theme'}
            >
              테마 (←/→):
            </Text>
            {THEME_ORDER.map(themeId => {
              const chosen = draftTheme === themeId;
              return (
                <ActionButton
                  key={themeId}
                  tokens={tokens}
                  shortcut={chosen ? GLYPHS.selected : GLYPHS.unselected}
                  label={THEME_LABELS[themeId]}
                  active={activeField === 'theme' && chosen}
                  tone={chosen ? 'accent' : 'default'}
                  onClick={() => {
                    setEditFieldIdx(EDIT_FIELDS.indexOf('theme'));
                    setDraftTheme(themeId);
                  }}
                />
              );
            })}
          </Box>

          <Box flexDirection="row" gap={2}>
            <ActionButton
              tokens={tokens}
              label="미리보기"
              active={activeField === 'preview'}
              tone="default"
              onClick={handlePreviewProfile}
            />
            <ActionButton
              tokens={tokens}
              label="저장"
              shortcut="Ctrl+S"
              active={activeField === 'save'}
              tone="accent"
              onClick={handleSaveProfile}
            />
            <ActionButton
              tokens={tokens}
              label="취소"
              shortcut="Esc"
              active={activeField === 'cancel'}
              onClick={() => {
                setSubView('browse');
                setError('');
                setNotice('프로필 편집을 취소했습니다.');
              }}
            />
          </Box>

          {error ? <NoticeBanner tokens={tokens} tone="error" message={error} /> : null}
        </Box>
        {!isCompact ? <KeyHintBar tokens={tokens} hints={editHints} maxWidth={innerWidth} /> : null}
      </Panel>
    );
  }

  const artLines = detail?.personalSpace.asciiArt
    ? detail.personalSpace.asciiArt.split('\n').slice(0, 12)
    : ['(설정된 ASCII 아트가 없습니다)'];
  const isWide = width >= 88;
  const maxArtLines = isWide ? (height >= 30 ? 10 : 6) : 4;
  const shownArtLines = artLines.slice(0, maxArtLines);
  const artBoxWidth = Math.min(42, Math.floor(width * 0.45));
  const metaWidth = isWide ? Math.max(20, innerWidth - artBoxWidth - 2) : innerWidth;

  const profileRows = !isArchived && detail
    ? isWide
      ? Math.max(shownArtLines.length, 4)
      : shownArtLines.length + 4
    : 0;
  const hasBanner = Boolean(error || notice);
  const listRows = Math.max(
    3,
    height - (isArchived ? 0 : profileRows + 1) - 4 - (hasBanner ? 1 : 0),
  );
  const scroll = computeScrollWindow(entries.length, cursor, listRows);
  const visibleEntries = entries.slice(scroll.start, scroll.end);

  const footerHints: KeyHint[] = [];
  if (isArchived) {
    footerHints.push({ key: '↑↓', label: '이동' });
    if (canEditSelected) footerHints.push({ key: 'u', label: '수정' });
    if (canDeleteSelected) footerHints.push({ key: 'd', label: '삭제' });
    footerHints.push({ key: 'Esc', label: '월드 복귀', onClick: onBack });
  } else {
    if (isOwner) footerHints.push({ key: 'e', label: '프로필편집', onClick: openProfileEditor });
    if (!viewer.isGuest) footerHints.push({ key: 'w', label: '방명록작성', onClick: startWriteGuestbook });
    if (canEditSelected) footerHints.push({ key: 'u', label: '수정' });
    if (canDeleteSelected) footerHints.push({ key: 'd', label: '삭제' });
    if (canReportSelected) {
      footerHints.push({
        key: 'r',
        label: '신고',
        onClick: () => selectedEntry && onReportTarget?.('guestbook', selectedEntry.id),
      });
    }
    footerHints.push({ key: '↑↓', label: '선택' });
    footerHints.push({ key: 'Esc', label: '복귀', onClick: onBack });
  }

  return (
    <Panel
      tokens={tokens}
      variant="editorial"
      title={
        isArchived
          ? `보관 방명록 ${GLYPHS.dot} ${ARCHIVED_SPACE_LABEL}`
          : `@${detail?.member.nickname ?? '...'}의 개인 공간`
      }
      subtitle={isArchived ? '읽기 전용 · 새 글 불가' : tokens.label}
      rightMeta="Esc 월드 복귀"
      focused
      width={width}
      height={height}
      paddingX={1}
      paddingY={0}
    >
      {!isArchived && detail ? (
        isWide ? (
          <Box flexDirection="row" gap={2} overflow="hidden">
            <Box
              flexDirection="column"
              width={artBoxWidth}
              backgroundColor={tokens.surface.card}
              paddingX={1}
              flexShrink={0}
              overflow="hidden"
            >
              {shownArtLines.map((line, i) => (
                <Text key={i} color={tokens.ink.ink1} wrap="truncate-end">
                  {line ? truncateByWidth(line, artBoxWidth - 2) : ' '}
                </Text>
              ))}
            </Box>
            <Box flexDirection="column" flexGrow={1} overflow="hidden">
              <KeyValueRow
                tokens={tokens}
                label="상태"
                value={detail.profile.currentStatus || '(없음)'}
                labelWidth={8}
                maxWidth={metaWidth}
              />
              <KeyValueRow
                tokens={tokens}
                label="소개"
                value={detail.profile.introduction || '(없음)'}
                labelWidth={8}
                maxWidth={metaWidth}
                valueColor={tokens.ink.ink2}
              />
              <Box flexDirection="row" gap={1} overflow="hidden">
                <Text color={tokens.ink.ink3}>기술스택 </Text>
                {detail.profile.technologyStack.length > 0 ? (
                  detail.profile.technologyStack.slice(0, 5).map(tech => (
                    <PillTag key={tech} tokens={tokens} tone="accent" label={tech} />
                  ))
                ) : (
                  <Text color={tokens.ink.ink4}>(없음)</Text>
                )}
              </Box>
              <KeyValueRow
                tokens={tokens}
                label="프로젝트"
                value={detail.profile.projectUrl || '(없음)'}
                labelWidth={8}
                maxWidth={metaWidth}
                valueColor={tokens.accent.primary}
              />
            </Box>
          </Box>
        ) : (
          <Box flexDirection="column" overflow="hidden">
            <Box
              flexDirection="column"
              width={innerWidth}
              backgroundColor={tokens.surface.card}
              paddingX={1}
              overflow="hidden"
            >
              {shownArtLines.map((line, i) => (
                <Text key={i} color={tokens.ink.ink1} wrap="truncate-end">
                  {line ? truncateByWidth(line, innerWidth - 2) : ' '}
                </Text>
              ))}
            </Box>
            <KeyValueRow
              tokens={tokens}
              label="상태"
              value={detail.profile.currentStatus || '(없음)'}
              labelWidth={8}
              maxWidth={innerWidth}
            />
            <KeyValueRow
              tokens={tokens}
              label="소개"
              value={detail.profile.introduction || '(없음)'}
              labelWidth={8}
              maxWidth={innerWidth}
              valueColor={tokens.ink.ink2}
            />
            <KeyValueRow
              tokens={tokens}
              label="기술 스택"
              value={
                detail.profile.technologyStack.length > 0
                  ? detail.profile.technologyStack.join(', ')
                  : '(없음)'
              }
              labelWidth={8}
              maxWidth={innerWidth}
              valueColor={tokens.ink.ink3}
            />
            <KeyValueRow
              tokens={tokens}
              label="프로젝트"
              value={detail.profile.projectUrl || '(없음)'}
              labelWidth={8}
              maxWidth={innerWidth}
              valueColor={tokens.accent.primary}
            />
          </Box>
        )
      ) : null}

      <Divider tokens={tokens} width={innerWidth} />

      {subView === 'delete-gb' && selectedEntry ? (
        <Box flexGrow={1} justifyContent="center" alignItems="center">
          <ConfirmDialog
            title="방명록 삭제 확인"
            message={`@${selectedEntry.authorNickname}님의 방명록을 삭제할까요? 삭제 후 복구되지 않습니다.`}
            confirmLabel="삭제"
            cancelLabel="취소"
            destructive
            active={active}
            width={Math.min(60, innerWidth)}
            tokens={tokens}
            onConfirm={handleConfirmDelete}
            onCancel={() => setSubView('browse')}
          />
        </Box>
      ) : subView === 'write-gb' || subView === 'edit-gb' ? (
        <Box flexDirection="column" flexGrow={1} overflow="hidden">
          <SectionHeader
            tokens={tokens}
            title={subView === 'write-gb' ? '방명록 작성' : '방명록 수정'}
            meta="Ctrl+S 저장 · Esc 취소"
          />
          <MultilineInput
            value={gbDraft}
            onChange={setGbDraft}
            focused={active}
            maxLength={1000}
            visibleLines={isCompact ? 3 : 4}
            width={Math.min(72, innerWidth)}
            tokens={tokens}
            onSaveShortcut={handleSubmitGuestbook}
            onEscape={() => {
              setSubView('browse');
              setEditingEntryId(null);
              setError('');
            }}
          />
          <Box marginTop={1} gap={2} flexDirection="row">
            <ActionButton
              tokens={tokens}
              shortcut="Ctrl+S"
              label={subView === 'write-gb' ? '방명록 등록' : '수정 저장'}
              active
              tone="accent"
              onClick={handleSubmitGuestbook}
            />
            <ActionButton
              tokens={tokens}
              shortcut="Esc"
              label="취소"
              onClick={() => {
                setSubView('browse');
                setEditingEntryId(null);
                setError('');
              }}
            />
          </Box>
        </Box>
      ) : (
        <Box flexDirection="column" flexGrow={1} overflow="hidden">
          <SectionHeader
            tokens={tokens}
            title={`방명록 (${entries.length}건)`}
            meta={entries.length > 0 ? scroll.positionLabel : undefined}
          />
          {entries.length === 0 ? (
            <EmptyState
              tokens={tokens}
              title="아직 남겨진 방명록이 없습니다."
              hint={isArchived ? '읽기 전용 보관 방명록입니다.' : 'w 키로 첫 방명록을 남겨보세요.'}
            />
          ) : (
            <ClickableBox
              flexDirection="column"
              flexGrow={1}
              overflow="hidden"
              onWheel={dir =>
                setCursor(c => Math.max(0, Math.min(entries.length - 1, c + dir)))
              }
            >
              {visibleEntries.map((entry, idx) => {
                const actualIdx = scroll.start + idx;
                return (
                  <ListRow
                    key={entry.id}
                    tokens={tokens}
                    selected={actualIdx === cursor}
                    primary={`@${entry.authorNickname}`}
                    secondary={entry.body.replace(/\n/g, ' ')}
                    right={entry.createdAt.slice(0, 10)}
                    width={innerWidth}
                    onClick={() => setCursor(actualIdx)}
                  />
                );
              })}
            </ClickableBox>
          )}
        </Box>
      )}

      {error ? (
        <NoticeBanner tokens={tokens} tone="error" message={error} />
      ) : notice ? (
        <NoticeBanner tokens={tokens} tone="success" message={notice} />
      ) : null}
      <KeyHintBar tokens={tokens} hints={footerHints} maxWidth={innerWidth} />
    </Panel>
  );
}
