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
import { GLYPHS, resolveDesignTokens } from '../design/tokens.js';

export interface RecruitmentScreenProps {
  recruitmentService: RecruitmentService;
  currentMember: MemberRecord | null;
  theme?: ServiceTheme;
  width?: number;
  height?: number;
  onBack: () => void;
}

type RecruitmentView = 'search' | 'bookmarks' | 'detail' | 'create';

const TYPE_CYCLE: Array<RecruitmentType | undefined> = [undefined, 'project', 'contest', 'hackathon'];
const MODE_CYCLE: Array<ParticipationMode | undefined> = [undefined, 'online', 'offline', 'hybrid'];
const STATE_CYCLE: Array<RecruitmentState | undefined> = [undefined, 'open', 'closed'];

const CREATE_FIELDS = [
  'title',
  'body',
  'recruitmentType',
  'progressNote',
  'roles',
  'requiredSkills',
  'noSkillRequired',
  'participationPeriod',
  'weeklyTime',
  'participationMode',
  'region',
  'contactMethod',
  'deadlineAt',
  'ackPublic',
] as const;

type CreateField = (typeof CREATE_FIELDS)[number];

function formatError(err: unknown): string {
  if (err instanceof ServiceError) return err.message;
  if (err instanceof Error) return err.message;
  return '요청을 처리하지 못했어요.';
}

function cycleNext<T>(list: T[], current: T): T {
  const idx = list.indexOf(current);
  return list[(idx + 1) % list.length]!;
}

export function RecruitmentScreen({
  recruitmentService,
  currentMember,
  theme = 'dark',
  width = 96,
  height = 26,
  onBack,
}: RecruitmentScreenProps) {
  const tokens = useMemo(() => resolveDesignTokens(theme), [theme]);
  const [view, setView] = useState<RecruitmentView>('search');
  const [typeFilter, setTypeFilter] = useState<RecruitmentType | undefined>(undefined);
  const [modeFilter, setModeFilter] = useState<ParticipationMode | undefined>(undefined);
  const [stateFilter, setStateFilter] = useState<RecruitmentState | undefined>(undefined);
  const [items, setItems] = useState<RecruitmentPostRecord[]>([]);
  const [bookmarks, setBookmarks] = useState<BookmarkedRecruitmentRecord[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [selectedDetail, setSelectedDetail] = useState<RecruitmentPostRecord | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  // Create form state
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

  const activeField: CreateField = CREATE_FIELDS[fieldIndex] ?? 'title';

  const loadList = useCallback(() => {
    try {
      const res = recruitmentService.searchRecruitments(
        {
          type: typeFilter,
          mode: modeFilter,
          state: stateFilter,
          limit: 20,
        },
        currentMember?.id ?? null,
      );
      setItems(res.items);
      setSelectedIndex(prev => Math.max(0, Math.min(prev, Math.max(0, res.items.length - 1))));
      setErrorMessage('');
    } catch (err) {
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
      setErrorMessage(formatError(err));
    }
  }, [recruitmentService, currentMember]);

  useEffect(() => {
    if (view === 'search') loadList();
    else if (view === 'bookmarks') loadBookmarks();
  }, [view, loadList, loadBookmarks]);

  useInput((input, key) => {
    if (view === 'create') {
      if (key.escape) {
        setView('search');
        setErrorMessage('');
        return;
      }
      if (key.tab) {
        setFieldIndex(prev =>
          key.shift
            ? (prev - 1 + CREATE_FIELDS.length) % CREATE_FIELDS.length
            : (prev + 1) % CREATE_FIELDS.length,
        );
        return;
      }
      if (key.ctrl && input === 's') {
        if (!currentMember) {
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
          setStatusMessage('모집글을 등록했어요.');
          setErrorMessage('');
          setView('detail');
        } catch (err) {
          setErrorMessage(formatError(err));
        }
        return;
      }
      if (activeField === 'recruitmentType' && (input === ' ' || key.return)) {
        setRecruitmentType(prev => cycleNext(['project', 'contest', 'hackathon'], prev));
        return;
      }
      if (activeField === 'participationMode' && (input === ' ' || key.return)) {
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
      if (key.backspace || key.delete) {
        const dropLast = (s: string) => s.slice(0, -1);
        if (activeField === 'title') setTitle(dropLast);
        else if (activeField === 'body') setBody(dropLast);
        else if (activeField === 'progressNote') setProgressNote(dropLast);
        else if (activeField === 'roles') setRolesText(dropLast);
        else if (activeField === 'requiredSkills') setSkillsText(dropLast);
        else if (activeField === 'participationPeriod') setParticipationPeriod(dropLast);
        else if (activeField === 'weeklyTime') setWeeklyTime(dropLast);
        else if (activeField === 'region') setRegion(dropLast);
        else if (activeField === 'contactMethod') setContactMethod(dropLast);
        else if (activeField === 'deadlineAt') setDeadlineAt(dropLast);
        return;
      }
      if (key.return) {
        if (activeField === 'body') setBody(prev => `${prev}\n`);
        else setFieldIndex(prev => (prev + 1) % CREATE_FIELDS.length);
        return;
      }
      if (input && !key.ctrl && !key.meta) {
        const append = (s: string) => s + input;
        if (activeField === 'title') setTitle(append);
        else if (activeField === 'body') setBody(append);
        else if (activeField === 'progressNote') setProgressNote(append);
        else if (activeField === 'roles') setRolesText(append);
        else if (activeField === 'requiredSkills') setSkillsText(append);
        else if (activeField === 'participationPeriod') setParticipationPeriod(append);
        else if (activeField === 'weeklyTime') setWeeklyTime(append);
        else if (activeField === 'region') setRegion(append);
        else if (activeField === 'contactMethod') setContactMethod(append);
        else if (activeField === 'deadlineAt') setDeadlineAt(append);
      }
      return;
    }

    if (view === 'detail' && selectedDetail) {
      if (key.escape) {
        setView('search');
        loadList();
        return;
      }
      if (input === 'b') {
        if (!currentMember) {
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
          setErrorMessage(formatError(err));
        }
        return;
      }
      if (input === 'c') {
        if (!currentMember) {
          setErrorMessage('로그인이 필요해요.');
          return;
        }
        try {
          const closed = recruitmentService.closeRecruitment(currentMember.id, selectedDetail.id);
          setSelectedDetail(closed);
          setStatusMessage('모집을 마감했어요.');
          setErrorMessage('');
        } catch (err) {
          setErrorMessage(formatError(err));
        }
      }
      return;
    }

    const activeList = view === 'bookmarks' ? bookmarks : items;
    if (key.escape) {
      if (view === 'bookmarks') {
        setView('search');
        return;
      }
      onBack();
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
      try {
        setSelectedDetail(recruitmentService.getRecruitment(target.id, currentMember?.id ?? null));
        setView('detail');
        setErrorMessage('');
      } catch (err) {
        setErrorMessage(formatError(err));
      }
      return;
    }
    if (input === 'm') {
      if (!currentMember) {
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
        setErrorMessage('로그인한 회원만 관심 글을 저장할 수 있어요.');
        return;
      }
      try {
        const nextSaved = !target.isBookmarked;
        recruitmentService.setBookmark(currentMember.id, target.id, nextSaved);
        setStatusMessage(nextSaved ? '관심 목록에 저장했어요.' : '관심 목록에서 해제했어요.');
        if (view === 'bookmarks') loadBookmarks();
        else loadList();
      } catch (err) {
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
          setErrorMessage('로그인한 회원만 모집글을 작성할 수 있어요.');
          return;
        }
        setFieldIndex(0);
        setAckPublic(false);
        setView('create');
      }
    }
  });

  return (
    <Box flexDirection="column" width={width} height={height} overflow="hidden">
      <Panel
        tokens={tokens}
        title="RECRUITMENT · 프로젝트/공모전 모집"
        subtitle={view === 'bookmarks' ? '내 비공개 저장 목록' : undefined}
        rightMeta={view === 'search' ? `${items.length}건` : view === 'bookmarks' ? `${bookmarks.length}건` : undefined}
        focused
        flexGrow={1}
      >
        {view === 'search' && (
          <Box flexDirection="column" flexGrow={1}>
            <Box flexDirection="row" gap={1}>
              <ActionButton
                tokens={tokens}
                shortcut="1"
                label={`유형:${typeFilter ?? '전체'}`}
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
                    setErrorMessage('로그인한 회원만 관심 모집글 목록을 볼 수 있어요.');
                    return;
                  }
                  setView('bookmarks');
                }}
              />
            </Box>
            <Divider tokens={tokens} width={Math.max(20, width - 6)} />
            {items.length === 0 ? (
              <EmptyState
                tokens={tokens}
                title="조건에 맞는 모집글이 없어요."
                hint="1/2/3 키로 필터를 변경하거나 w 키로 새 모집글을 작성해 보세요."
              />
            ) : (
              items.slice(0, Math.max(4, height - 9)).map((item, idx) => (
                <ListRow
                  key={item.id}
                  tokens={tokens}
                  selected={idx === selectedIndex}
                  primary={`${item.isBookmarked ? `${GLYPHS.pin} ` : ''}[${item.recruitmentType}] ${item.title}`}
                  secondary={`${item.participationMode}${item.region ? `(${item.region})` : ''}`}
                  right={item.recruitmentState === 'open' ? '모집중' : '마감'}
                  width={width - 4}
                  onClick={() => {
                    setSelectedIndex(idx);
                    try {
                      setSelectedDetail(
                        recruitmentService.getRecruitment(item.id, currentMember?.id ?? null),
                      );
                      setView('detail');
                      setErrorMessage('');
                    } catch (err) {
                      setErrorMessage(formatError(err));
                    }
                  }}
                />
              ))
            )}
            <Box marginTop={1}>
              <Text color={tokens.fg.muted} wrap="truncate-end">
                1/2/3 필터 {GLYPHS.separator} ↑↓ 선택 {GLYPHS.separator} Enter 상세 {GLYPHS.separator} b 북마크{' '}
                {GLYPHS.separator} m 저장목록 {GLYPHS.separator} w 작성 {GLYPHS.separator} Esc 복귀
              </Text>
            </Box>
          </Box>
        )}

        {view === 'bookmarks' && (
          <Box flexDirection="column" flexGrow={1}>
            {bookmarks.length === 0 ? (
              <EmptyState tokens={tokens} title="저장한 관심 모집글이 없어요." hint="모집 목록에서 b 키로 저장할 수 있습니다." />
            ) : (
              bookmarks.slice(0, Math.max(4, height - 8)).map((item, idx) => (
                <ListRow
                  key={item.id}
                  tokens={tokens}
                  selected={idx === selectedIndex}
                  primary={`${GLYPHS.pin} ${item.title}`}
                  right={item.recruitmentState === 'open' ? '모집중' : '마감'}
                  width={width - 4}
                />
              ))
            )}
            <Box marginTop={1}>
              <Text color={tokens.fg.muted}>
                ↑↓ 선택 {GLYPHS.separator} Enter 상세 {GLYPHS.separator} b 저장해제 {GLYPHS.separator} m/Esc 목록
              </Text>
            </Box>
          </Box>
        )}

        {view === 'detail' && selectedDetail && (
          <Box flexDirection="column" flexGrow={1}>
            <Box justifyContent="space-between">
              <Text color={tokens.accent.primary} bold wrap="truncate-end">
                {selectedDetail.title}
              </Text>
              <StatusBadge
                tokens={tokens}
                tone={selectedDetail.recruitmentState === 'open' ? 'success' : 'muted'}
                label={selectedDetail.recruitmentState === 'open' ? '모집 중' : '마감'}
              />
            </Box>
            <Text color={tokens.fg.muted}>
              작성자: @{selectedDetail.authorNickname} {GLYPHS.dot} 유형: {selectedDetail.recruitmentType}{' '}
              {GLYPHS.dot} 마감(UTC): {selectedDetail.deadlineAt}
            </Text>
            <Divider tokens={tokens} width={Math.max(20, width - 6)} />
            <Text color={tokens.fg.primary}>진행 상태: {selectedDetail.progressNote}</Text>
            <Text color={tokens.fg.primary}>모집 역할: {selectedDetail.roles.join(', ')}</Text>
            <Text color={tokens.fg.primary}>
              필요 기술: {selectedDetail.noSkillRequired ? '기술 무관' : selectedDetail.requiredSkills.join(', ')}
            </Text>
            <Text color={tokens.fg.primary}>
              참여 기간/시간: {selectedDetail.participationPeriod} / {selectedDetail.weeklyTime}
            </Text>
            <Text color={tokens.fg.primary}>
              참여 방식: {selectedDetail.participationMode}
              {selectedDetail.region ? ` (${selectedDetail.region})` : ''}
            </Text>
            <Text color={tokens.accent.primary}>연락 수단(공개): {selectedDetail.contactMethod}</Text>
            <Box marginY={1} flexGrow={1}>
              <Text color={tokens.fg.secondary} wrap="wrap">
                {selectedDetail.body}
              </Text>
            </Box>
            <Text color={tokens.fg.muted}>
              b {selectedDetail.isBookmarked ? '북마크 해제' : '북마크 저장'} {GLYPHS.separator} c 작성자 마감{' '}
              {GLYPHS.separator} Esc 목록으로
            </Text>
          </Box>
        )}

        {view === 'create' && (
          <Box flexDirection="column" flexGrow={1}>
            <Text color={tokens.accent.primary} bold>
              새 모집글 작성 (연락처 포함 전체 공개)
            </Text>
            <Text color={activeField === 'title' ? tokens.accent.primary : tokens.fg.primary}>
              제목: {title}
            </Text>
            <Text color={activeField === 'body' ? tokens.accent.primary : tokens.fg.primary}>
              본문: {body}
            </Text>
            <Text color={activeField === 'recruitmentType' ? tokens.accent.primary : tokens.fg.primary}>
              유형(Space 전환): {recruitmentType}
            </Text>
            <Text color={activeField === 'progressNote' ? tokens.accent.primary : tokens.fg.primary}>
              진행 상태: {progressNote}
            </Text>
            <Text color={activeField === 'roles' ? tokens.accent.primary : tokens.fg.primary}>
              역할(쉼표 구분): {rolesText}
            </Text>
            <Text color={activeField === 'requiredSkills' ? tokens.accent.primary : tokens.fg.primary}>
              기술(쉼표 구분): {skillsText}
            </Text>
            <Text color={activeField === 'noSkillRequired' ? tokens.accent.primary : tokens.fg.primary}>
              기술 무관(Space): [{noSkillRequired ? 'x' : ' '}]
            </Text>
            <Text color={activeField === 'participationPeriod' ? tokens.accent.primary : tokens.fg.primary}>
              참여 기간: {participationPeriod}
            </Text>
            <Text color={activeField === 'weeklyTime' ? tokens.accent.primary : tokens.fg.primary}>
              주당 시간: {weeklyTime}
            </Text>
            <Text color={activeField === 'participationMode' ? tokens.accent.primary : tokens.fg.primary}>
              방식(Space 전환): {participationMode}
            </Text>
            <Text color={activeField === 'region' ? tokens.accent.primary : tokens.fg.primary}>
              지역(오프라인/혼합 필수): {region}
            </Text>
            <Text color={activeField === 'contactMethod' ? tokens.accent.primary : tokens.fg.primary}>
              연락 수단: {contactMethod}
            </Text>
            <Text color={activeField === 'deadlineAt' ? tokens.accent.primary : tokens.fg.primary}>
              마감일(KST YYYY-MM-DD): {deadlineAt}
            </Text>
            <Text color={activeField === 'ackPublic' ? tokens.accent.primary : tokens.fg.primary}>
              공개 동의(Space): [{ackPublic ? 'x' : ' '}] 연락처 포함 전체 내용이 공개됩니다.
            </Text>
            <Text color={tokens.fg.muted}>
              Tab 다음 항목 {GLYPHS.separator} Ctrl+S 게시 {GLYPHS.separator} Esc 취소
            </Text>
          </Box>
        )}
      </Panel>

      {errorMessage ? (
        <NoticeBanner tokens={tokens} tone="error" message={errorMessage} />
      ) : statusMessage ? (
        <NoticeBanner tokens={tokens} tone="success" message={statusMessage} />
      ) : null}
    </Box>
  );
}
