import stringWidth from 'string-width';
import type { ServiceTheme } from '../../service/validation.js';

export type TuiThemeId =
  | ServiceTheme
  | 'catppuccin-mocha'
  | 'catppuccin-latte'
  | 'gruvbox-dark'
  | 'github-dark'
  | 'oled-dark'
  | 'oled-white'
  | 'tokyo-night'
  | 'tokyo-light'
  | 'nord-dark'
  | 'nord-light'
  | 'rose-pine-dark'
  | 'rose-pine-light';

export interface SemanticTokens {
  id: TuiThemeId;
  baseTheme: ServiceTheme;
  label: string;
  noColor: boolean;
  swatches: readonly [string, string, string];
  /** 3-tier Surface Elevation Ladder (0: canvas -> 1: rail -> 2: card -> 3: active) */
  surface: {
    canvas: string | undefined;
    rail: string | undefined;
    card: string | undefined;
    active: string | undefined;
  };
  /** 5-step Ink Ramp (1: brightest heading -> 5: faintest hairline) */
  ink: {
    ink1: string | undefined;
    ink2: string | undefined;
    ink3: string | undefined;
    ink4: string | undefined;
    ink5: string | undefined;
  };
  /** Legacy semantic aliases mapped to surface/ink for backwards compatibility */
  bg: {
    base: string | undefined;
    surface: string | undefined;
    elevated: string | undefined;
    selected: string | undefined;
  };
  fg: {
    primary: string | undefined;
    secondary: string | undefined;
    muted: string | undefined;
    inverse: string | undefined;
  };
  accent: {
    primary: string | undefined;
    secondary: string | undefined;
    foreground: string | undefined;
  };
  border: {
    active: string | undefined;
    inactive: string | undefined;
    subtle: string | undefined;
  };
  status: {
    success: string | undefined;
    warning: string | undefined;
    error: string | undefined;
    info: string | undefined;
  };
}

export const SPACE = {
  none: 0,
  xs: 1,
  sm: 2,
  md: 3,
  lg: 4,
} as const;

export const LAYOUT = {
  minCols: 80,
  minRows: 24,
  railWidth: 22,
  inspectorWidth: 28,
  splitThreshold: 88,
  maxReadingWidth: 88,
} as const;

export type TypographyRole = 'heading' | 'subheading' | 'body' | 'meta' | 'caption' | 'keycap';

export interface TypographyStyle {
  bold?: boolean;
  dimColor?: boolean;
  underline?: boolean;
  color: string | undefined;
}

export function resolveTypography(tokens: SemanticTokens, role: TypographyRole): TypographyStyle {
  switch (role) {
    case 'heading':
      return { bold: true, color: tokens.ink.ink1 };
    case 'subheading':
      return { bold: true, color: tokens.ink.ink2 };
    case 'body':
      return { color: tokens.ink.ink1 };
    case 'meta':
      return { color: tokens.ink.ink3, dimColor: tokens.noColor };
    case 'caption':
      return { color: tokens.ink.ink4, dimColor: tokens.noColor };
    case 'keycap':
      return { bold: true, color: tokens.accent.primary };
  }
}

export const GLYPHS = {
  online: '●',
  away: '◐',
  offline: '○',
  selected: '◉',
  unselected: '○',
  pointer: '▸',
  accentBar: '▎',
  pin: '◆',
  diamond: '◈',
  check: '✓',
  cross: '✗',
  warn: '⚠',
  info: 'ℹ',
  separator: '│',
  hairlineV: '│',
  hairlineH: '─',
  dot: '·',
  bullet: '•',
  timer: '⏱',
  branch: '├',
  lastBranch: '└',
} as const;

export const THEME_ORDER: readonly ServiceTheme[] = ['dark', 'light', 'green', 'amber'] as const;

export const THEME_LABELS: Record<ServiceTheme, string> = {
  dark: '다크',
  light: '라이트',
  green: '그린',
  amber: '앰버',
};

export const TUI_THEME_ORDER: readonly TuiThemeId[] = [
  'catppuccin-mocha',
  'catppuccin-latte',
  'gruvbox-dark',
  'github-dark',
  'oled-dark',
  'oled-white',
  'tokyo-night',
  'tokyo-light',
  'nord-dark',
  'nord-light',
  'rose-pine-dark',
  'rose-pine-light',
  'dark',
  'light',
  'green',
  'amber',
] as const;

export const TUI_THEME_LABELS: Record<TuiThemeId, string> = {
  'catppuccin-mocha': 'Catppuccin Mocha',
  'catppuccin-latte': 'Catppuccin Latte',
  'gruvbox-dark': 'Gruvbox Dark',
  'github-dark': 'GitHub Dark',
  'oled-dark': 'OLED Dark',
  'oled-white': 'OLED White',
  'tokyo-night': 'Tokyo Night',
  'tokyo-light': 'Tokyo Light',
  'nord-dark': 'Nord Dark',
  'nord-light': 'Nord Light',
  'rose-pine-dark': 'Rose Pine Dark',
  'rose-pine-light': 'Rose Pine Light',
  dark: '다크 (Classic)',
  light: '라이트 (Classic)',
  green: '그린 (CRT)',
  amber: '앰버 (CRT)',
};

export const TUI_THEME_DESCRIPTIONS: Record<TuiThemeId, string> = {
  'catppuccin-mocha': '부드러운 파스텔 모카 다크 팔레트',
  'catppuccin-latte': '포근한 파스텔 라떼 라이트 팔레트',
  'gruvbox-dark': '따뜻한 레트로 그루브박스 다크',
  'github-dark': '깔끔한 GitHub 개발자 다크',
  'oled-dark': '완전한 리얼 블랙(#000000) OLED 다크',
  'oled-white': '선명한 퓨어 화이트(#FFFFFF) 하이컨트라스트',
  'tokyo-night': '네온 인디고·시안 도쿄 나이트',
  'tokyo-light': '산뜻한 데이라이트 도쿄 라이트',
  'nord-dark': '차분한 북유럽 프로스트 노르드 다크',
  'nord-light': '깨끗한 스노우 스톰 노르드 라이트',
  'rose-pine-dark': '우아한 로즈·골드·파인 다크',
  'rose-pine-light': '따뜻한 로즈 파인 던(Dawn) 라이트',
  dark: '웜 차콜 & 코퍼 샌드 클래식 다크',
  light: '아카이벌 페이퍼 클래식 라이트',
  green: '클래식 P1 포스포 그린 CRT',
  amber: '클래식 P3 앰버 포스포 CRT',
};

interface ThemeSeed {
  id: TuiThemeId;
  baseTheme: ServiceTheme;
  label: string;
  surface: { canvas: string; rail: string; card: string; active: string };
  ink: { ink1: string; ink2: string; ink3: string; ink4: string; ink5: string };
  inverse: string;
  accent: { primary: string; secondary: string };
  status: { success: string; warning: string; error: string; info: string };
}

const THEME_SEEDS: Record<TuiThemeId, ThemeSeed> = {
  'catppuccin-mocha': {
    id: 'catppuccin-mocha',
    baseTheme: 'dark',
    label: 'Catppuccin Mocha',
    surface: { canvas: '#1E1E2E', rail: '#181825', card: '#26263A', active: '#313244' },
    ink: { ink1: '#CDD6F4', ink2: '#BAC2DE', ink3: '#9399B2', ink4: '#6C7086', ink5: '#313244' },
    inverse: '#11111B',
    accent: { primary: '#CBA6F7', secondary: '#89B4FA' },
    status: { success: '#A6E3A1', warning: '#F9E2AF', error: '#F38BA8', info: '#89DCEB' },
  },
  'catppuccin-latte': {
    id: 'catppuccin-latte',
    baseTheme: 'light',
    label: 'Catppuccin Latte',
    surface: { canvas: '#EFF1F5', rail: '#E6E9EF', card: '#F5F7FA', active: '#DCE0E8' },
    ink: { ink1: '#4C4F69', ink2: '#5C5F77', ink3: '#6C6F85', ink4: '#9CA0B0', ink5: '#CCD0DA' },
    inverse: '#EFF1F5',
    accent: { primary: '#8839EF', secondary: '#1E66F5' },
    status: { success: '#40A02B', warning: '#DF8E1D', error: '#D20F39', info: '#04A5E5' },
  },
  'gruvbox-dark': {
    id: 'gruvbox-dark',
    baseTheme: 'dark',
    label: 'Gruvbox Dark',
    surface: { canvas: '#282828', rail: '#1D2021', card: '#32302F', active: '#3C3836' },
    ink: { ink1: '#EBDBB2', ink2: '#D5C4A1', ink3: '#A89984', ink4: '#7C6F64', ink5: '#504945' },
    inverse: '#1D2021',
    accent: { primary: '#FE8019', secondary: '#FABD2F' },
    status: { success: '#B8BB26', warning: '#FABD2F', error: '#FB4934', info: '#83A598' },
  },
  'github-dark': {
    id: 'github-dark',
    baseTheme: 'dark',
    label: 'GitHub Dark',
    surface: { canvas: '#0D1117', rail: '#010409', card: '#161B22', active: '#1F2937' },
    ink: { ink1: '#E6EDF3', ink2: '#C9D1D9', ink3: '#8B949E', ink4: '#6E7681', ink5: '#21262D' },
    inverse: '#010409',
    accent: { primary: '#58A6FF', secondary: '#79C0FF' },
    status: { success: '#3FB950', warning: '#D29922', error: '#F85149', info: '#58A6FF' },
  },
  'oled-dark': {
    id: 'oled-dark',
    baseTheme: 'dark',
    label: 'OLED Dark',
    surface: { canvas: '#000000', rail: '#050505', card: '#0E0E10', active: '#18181B' },
    ink: { ink1: '#FAFAFA', ink2: '#D4D4D8', ink3: '#A1A1AA', ink4: '#52525B', ink5: '#27272A' },
    inverse: '#000000',
    accent: { primary: '#38BDF8', secondary: '#A78BFA' },
    status: { success: '#4ADE80', warning: '#FACC15', error: '#F87171', info: '#38BDF8' },
  },
  'oled-white': {
    id: 'oled-white',
    baseTheme: 'light',
    label: 'OLED White',
    surface: { canvas: '#FFFFFF', rail: '#F4F4F5', card: '#FAFAFA', active: '#E4E4E7' },
    ink: { ink1: '#09090B', ink2: '#27272A', ink3: '#52525B', ink4: '#A1A1AA', ink5: '#E4E4E7' },
    inverse: '#FFFFFF',
    accent: { primary: '#2563EB', secondary: '#7C3AED' },
    status: { success: '#16A34A', warning: '#D97706', error: '#DC2626', info: '#0284C7' },
  },
  'tokyo-night': {
    id: 'tokyo-night',
    baseTheme: 'dark',
    label: 'Tokyo Night',
    surface: { canvas: '#1A1B26', rail: '#16161E', card: '#24283B', active: '#2F3549' },
    ink: { ink1: '#C0CAF5', ink2: '#A9B1D6', ink3: '#787C99', ink4: '#565F89', ink5: '#292E42' },
    inverse: '#16161E',
    accent: { primary: '#7AA2F7', secondary: '#BB9AF7' },
    status: { success: '#9ECE6A', warning: '#E0AF68', error: '#F7768E', info: '#7DCFFF' },
  },
  'tokyo-light': {
    id: 'tokyo-light',
    baseTheme: 'light',
    label: 'Tokyo Light',
    surface: { canvas: '#E1E2E7', rail: '#D5D6DB', card: '#E9E9EC', active: '#C4C8DA' },
    ink: { ink1: '#3760BF', ink2: '#343B58', ink3: '#6172B0', ink4: '#8990B3', ink5: '#B4B5B9' },
    inverse: '#E9E9EC',
    accent: { primary: '#2E7DE9', secondary: '#9854F1' },
    status: { success: '#587539', warning: '#8C6C3E', error: '#F52A65', info: '#007197' },
  },
  'nord-dark': {
    id: 'nord-dark',
    baseTheme: 'dark',
    label: 'Nord Dark',
    surface: { canvas: '#2E3440', rail: '#242933', card: '#3B4252', active: '#434C5E' },
    ink: { ink1: '#ECEFF4', ink2: '#E5E9F0', ink3: '#D8DEE9', ink4: '#7B88A1', ink5: '#4C566A' },
    inverse: '#2E3440',
    accent: { primary: '#88C0D0', secondary: '#81A1C1' },
    status: { success: '#A3BE8C', warning: '#EBCB8B', error: '#BF616A', info: '#5E81AC' },
  },
  'nord-light': {
    id: 'nord-light',
    baseTheme: 'light',
    label: 'Nord Light',
    surface: { canvas: '#ECEFF4', rail: '#E5E9F0', card: '#F7F9FC', active: '#D8DEE9' },
    ink: { ink1: '#2E3440', ink2: '#3B4252', ink3: '#4C566A', ink4: '#7B88A1', ink5: '#CBD2DF' },
    inverse: '#ECEFF4',
    accent: { primary: '#5E81AC', secondary: '#81A1C1' },
    status: { success: '#4F7742', warning: '#A67C2E', error: '#BF616A', info: '#4C7A94' },
  },
  'rose-pine-dark': {
    id: 'rose-pine-dark',
    baseTheme: 'dark',
    label: 'Rose Pine Dark',
    surface: { canvas: '#191724', rail: '#1F1D2E', card: '#26233A', active: '#393552' },
    ink: { ink1: '#E0DEF4', ink2: '#C4C0DF', ink3: '#908CAA', ink4: '#6E6A86', ink5: '#403D52' },
    inverse: '#191724',
    accent: { primary: '#EBBCBA', secondary: '#C4A7E7' },
    status: { success: '#9CCFD8', warning: '#F6C177', error: '#EB6F92', info: '#31748F' },
  },
  'rose-pine-light': {
    id: 'rose-pine-light',
    baseTheme: 'light',
    label: 'Rose Pine Light',
    surface: { canvas: '#FAF4ED', rail: '#F2E9E1', card: '#FFFAF3', active: '#DFDAD9' },
    ink: { ink1: '#575279', ink2: '#6E6A86', ink3: '#797593', ink4: '#9893A5', ink5: '#DFDAD9' },
    inverse: '#FAF4ED',
    accent: { primary: '#D7827E', secondary: '#907AA9' },
    status: { success: '#286983', warning: '#EA9D34', error: '#B4637A', info: '#56949F' },
  },
  // Classic 4 themes preserved for backward compatibility
  dark: {
    id: 'dark',
    baseTheme: 'dark',
    label: '다크',
    surface: { canvas: '#121211', rail: '#181816', card: '#1F1E1C', active: '#2A2722' },
    ink: { ink1: '#EFECE6', ink2: '#CEC9BF', ink3: '#9C968B', ink4: '#6E6960', ink5: '#35332E' },
    inverse: '#121211',
    accent: { primary: '#D98A4E', secondary: '#8FA89B' },
    status: { success: '#8FB573', warning: '#E2B55A', error: '#D66A63', info: '#7BA3B8' },
  },
  light: {
    id: 'light',
    baseTheme: 'light',
    label: '라이트',
    surface: { canvas: '#F5F2EB', rail: '#EDE9DF', card: '#FAF8F3', active: '#E4DAC8' },
    ink: { ink1: '#1C1B18', ink2: '#3D3A34', ink3: '#686359', ink4: '#8C867A', ink5: '#CFC8BA' },
    inverse: '#FAF8F3',
    accent: { primary: '#B85328', secondary: '#3E6B62' },
    status: { success: '#3B7A57', warning: '#B3741A', error: '#B83B3B', info: '#356680' },
  },
  green: {
    id: 'green',
    baseTheme: 'green',
    label: '그린',
    surface: { canvas: '#090E0B', rail: '#0E1511', card: '#131E18', active: '#1B2E23' },
    ink: { ink1: '#D2ECD7', ink2: '#9EC9A8', ink3: '#6B9977', ink4: '#466B50', ink5: '#23382A' },
    inverse: '#090E0B',
    accent: { primary: '#5FD38D', secondary: '#9AD9A8' },
    status: { success: '#5FD38D', warning: '#C9C36B', error: '#D4726A', info: '#76BDB0' },
  },
  amber: {
    id: 'amber',
    baseTheme: 'amber',
    label: '앰버',
    surface: { canvas: '#110D09', rail: '#18130D', card: '#211A12', active: '#332618' },
    ink: { ink1: '#F4E4CA', ink2: '#D4B586', ink3: '#A68659', ink4: '#735B3B', ink5: '#3D2E1E' },
    inverse: '#110D09',
    accent: { primary: '#E3A04B', secondary: '#C9844E' },
    status: { success: '#A9BA6F', warning: '#E3A04B', error: '#D66B5E', info: '#C79F73' },
  },
};

export function isTuiThemeId(value: unknown): value is TuiThemeId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(THEME_SEEDS, value);
}

export function getBaseServiceTheme(theme: TuiThemeId): ServiceTheme {
  return (THEME_SEEDS[theme] ?? THEME_SEEDS.dark).baseTheme;
}

export function getThemeSwatches(theme: TuiThemeId): readonly [string, string, string] {
  const seed = THEME_SEEDS[theme] ?? THEME_SEEDS.dark;
  return [seed.surface.canvas, seed.accent.primary, seed.status.success];
}

export function isNoColorEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  if (typeof env.NO_COLOR === 'string' && env.NO_COLOR.length > 0) return true;
  if (env.TERM === 'dumb') return true;
  return false;
}

export function isReducedMotionEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.REDUCE_MOTION === '1' || env.CI === 'true' || env.TERM === 'dumb';
}

export function resolveDesignTokens(
  theme: TuiThemeId = 'dark',
  options?: { noColor?: boolean },
): SemanticTokens {
  const noColor = options?.noColor ?? isNoColorEnv();
  const seed = THEME_SEEDS[theme] ?? THEME_SEEDS.dark;
  const swatches: readonly [string, string, string] = [
    seed.surface.canvas,
    seed.accent.primary,
    seed.status.success,
  ];

  if (noColor) {
    return {
      id: seed.id,
      baseTheme: seed.baseTheme,
      label: seed.label,
      noColor: true,
      swatches,
      surface: { canvas: undefined, rail: undefined, card: undefined, active: undefined },
      ink: {
        ink1: undefined,
        ink2: undefined,
        ink3: undefined,
        ink4: undefined,
        ink5: undefined,
      },
      bg: { base: undefined, surface: undefined, elevated: undefined, selected: undefined },
      fg: { primary: undefined, secondary: undefined, muted: undefined, inverse: undefined },
      accent: { primary: undefined, secondary: undefined, foreground: undefined },
      border: { active: undefined, inactive: undefined, subtle: undefined },
      status: { success: undefined, warning: undefined, error: undefined, info: undefined },
    };
  }

  return {
    id: seed.id,
    baseTheme: seed.baseTheme,
    label: seed.label,
    noColor: false,
    swatches,
    surface: { ...seed.surface },
    ink: { ...seed.ink },
    bg: {
      base: seed.surface.canvas,
      surface: seed.surface.rail,
      elevated: seed.surface.card,
      selected: seed.surface.active,
    },
    fg: {
      primary: seed.ink.ink1,
      secondary: seed.ink.ink2,
      muted: seed.ink.ink3,
      inverse: seed.inverse,
    },
    accent: { ...seed.accent, foreground: seed.inverse },
    border: {
      active: seed.accent.primary,
      inactive: seed.ink.ink5,
      subtle: seed.surface.card,
    },
    status: { ...seed.status },
  };
}

/**
 * Strip terminal escape/control sequences from untrusted remote strings before display.
 */
export function sanitizeDisplayText(raw: string): string {
  return raw
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '');
}

const graphemeSegmenter = new Intl.Segmenter('ko', { granularity: 'grapheme' });

export function splitGraphemes(raw: string): string[] {
  return Array.from(graphemeSegmenter.segment(raw), seg => seg.segment);
}

export function dropLastGrapheme(raw: string): string {
  if (!raw) return '';
  const segments = splitGraphemes(raw);
  if (segments.length <= 1) return '';
  return segments.slice(0, -1).join('');
}

export function displayWidth(raw: string): number {
  return stringWidth(sanitizeDisplayText(raw));
}

/**
 * Truncate text cleanly on grapheme boundaries according to terminal cell width.
 */
export function truncateByWidth(raw: string, maxWidth: number, ellipsis = '…'): string {
  const safe = sanitizeDisplayText(raw);
  if (maxWidth <= 0) return '';
  if (stringWidth(safe) <= maxWidth) return safe;

  const ellipsisWidth = stringWidth(ellipsis);
  if (maxWidth <= ellipsisWidth) {
    return ellipsis.slice(0, maxWidth);
  }

  const budget = maxWidth - ellipsisWidth;
  let used = 0;
  let out = '';
  for (const seg of graphemeSegmenter.segment(safe)) {
    const w = stringWidth(seg.segment);
    if (used + w > budget) break;
    out += seg.segment;
    used += w;
  }
  return out + ellipsis;
}

/**
 * Slice a string by display-column offset and max display-column width,
 * staying on grapheme cluster boundaries.
 */
export function sliceByWidth(raw: string, startCol: number, maxWidth: number): string {
  const safe = sanitizeDisplayText(raw);
  if (maxWidth <= 0) return '';
  const start = Math.max(0, startCol);
  let col = 0;
  let used = 0;
  let out = '';
  for (const seg of graphemeSegmenter.segment(safe)) {
    const w = stringWidth(seg.segment);
    if (col + w <= start) {
      col += w;
      continue;
    }
    if (used + w > maxWidth) break;
    out += seg.segment;
    col += w;
    used += w;
  }
  return out;
}

export function padByWidth(raw: string, targetWidth: number): string {
  const clipped = truncateByWidth(raw, targetWidth);
  const w = stringWidth(clipped);
  if (w >= targetWidth) return clipped;
  return clipped + ' '.repeat(targetWidth - w);
}

export type Breakpoint = 'narrow' | 'standard' | 'wide';

export function resolveBreakpoint(columns: number): Breakpoint {
  if (columns >= 130) return 'wide';
  if (columns >= 100) return 'standard';
  return 'narrow';
}
