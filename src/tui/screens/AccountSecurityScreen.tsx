import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Text, useInput, usePaste, useStdout } from 'ink';
import type { AccountLifecycleService } from '../../core/account-lifecycle-service.js';
import { toServiceError } from '../../core/errors.js';
import type { ContentReportRecord, ModerationService } from '../../core/moderation-service.js';
import type { ServiceTheme } from '../../service/validation.js';
import { inputActions } from '../../ui/Input.js';
import { ConfirmDialog } from '../components/ConfirmDialog.js';
import { SecretInput } from '../components/SecretInput.js';
import type { ThemePalette } from '../components/Themes.js';
import { ClickableBox, copyToTerminalClipboard, usePauseMouseCapture } from '../design/pointer.js';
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
  SectionHeader,
  StatusBadge,
  TabBar,
  type KeyHint,
  type TabBarItem,
} from '../design/primitives.js';
import {
  dropLastGrapheme,
  GLYPHS,
  resolveDesignTokens,
  type SemanticTokens,
} from '../design/tokens.js';

export interface IntegrationGrantView {
  id: string;
  channel: 'cli' | 'mcp';
  label: string;
  scopes: string[];
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
}

export interface AccountSecurityScreenProps {
  lifecycleService: AccountLifecycleService;
  moderationService?: ModerationService;
  memberId: string;
  nickname: string;
  sessionId?: string | null;
  width?: number;
  height?: number;
  active?: boolean;
  theme?: ThemePalette | ServiceTheme;
  tokens?: SemanticTokens;
  grants?: readonly IntegrationGrantView[];
  onListGrants?: () => IntegrationGrantView[];
  onApproveCode?: (code: string, password: string) => { label: string; scopes: string[]; expiresAt: string } | void;
  onRevokeGrant?: (grantId: string) => void;
  onWithdrawn?: () => void;
  onBack: () => void;
}

type AccountTab = 'password' | 'recovery' | 'integrations' | 'reports' | 'withdraw';

const TABS: readonly TabBarItem[] = [
  { id: 'password', shortcut: '1', label: '비번 변경', compactLabel: '비밀번호' },
  { id: 'recovery', shortcut: '2', label: '복구 코드', compactLabel: '복구코드' },
  { id: 'integrations', shortcut: '3', label: 'CLI/MCP 연동', compactLabel: 'CLI/MCP' },
  { id: 'reports', shortcut: '4', label: '내 신고', compactLabel: '신고' },
  { id: 'withdraw', shortcut: '5', label: '회원 탈퇴', compactLabel: '탈퇴' },
];

const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/gu;

function resolveTokens(theme?: ThemePalette | ServiceTheme, provided?: SemanticTokens): SemanticTokens {
  if (provided) return provided;
  if (!theme) return resolveDesignTokens('dark');
  if (typeof theme === 'string') return resolveDesignTokens(theme);
  return resolveDesignTokens(theme.id);
}

function ApprovalCodeInput({
  value,
  onChange,
  focused,
  compact = false,
  tokens,
  onFocus,
  onSubmit,
}: {
  value: string;
  onChange: (next: string) => void;
  focused: boolean;
  compact?: boolean;
  tokens: SemanticTokens;
  onFocus?: () => void;
  onSubmit?: () => void;
}) {
  usePaste(
    pasted => {
      if (!focused) return;
      const clean = pasted.replace(CONTROL_CHARS, '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
      if (clean) onChange(clean);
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
          if (value.length > 0) onChange(dropLastGrapheme(value));
          return;
        }
        if (action.kind === 'text') {
          const clean = action.text.replace(CONTROL_CHARS, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
          if (clean) onChange((value + clean).slice(0, 6));
        }
      }
    },
    { isActive: focused },
  );

  const renderContent = () => (
    <Box overflow="hidden">
      <Text color={value ? tokens.ink.ink1 : tokens.ink.ink4} wrap="truncate-end">
        {value || (focused ? '' : '6자리 코드')}
      </Text>
      {focused ? (
        <Text inverse color={tokens.accent.primary}>
          {' '}
        </Text>
      ) : null}
    </Box>
  );

  if (compact) {
    return (
      <ClickableBox
        onClick={onFocus}
        flexDirection="row"
        width={22}
        backgroundColor={focused && !tokens.noColor ? tokens.surface.active : tokens.surface.card}
        paddingX={1}
        overflow="hidden"
      >
        <Text color={focused ? tokens.accent.primary : tokens.ink.ink4} bold={focused}>
          {focused ? `${GLYPHS.accentBar} ` : '  '}
        </Text>
        {renderContent()}
      </ClickableBox>
    );
  }

  return (
    <ClickableBox
      onClick={onFocus}
      width={24}
      borderStyle="round"
      borderColor={focused ? tokens.border.active : tokens.border.inactive}
      borderBackgroundColor={tokens.surface.canvas}
      backgroundColor={tokens.surface.canvas}
      paddingX={1}
      overflow="hidden"
    >
      {renderContent()}
    </ClickableBox>
  );
}

export function AccountSecurityScreen({
  lifecycleService,
  moderationService,
  memberId,
  nickname,
  sessionId = null,
  width = 100,
  height = 28,
  active = true,
  theme,
  tokens: providedTokens,
  grants: externalGrants,
  onListGrants,
  onApproveCode,
  onRevokeGrant,
  onWithdrawn,
  onBack,
}: AccountSecurityScreenProps) {
  const t = useMemo(() => resolveTokens(theme, providedTokens), [theme, providedTokens]);

  const [tab, setTab] = useState<AccountTab>('password');
  const [focusIdx, setFocusIdx] = useState(0); // 0 = tabs
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  // Password change state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newPasswordConfirm, setNewPasswordConfirm] = useState('');

  // Recovery code reissue state
  const [recoveryPassword, setRecoveryPassword] = useState('');
  const [issuedRecoveryCode, setIssuedRecoveryCode] = useState<string | null>(null);
  const { stdout } = useStdout();
  usePauseMouseCapture(Boolean(issuedRecoveryCode));

  // Integrations state
  const [approvalCode, setApprovalCode] = useState('');
  const [approvalPassword, setApprovalPassword] = useState('');
  const [grants, setGrants] = useState<IntegrationGrantView[]>(() => [...(externalGrants ?? [])]);
  const [grantIndex, setGrantIndex] = useState(0);
  const [revokeTargetGrant, setRevokeTargetGrant] = useState<IntegrationGrantView | null>(null);

  // My reports state
  const [reports, setReports] = useState<ContentReportRecord[]>([]);
  const [reportIndex, setReportIndex] = useState(0);

  // Withdraw state
  const [withdrawPassword, setWithdrawPassword] = useState('');
  const [withdrawConfirmOpen, setWithdrawConfirmOpen] = useState(false);

  const isCompact = height < 28;
  const innerWidth = Math.max(24, width - 4);
  const fieldWidth = Math.max(28, Math.min(48, innerWidth - 2));

  const refreshGrants = useCallback(() => {
    if (onListGrants) {
      try {
        const list = onListGrants();
        setGrants(list);
        setGrantIndex(prev => Math.max(0, Math.min(prev, Math.max(0, list.length - 1))));
      } catch (err) {
        setErrorMessage(toServiceError(err).message);
      }
    } else if (externalGrants) {
      setGrants([...externalGrants]);
    }
  }, [onListGrants, externalGrants]);

  const refreshReports = useCallback(() => {
    if (!moderationService) return;
    try {
      const list = moderationService.listMyReports(memberId);
      setReports(list);
      setReportIndex(prev => Math.max(0, Math.min(prev, Math.max(0, list.length - 1))));
    } catch (err) {
      setErrorMessage(toServiceError(err).message);
    }
  }, [moderationService, memberId]);

  useEffect(() => {
    if (tab === 'integrations') refreshGrants();
    if (tab === 'reports') refreshReports();
  }, [tab, refreshGrants, refreshReports]);

  const fieldsForTab = (): string[] => {
    switch (tab) {
      case 'password':
        return ['tabs', 'currentPassword', 'newPassword', 'newPasswordConfirm', 'submit'];
      case 'recovery':
        return ['tabs', 'recoveryPassword', 'submit'];
      case 'integrations':
        return ['tabs', 'approvalCode', 'approvalPassword', 'approveSubmit', 'grantsList'];
      case 'reports':
        return ['tabs', 'reportsList'];
      case 'withdraw':
        return ['tabs', 'withdrawPassword', 'withdrawSubmit'];
    }
  };

  const fields = fieldsForTab();
  const activeField = fields[Math.min(focusIdx, fields.length - 1)] ?? 'tabs';
  const modalOpen = withdrawConfirmOpen || Boolean(revokeTargetGrant);

  const switchTab = (next: AccountTab) => {
    setTab(next);
    setFocusIdx(1);
    setErrorMessage('');
    setStatusMessage('');
  };

  const submitPasswordChange = () => {
    setErrorMessage('');
    setStatusMessage('');
    if (newPassword !== newPasswordConfirm) {
      setErrorMessage('새 비밀번호 확인이 일치하지 않아요.');
      return;
    }
    try {
      const res = lifecycleService.changePassword({
        memberId,
        currentPassword,
        newPassword,
        currentSessionId: sessionId,
      });
      setCurrentPassword('');
      setNewPassword('');
      setNewPasswordConfirm('');
      setStatusMessage(
        `비밀번호를 변경했어요. 다른 세션 ${res.closedSessionCount}개와 연동 자격 ${res.revokedGrantCount}개를 무효화했어요.`,
      );
    } catch (err) {
      setErrorMessage(toServiceError(err).message);
    }
  };

  const submitRecoveryReissue = () => {
    setErrorMessage('');
    setStatusMessage('');
    try {
      const res = lifecycleService.reissueRecoveryCode({
        memberId,
        currentPassword: recoveryPassword,
      });
      setRecoveryPassword('');
      setIssuedRecoveryCode(res.recoveryCode);
      setStatusMessage('새 32자리 복구 코드를 발급했어요. 아래 코드를 안전한 곳에 보관하세요.');
    } catch (err) {
      setErrorMessage(toServiceError(err).message);
    }
  };

  const submitApproveCode = () => {
    setErrorMessage('');
    setStatusMessage('');
    if (!onApproveCode) {
      setErrorMessage('연동 승인 어댑터가 아직 연결되지 않았어요.');
      return;
    }
    try {
      const approved = onApproveCode(approvalCode, approvalPassword);
      setApprovalCode('');
      setApprovalPassword('');
      setStatusMessage(
        approved
          ? `연동을 승인했어요 (${approved.label} · 범위: ${approved.scopes.join(', ')}).`
          : '6자리 승인 코드를 승인했어요.',
      );
      refreshGrants();
    } catch (err) {
      setErrorMessage(toServiceError(err).message);
    }
  };

  const confirmRevokeGrant = () => {
    if (!revokeTargetGrant || !onRevokeGrant) {
      setRevokeTargetGrant(null);
      return;
    }
    const target = revokeTargetGrant;
    setRevokeTargetGrant(null);
    setErrorMessage('');
    setStatusMessage('');
    try {
      onRevokeGrant(target.id);
      setStatusMessage('연동 자격을 회수했어요.');
      refreshGrants();
    } catch (err) {
      setErrorMessage(toServiceError(err).message);
    }
  };

  const triggerWithdrawConfirm = () => {
    if (!withdrawPassword) {
      setErrorMessage('현재 비밀번호를 입력해 주세요.');
    } else {
      setErrorMessage('');
      setWithdrawConfirmOpen(true);
    }
  };

  const confirmWithdraw = () => {
    setWithdrawConfirmOpen(false);
    setErrorMessage('');
    setStatusMessage('');
    try {
      lifecycleService.withdrawAccount({
        memberId,
        password: withdrawPassword,
        confirm: true,
      });
      setWithdrawPassword('');
      setStatusMessage('회원 탈퇴가 완료되었어요.');
      if (onWithdrawn) {
        onWithdrawn();
      } else {
        onBack();
      }
    } catch (err) {
      setErrorMessage(toServiceError(err).message);
    }
  };

  useInput(
    (input, key) => {
      if (modalOpen) return;

      if (tab === 'recovery' && issuedRecoveryCode && (input === 'c' || input === 'C') && activeField !== 'recoveryPassword') {
        if (copyToTerminalClipboard(stdout, issuedRecoveryCode)) {
          setStatusMessage('새 복구 코드를 클립보드에 복사했습니다 (OSC 52).');
        }
        return;
      }

      if (key.escape) {
        if (focusIdx > 0) {
          setFocusIdx(0);
        } else {
          onBack();
        }
        return;
      }

      if (key.tab) {
        const delta = key.shift ? -1 : 1;
        setFocusIdx(prev => (prev + delta + fields.length) % fields.length);
        return;
      }

      if (activeField === 'tabs') {
        if (key.leftArrow || key.rightArrow) {
          const idx = TABS.findIndex(item => item.id === tab);
          const delta = key.leftArrow ? -1 : 1;
          const next = TABS[(idx + delta + TABS.length) % TABS.length]!;
          setTab(next.id as AccountTab);
          setErrorMessage('');
          setStatusMessage('');
          return;
        }
        if (input === '1') { switchTab('password'); return; }
        if (input === '2') { switchTab('recovery'); return; }
        if (input === '3') { switchTab('integrations'); return; }
        if (input === '4') { switchTab('reports'); return; }
        if (input === '5') { switchTab('withdraw'); return; }
        if (key.return) {
          setFocusIdx(1);
          return;
        }
      }

      if (activeField === 'grantsList') {
        if (key.upArrow || input === 'k') {
          setGrantIndex(prev => Math.max(0, prev - 1));
          return;
        }
        if (key.downArrow || input === 'j') {
          setGrantIndex(prev => Math.min(Math.max(0, grants.length - 1), prev + 1));
          return;
        }
        if (input === 'r') {
          setErrorMessage('');
          refreshGrants();
          setStatusMessage('연동 자격 목록을 새로고침했어요.');
          return;
        }
        if (input === 'x' && grants[grantIndex] && onRevokeGrant) {
          setErrorMessage('');
          setRevokeTargetGrant(grants[grantIndex]!);
          return;
        }
      }

      if (activeField === 'reportsList') {
        if (key.upArrow || input === 'k') {
          setReportIndex(prev => Math.max(0, prev - 1));
          return;
        }
        if (key.downArrow || input === 'j') {
          setReportIndex(prev => Math.min(Math.max(0, reports.length - 1), prev + 1));
          return;
        }
        if (input === 'r') {
          setErrorMessage('');
          refreshReports();
          setStatusMessage('신고 처리 내역을 새로고침했어요.');
          return;
        }
      }

      if (key.return) {
        if (activeField === 'submit' && tab === 'password') submitPasswordChange();
        else if (activeField === 'submit' && tab === 'recovery') submitRecoveryReissue();
        else if (activeField === 'approveSubmit' && tab === 'integrations') submitApproveCode();
        else if (activeField === 'withdrawSubmit' && tab === 'withdraw') triggerWithdrawConfirm();
      }
    },
    { isActive: active && !modalOpen },
  );

  const hasBanner = Boolean(errorMessage || statusMessage);
  const grantListRows = Math.max(3, height - (isCompact ? 10 : 13) - (hasBanner ? 1 : 0));
  const grantWindow = computeScrollWindow(grants.length, grantIndex, grantListRows);
  const visibleGrants = grants.slice(grantWindow.start, grantWindow.end);

  const selectedReport = reports[reportIndex] ?? null;
  const reportListRows = Math.max(
    3,
    height - 7 - (selectedReport?.resolutionReason ? 1 : 0) - (hasBanner ? 1 : 0),
  );
  const reportWindow = computeScrollWindow(reports.length, reportIndex, reportListRows);
  const visibleReports = reports.slice(reportWindow.start, reportWindow.end);

  const footerHints: KeyHint[] = [
    { key: 'Tab', label: '항목 이동' },
    { key: '1-5/←→', label: '탭 전환' },
  ];
  if (tab === 'integrations' && activeField === 'grantsList') {
    footerHints.push({
      key: 'x',
      label: '자격 회수',
      onClick: () => {
        if (grants[grantIndex] && onRevokeGrant) setRevokeTargetGrant(grants[grantIndex]!);
      },
    });
    footerHints.push({
      key: 'r',
      label: '새로고침',
      onClick: () => {
        refreshGrants();
        setStatusMessage('연동 자격 목록을 새로고침했어요.');
      },
    });
  } else if (tab === 'reports') {
    footerHints.push({
      key: 'r',
      label: '새로고침',
      onClick: () => {
        refreshReports();
        setStatusMessage('신고 처리 내역을 새로고침했어요.');
      },
    });
  }
  footerHints.push({
    key: 'Esc',
    label: focusIdx > 0 ? '탭 바' : '월드 복귀',
    onClick: () => (focusIdx > 0 ? setFocusIdx(0) : onBack()),
  });

  return (
    <Panel
      tokens={t}
      variant="editorial"
      title="계정 · 보안 · 연동 관리"
      subtitle={`@${nickname}`}
      rightMeta={focusIdx > 0 ? 'Esc 탭 바' : 'Esc 복귀'}
      focused
      width={width}
      height={height}
      paddingX={1}
      paddingY={0}
    >
      <TabBar
        tokens={t}
        items={TABS}
        activeId={tab}
        focused={activeField === 'tabs'}
        compact={width < 92}
        onSelect={id => switchTab(id as AccountTab)}
      />
      <Divider tokens={t} width={innerWidth} />

      {withdrawConfirmOpen ? (
        <Box flexGrow={1} justifyContent="center" alignItems="center">
          <ConfirmDialog
            title="회원 탈퇴 최종 확인"
            message="탈퇴 시 프로필·개인 공간·북마크가 삭제되고 작성물은 '탈퇴한 사용자'로 익명화되며, 아이디·닉네임은 90일간 재사용이 제한됩니다. 계속할까요?"
            confirmLabel="탈퇴 실행"
            cancelLabel="취소"
            destructive
            active={active}
            width={Math.min(64, innerWidth)}
            tokens={t}
            onConfirm={confirmWithdraw}
            onCancel={() => setWithdrawConfirmOpen(false)}
          />
        </Box>
      ) : revokeTargetGrant ? (
        <Box flexGrow={1} justifyContent="center" alignItems="center">
          <ConfirmDialog
            title="연동 자격 회수 확인"
            message={`[${revokeTargetGrant.channel.toUpperCase()}] ${revokeTargetGrant.label} 자격을 회수할까요? 해당 CLI/MCP 토큰은 즉시 무효화됩니다.`}
            confirmLabel="회수 실행"
            cancelLabel="취소"
            destructive
            active={active}
            width={Math.min(64, innerWidth)}
            tokens={t}
            onConfirm={confirmRevokeGrant}
            onCancel={() => setRevokeTargetGrant(null)}
          />
        </Box>
      ) : (
        <Box
          flexDirection="column"
          flexGrow={1}
          paddingY={isCompact ? 0 : 1}
          gap={isCompact ? 0 : 1}
          overflow="hidden"
        >
          {tab === 'password' && (
            <Box flexDirection="column" gap={isCompact ? 0 : 1} overflow="hidden">
              {!isCompact ? (
                <SectionHeader
                  tokens={t}
                  title="비밀번호 변경"
                  meta="현재 세션 유지 · 타 세션/연동 무효화"
                />
              ) : (
                <Text color={t.ink.ink3} wrap="truncate-end">
                  현재 세션 유지 · 다른 세션과 모든 CLI/MCP 연동은 즉시 무효화됩니다.
                </Text>
              )}
              <Box flexDirection="column">
                <Text
                  color={activeField === 'currentPassword' ? t.accent.primary : t.ink.ink3}
                  bold={activeField === 'currentPassword'}
                >
                  현재 비밀번호
                </Text>
                <SecretInput
                  value={currentPassword}
                  onChange={setCurrentPassword}
                  focused={active && activeField === 'currentPassword'}
                  width={fieldWidth}
                  compact={isCompact}
                  tokens={t}
                  onFocus={() => setFocusIdx(fields.indexOf('currentPassword'))}
                  onSubmit={() => setFocusIdx(2)}
                />
              </Box>
              <Box flexDirection="column">
                <Text
                  color={activeField === 'newPassword' ? t.accent.primary : t.ink.ink3}
                  bold={activeField === 'newPassword'}
                >
                  새 비밀번호 (10~24자, 3종 이상)
                </Text>
                <SecretInput
                  value={newPassword}
                  onChange={setNewPassword}
                  focused={active && activeField === 'newPassword'}
                  width={fieldWidth}
                  compact={isCompact}
                  tokens={t}
                  onFocus={() => setFocusIdx(fields.indexOf('newPassword'))}
                  onSubmit={() => setFocusIdx(3)}
                />
              </Box>
              <Box flexDirection="column">
                <Text
                  color={activeField === 'newPasswordConfirm' ? t.accent.primary : t.ink.ink3}
                  bold={activeField === 'newPasswordConfirm'}
                >
                  새 비밀번호 확인
                </Text>
                <SecretInput
                  value={newPasswordConfirm}
                  onChange={setNewPasswordConfirm}
                  focused={active && activeField === 'newPasswordConfirm'}
                  width={fieldWidth}
                  compact={isCompact}
                  tokens={t}
                  onFocus={() => setFocusIdx(fields.indexOf('newPasswordConfirm'))}
                  onSubmit={submitPasswordChange}
                />
              </Box>
              <Box marginTop={isCompact ? 1 : 0}>
                <ActionButton
                  tokens={t}
                  shortcut="Enter"
                  label="비밀번호 변경 실행"
                  active={activeField === 'submit'}
                  tone="accent"
                  onClick={submitPasswordChange}
                />
              </Box>
            </Box>
          )}

          {tab === 'recovery' && (
            <Box flexDirection="column" gap={isCompact ? 0 : 1} overflow="hidden">
              <SectionHeader
                tokens={t}
                title="복구 코드 재발급"
                meta="기존 코드 폐기 · 새 32자리 1회 표시"
              />
              <Text color={t.ink.ink3} wrap="truncate-end">
                현재 비밀번호 확인 후 기존 복구 코드를 폐기하고 새 32자리 코드를 1회 표시합니다.
              </Text>
              <Box flexDirection="column">
                <Text
                  color={activeField === 'recoveryPassword' ? t.accent.primary : t.ink.ink3}
                  bold={activeField === 'recoveryPassword'}
                >
                  현재 비밀번호
                </Text>
                <SecretInput
                  value={recoveryPassword}
                  onChange={setRecoveryPassword}
                  focused={active && activeField === 'recoveryPassword'}
                  width={fieldWidth}
                  compact={isCompact}
                  tokens={t}
                  onFocus={() => setFocusIdx(fields.indexOf('recoveryPassword'))}
                  onSubmit={submitRecoveryReissue}
                />
              </Box>
              <Box marginTop={isCompact ? 1 : 0}>
                <ActionButton
                  tokens={t}
                  shortcut="Enter"
                  label="복구 코드 재발급"
                  active={activeField === 'submit'}
                  tone="accent"
                  onClick={submitRecoveryReissue}
                />
              </Box>
              {issuedRecoveryCode ? (
                <Box
                  flexDirection="column"
                  backgroundColor={t.surface.card}
                  paddingX={2}
                  paddingY={isCompact ? 0 : 1}
                  marginTop={1}
                  overflow="hidden"
                >
                  <StatusBadge tokens={t} tone="success" label="새 1회성 32자리 복구 코드" />
                  <Text bold color={t.accent.primary}>
                    {issuedRecoveryCode}
                  </Text>
                  <Box marginTop={0} gap={2} flexDirection="row">
                    <Text color={t.ink.ink3} wrap="truncate-end">
                      마우스 드래그 또는 c 키로 복사 (OSC 52)
                    </Text>
                    <ActionButton
                      tokens={t}
                      shortcut="c"
                      label="클립보드 복사"
                      onClick={() => {
                        if (copyToTerminalClipboard(stdout, issuedRecoveryCode)) {
                          setStatusMessage('새 복구 코드를 클립보드에 복사했습니다 (OSC 52).');
                        }
                      }}
                    />
                  </Box>
                </Box>
              ) : null}
            </Box>
          )}

          {tab === 'integrations' && (
            <Box flexDirection="column" flexGrow={1} gap={isCompact ? 0 : 1} overflow="hidden">
              <SectionHeader
                tokens={t}
                title="CLI / MCP 6자리 승인"
                meta="코드 입력 후 비밀번호 확인"
              />
              <Box flexDirection="row" gap={2} overflow="hidden">
                <Box flexDirection="column">
                  <Text
                    color={activeField === 'approvalCode' ? t.accent.primary : t.ink.ink3}
                    bold={activeField === 'approvalCode'}
                  >
                    6자리 승인 코드
                  </Text>
                  <ApprovalCodeInput
                    value={approvalCode}
                    onChange={setApprovalCode}
                    focused={active && activeField === 'approvalCode'}
                    compact={isCompact}
                    tokens={t}
                    onFocus={() => setFocusIdx(fields.indexOf('approvalCode'))}
                    onSubmit={() => setFocusIdx(2)}
                  />
                </Box>
                <Box flexDirection="column">
                  <Text
                    color={activeField === 'approvalPassword' ? t.accent.primary : t.ink.ink3}
                    bold={activeField === 'approvalPassword'}
                  >
                    비밀번호 재확인
                  </Text>
                  <SecretInput
                    value={approvalPassword}
                    onChange={setApprovalPassword}
                    focused={active && activeField === 'approvalPassword'}
                    width={Math.max(24, Math.min(36, innerWidth - 26))}
                    compact={isCompact}
                    tokens={t}
                    onFocus={() => setFocusIdx(fields.indexOf('approvalPassword'))}
                    onSubmit={submitApproveCode}
                  />
                </Box>
              </Box>
              <Box flexDirection="row" gap={2}>
                <ActionButton
                  tokens={t}
                  shortcut="Enter"
                  label="연동 코드 승인"
                  active={activeField === 'approveSubmit'}
                  tone="accent"
                  onClick={submitApproveCode}
                />
              </Box>

              <Divider tokens={t} width={innerWidth} />
              <SectionHeader
                tokens={t}
                title={`내 연동 자격 목록 (${grants.length}건)`}
                meta={
                  grants.length > 0
                    ? `${grantWindow.positionLabel} · x 회수 · r 새로고침`
                    : 'r 새로고침'
                }
              />
              {grants.length === 0 ? (
                <EmptyState
                  tokens={t}
                  title="활성 연동 자격이 없어요."
                  hint="CLI 또는 MCP에서 발급한 6자리 코드를 위에서 승인할 수 있습니다."
                />
              ) : (
                <ClickableBox
                  flexDirection="column"
                  flexGrow={1}
                  overflow="hidden"
                  onWheel={dir =>
                    setGrantIndex(prev => Math.max(0, Math.min(grants.length - 1, prev + dir)))
                  }
                >
                  {visibleGrants.map((g, idx) => {
                    const actualIdx = grantWindow.start + idx;
                    const selected = activeField === 'grantsList' && actualIdx === grantIndex;
                    const stateLabel = g.revokedAt ? '회수됨' : `만료 ${g.expiresAt.slice(0, 16)}`;
                    return (
                      <ListRow
                        key={g.id}
                        tokens={t}
                        selected={selected}
                        primary={`[${g.channel.toUpperCase()}] ${g.label}`}
                        secondary={`범위(${g.scopes.join(',')})`}
                        right={stateLabel}
                        width={innerWidth}
                        onClick={() => {
                          setFocusIdx(fields.indexOf('grantsList'));
                          setGrantIndex(actualIdx);
                        }}
                      />
                    );
                  })}
                </ClickableBox>
              )}
            </Box>
          )}

          {tab === 'reports' && (
            <Box flexDirection="column" flexGrow={1} gap={0} overflow="hidden">
              <SectionHeader
                tokens={t}
                title={`내 신고 처리 결과 (${reports.length}건)`}
                meta={
                  reports.length > 0
                    ? `${reportWindow.positionLabel} · r 새로고침`
                    : 'r 새로고침'
                }
              />
              {!moderationService ? (
                <EmptyState tokens={t} title="신고 서비스가 연결되지 않았어요." />
              ) : reports.length === 0 ? (
                <EmptyState
                  tokens={t}
                  title="접수한 신고 내역이 없어요."
                  hint="커뮤니티 글·댓글·방명록·채팅에서 r 키로 신고할 수 있습니다."
                />
              ) : (
                <>
                  <ClickableBox
                    flexDirection="column"
                    flexGrow={1}
                    overflow="hidden"
                    onWheel={dir =>
                      setReportIndex(prev => Math.max(0, Math.min(reports.length - 1, prev + dir)))
                    }
                  >
                    {visibleReports.map((r, idx) => {
                      const actualIdx = reportWindow.start + idx;
                      const selected = activeField === 'reportsList' && actualIdx === reportIndex;
                      const stateText =
                        r.reviewState === 'received'
                          ? '접수됨'
                          : r.outcome === 'deleted'
                            ? '검토 완료 · 삭제됨'
                            : '검토 완료 · 조치 없음';
                      return (
                        <ListRow
                          key={r.id}
                          tokens={t}
                          selected={selected}
                          primary={`[${r.targetKind}] ${r.targetId}`}
                          secondary={stateText}
                          right={r.createdAt.slice(0, 10)}
                          width={innerWidth}
                          onClick={() => {
                            setFocusIdx(fields.indexOf('reportsList'));
                            setReportIndex(actualIdx);
                          }}
                        />
                      );
                    })}
                  </ClickableBox>
                  {selectedReport?.resolutionReason ? (
                    <KeyValueRow
                      tokens={t}
                      label="처리 사유"
                      value={selectedReport.resolutionReason}
                      labelWidth={10}
                      maxWidth={innerWidth}
                      valueColor={t.ink.ink3}
                    />
                  ) : null}
                </>
              )}
            </Box>
          )}

          {tab === 'withdraw' && (
            <Box flexDirection="column" gap={isCompact ? 0 : 1} overflow="hidden">
              <StatusBadge tokens={t} tone="error" label="회원 탈퇴 (복구 불가)" />
              <Text color={t.ink.ink2} wrap="wrap">
                {GLYPHS.bullet} 탈퇴 시 아이디와 닉네임은 90일간 재사용이 제한되며, 90일 경과 후 개인정보가 영구 파기됩니다.
              </Text>
              <Text color={t.ink.ink2} wrap="wrap">
                {GLYPHS.bullet} 프로필·개인 공간·관심 모집 목록은 삭제되며, 기존 글·댓글·방명록·채팅은 &apos;탈퇴한 사용자&apos;로 남습니다.
              </Text>
              <Box flexDirection="column">
                <Text
                  color={activeField === 'withdrawPassword' ? t.accent.primary : t.ink.ink3}
                  bold={activeField === 'withdrawPassword'}
                >
                  현재 비밀번호 입력
                </Text>
                <SecretInput
                  value={withdrawPassword}
                  onChange={setWithdrawPassword}
                  focused={active && activeField === 'withdrawPassword'}
                  width={fieldWidth}
                  compact={isCompact}
                  tokens={t}
                  onFocus={() => setFocusIdx(fields.indexOf('withdrawPassword'))}
                  onSubmit={triggerWithdrawConfirm}
                />
              </Box>
              <Box marginTop={isCompact ? 1 : 0}>
                <ActionButton
                  tokens={t}
                  shortcut="Enter"
                  label="회원 탈퇴 진행..."
                  active={activeField === 'withdrawSubmit'}
                  tone="danger"
                  onClick={triggerWithdrawConfirm}
                />
              </Box>
            </Box>
          )}
        </Box>
      )}

      {errorMessage ? (
        <NoticeBanner tokens={t} tone="error" message={errorMessage} />
      ) : statusMessage ? (
        <NoticeBanner tokens={t} tone="success" message={statusMessage} />
      ) : null}
      <KeyHintBar tokens={t} hints={footerHints} maxWidth={innerWidth} />
    </Panel>
  );
}
