import stringWidth from 'string-width';
import type { ServiceTheme } from '../../service/validation.js';

export interface SemanticTokens {
  id: ServiceTheme;
  label: string;
  noColor: boolean;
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

export const GLYPHS = {
  online: '●',
  away: '◐',
  offline: '○',
  selected: '◉',
  unselected: '○',
  pointer: '▸',
  pin: '◆',
  diamond: '◈',
  check: '✓',
  cross: '✗',
  warn: '⚠',
  info: 'ℹ',
  separator: '│',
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

const COLOR_TOKENS: Record<ServiceTheme, Omit<SemanticTokens, 'noColor'>> = {
  dark: {
    id: 'dark',
    label: '다크',
    bg: {
      base: '#0B1120',
      surface: '#111827',
      elevated: '#1E293B',
      selected: '#1E3A5F',
    },
    fg: {
      primary: '#F1F5F9',
      secondary: '#CBD5E1',
      muted: '#94A3B8',
      inverse: '#0B1120',
    },
    accent: {
      primary: '#38BDF8',
      secondary: '#818CF8',
    },
    border: {
      active: '#38BDF8',
      inactive: '#334155',
      subtle: '#1E293B',
    },
    status: {
      success: '#34D399',
      warning: '#FBBF24',
      error: '#F87171',
      info: '#60A5FA',
    },
  },
  light: {
    id: 'light',
    label: '라이트',
    bg: {
      base: '#F8FAFC',
      surface: '#FFFFFF',
      elevated: '#F1F5F9',
      selected: '#DBEAFE',
    },
    fg: {
      primary: '#0F172A',
      secondary: '#334155',
      muted: '#64748B',
      inverse: '#FFFFFF',
    },
    accent: {
      primary: '#0284C7',
      secondary: '#4F46E5',
    },
    border: {
      active: '#0284C7',
      inactive: '#CBD5E1',
      subtle: '#E2E8F0',
    },
    status: {
      success: '#059669',
      warning: '#D97706',
      error: '#DC2626',
      info: '#2563EB',
    },
  },
  green: {
    id: 'green',
    label: '그린',
    bg: {
      base: '#05140A',
      surface: '#091F11',
      elevated: '#10321C',
      selected: '#14532D',
    },
    fg: {
      primary: '#DCFCE7',
      secondary: '#86EFAC',
      muted: '#4ADE80',
      inverse: '#05140A',
    },
    accent: {
      primary: '#22C55E',
      secondary: '#A3E635',
    },
    border: {
      active: '#4ADE80',
      inactive: '#166534',
      subtle: '#14532D',
    },
    status: {
      success: '#4ADE80',
      warning: '#A3E635',
      error: '#F87171',
      info: '#34D399',
    },
  },
  amber: {
    id: 'amber',
    label: '앰버',
    bg: {
      base: '#160D04',
      surface: '#211406',
      elevated: '#331E09',
      selected: '#451A03',
    },
    fg: {
      primary: '#FEF3C7',
      secondary: '#FDE68A',
      muted: '#D97706',
      inverse: '#160D04',
    },
    accent: {
      primary: '#F59E0B',
      secondary: '#FB923C',
    },
    border: {
      active: '#FBBF24',
      inactive: '#78350F',
      subtle: '#451A03',
    },
    status: {
      success: '#FBBF24',
      warning: '#FB923C',
      error: '#EF4444',
      info: '#F59E0B',
    },
  },
};

export function isNoColorEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return typeof env.NO_COLOR === 'string' && env.NO_COLOR.length > 0;
}

export function resolveDesignTokens(
  theme: ServiceTheme = 'dark',
  options?: { noColor?: boolean },
): SemanticTokens {
  const noColor = options?.noColor ?? isNoColorEnv();
  const base = COLOR_TOKENS[theme] ?? COLOR_TOKENS.dark;

  if (noColor) {
    return {
      id: base.id,
      label: base.label,
      noColor: true,
      bg: {
        base: undefined,
        surface: undefined,
        elevated: undefined,
        selected: undefined,
      },
      fg: {
        primary: undefined,
        secondary: undefined,
        muted: undefined,
        inverse: undefined,
      },
      accent: {
        primary: undefined,
        secondary: undefined,
      },
      border: {
        active: undefined,
        inactive: undefined,
        subtle: undefined,
      },
      status: {
        success: undefined,
        warning: undefined,
        error: undefined,
        info: undefined,
      },
    };
  }

  return {
    ...base,
    noColor: false,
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
