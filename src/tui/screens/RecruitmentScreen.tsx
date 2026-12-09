import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Text, useInput } from 'ink';
import type { MemberRecord } from '../../core/auth-service.js';
import { ServiceError } from '../../core/errors.js';
import type {
  BookmarkedRecruitmentRecord,
  ParticipationMode,
  RecruitmentPostRecord,
  RecruitmentService,
  RecruitmentState,
  RecruitmentType,
} from '../../core/recruitment-service.js';
import { ConfirmDialog } from '../components/ConfirmDialog.js';
import { MultilineInput } from '../components/MultilineInput.js';
import { TextInput } from '../components/TextInput.js';
import { formatDdayKst, wrapLinesByWidth } from '../design/format.js';
import { ClickableBox, ModalBackdrop } from '../design/pointer.js';
import {
  ActionButton,
  computeScrollWindow,
  Divider,
  EmptyState,
  KeyValueRow,
  ListRow,
  NoticeBanner,
  Panel,
  PillButton,
  PillTag,
  SectionHeader,
  StatusBadge,
} from '../design/primitives.js';
import {
  displayWidth,
  GLYPHS,
  LAYOUT,
  padByWidth,
  resolveDesignTokens,
  truncateByWidth,
  type TuiThemeId,
} from '../design/tokens.js';

export interface RecruitmentScreenProps {
  recruitmentService: RecruitmentService;
  currentMember: MemberRecord | null;
  theme?: TuiThemeId;
  width?: number;
  height?: number;
  active?: boolean;
  onBack: () => void;
}

type RecruitmentView = 'search' | 'bookmarks' | 'detail' | 'create';

const TYPE_CYCLE: Array<RecruitmentType | undefined> = [undefined, 'project', 'contest', 'hackathon'];
const MODE_CYCLE: Array<ParticipationMode | undefined> = [undefined, 'online', 'offline', 'hybrid'];
const STATE_CYCLE: Array<RecruitmentState | undefined> = [undefined, 'open', 'closed'];

const WIZARD_STEPS: readonly {
  title: string;
  fields: readonly CreateField[];
}[] = [
  { title: '1. 기본 정보', fields: ['title', 'recruitmentType', 'progressNote', 'body'] },
  {
    title: '2. 역할 · 기술 · 방식',
    fields: [
      'roles',
      'requiredSkills',
      'noSkillRequired',
      'participationPeriod',
      'weeklyTime',
      'participationMode',
      'region',
    ],
  },
  { title: '3. 마감 · 연락처 · 동의', fields: ['deadlineAt', 'contactMethod', 'ackPublic'] },
];

type CreateField =
  | 'title'
  | 'body'
  | 'recruitmentType'
  | 'progressNote'
  | 'roles'
  | 'requiredSkills'
  | 'noSkillRequired'
  | 'participationPeriod'
  | 'weeklyTime'
  | 'participationMode'
  | 'region'
  | 'contactMethod'
  | 'deadlineAt'
  | 'ackPublic';

function formatError(err: unknown): string {
  if (err instanceof ServiceError) return err.message;
  if (err instanceof Error) return err.message;
  return '요청을 처리하지 못했어요.';
}

function cycleNext<T>(list: T[], current: T): T {
  const idx = list.indexOf(current);
  return list[(idx + 1) % list.length]!;
}

function formatRecruitmentType(type: RecruitmentType): string {
  switch (type) {
    case 'project':
      return '프로젝트';
    case 'contest':
      return '공모전';
    case 'hackathon':
      return '해커톤';
  }
}

function fitSkillChips(
  skills: readonly string[],
  noSkillRequired: boolean,
  maxBudget: number,
): { chips: Array<{ label: string; tone: 'accent' | 'muted' }> } {
  if (noSkillRequired) {
    return { chips: [{ label: '기술 무관', tone: 'muted' }] };
  }
  if (skills.length === 0) {
    return { chips: [{ label: '미지정', tone: 'muted' }] };
  }
  const chips: Array<{ label: string; tone: 'accent' | 'muted' }> = [];
  let used = 0;
  for (let i = 0; i < skills.length; i++) {
    const raw = skills[i]!;
    const remaining = skills.length - (i + 1);
    const extraReserve = remaining > 0 ? displayWidth(`+${remaining}`) + 3 : 0;
    const clipped = truncateByWidth(raw, Math.max(4, maxBudget - 2));
    const chipWidth = displayWidth(clipped) + 2;
    const gapWidth = chips.length > 0 ? 1 : 0;
    if (chips.length > 0 && used + gapWidth + chipWidth + extraReserve > maxBudget) {
      chips.push({ label: `+${skills.length - i}`, tone: 'muted' });
      break;
    }
    chips.push({ label: clipped, tone: 'accent' });
    used += gapWidth + chipWidth;
  }
  return { chips };
}

export function RecruitmentScreen({
  recruitmentService,
  currentMember,
  theme = 'dark',
  width = 96,
  height = 26,
  active = true,
  onBack,
}: RecruitmentScreenProps) {
  const tokens = useMemo(() => resolveDesignTokens(theme), [theme]);
  const [view, setView] = useState<RecruitmentView>('search');
  const [detailReturnView, setDetailReturnView] = useState<'search' | 'bookmarks'>('search');
  const [typeFilter, setTypeFilter] = useState<RecruitmentType | undefined>(undefined);
  const [modeFilter, setModeFilter] = useState<ParticipationMode | undefined>(undefined);
  const [stateFilter, setStateFilter] = useState<RecruitmentState | undefined>(undefined);
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [items, setItems] = useState<RecruitmentPostRecord[]>([]);
  const [bookmarks, setBookmarks] = useState<BookmarkedRecruitmentRecord[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [selectedDetail, setSelectedDetail] = useState<RecruitmentPostRecord | null>(null);
  const [detailScrollOffset, setDetailScrollOffset] = useState(0);
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  // 3-step Wizard create form state
  const [wizardStep, setWizardStep] = useState(0);
  const [fieldIndex, setFieldIndex] = useState(0);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [recruitmentType, setRecruitmentType] = useState<RecruitmentType>('project');
  const [progressNote, setProgressNote] = useState('');
  const [rolesText, setRolesText] = useState('');
  const [skillsText, setSkillsText] = useState('');
  const [noSkillRequired, setNoSkillRequired] = useState(false);
  const [participationPeriod, setParticipationPeriod] = useState('');
  const [weeklyTime, setWeeklyTime] = useState('');
  const [participationMode, setParticipationMode] = useState<ParticipationMode>('online');
  const [region, setRegion] = useState('');
  const [contactMethod, setContactMethod] = useState('');
  const [deadlineAt, setDeadlineAt] = useState('');
  const [ackPublic, setAckPublic] = useState(false);

  const currentStepFields = WIZARD_STEPS[wizardStep]?.fields ?? WIZARD_STEPS[0]!.fields;
  const activeField: CreateField = currentStepFields[fieldIndex] ?? currentStepFields[0]!;

  const resetCreateForm = useCallback(() => {
    setWizardStep(0);
    setFieldIndex(0);
    setTitle('');
    setBody('');
    setRecruitmentType('project');
    setProgressNote('');
    setRolesText('');
    setSkillsText('');
    setNoSkillRequired(false);
    setParticipationPeriod('');
    setWeeklyTime('');
    setParticipationMode('online');
    setRegion('');
    setContactMethod('');
    setDeadlineAt('');
    setAckPublic(false);
    setErrorMessage('');
  }, []);

  const loadList = useCallback(() => {
    try {
      const res = recruitmentService.searchRecruitments(
        {
          type: typeFilter,
          mode: modeFilter,
          state: stateFilter,
          limit: 50,
        },
        currentMember?.id ?? null,
      );
      setItems(res.items);
      setSelectedIndex(prev => Math.max(0, Math.min(prev, Math.max(0, res.items.length - 1))));
      setErrorMessage('');
    } catch (err) {
      setStatusMessage('');
      setErrorMessage(formatError(err));
    }
  }, [recruitmentService, typeFilter, modeFilter, stateFilter, currentMember]);

  const loadBookmarks = useCallback(() => {
    if (!currentMember) {
      setBookmarks([]);
      return;
    }
    try {
      const list = recruitmentService.listMyBookmarks(currentMember.id);
      setBookmarks(list);
      setSelectedIndex(prev => Math.max(0, Math.min(prev, Math.max(0, list.length - 1))));
      setErrorMessage('');
    } catch (err) {
      setStatusMessage('');
      setErrorMessage(formatError(err));
    }
  }, [recruitmentService, currentMember]);

  useEffect(() => {
    if (view === 'search') loadList();
    else if (view === 'bookmarks') loadBookmarks();
  }, [view, loadList, loadBookmarks]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      item =>
        item.title.toLowerCase().includes(q) ||
        item.body.toLowerCase().includes(q) ||
        item.requiredSkills.some(s => s.toLowerCase().includes(q)) ||
        item.roles.some(r => r.toLowerCase().includes(q)),
    );
  }, [items, searchQuery]);

  const hasBanner = Boolean(errorMessage || statusMessage);
  const splitMode = width >= LAYOUT.splitThreshold && (view === 'search' || view === 'bookmarks');
  const innerWidth = Math.max(20, width - 2);
  const listColWidth = splitMode ? Math.floor(innerWidth * 0.5) : innerWidth;
  const previewColWidth = splitMode ? innerWidth - listColWidth : 0;

  const searchListVisibleCount = Math.max(
    3,
    height - 5 - (searching || searchQuery ? 1 : 0) - (hasBanner ? 1 : 0),
  );
  const bookmarksListVisibleCount = Math.max(3, height - 3 - (hasBanner ? 1 : 0));

  const searchWindow = computeScrollWindow(filteredItems.length, selectedIndex, searchListVisibleCount);
  const bookmarksWindow = computeScrollWindow(
    bookmarks.length,
    selectedIndex,
    bookmarksListVisibleCount,
  );

  const wideDetail = width >= 96;
  const detailReadingWidth = wideDetail
    ? Math.max(36, Math.floor((width - 4) * 0.56))
    : Math.min(LAYOUT.maxReadingWidth, Math.max(20, width - 4));
  const detailMetaWidth = wideDetail ? Math.max(28, width - 6 - detailReadingWidth) : detailReadingWidth;
  const detailBodyHeight = Math.max(4, height - (wideDetail ? 6 : 12) - (hasBanner ? 1 : 0));
  const detailBodyLines = useMemo(
    () => (selectedDetail ? wrapLinesByWidth(selectedDetail.body, detailReadingWidth) : []),
    [selectedDetail, detailReadingWidth],
  );
  const maxDetailScroll = Math.max(0, detailBodyLines.length - detailBodyHeight);
  const clampedDetailScroll = Math.max(0, Math.min(detailScrollOffset, maxDetailScroll));

  const canCloseRecruitment = Boolean(
    currentMember &&
      selectedDetail &&
      selectedDetail.recruitmentState === 'open' &&
      (selectedDetail.authorMemberId === currentMember.id || currentMember.role === 'admin'),
  );

  const openDetailForItem = useCallback(
    (itemId: string, sourceView: 'search' | 'bookmarks') => {
      try {
        setSelectedDetail(recruitmentService.getRecruitment(itemId, currentMember?.id ?? null));
        setDetailReturnView(sourceView);
        setDetailScrollOffset(0);
        setView('detail');
        setErrorMessage('');
      } catch (err) {
        setStatusMessage('');
        setErrorMessage(formatError(err));
      }
    },
    [currentMember, recruitmentService],
  );

  const submitCreateForm = useCallback(() => {
    if (!currentMember) {
      setStatusMessage('');
      setErrorMessage('로그인이 필요해요.');
      return;
    }
    try {
      const roles = rolesText.split(',').map(s => s.trim()).filter(Boolean);
      const requiredSkills = skillsText.split(',').map(s => s.trim()).filter(Boolean);
      const created = recruitmentService.createRecruitment(currentMember.id, {
        title,
        body,
        recruitmentType,
        progressNote,
        roles,
        requiredSkills,
        noSkillRequired,
        participationPeriod,
        weeklyTime,
        participationMode,
        region,
        contactMethod,
        deadlineAt,
        ackPublic,
      });
      setSelectedDetail(created);
      setDetailReturnView('search');
      setDetailScrollOffset(0);
      setStatusMessage('모집글을 등록했어요.');
      setErrorMessage('');
      setView('detail');
    } catch (err) {
      setStatusMessage('');
      setErrorMessage(formatError(err));
    }
  }, [
    ackPublic,
    body,
    contactMethod,
    currentMember,
    deadlineAt,
    noSkillRequired,
    participationMode,
    participationPeriod,
    progressNote,
    recruitmentService,
    recruitmentType,
    region,
    rolesText,
    skillsText,
    title,
    weeklyTime,
  ]);

  const confirmCloseRecruitment = useCallback(() => {
    if (!currentMember || !selectedDetail) {
      setConfirmCloseOpen(false);
      return;
    }
    try {
      const closed = recruitmentService.closeRecruitment(currentMember.id, selectedDetail.id);
      setSelectedDetail(closed);
      setStatusMessage('모집을 마감했어요.');
      setErrorMessage('');
    } catch (err) {
      setStatusMessage('');
      setErrorMessage(formatError(err));
    } finally {
      setConfirmCloseOpen(false);
    }
  }, [currentMember, recruitmentService, selectedDetail]);

  const goToStep = useCallback((nextStep: number) => {
    const clamped = Math.max(0, Math.min(WIZARD_STEPS.length - 1, nextStep));
    setWizardStep(clamped);
    setFieldIndex(0);
  }, []);

  useInput(
    (input, key) => {
      if (view === 'create') {
        if (key.escape) {
          setView('search');
          setErrorMessage('');
          return;
        }
        if (key.ctrl && input === 's') {
          submitCreateForm();
          return;
        }
        if (key.ctrl && (input === 'n' || key.rightArrow)) {
          goToStep(wizardStep + 1);
          return;
        }
        if (key.ctrl && (input === 'p' || key.leftArrow)) {
          goToStep(wizardStep - 1);
          return;
        }
        if (key.tab) {
          const len = currentStepFields.length;
          setFieldIndex(prev => (key.shift ? (prev - 1 + len) % len : (prev + 1) % len));
          return;
        }
        if (activeField === 'recruitmentType' && (input === ' ' || key.return || key.leftArrow || key.rightArrow)) {
          setRecruitmentType(prev => cycleNext(['project', 'contest', 'hackathon'], prev));
          return;
        }
        if (activeField === 'participationMode' && (input === ' ' || key.return || key.leftArrow || key.rightArrow)) {
          setParticipationMode(prev => cycleNext(['online', 'offline', 'hybrid'], prev));
          return;
        }
        if (activeField === 'noSkillRequired' && (input === ' ' || key.return)) {
          setNoSkillRequired(prev => !prev);
          return;
        }
        if (activeField === 'ackPublic' && (input === ' ' || key.return)) {
          setAckPublic(prev => !prev);
          return;
        }
        return;
      }

      if (view === 'detail' && selectedDetail) {
        if (key.escape) {
          setView(detailReturnView);
          if (detailReturnView === 'bookmarks') loadBookmarks();
          else loadList();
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
        if (input === 'b') {
          if (!currentMember) {
            setStatusMessage('');
            setErrorMessage('로그인한 회원만 관심 글을 저장할 수 있어요.');
            return;
          }
          try {
            const nextSaved = !selectedDetail.isBookmarked;
            recruitmentService.setBookmark(currentMember.id, selectedDetail.id, nextSaved);
            setSelectedDetail(recruitmentService.getRecruitment(selectedDetail.id, currentMember.id));
            setStatusMessage(nextSaved ? '관심 목록에 저장했어요.' : '관심 목록에서 해제했어요.');
            setErrorMessage('');
          } catch (err) {
            setStatusMessage('');
            setErrorMessage(formatError(err));
          }
          return;
        }
        if (input === 'c') {
          if (!currentMember) {
            setStatusMessage('');
            setErrorMessage('로그인이 필요해요.');
            return;
          }
          if (
            selectedDetail.authorMemberId !== currentMember.id &&
            currentMember.role !== 'admin'
          ) {
            setStatusMessage('');
            setErrorMessage('본인이 작성한 모집글만 마감할 수 있어요.');
            return;
          }
          if (selectedDetail.recruitmentState === 'closed') {
            setStatusMessage('');
            setErrorMessage('이미 마감된 모집글이에요.');
            return;
          }
          setConfirmCloseOpen(true);
        }
        return;
      }

      const activeList = view === 'bookmarks' ? bookmarks : filteredItems;
      if (view === 'search' && searching) return;
      if (key.escape) {
        if (view === 'search' && searchQuery) {
          setSearchQuery('');
          setSelectedIndex(0);
          return;
        }
        if (view === 'bookmarks') {
          setView('search');
          return;
        }
        onBack();
        return;
      }
      if (view === 'search' && input === '/') {
        setSearching(true);
        return;
      }
      if (key.upArrow || input === 'k') {
        setSelectedIndex(prev => Math.max(0, prev - 1));
        return;
      }
      if (key.downArrow || input === 'j') {
        setSelectedIndex(prev => Math.min(Math.max(0, activeList.length - 1), prev + 1));
        return;
      }
      if (key.return) {
        const target = activeList[selectedIndex];
        if (!target) return;
        openDetailForItem(target.id, view === 'bookmarks' ? 'bookmarks' : 'search');
        return;
      }
      if (input === 'm') {
        if (!currentMember) {
          setStatusMessage('');
          setErrorMessage('로그인한 회원만 내 저장 목록을 조회할 수 있어요.');
          return;
        }
        setView(prev => (prev === 'bookmarks' ? 'search' : 'bookmarks'));
        return;
      }
      if (input === 'b') {
        const target = activeList[selectedIndex];
        if (!target) return;
        if (!currentMember) {
          setStatusMessage('');
          setErrorMessage('로그인한 회원만 관심 글을 저장할 수 있어요.');
          return;
        }
        try {
          const nextSaved = !target.isBookmarked;
          recruitmentService.setBookmark(currentMember.id, target.id, nextSaved);
          setStatusMessage(nextSaved ? '관심 목록에 저장했어요.' : '관심 목록에서 해제했어요.');
          setErrorMessage('');
          if (view === 'bookmarks') loadBookmarks();
          else loadList();
        } catch (err) {
          setStatusMessage('');
          setErrorMessage(formatError(err));
        }
        return;
      }
      if (view === 'search') {
        if (input === '1') setTypeFilter(prev => cycleNext(TYPE_CYCLE, prev));
        else if (input === '2') setModeFilter(prev => cycleNext(MODE_CYCLE, prev));
        else if (input === '3') setStateFilter(prev => cycleNext(STATE_CYCLE, prev));
        else if (input === 'w') {
          if (!currentMember) {
            setStatusMessage('');
            setErrorMessage('로그인한 회원만 모집글을 작성할 수 있어요.');
            return;
          }
          resetCreateForm();
          setView('create');
        }
      }
    },
    { isActive: active && !confirmCloseOpen },
  );

  if (confirmCloseOpen && selectedDetail) {
    return (
      <ModalBackdrop
        width={width}
        height={height}
        backgroundColor={tokens.surface.canvas}
        onDismiss={() => setConfirmCloseOpen(false)}
      >
        <ClickableBox zIndex={110} onClick={() => {}} onWheel={() => {}}>
          <ConfirmDialog
            tokens={tokens}
            active={active}
            destructive
            width={Math.min(56, Math.max(36, width - 6))}
            title="모집 마감 확인"
            message={`"${truncateByWidth(selectedDetail.title, 36)}" 모집을 마감할까요? 마감 후에는 되돌릴 수 없습니다.`}
            confirmLabel="모집 마감"
            cancelLabel="취소"
            onConfirm={confirmCloseRecruitment}
            onCancel={() => setConfirmCloseOpen(false)}
          />
        </ClickableBox>
      </ModalBackdrop>
    );
  }

  const activeList = view === 'bookmarks' ? bookmarks : filteredItems;
  const previewItem: RecruitmentPostRecord | null = activeList[selectedIndex] ?? null;
  const previewInnerWidth = Math.max(16, previewColWidth - 2);
  const previewBodyBudget = Math.max(2, (view === 'search' ? searchListVisibleCount : bookmarksListVisibleCount) - 12);
  const previewBodyLines = previewItem
    ? wrapLinesByWidth(previewItem.body, previewInnerWidth)
    : [];
  const previewTruncated = previewBodyLines.length > previewBodyBudget;
  const renderedPreviewBody = previewTruncated
    ? previewBodyLines.slice(0, Math.max(1, previewBodyBudget - 1))
    : previewBodyLines;

  const renderPreviewPane = (boxHeight: number) => (
    <Box
      flexDirection="column"
      width={previewColWidth}
      height={boxHeight}
      paddingX={1}
      backgroundColor={tokens.surface.card}
      overflow="hidden"
    >
      <SectionHeader
        tokens={tokens}
        title="모집 미리보기"
        meta={previewItem ? `@${previewItem.authorNickname}` : undefined}
      />
      {previewItem ? (
        <Box flexDirection="column" flexGrow={1} overflow="hidden">
          <Box justifyContent="space-between" overflow="hidden">
            <Text bold color={tokens.accent.primary} wrap="truncate-end">
              {truncateByWidth(previewItem.title, Math.max(8, previewInnerWidth - 20))}
            </Text>
            <Box flexDirection="row" gap={1} flexShrink={0}>
              <PillTag
                tokens={tokens}
                tone="accent"
                label={formatRecruitmentType(previewItem.recruitmentType)}
              />
              <StatusBadge
                tokens={tokens}
                tone={previewItem.recruitmentState === 'open' ? 'success' : 'muted'}
                label={previewItem.recruitmentState === 'open' ? '모집중' : '마감'}
              />
            </Box>
          </Box>
          <Divider tokens={tokens} width={previewInnerWidth} />
          <KeyValueRow
            tokens={tokens}
            label="진행"
            value={previewItem.progressNote}
            maxWidth={previewInnerWidth}
          />
          <KeyValueRow
            tokens={tokens}
            label="역할"
            value={previewItem.roles.join(', ') || '-'}
            maxWidth={previewInnerWidth}
          />
          <Box flexDirection="row" gap={1} overflow="hidden">
            <Box flexShrink={0}>
              <Text color={tokens.ink.ink3}>{padByWidth('기술', 10)} </Text>
            </Box>
            {fitSkillChips(
              previewItem.requiredSkills,
              previewItem.noSkillRequired,
              Math.max(10, previewInnerWidth - 12),
            ).chips.map((chip, idx) => (
              <PillTag key={`${chip.label}-${idx}`} tokens={tokens} tone={chip.tone} label={chip.label} />
            ))}
          </Box>
          <KeyValueRow
            tokens={tokens}
            label="기간/시간"
            value={`${previewItem.participationPeriod} / ${previewItem.weeklyTime}`}
            maxWidth={previewInnerWidth}
          />
          <KeyValueRow
            tokens={tokens}
            label="방식"
            value={`${previewItem.participationMode}${previewItem.region ? ` (${previewItem.region})` : ''}`}
            maxWidth={previewInnerWidth}
          />
          <KeyValueRow
            tokens={tokens}
            label="마감일"
            value={previewItem.deadlineAt}
            maxWidth={previewInnerWidth}
          />
          <KeyValueRow
            tokens={tokens}
            label="연락처"
            value={previewItem.contactMethod}
            maxWidth={previewInnerWidth}
            valueColor={tokens.accent.primary}
          />
          <Divider tokens={tokens} width={previewInnerWidth} />
          <Box flexDirection="column" flexGrow={1} overflow="hidden">
            {renderedPreviewBody.map((line, i) => (
              <Text key={i} color={tokens.ink.ink2} wrap="truncate-end">
                {line || ' '}
              </Text>
            ))}
            {previewTruncated ? (
              <Text color={tokens.ink.ink4} wrap="truncate-end">
                … (Enter로 전체 보기)
              </Text>
            ) : null}
          </Box>
        </Box>
      ) : (
        <EmptyState tokens={tokens} title="선택된 모집글이 없습니다." />
      )}
    </Box>
  );

  const panelRightMeta =
    view === 'search'
      ? filteredItems.length > 0
        ? searchWindow.positionLabel
        : '0건'
      : view === 'bookmarks'
        ? bookmarks.length > 0
          ? bookmarksWindow.positionLabel
          : '0건'
        : view === 'create'
          ? `단계 ${wizardStep + 1}/${WIZARD_STEPS.length}`
          : view === 'detail' && selectedDetail && detailBodyLines.length > detailBodyHeight
            ? `${clampedDetailScroll + 1}-${Math.min(detailBodyLines.length, clampedDetailScroll + detailBodyHeight)}/${detailBodyLines.length}줄 ↑↓`
            : undefined;

  return (
    <Box flexDirection="column" width={width} height={height} overflow="hidden">
      <Panel
        tokens={tokens}
        title="RECRUITMENT · 프로젝트/공모전 모집"
        subtitle={
          view === 'bookmarks'
            ? '내 비공개 저장 목록'
            : view === 'create'
              ? '새 모집글 작성'
              : undefined
        }
        rightMeta={panelRightMeta}
        focused
        flexGrow={1}
      >
        {view === 'search' && (
          <Box flexDirection="column" flexGrow={1} overflow="hidden">
            <Box flexDirection="row" gap={1} overflow="hidden">
              <ActionButton
                tokens={tokens}
                shortcut="1"
                label={`유형:${typeFilter ? formatRecruitmentType(typeFilter) : '전체'}`}
                onClick={() => setTypeFilter(prev => cycleNext(TYPE_CYCLE, prev))}
              />
              <ActionButton
                tokens={tokens}
                shortcut="2"
                label={`방식:${modeFilter ?? '전체'}`}
                onClick={() => setModeFilter(prev => cycleNext(MODE_CYCLE, prev))}
              />
              <ActionButton
                tokens={tokens}
                shortcut="3"
                label={`상태:${stateFilter ?? '전체'}`}
                onClick={() => setStateFilter(prev => cycleNext(STATE_CYCLE, prev))}
              />
              <ActionButton
                tokens={tokens}
                shortcut="m"
                label="저장목록"
                onClick={() => {
                  if (!currentMember) {
                    setStatusMessage('');
                    setErrorMessage('로그인한 회원만 관심 모집글 목록을 볼 수 있어요.');
                    return;
                  }
                  setSearching(false);
                  setView('bookmarks');
                }}
              />
              <ActionButton
                tokens={tokens}
                shortcut="/"
                label="검색"
                active={searching || Boolean(searchQuery)}
                onClick={() => setSearching(true)}
              />
              <PillButton
                tokens={tokens}
                shortcut="w"
                label="새 모집글"
                primary
                onClick={() => {
                  if (!currentMember) {
                    setStatusMessage('');
                    setErrorMessage('로그인한 회원만 모집글을 작성할 수 있어요.');
                    return;
                  }
                  setSearching(false);
                  resetCreateForm();
                  setView('create');
                }}
              />
            </Box>
            {searching || searchQuery ? (
              <TextInput
                value={searchQuery}
                onChange={next => {
                  setSearchQuery(next);
                  setSelectedIndex(0);
                }}
                focused={active && searching && !confirmCloseOpen}
                prefix="/ 검색: "
                placeholder="제목, 기술 스택, 역할 검색..."
                rightHint="Enter 적용 · Esc 닫기"
                width={Math.max(24, width - 4)}
                tokens={tokens}
                onFocus={() => setSearching(true)}
                onSubmit={() => setSearching(false)}
                onEscape={() => {
                  setSearching(false);
                  if (!searchQuery.trim()) setSearchQuery('');
                }}
              />
            ) : null}
            <Divider tokens={tokens} width={Math.max(20, width - 6)} />
            <Box flexDirection="row" height={searchListVisibleCount} overflow="hidden">
              <ClickableBox
                flexDirection="column"
                width={splitMode ? listColWidth : undefined}
                flexGrow={splitMode ? 0 : 1}
                height={searchListVisibleCount}
                paddingX={splitMode ? 1 : 0}
                overflow="hidden"
                onWheel={dir => {
                  setSelectedIndex(prev =>
                    Math.max(0, Math.min(Math.max(0, filteredItems.length - 1), prev + dir)),
                  );
                }}
              >
                {filteredItems.length === 0 ? (
                  <EmptyState
                    tokens={tokens}
                    title={searchQuery ? `"${searchQuery}" 검색 결과가 없어요.` : '조건에 맞는 모집글이 없어요.'}
                    hint="1/2/3 키로 필터를 변경하거나 w 키로 새 모집글을 작성해 보세요."
                  />
                ) : (
                  filteredItems.slice(searchWindow.start, searchWindow.end).map((item, idx) => {
                    const actualIdx = searchWindow.start + idx;
                    const dday = formatDdayKst(item.deadlineAt);
                    const rightBadge =
                      item.recruitmentState === 'open'
                        ? `${dday.label} · 모집중`
                        : '마감';
                    return (
                      <ListRow
                        key={item.id}
                        tokens={tokens}
                        selected={actualIdx === selectedIndex}
                        primary={`${item.isBookmarked ? `${GLYPHS.pin} ` : ''}[${formatRecruitmentType(item.recruitmentType)}] ${item.title}`}
                        secondary={`${item.participationMode}${item.region ? `(${item.region})` : ''}`}
                        right={rightBadge}
                        width={splitMode ? listColWidth - 2 : width - 4}
                        onClick={() => {
                          setSelectedIndex(actualIdx);
                          openDetailForItem(item.id, 'search');
                        }}
                      />
                    );
                  })
                )}
              </ClickableBox>
              {splitMode ? renderPreviewPane(searchListVisibleCount) : null}
            </Box>
            <Box marginTop={1} flexDirection="row" justifyContent="space-between" gap={1} overflow="hidden">
              <Box flexDirection="row" gap={1} flexShrink={0}>
                <PillButton
                  tokens={tokens}
                  shortcut="Enter"
                  label="상세보기"
                  primary
                  onClick={() => {
                    const target = filteredItems[selectedIndex];
                    if (target) openDetailForItem(target.id, 'search');
                  }}
                />
                <PillButton
                  tokens={tokens}
                  shortcut="w"
                  label="새 모집글"
                  onClick={() => {
                    if (!currentMember) {
                      setStatusMessage('');
                      setErrorMessage('로그인한 회원만 모집글을 작성할 수 있어요.');
                      return;
                    }
                    resetCreateForm();
                    setView('create');
                  }}
                />
              </Box>
              <Text color={tokens.ink.ink4} wrap="truncate-end">
                1/2/3 필터 {GLYPHS.separator} ↑↓ 선택 {GLYPHS.separator} b 북마크 {GLYPHS.separator} m 저장목록 {GLYPHS.separator} Esc 복귀
              </Text>
            </Box>
          </Box>
        )}

        {view === 'bookmarks' && (
          <Box flexDirection="column" flexGrow={1} overflow="hidden">
            <Box flexDirection="row" height={bookmarksListVisibleCount} overflow="hidden">
              <ClickableBox
                flexDirection="column"
                width={splitMode ? listColWidth : undefined}
                flexGrow={splitMode ? 0 : 1}
                height={bookmarksListVisibleCount}
                paddingX={splitMode ? 1 : 0}
                overflow="hidden"
                onWheel={dir => {
                  setSelectedIndex(prev =>
                    Math.max(0, Math.min(Math.max(0, bookmarks.length - 1), prev + dir)),
                  );
                }}
              >
                {bookmarks.length === 0 ? (
                  <EmptyState
                    tokens={tokens}
                    title="저장한 관심 모집글이 없어요."
                    hint="모집 목록에서 b 키로 저장할 수 있습니다."
                  />
                ) : (
                  bookmarks.slice(bookmarksWindow.start, bookmarksWindow.end).map((item, idx) => {
                    const actualIdx = bookmarksWindow.start + idx;
                    return (
                      <ListRow
                        key={item.id}
                        tokens={tokens}
                        selected={actualIdx === selectedIndex}
                        primary={`${GLYPHS.pin} ${item.title}`}
                        secondary={item.recruitmentType}
                        right={item.recruitmentState === 'open' ? '모집중' : '마감'}
                        width={splitMode ? listColWidth - 2 : width - 4}
                        onClick={() => {
                          setSelectedIndex(actualIdx);
                          openDetailForItem(item.id, 'bookmarks');
                        }}
                      />
                    );
                  })
                )}
              </ClickableBox>
              {splitMode ? renderPreviewPane(bookmarksListVisibleCount) : null}
            </Box>
            <Box marginTop={1} flexDirection="row" gap={1} overflow="hidden">
              <PillButton
                tokens={tokens}
                shortcut="Enter"
                label="상세보기"
                primary
                onClick={() => {
                  const target = bookmarks[selectedIndex];
                  if (target) openDetailForItem(target.id, 'bookmarks');
                }}
              />
              <ActionButton
                tokens={tokens}
                shortcut="m/Esc"
                label="전체목록"
                onClick={() => setView('search')}
              />
              <Text color={tokens.ink.ink4} wrap="truncate-end">
                ↑↓ 선택 {GLYPHS.separator} b 저장해제
              </Text>
            </Box>
          </Box>
        )}

        {view === 'detail' && selectedDetail && (
          <Box flexDirection="column" flexGrow={1} overflow="hidden">
            <Box justifyContent="space-between" overflow="hidden">
              <Text color={tokens.accent.primary} bold wrap="truncate-end">
                {truncateByWidth(selectedDetail.title, Math.max(12, width - 28))}
              </Text>
              <Box flexDirection="row" gap={1} flexShrink={0}>
                <PillTag
                  tokens={tokens}
                  tone="accent"
                  label={formatRecruitmentType(selectedDetail.recruitmentType)}
                />
                {selectedDetail.recruitmentState === 'open' ? (
                  <PillTag
                    tokens={tokens}
                    tone={formatDdayKst(selectedDetail.deadlineAt).tone}
                    label={formatDdayKst(selectedDetail.deadlineAt).label}
                  />
                ) : null}
                <StatusBadge
                  tokens={tokens}
                  tone={selectedDetail.recruitmentState === 'open' ? 'success' : 'muted'}
                  label={selectedDetail.recruitmentState === 'open' ? '모집 중' : '마감'}
                />
              </Box>
            </Box>
            <Text color={tokens.ink.ink3} wrap="truncate-end">
              작성자: @{selectedDetail.authorNickname} {GLYPHS.dot} 마감일: {selectedDetail.deadlineAt}
            </Text>
            <Divider tokens={tokens} width={Math.max(20, width - 4)} />
            {wideDetail ? (
              <Box flexDirection="row" gap={2} flexGrow={1} overflow="hidden">
                <ClickableBox
                  flexDirection="column"
                  width={detailReadingWidth}
                  height={detailBodyHeight}
                  overflow="hidden"
                  onWheel={dir => {
                    setDetailScrollOffset(prev => Math.max(0, Math.min(maxDetailScroll, prev + dir)));
                  }}
                >
                  {detailBodyLines
                    .slice(clampedDetailScroll, clampedDetailScroll + detailBodyHeight)
                    .map((line, idx) => (
                      <Text key={clampedDetailScroll + idx} color={tokens.ink.ink1} wrap="truncate-end">
                        {line || ' '}
                      </Text>
                    ))}
                </ClickableBox>
                <Box
                  flexDirection="column"
                  width={detailMetaWidth}
                  backgroundColor={tokens.surface.card}
                  paddingX={1}
                  overflow="hidden"
                >
                  <SectionHeader tokens={tokens} title="모집 조건" />
                  <KeyValueRow tokens={tokens} label="진행" value={selectedDetail.progressNote} labelWidth={8} maxWidth={detailMetaWidth - 2} />
                  <KeyValueRow tokens={tokens} label="역할" value={selectedDetail.roles.join(', ')} labelWidth={8} maxWidth={detailMetaWidth - 2} />
                  <KeyValueRow
                    tokens={tokens}
                    label="기술"
                    value={selectedDetail.noSkillRequired ? '기술 무관' : selectedDetail.requiredSkills.join(', ') || '미지정'}
                    labelWidth={8}
                    maxWidth={detailMetaWidth - 2}
                  />
                  <KeyValueRow tokens={tokens} label="기간" value={selectedDetail.participationPeriod} labelWidth={8} maxWidth={detailMetaWidth - 2} />
                  <KeyValueRow tokens={tokens} label="시간" value={selectedDetail.weeklyTime} labelWidth={8} maxWidth={detailMetaWidth - 2} />
                  <KeyValueRow
                    tokens={tokens}
                    label="방식"
                    value={`${selectedDetail.participationMode}${selectedDetail.region ? ` (${selectedDetail.region})` : ''}`}
                    labelWidth={8}
                    maxWidth={detailMetaWidth - 2}
                  />
                  <KeyValueRow
                    tokens={tokens}
                    label="연락처"
                    value={selectedDetail.contactMethod}
                    labelWidth={8}
                    maxWidth={detailMetaWidth - 2}
                    valueColor={tokens.accent.primary}
                  />
                </Box>
              </Box>
            ) : (
              <Box flexDirection="column" width={detailReadingWidth} flexGrow={1} overflow="hidden">
                <KeyValueRow tokens={tokens} label="진행 상태" value={selectedDetail.progressNote} maxWidth={detailReadingWidth} />
                <KeyValueRow tokens={tokens} label="모집 역할" value={selectedDetail.roles.join(', ')} maxWidth={detailReadingWidth} />
                <Box flexDirection="row" gap={1} overflow="hidden">
                  <Box flexShrink={0}>
                    <Text color={tokens.ink.ink3}>{padByWidth('필요 기술', 10)} </Text>
                  </Box>
                  {fitSkillChips(
                    selectedDetail.requiredSkills,
                    selectedDetail.noSkillRequired,
                    Math.max(12, detailReadingWidth - 12),
                  ).chips.map((chip, idx) => (
                    <PillTag key={`${chip.label}-${idx}`} tokens={tokens} tone={chip.tone} label={chip.label} />
                  ))}
                </Box>
                <KeyValueRow tokens={tokens} label="기간/시간" value={`${selectedDetail.participationPeriod} / ${selectedDetail.weeklyTime}`} maxWidth={detailReadingWidth} />
                <KeyValueRow tokens={tokens} label="참여 방식" value={`${selectedDetail.participationMode}${selectedDetail.region ? ` (${selectedDetail.region})` : ''}`} maxWidth={detailReadingWidth} />
                <KeyValueRow tokens={tokens} label="연락 수단" value={selectedDetail.contactMethod} maxWidth={detailReadingWidth} valueColor={tokens.accent.primary} />
                <Divider tokens={tokens} width={detailReadingWidth} />
                <ClickableBox
                  flexDirection="column"
                  height={detailBodyHeight}
                  overflow="hidden"
                  onWheel={dir => {
                    setDetailScrollOffset(prev => Math.max(0, Math.min(maxDetailScroll, prev + dir)));
                  }}
                >
                  {detailBodyLines
                    .slice(clampedDetailScroll, clampedDetailScroll + detailBodyHeight)
                    .map((line, idx) => (
                      <Text key={clampedDetailScroll + idx} color={tokens.ink.ink1} wrap="truncate-end">
                        {line || ' '}
                      </Text>
                    ))}
                </ClickableBox>
              </Box>
            )}
            <Box flexDirection="row" gap={1} overflow="hidden">
              <ActionButton
                tokens={tokens}
                shortcut="b"
                label={selectedDetail.isBookmarked ? '북마크 해제' : '북마크 저장'}
                onClick={() => {
                  if (!currentMember) {
                    setStatusMessage('');
                    setErrorMessage('로그인한 회원만 관심 글을 저장할 수 있어요.');
                    return;
                  }
                  try {
                    const nextSaved = !selectedDetail.isBookmarked;
                    recruitmentService.setBookmark(currentMember.id, selectedDetail.id, nextSaved);
                    setSelectedDetail(
                      recruitmentService.getRecruitment(selectedDetail.id, currentMember.id),
                    );
                    setStatusMessage(nextSaved ? '관심 목록에 저장했어요.' : '관심 목록에서 해제했어요.');
                    setErrorMessage('');
                  } catch (err) {
                    setStatusMessage('');
                    setErrorMessage(formatError(err));
                  }
                }}
              />
              {canCloseRecruitment ? (
                <ActionButton
                  tokens={tokens}
                  shortcut="c"
                  label="작성자 마감"
                  tone="danger"
                  onClick={() => setConfirmCloseOpen(true)}
                />
              ) : null}
              <ActionButton
                tokens={tokens}
                shortcut="Esc"
                label="목록으로"
                onClick={() => {
                  setView(detailReturnView);
                  if (detailReturnView === 'bookmarks') loadBookmarks();
                  else loadList();
                }}
              />
            </Box>
          </Box>
        )}

        {view === 'create' && (() => {
          const wizardWidth = Math.min(80, Math.max(30, width - 4));
          const focusField = (f: CreateField) => {
            const idx = currentStepFields.indexOf(f);
            if (idx >= 0) setFieldIndex(idx);
          };
          const advanceField = () => {
            if (fieldIndex < currentStepFields.length - 1) {
              setFieldIndex(fieldIndex + 1);
            } else if (wizardStep < WIZARD_STEPS.length - 1) {
              goToStep(wizardStep + 1);
            }
          };

          return (
            <Box flexDirection="column" flexGrow={1} overflow="hidden">
              {/* 3-Step Wizard Stepper */}
              <Box flexDirection="row" gap={1} overflow="hidden">
                {WIZARD_STEPS.map((st, idx) => (
                  <ActionButton
                    key={st.title}
                    tokens={tokens}
                    label={st.title}
                    active={idx === wizardStep}
                    tone={idx === wizardStep ? 'accent' : 'default'}
                    onClick={() => goToStep(idx)}
                  />
                ))}
              </Box>
              <Divider tokens={tokens} width={Math.max(20, width - 6)} />

              <Box flexDirection="column" flexGrow={1} gap={0} overflow="hidden">
                {wizardStep === 0 && (
                  <>
                    <Text color={activeField === 'title' ? tokens.accent.primary : tokens.ink.ink3} bold={activeField === 'title'}>
                      제목 *
                    </Text>
                    <TextInput
                      value={title}
                      onChange={setTitle}
                      focused={active && !confirmCloseOpen && activeField === 'title'}
                      placeholder="모집글 제목을 입력하세요"
                      maxLength={100}
                      showCounter
                      width={wizardWidth}
                      tokens={tokens}
                      onFocus={() => focusField('title')}
                      onSubmit={advanceField}
                    />
                    <Box flexDirection="row" gap={1} marginTop={1} overflow="hidden">
                      <Text color={activeField === 'recruitmentType' ? tokens.accent.primary : tokens.ink.ink3} bold={activeField === 'recruitmentType'}>
                        유형 (Space/←→):
                      </Text>
                      {(['project', 'contest', 'hackathon'] as const).map(tId => (
                        <ActionButton
                          key={tId}
                          tokens={tokens}
                          shortcut={recruitmentType === tId ? GLYPHS.selected : GLYPHS.unselected}
                          label={formatRecruitmentType(tId)}
                          active={activeField === 'recruitmentType' && recruitmentType === tId}
                          tone={recruitmentType === tId ? 'accent' : 'default'}
                          onClick={() => {
                            focusField('recruitmentType');
                            setRecruitmentType(tId);
                          }}
                        />
                      ))}
                    </Box>
                    <Text color={activeField === 'progressNote' ? tokens.accent.primary : tokens.ink.ink3} bold={activeField === 'progressNote'}>
                      현재 진행 상태 *
                    </Text>
                    <TextInput
                      value={progressNote}
                      onChange={setProgressNote}
                      focused={active && !confirmCloseOpen && activeField === 'progressNote'}
                      placeholder="예: 기획 완료 / 프로토타입 개발 중"
                      maxLength={120}
                      width={wizardWidth}
                      tokens={tokens}
                      onFocus={() => focusField('progressNote')}
                      onSubmit={advanceField}
                    />
                    <Text color={activeField === 'body' ? tokens.accent.primary : tokens.ink.ink3} bold={activeField === 'body'}>
                      본문 * (Enter 줄바꿈)
                    </Text>
                    <MultilineInput
                      value={body}
                      onChange={setBody}
                      focused={active && !confirmCloseOpen && activeField === 'body'}
                      maxLength={10000}
                      visibleLines={Math.max(3, height - 16 - (hasBanner ? 1 : 0))}
                      width={wizardWidth}
                      tokens={tokens}
                      onFocus={() => focusField('body')}
                    />
                  </>
                )}

                {wizardStep === 1 && (
                  <>
                    <Text color={activeField === 'roles' ? tokens.accent.primary : tokens.ink.ink3} bold={activeField === 'roles'}>
                      모집 역할 * (쉼표 구분)
                    </Text>
                    <TextInput
                      value={rolesText}
                      onChange={setRolesText}
                      focused={active && !confirmCloseOpen && activeField === 'roles'}
                      placeholder="예: 프론트엔드, 백엔드, 디자이너"
                      width={wizardWidth}
                      tokens={tokens}
                      onFocus={() => focusField('roles')}
                      onSubmit={advanceField}
                    />
                    <Text color={activeField === 'requiredSkills' ? tokens.accent.primary : tokens.ink.ink3} bold={activeField === 'requiredSkills'}>
                      필요 기술 (쉼표 구분)
                    </Text>
                    <TextInput
                      value={skillsText}
                      onChange={setSkillsText}
                      focused={active && !confirmCloseOpen && activeField === 'requiredSkills'}
                      placeholder="예: TypeScript, Node.js, SQLite"
                      width={wizardWidth}
                      tokens={tokens}
                      onFocus={() => focusField('requiredSkills')}
                      onSubmit={advanceField}
                    />
                    <Box flexDirection="row" gap={1} overflow="hidden">
                      <ActionButton
                        tokens={tokens}
                        shortcut={noSkillRequired ? '[x]' : '[ ]'}
                        label="기술 무관 (Space 토글)"
                        active={activeField === 'noSkillRequired'}
                        tone={noSkillRequired ? 'accent' : 'default'}
                        onClick={() => {
                          focusField('noSkillRequired');
                          setNoSkillRequired(prev => !prev);
                        }}
                      />
                    </Box>
                    <Text color={activeField === 'participationPeriod' ? tokens.accent.primary : tokens.ink.ink3} bold={activeField === 'participationPeriod'}>
                      참여 기간 *
                    </Text>
                    <TextInput
                      value={participationPeriod}
                      onChange={setParticipationPeriod}
                      focused={active && !confirmCloseOpen && activeField === 'participationPeriod'}
                      placeholder="예: 2개월 / 2026.12 ~ 2027.02"
                      width={wizardWidth}
                      tokens={tokens}
                      onFocus={() => focusField('participationPeriod')}
                      onSubmit={advanceField}
                    />
                    <Text color={activeField === 'weeklyTime' ? tokens.accent.primary : tokens.ink.ink3} bold={activeField === 'weeklyTime'}>
                      주당 예상 시간 *
                    </Text>
                    <TextInput
                      value={weeklyTime}
                      onChange={setWeeklyTime}
                      focused={active && !confirmCloseOpen && activeField === 'weeklyTime'}
                      placeholder="예: 주 5~10시간"
                      width={wizardWidth}
                      tokens={tokens}
                      onFocus={() => focusField('weeklyTime')}
                      onSubmit={advanceField}
                    />
                    <Box flexDirection="row" gap={1} overflow="hidden">
                      <Text color={activeField === 'participationMode' ? tokens.accent.primary : tokens.ink.ink3} bold={activeField === 'participationMode'}>
                        방식 (Space/←→):
                      </Text>
                      {(['online', 'offline', 'hybrid'] as const).map(mId => (
                        <ActionButton
                          key={mId}
                          tokens={tokens}
                          shortcut={participationMode === mId ? GLYPHS.selected : GLYPHS.unselected}
                          label={mId}
                          active={activeField === 'participationMode' && participationMode === mId}
                          tone={participationMode === mId ? 'accent' : 'default'}
                          onClick={() => {
                            focusField('participationMode');
                            setParticipationMode(mId);
                          }}
                        />
                      ))}
                    </Box>
                    <Text color={activeField === 'region' ? tokens.accent.primary : tokens.ink.ink3} bold={activeField === 'region'}>
                      지역 (오프라인/혼합 필수)
                    </Text>
                    <TextInput
                      value={region}
                      onChange={setRegion}
                      focused={active && !confirmCloseOpen && activeField === 'region'}
                      placeholder="예: 서울 강남 / 온라인 무관"
                      width={wizardWidth}
                      tokens={tokens}
                      onFocus={() => focusField('region')}
                      onSubmit={advanceField}
                    />
                  </>
                )}

                {wizardStep === 2 && (
                  <>
                    <Text color={activeField === 'deadlineAt' ? tokens.accent.primary : tokens.ink.ink3} bold={activeField === 'deadlineAt'}>
                      마감일 * (KST YYYY-MM-DD)
                    </Text>
                    <TextInput
                      value={deadlineAt}
                      onChange={setDeadlineAt}
                      focused={active && !confirmCloseOpen && activeField === 'deadlineAt'}
                      placeholder="예: 2026-12-31"
                      width={wizardWidth}
                      tokens={tokens}
                      onFocus={() => focusField('deadlineAt')}
                      onSubmit={advanceField}
                    />
                    <Box marginTop={1} flexDirection="column">
                      <Text color={activeField === 'contactMethod' ? tokens.accent.primary : tokens.ink.ink3} bold={activeField === 'contactMethod'}>
                        연락 수단 * (공개 노출)
                      </Text>
                      <TextInput
                        value={contactMethod}
                        onChange={setContactMethod}
                        focused={active && !confirmCloseOpen && activeField === 'contactMethod'}
                        placeholder="예: Discord @id / 오픈채팅 / 이메일"
                        width={wizardWidth}
                        tokens={tokens}
                        onFocus={() => focusField('contactMethod')}
                        onSubmit={advanceField}
                      />
                    </Box>
                    <Box marginTop={1} flexDirection="row">
                      <ActionButton
                        tokens={tokens}
                        shortcut={ackPublic ? '[x]' : '[ ]'}
                        label="공개 동의 * : 연락처 포함 전체 내용이 공개됩니다 (Space)"
                        active={activeField === 'ackPublic'}
                        tone={ackPublic ? 'accent' : 'default'}
                        onClick={() => {
                          focusField('ackPublic');
                          setAckPublic(prev => !prev);
                        }}
                      />
                    </Box>
                  </>
                )}
              </Box>

              <Box marginTop={1} flexDirection="row" gap={1} overflow="hidden">
                {wizardStep > 0 ? (
                  <ActionButton
                    tokens={tokens}
                    shortcut="Ctrl+P"
                    label="이전 단계"
                    onClick={() => goToStep(wizardStep - 1)}
                  />
                ) : null}
                {wizardStep < WIZARD_STEPS.length - 1 ? (
                  <PillButton
                    tokens={tokens}
                    shortcut="Ctrl+N"
                    label="다음 단계"
                    primary
                    onClick={() => goToStep(wizardStep + 1)}
                  />
                ) : null}
                <PillButton
                  tokens={tokens}
                  shortcut="Ctrl+S"
                  label="모집글 게시"
                  primary={wizardStep === WIZARD_STEPS.length - 1}
                  onClick={submitCreateForm}
                />
                <ActionButton
                  tokens={tokens}
                  shortcut="Esc"
                  label="취소"
                  onClick={() => {
                    setView('search');
                    setErrorMessage('');
                  }}
                />
              </Box>
            </Box>
          );
        })()}
      </Panel>

      {errorMessage ? (
        <NoticeBanner tokens={tokens} tone="error" message={errorMessage} />
      ) : statusMessage ? (
        <NoticeBanner tokens={tokens} tone="success" message={statusMessage} />
      ) : null}
    </Box>
  );
}
