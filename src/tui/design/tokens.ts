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
  // Warm Charcoal & Copper-Sand (anti-Tailwind obsidian ink)
  dark: {
    id: 'dark',
    label: '다크',
    bg: {
      base: '#141413',
      surface: '#1B1B19',
      elevated: '#242320',
      selected: '#2E2B25',
    },
    fg: {
      primary: '#EAE6DF',
      secondary: '#B8B2A6',
      muted: '#7A756B',
      inverse: '#141413',
    },
    accent: {
      primary: '#D98A4E',
      secondary: '#8FA89B',
    },
    border: {
      active: '#D98A4E',
      inactive: '#383631',
      subtle: '#262521',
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
    bg: {
      base: '#F5F2EB',
      surface: '#FAF8F3',
      elevated: '#EAE5DA',
      selected: '#E3D9C6',
    },
    fg: {
      primary: '#1F1E1B',
      secondary: '#4A4740',
      muted: '#787368',
      inverse: '#FAF8F3',
    },
    accent: {
      primary: '#B85328',
      secondary: '#3E6B62',
    },
    border: {
      active: '#B85328',
      inactive: '#CFC8BA',
      subtle: '#E2DCD0',
    },
    status: {
      success: '#3B7A57',
      warning: '#B3741A',
      error: '#B83B3B',
      info: '#356680',
    },
  },
  // Authentic P1 Phosphor CRT (restrained VT100/IBM 5151)
  green: {
    id: 'green',
    label: '그린',
    bg: {
      base: '#0A0F0C',
      surface: '#0F1612',
      elevated: '#15201A',
      selected: '#1D3025',
    },
    fg: {
      primary: '#C8E6CE',
      secondary: '#87B893',
      muted: '#4E7358',
      inverse: '#0A0F0C',
    },
    accent: {
      primary: '#5FD38D',
      secondary: '#9AD9A8',
    },
    border: {
      active: '#5FD38D',
      inactive: '#263D2E',
      subtle: '#18261D',
    },
    status: {
      success: '#5FD38D',
      warning: '#C9C36B',
      error: '#D4726A',
      info: '#76BDB0',
    },
  },
  // Authentic P3 Amber CRT (Wyse/DEC VT220)
  amber: {
    id: 'amber',
    label: '앰버',
    bg: {
      base: '#120E0A',
      surface: '#19140E',
      elevated: '#241C14',
      selected: '#362819',
    },
    fg: {
      primary: '#F0DEC2',
      secondary: '#C9A775',
      muted: '#7D6342',
      inverse: '#120E0A',
    },
    accent: {
      primary: '#E3A04B',
      secondary: '#C9844E',
    },
    border: {
      active: '#E3A04B',
      inactive: '#423221',
      subtle: '#2B2015',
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
