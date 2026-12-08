import stringWidth from 'string-width';
import type { ServiceTheme } from '../../service/validation.js';

export interface SemanticTokens {
  id: ServiceTheme;
  label: string;
  noColor: boolean;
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

interface ThemeSeed {
  id: ServiceTheme;
  label: string;
  surface: { canvas: string; rail: string; card: string; active: string };
  ink: { ink1: string; ink2: string; ink3: string; ink4: string; ink5: string };
  inverse: string;
  accent: { primary: string; secondary: string };
  status: { success: string; warning: string; error: string; info: string };
}

const THEME_SEEDS: Record<ServiceTheme, ThemeSeed> = {
  // Warm Charcoal & Copper-Sand (anti-Tailwind obsidian editorial)
  dark: {
    id: 'dark',
    label: '다크',
    surface: {
      canvas: '#121211',
      rail: '#181816',
      card: '#1F1E1C',
      active: '#2A2722',
    },
    ink: {
      ink1: '#EFECE6',
      ink2: '#CEC9BF',
      ink3: '#9C968B',
      ink4: '#6E6960',
      ink5: '#35332E',
    },
    inverse: '#121211',
    accent: {
      primary: '#D98A4E',
      secondary: '#8FA89B',
    },
    status: {
      success: '#8FB573',
      warning: '#E2B55A',
      error: '#D66A63',
      info: '#7BA3B8',
    },
  },
  // Archival Paper & Burnt Sienna (editorial warm light)
  light: {
    id: 'light',
    label: '라이트',
    surface: {
      canvas: '#F5F2EB',
      rail: '#EDE9DF',
      card: '#FAF8F3',
      active: '#E4DAC8',
    },
    ink: {
      ink1: '#1C1B18',
      ink2: '#3D3A34',
      ink3: '#686359',
      ink4: '#8C867A',
      ink5: '#CFC8BA',
    },
    inverse: '#FAF8F3',
    accent: {
      primary: '#B85328',
      secondary: '#3E6B62',
    },
    status: {
      success: '#3B7A57',
      warning: '#B3741A',
      error: '#B83B3B',
      info: '#356680',
    },
  },
  // Authentic P1 Phosphor CRT
  green: {
    id: 'green',
    label: '그린',
    surface: {
      canvas: '#090E0B',
      rail: '#0E1511',
      card: '#131E18',
      active: '#1B2E23',
    },
    ink: {
      ink1: '#D2ECD7',
      ink2: '#9EC9A8',
      ink3: '#6B9977',
      ink4: '#466B50',
      ink5: '#23382A',
    },
    inverse: '#090E0B',
    accent: {
      primary: '#5FD38D',
      secondary: '#9AD9A8',
    },
    status: {
      success: '#5FD38D',
      warning: '#C9C36B',
      error: '#D4726A',
      info: '#76BDB0',
    },
  },
  // Authentic P3 Amber CRT
  amber: {
    id: 'amber',
    label: '앰버',
    surface: {
      canvas: '#110D09',
      rail: '#18130D',
      card: '#211A12',
      active: '#332618',
    },
    ink: {
      ink1: '#F4E4CA',
      ink2: '#D4B586',
      ink3: '#A68659',
      ink4: '#735B3B',
      ink5: '#3D2E1E',
    },
    inverse: '#110D09',
    accent: {
      primary: '#E3A04B',
      secondary: '#C9844E',
    },
    status: {
      success: '#A9BA6F',
      warning: '#E3A04B',
      error: '#D66B5E',
      info: '#C79F73',
    },
  },
};

export function isNoColorEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  if (typeof env.NO_COLOR === 'string' && env.NO_COLOR.length > 0) return true;
  if (env.TERM === 'dumb') return true;
  return false;
}

export function isReducedMotionEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.REDUCE_MOTION === '1' || env.CI === 'true' || env.TERM === 'dumb';
}

export function resolveDesignTokens(
  theme: ServiceTheme = 'dark',
  options?: { noColor?: boolean },
): SemanticTokens {
  const noColor = options?.noColor ?? isNoColorEnv();
  const seed = THEME_SEEDS[theme] ?? THEME_SEEDS.dark;

  if (noColor) {
    return {
      id: seed.id,
      label: seed.label,
      noColor: true,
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
      accent: { primary: undefined, secondary: undefined },
      border: { active: undefined, inactive: undefined, subtle: undefined },
      status: { success: undefined, warning: undefined, error: undefined, info: undefined },
    };
  }

  return {
    id: seed.id,
    label: seed.label,
    noColor: false,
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
    accent: { ...seed.accent },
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
