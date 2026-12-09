import { useMemo, useState } from 'react';
import { Box, Text, useInput, usePaste, useStdout } from 'ink';
import type { AuthService, MemberRecord, SignupResult } from '../../core/auth-service.js';
import { toServiceError } from '../../core/errors.js';
import { inputActions } from '../../ui/Input.js';
import { SecretInput } from '../components/SecretInput.js';
import type { ThemePalette } from '../components/Themes.js';
import {
  ClickableBox,
  copyToTerminalClipboard,
  usePauseMouseCapture,
} from '../design/pointer.js';
import {
  ActionButton,
  Divider,
  KeyHintBar,
  KeyValueRow,
  NoticeBanner,
  Panel,
  PillButton,
  PillTag,
  StatusBadge,
  TabBar,
  type KeyHint,
  type TabBarItem,
} from '../design/primitives.js';
import {
  displayWidth,
  dropLastGrapheme,
  GLYPHS,
  resolveDesignTokens,
  sliceByWidth,
  truncateByWidth,
  type SemanticTokens,
} from '../design/tokens.js';

export type AuthGateMode = 'guest' | 'login' | 'signup' | 'recover';

export interface AccountRecoveryInput {
  loginId: string;
  recoveryCode: string;
  newPassword: string;
}

export interface AccountRecoveryResult {
  recoveryCode?: string;
}

export interface AuthGateScreenProps {
  authService: AuthService;
  width: number;
  height: number;
  theme?: ThemePalette;
  tokens?: SemanticTokens;
  onlineCount?: number;
  focusCount?: number;
  active?: boolean;
  onCycleTheme?: () => void;
  onAuthenticated: (member: MemberRecord) => void;
  onGuestEnter: () => void;
  onRecover?: (input: AccountRecoveryInput) => AccountRecoveryResult | void;
  onExit?: () => void;
}

const HERO_LOGO_LINES = [
  '▀█▀ █▀▀ █▀█ █▀▄▀█ █ █▄ █ ▄▀█ █',
  ' █  ██▄ █▀▄ █ ▀ █ █ █ ▀█ █▀█ █▄▄',
  '█ █ █ █▀█ █▀█ █   █▀▄',
  '▀▄▀▄▀ █▄█ █▀▄ █▄▄ █▄▀',
] as const;

const MODE_TABS: readonly TabBarItem[] = [
  { id: 'guest', shortcut: '1', label: '게스트 둘러보기', compactLabel: '게스트' },
  { id: 'login', shortcut: '2', label: '로그인', compactLabel: '로그인' },
  { id: 'signup', shortcut: '3', label: '회원가입', compactLabel: '가입' },
  { id: 'recover', shortcut: '4', label: '계정 복구', compactLabel: '복구' },
];

const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/gu;

function SingleLineField({
  label,
  value,
  onChange,
  focused,
  placeholder,
  width = 36,
  compact = false,
  tokens,
  onFocus,
  onSubmit,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  focused: boolean;
  placeholder: string;
  width?: number;
  compact?: boolean;
  tokens: SemanticTokens;
  onFocus?: () => void;
  onSubmit?: () => void;
}) {
  usePaste(
    pasted => {
      if (!focused) return;
      const clean = pasted.replace(CONTROL_CHARS, '').normalize('NFC');
      if (clean) onChange(value + clean);
    },
    { isActive: focused },
  );

  useInput(
    (input, key) => {
      if (!focused) return;
      for (const action of inputActions(input, key)) {
        if (action.kind === 'submit') {
          onSubmit?.();
          return;
        }
        if (action.kind === 'backspace' || action.kind === 'delete') {
          if (value.length > 0) {
            onChange(dropLastGrapheme(value));
          }
          return;
        }
        if (action.kind === 'text') {
          const clean = action.text.replace(CONTROL_CHARS, '').normalize('NFC');
          if (clean) onChange(value + clean);
        }
      }
    },
    { isActive: focused },
  );

  const innerCols = Math.max(8, width - 4);
  const valueWidth = displayWidth(value);
  const clippedValue =
    valueWidth > innerCols - (focused ? 1 : 0)
      ? sliceByWidth(
          value,
          Math.max(0, valueWidth - (innerCols - (focused ? 1 : 0))),
          innerCols - (focused ? 1 : 0),
        )
      : value;

  const renderInner = () => {
    if (!value && !focused) {
      return (
        <Text color={tokens.ink.ink4} wrap="truncate-end">
          {truncateByWidth(placeholder, innerCols)}
        </Text>
      );
    }
    return (
      <Box overflow="hidden">
        <Text color={tokens.ink.ink1} wrap="truncate-end">
          {clippedValue}
        </Text>
        {focused ? (
          <Text inverse color={tokens.accent.primary}>
            {' '}
          </Text>
        ) : null}
      </Box>
    );
  };

  if (compact) {
    return (
      <Box flexDirection="column">
        <Text color={focused ? tokens.accent.primary : tokens.ink.ink3} bold={focused} wrap="truncate-end">
          {truncateByWidth(label, width)}
        </Text>
        <ClickableBox
          onClick={onFocus}
          flexDirection="row"
          width={width}
          backgroundColor={focused && !tokens.noColor ? tokens.surface.active : tokens.surface.card}
          paddingX={1}
          overflow="hidden"
        >
          <Text color={focused ? tokens.accent.primary : tokens.ink.ink4} bold={focused}>
            {focused ? `${GLYPHS.accentBar} ` : '  '}
          </Text>
          {renderInner()}
        </ClickableBox>
      </Box>
    );
  }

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
        {renderInner()}
      </ClickableBox>
    </Box>
  );
}

export function AuthGateScreen({
  authService,
  width,
  height,
  theme,
  tokens: providedTokens,
  onlineCount = 0,
  focusCount = 0,
  active = true,
  onCycleTheme,
  onAuthenticated,
  onGuestEnter,
  onRecover,
  onExit,
}: AuthGateScreenProps) {
  const t = useMemo(
    () => providedTokens ?? resolveDesignTokens(theme?.id ?? 'dark'),
    [providedTokens, theme?.id],
  );

  const [mode, setMode] = useState<AuthGateMode>('guest');
  const [focusIdx, setFocusIdx] = useState(0); // 0 = tab bar
  const [loginId, setLoginId] = useState('');
  const [nickname, setNickname] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [error, setError] = useState('');
  const [signupReceipt, setSignupReceipt] = useState<SignupResult | null>(null);
  const [recoveryReceipt, setRecoveryReceipt] = useState<{ loginId: string; recoveryCode?: string } | null>(null);
  const [copyNotice, setCopyNotice] = useState('');
  const { stdout } = useStdout();

  const isCompact = height < 28;
  const containerWidth = Math.max(40, Math.min(76, width - 4));
  const innerWidth = Math.max(32, containerWidth - 2);
  const fieldWidth = Math.max(28, Math.min(54, innerWidth - 2));

  // Pause terminal mouse capture while displaying a 1-time recovery code so users can freely drag-select it!
  usePauseMouseCapture(Boolean(signupReceipt || recoveryReceipt));

  const fieldsForMode = (): string[] => {
    switch (mode) {
      case 'guest':
        return ['tabs', 'enter'];
      case 'login':
        return ['tabs', 'loginId', 'password', 'submit'];
      case 'signup':
        return ['tabs', 'loginId', 'nickname', 'password', 'passwordConfirm', 'submit'];
      case 'recover':
        return ['tabs', 'loginId', 'recoveryCode', 'password', 'submit'];
    }
  };

  const fields = fieldsForMode();
  const activeField = fields[Math.min(focusIdx, fields.length - 1)] ?? 'tabs';

  const selectMode = (nextMode: AuthGateMode, moveToField: boolean) => {
    if (nextMode !== mode) {
      setPassword('');
      setPasswordConfirm('');
      setRecoveryCode('');
    }
    setMode(nextMode);
    setFocusIdx(moveToField ? 1 : 0);
    setError('');
  };

  const switchMode = (nextMode: AuthGateMode) => {
    selectMode(nextMode, true);
  };

  const handleSubmit = () => {
    setError('');
    try {
      if (mode === 'guest') {
        onGuestEnter();
        return;
      }
      if (mode === 'login') {
        const result = authService.login({ loginId, password });
        onAuthenticated(result.member);
        return;
      }
      if (mode === 'signup') {
        if (password !== passwordConfirm) {
          setError('비밀번호 확인이 일치하지 않아요.');
          return;
        }
        const created = authService.signup({ loginId, nickname, password });
        setSignupReceipt(created);
        return;
      }
      if (mode === 'recover') {
        if (!onRecover) {
          setError('현재 계정 복구를 이용할 수 없어요.');
          return;
        }
        const res = onRecover({ loginId, recoveryCode, newPassword: password });
        setRecoveryReceipt({ loginId, recoveryCode: res?.recoveryCode });
        setPassword('');
        setRecoveryCode('');
      }
    } catch (err) {
      setError(toServiceError(err).message);
    }
  };

  const handleCopyCode = (code: string | undefined, message: string) => {
    if (!code) return;
    if (copyToTerminalClipboard(stdout, code)) {
      setCopyNotice(message);
    }
  };

  const handleConfirmReceipt = () => {
    setCopyNotice('');
    if (signupReceipt) {
      onAuthenticated(signupReceipt.member);
      return;
    }
    if (recoveryReceipt) {
      setRecoveryReceipt(null);
      selectMode('login', true);
    }
  };

  useInput(
    (input, key) => {
      if (signupReceipt) {
        if (input === 'c' || input === 'C') {
          handleCopyCode(signupReceipt.recoveryCode, '복구 코드를 클립보드에 복사했습니다.');
          return;
        }
        if (key.return || input === ' ') {
          handleConfirmReceipt();
        }
        return;
      }

      if (recoveryReceipt) {
        if ((input === 'c' || input === 'C') && recoveryReceipt.recoveryCode) {
          handleCopyCode(recoveryReceipt.recoveryCode, '새 복구 코드를 클립보드에 복사했습니다.');
          return;
        }
        if (key.return || input === ' ') {
          handleConfirmReceipt();
        }
        return;
      }

      if (key.ctrl && input === 'c') {
        onExit?.();
        return;
      }

      if (key.tab) {
        const delta = key.shift ? -1 : 1;
        setFocusIdx(prev => (prev + delta + fields.length) % fields.length);
        return;
      }

      if (key.upArrow && activeField !== 'tabs') {
        setFocusIdx(prev => Math.max(0, prev - 1));
        return;
      }
      if (key.downArrow) {
        setFocusIdx(prev => Math.min(fields.length - 1, prev + 1));
        return;
      }

      if (activeField === 'tabs') {
        if (key.leftArrow || key.rightArrow) {
          const idx = MODE_TABS.findIndex(m => m.id === mode);
          const delta = key.leftArrow ? -1 : 1;
          const next = MODE_TABS[(idx + delta + MODE_TABS.length) % MODE_TABS.length]!;
          selectMode(next.id as AuthGateMode, false);
          return;
        }
        if (key.return) {
          if (mode === 'guest') onGuestEnter();
          else setFocusIdx(1);
          return;
        }
        if (input === '1') { switchMode('guest'); return; }
        if (input === '2') { switchMode('login'); return; }
        if (input === '3') { switchMode('signup'); return; }
        if (input === '4') { switchMode('recover'); return; }
        if ((input === 't' || input === 'T') && onCycleTheme) { onCycleTheme(); return; }
        if (input === 'q') { onExit?.(); return; }
      }

      if ((activeField === 'submit' || activeField === 'enter') && (input === 't' || input === 'T') && onCycleTheme) {
        onCycleTheme();
        return;
      }

      if ((activeField === 'submit' || activeField === 'enter') && key.return) {
        handleSubmit();
      }
    },
    { isActive: active },
  );

  if (signupReceipt) {
    return (
      <Box
        flexDirection="column"
        width={width}
        height={height}
        backgroundColor={t.surface.canvas}
        alignItems="center"
        justifyContent={height >= 28 ? 'center' : 'flex-start'}
        overflow="hidden"
      >
        <Panel
          tokens={t}
          variant="editorial"
          title={`회원가입 완료 ${GLYPHS.dot} @${signupReceipt.member.nickname} 님 환영합니다`}
          rightMeta={`슬롯 #${signupReceipt.personalSpace.gridSlot + 1}`}
          focused
          width={containerWidth}
          paddingX={1}
          paddingY={0}
        >
          <Divider tokens={t} width={innerWidth} />
          <Box marginTop={isCompact ? 0 : 1} flexDirection="column">
            <StatusBadge
              tokens={t}
              tone="warning"
              label="1회성 32자리 계정 복구 코드 (이번 한 번만 표시됩니다 — 안전하게 보관하세요)"
            />
            <Box
              marginTop={1}
              marginBottom={1}
              backgroundColor={t.surface.card}
              paddingX={2}
              paddingY={isCompact ? 0 : 1}
              overflow="hidden"
            >
              <Text bold color={t.accent.primary}>
                {signupReceipt.recoveryCode}
              </Text>
            </Box>
            <KeyValueRow
              tokens={t}
              label="개인 공간"
              value={`슬롯 #${signupReceipt.personalSpace.gridSlot + 1} 자동 생성됨`}
              labelWidth={10}
              maxWidth={innerWidth}
            />
            <KeyValueRow
              tokens={t}
              label="복사 안내"
              value="마우스 드래그 또는 c 키"
              labelWidth={10}
              maxWidth={innerWidth}
              valueColor={t.ink.ink3}
            />
          </Box>
          {copyNotice ? (
            <Box marginTop={1}>
              <NoticeBanner tokens={t} tone="success" message={copyNotice} />
            </Box>
          ) : null}
          <Box marginTop={1} gap={2} flexDirection="row">
            <ActionButton
              tokens={t}
              shortcut="c"
              label="복구 코드 복사"
              onClick={() =>
                handleCopyCode(signupReceipt.recoveryCode, '복구 코드를 클립보드에 복사했습니다.')
              }
            />
            <ActionButton
              tokens={t}
              shortcut="Enter"
              label="복구 코드 보관 완료 · 월드 입장"
              active
              tone="accent"
              onClick={handleConfirmReceipt}
            />
          </Box>
        </Panel>
      </Box>
    );
  }

  if (recoveryReceipt) {
    return (
      <Box
        flexDirection="column"
        width={width}
        height={height}
        backgroundColor={t.surface.canvas}
        alignItems="center"
        justifyContent={height >= 28 ? 'center' : 'flex-start'}
        overflow="hidden"
      >
        <Panel
          tokens={t}
          variant="editorial"
          title={`계정 복구 완료 ${GLYPHS.dot} ${recoveryReceipt.loginId}`}
          focused
          width={containerWidth}
          paddingX={1}
          paddingY={0}
        >
          <Divider tokens={t} width={innerWidth} />
          <Box marginTop={isCompact ? 0 : 1} flexDirection="column">
            <KeyValueRow
              tokens={t}
              label="처리 결과"
              value="비밀번호 변경 · 기존 세션 및 연동 자격 모두 해제됨"
              labelWidth={10}
              maxWidth={innerWidth}
              valueColor={t.status.success}
            />
            {recoveryReceipt.recoveryCode ? (
              <>
                <Box marginTop={1}>
                  <StatusBadge
                    tokens={t}
                    tone="warning"
                    label="새 1회성 32자리 계정 복구 코드 (이번 한 번만 표시됩니다)"
                  />
                </Box>
                <Box
                  marginTop={1}
                  marginBottom={1}
                  backgroundColor={t.surface.card}
                  paddingX={2}
                  paddingY={isCompact ? 0 : 1}
                  overflow="hidden"
                >
                  <Text bold color={t.accent.primary}>
                    {recoveryReceipt.recoveryCode}
                  </Text>
                </Box>
                <KeyValueRow
                  tokens={t}
                  label="복사 안내"
                  value="마우스 드래그 또는 c 키"
                  labelWidth={10}
                  maxWidth={innerWidth}
                  valueColor={t.ink.ink3}
                />
              </>
            ) : null}
          </Box>
          {copyNotice ? (
            <Box marginTop={1}>
              <NoticeBanner tokens={t} tone="success" message={copyNotice} />
            </Box>
          ) : null}
          <Box marginTop={1} gap={2} flexDirection="row">
            {recoveryReceipt.recoveryCode ? (
              <ActionButton
                tokens={t}
                shortcut="c"
                label="새 복구 코드 복사"
                onClick={() =>
                  handleCopyCode(
                    recoveryReceipt.recoveryCode,
                    '새 복구 코드를 클립보드에 복사했습니다.',
                  )
                }
              />
            ) : null}
            <ActionButton
              tokens={t}
              shortcut="Enter"
              label="확인 · 로그인 화면 이동"
              active
              tone="accent"
              onClick={handleConfirmReceipt}
            />
          </Box>
        </Panel>
      </Box>
    );
  }

  const footerHints: KeyHint[] = [
    { key: '1-4', label: '모드' },
    { key: 'Tab/↑↓', label: '이동' },
    ...(onCycleTheme ? [{ key: 't', label: '테마', onClick: onCycleTheme }] : []),
    { key: 'Enter', label: '접속' },
    { key: 'Ctrl+C', label: '종료', onClick: onExit },
  ];

  const isHeroSplit = width >= 100;
  const heroWidth = isHeroSplit ? Math.min(46, Math.floor(width * 0.44)) : 0;
  const formPaneWidth = isHeroSplit ? Math.max(46, width - heroWidth) : containerWidth;
  const formInnerWidth = Math.max(32, formPaneWidth - (isHeroSplit ? 6 : 2));
  const formFieldWidth = Math.max(28, Math.min(54, formInnerWidth - 2));
  const useFlatCompact = true;

  const renderFormBody = () => (
    <Box
      flexDirection="column"
      flexGrow={isCompact ? 1 : 0}
      paddingY={isCompact ? 0 : 1}
      gap={isCompact ? 0 : 1}
      overflow="hidden"
    >
      {mode === 'guest' && (
        <Box flexDirection="column" gap={1} marginTop={isCompact ? 1 : 0}>
          <Text color={t.ink.ink1} wrap="wrap">
            게스트 모드로 로비·카페·오픈소스 탐색·공개 개인 공간을 바로 둘러볼 수 있습니다.
          </Text>
          <Text color={t.ink.ink3} wrap="wrap">
            글쓰기·방명록·RoofTop 채팅·집중 시간 기록에는 회원가입 또는 로그인이 필요합니다.
          </Text>
          <Box marginTop={isCompact ? 0 : 1} flexDirection="row" gap={2}>
            <PillButton
              tokens={t}
              label="게스트로 월드 둘러보기"
              shortcut="Enter"
              primary
              focused={activeField === 'enter'}
              onClick={handleSubmit}
            />
          </Box>
        </Box>
      )}

      {mode === 'login' && (
        <Box flexDirection="column" gap={isCompact ? 0 : 1}>
          <SingleLineField
            label="아이디 (영문·숫자·_- 4~20자, 대소문자 무관)"
            value={loginId}
            onChange={setLoginId}
            focused={active && activeField === 'loginId'}
            placeholder="login_id"
            width={formFieldWidth}
            compact={useFlatCompact}
            tokens={t}
            onFocus={() => setFocusIdx(fields.indexOf('loginId'))}
            onSubmit={() => setFocusIdx(2)}
          />
          <Box flexDirection="column">
            <Text color={activeField === 'password' ? t.accent.primary : t.ink.ink3} bold={activeField === 'password'}>
              비밀번호
            </Text>
            <SecretInput
              value={password}
              onChange={setPassword}
              focused={active && activeField === 'password'}
              width={formFieldWidth}
              compact={useFlatCompact}
              tokens={t}
              onFocus={() => setFocusIdx(fields.indexOf('password'))}
              onSubmit={handleSubmit}
            />
          </Box>
          <Box marginTop={1} flexDirection="row" gap={2}>
            <PillButton
              tokens={t}
              label="로그인"
              shortcut="Enter"
              primary
              focused={activeField === 'submit'}
              onClick={handleSubmit}
            />
            <PillButton
              tokens={t}
              label="게스트 둘러보기"
              onClick={onGuestEnter}
            />
          </Box>
        </Box>
      )}

      {mode === 'signup' && (
        <Box flexDirection="column" gap={0}>
          <SingleLineField
            label="아이디 (영문·숫자·_- 4~20자)"
            value={loginId}
            onChange={setLoginId}
            focused={active && activeField === 'loginId'}
            placeholder="login_id"
            width={formFieldWidth}
            compact={useFlatCompact}
            tokens={t}
            onFocus={() => setFocusIdx(fields.indexOf('loginId'))}
            onSubmit={() => setFocusIdx(2)}
          />
          <SingleLineField
            label="닉네임 (한글·영문·숫자·_- 2~12자)"
            value={nickname}
            onChange={setNickname}
            focused={active && activeField === 'nickname'}
            placeholder="닉네임"
            width={formFieldWidth}
            compact={useFlatCompact}
            tokens={t}
            onFocus={() => setFocusIdx(fields.indexOf('nickname'))}
            onSubmit={() => setFocusIdx(3)}
          />
          <Box flexDirection="column">
            <Text color={activeField === 'password' ? t.accent.primary : t.ink.ink3} bold={activeField === 'password'} wrap="truncate-end">
              비밀번호 (ASCII 10~24자, 대/소문자·숫자·특수 3종+)
            </Text>
            <SecretInput
              value={password}
              onChange={setPassword}
              focused={active && activeField === 'password'}
              width={formFieldWidth}
              compact={useFlatCompact}
              tokens={t}
              onFocus={() => setFocusIdx(fields.indexOf('password'))}
              onSubmit={() => setFocusIdx(4)}
            />
          </Box>
          <Box flexDirection="column">
            <Text color={activeField === 'passwordConfirm' ? t.accent.primary : t.ink.ink3} bold={activeField === 'passwordConfirm'}>
              비밀번호 확인
            </Text>
            <SecretInput
              value={passwordConfirm}
              onChange={setPasswordConfirm}
              focused={active && activeField === 'passwordConfirm'}
              width={formFieldWidth}
              compact={useFlatCompact}
              tokens={t}
              onFocus={() => setFocusIdx(fields.indexOf('passwordConfirm'))}
              onSubmit={handleSubmit}
            />
          </Box>
          {(() => {
            const lenOk = password.length >= 10 && password.length <= 24;
            const classes =
              (/[A-Z]/.test(password) ? 1 : 0) +
              (/[a-z]/.test(password) ? 1 : 0) +
              (/[0-9]/.test(password) ? 1 : 0) +
              (/[^A-Za-z0-9]/.test(password) ? 1 : 0);
            const mixOk = classes >= 3;
            const matchOk = password.length > 0 && password === passwordConfirm;
            return (
              <Box flexDirection="row" gap={2} overflow="hidden">
                <Text color={lenOk ? t.status.success : t.ink.ink4}>
                  {lenOk ? GLYPHS.check : GLYPHS.offline} 10~24자
                </Text>
                <Text color={mixOk ? t.status.success : t.ink.ink4}>
                  {mixOk ? GLYPHS.check : GLYPHS.offline} 3종 조합
                </Text>
                <Text color={matchOk ? t.status.success : t.ink.ink4}>
                  {matchOk ? GLYPHS.check : GLYPHS.offline} 확인 일치
                </Text>
              </Box>
            );
          })()}
          <Box marginTop={1}>
            <PillButton
              tokens={t}
              label="회원가입 및 자동 로그인"
              shortcut="Enter"
              primary
              focused={activeField === 'submit'}
              onClick={handleSubmit}
            />
          </Box>
        </Box>
      )}

      {mode === 'recover' && (
        <Box flexDirection="column" gap={isCompact ? 0 : 1}>
          <SingleLineField
            label="아이디"
            value={loginId}
            onChange={setLoginId}
            focused={active && activeField === 'loginId'}
            placeholder="login_id"
            width={formFieldWidth}
            compact={useFlatCompact}
            tokens={t}
            onFocus={() => setFocusIdx(fields.indexOf('loginId'))}
            onSubmit={() => setFocusIdx(2)}
          />
          <Box flexDirection="column">
            <Text color={activeField === 'recoveryCode' ? t.accent.primary : t.ink.ink3} bold={activeField === 'recoveryCode'}>
              32자리 복구 코드
            </Text>
            <SecretInput
              value={recoveryCode}
              onChange={setRecoveryCode}
              focused={active && activeField === 'recoveryCode'}
              width={formFieldWidth}
              compact={useFlatCompact}
              tokens={t}
              onFocus={() => setFocusIdx(fields.indexOf('recoveryCode'))}
              onSubmit={() => setFocusIdx(3)}
            />
          </Box>
          <Box flexDirection="column">
            <Text color={activeField === 'password' ? t.accent.primary : t.ink.ink3} bold={activeField === 'password'}>
              새 비밀번호
            </Text>
            <SecretInput
              value={password}
              onChange={setPassword}
              focused={active && activeField === 'password'}
              width={formFieldWidth}
              compact={useFlatCompact}
              tokens={t}
              onFocus={() => setFocusIdx(fields.indexOf('password'))}
              onSubmit={handleSubmit}
            />
          </Box>
          <Box marginTop={1}>
            <PillButton
              tokens={t}
              label="계정 복구 실행"
              shortcut="Enter"
              primary
              focused={activeField === 'submit'}
              onClick={handleSubmit}
            />
          </Box>
        </Box>
      )}

      {error ? (
        <Box marginTop={isCompact ? 0 : 1}>
          <NoticeBanner tokens={t} tone="error" message={error} />
        </Box>
      ) : null}
    </Box>
  );

  if (isHeroSplit) {
    const bodyHeight = Math.max(16, height - 1);
    return (
      <Box
        flexDirection="column"
        width={width}
        height={height}
        backgroundColor={t.surface.canvas}
        overflow="hidden"
      >
        <Box flexDirection="row" width={width} height={bodyHeight} overflow="hidden">
          <Box
            flexDirection="column"
            width={heroWidth}
            height={bodyHeight}
            backgroundColor={t.surface.rail}
            paddingX={3}
            paddingY={2}
            justifyContent="space-between"
            overflow="hidden"
          >
            <Box flexDirection="column">
              <Text color={t.ink.ink4}>
                {GLYPHS.diamond} TERMINAL WORLD {GLYPHS.dot} 접속 게이트
              </Text>
              <Box flexDirection="column" marginTop={1}>
                {HERO_LOGO_LINES.map((line, i) => (
                  <Text key={i} bold color={t.accent.primary} wrap="truncate-end">
                    {line}
                  </Text>
                ))}
              </Box>
            </Box>

            <Box flexDirection="column" gap={1}>
              <Text color={t.ink.ink2} wrap="truncate-end">
                <Text color={t.status.success}>{GLYPHS.online} {onlineCount} 온라인</Text>
                {' '}
                <Text color={t.ink.ink4}>{GLYPHS.dot}</Text>
                {' '}
                <Text color={t.accent.secondary}>{GLYPHS.timer} {focusCount} 집중</Text>
                {' '}
                <Text color={t.ink.ink4}>{GLYPHS.dot}</Text>
                {' '}
                <Text color={t.ink.ink3}>7 게시판</Text>
              </Text>
              <Box flexDirection="row" gap={1} alignItems="center">
                <ClickableBox onClick={onCycleTheme} flexDirection="row">
                  <PillTag tokens={t} tone="accent" label={`테마: ${t.label}`} />
                </ClickableBox>
                {onCycleTheme ? <Text color={t.ink.ink4}>t 전환</Text> : null}
              </Box>
            </Box>
          </Box>

          <Box
            flexDirection="column"
            width={formPaneWidth}
            height={bodyHeight}
            backgroundColor={t.surface.canvas}
            paddingX={3}
            paddingY={2}
            justifyContent="center"
            overflow="hidden"
          >
            <Box flexDirection="column" width={formInnerWidth}>
              <TabBar
                tokens={t}
                items={MODE_TABS}
                activeId={mode}
                focused={activeField === 'tabs'}
                compact={formPaneWidth < 68}
                onSelect={id => switchMode(id as AuthGateMode)}
              />
              <Divider tokens={t} width={formInnerWidth} />
              {renderFormBody()}
            </Box>
          </Box>
        </Box>

        <KeyHintBar
          tokens={t}
          hints={footerHints}
          rightText={`[${t.label}]`}
          maxWidth={width}
        />
      </Box>
    );
  }

  return (
    <Box
      flexDirection="column"
      width={width}
      height={height}
      backgroundColor={t.surface.canvas}
      alignItems="center"
      justifyContent="flex-start"
      overflow="hidden"
    >
      <Panel
        tokens={t}
        variant="editorial"
        title="TERMINAL WORLD · 접속 게이트"
        subtitle={t.label}
        focused
        width={containerWidth}
        height={height}
        paddingX={1}
        paddingY={0}
      >
        <Box marginTop={0} marginBottom={0}>
          <TabBar
            tokens={t}
            items={MODE_TABS}
            activeId={mode}
            focused={activeField === 'tabs'}
            compact
            onSelect={id => switchMode(id as AuthGateMode)}
          />
        </Box>
        <Divider tokens={t} width={innerWidth} />
        {renderFormBody()}
        <KeyHintBar tokens={t} hints={footerHints} maxWidth={innerWidth} />
      </Panel>
    </Box>
  );
}
