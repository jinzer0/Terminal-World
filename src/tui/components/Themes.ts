import type { ServiceTheme } from '../../service/validation.js';
import {
  resolveDesignTokens,
  THEME_LABELS as DESIGN_THEME_LABELS,
  THEME_ORDER as DESIGN_THEME_ORDER,
} from '../design/tokens.js';

export interface ThemePalette {
  id: ServiceTheme;
  label: string;
  background: string;
  panel: string;
  text: string;
  muted: string;
  accent: string;
  border: string;
  selected: string;
  success: string;
  warning: string;
  error: string;
}

export const THEME_ORDER: readonly ServiceTheme[] = DESIGN_THEME_ORDER;
export const THEME_LABELS: Record<ServiceTheme, string> = DESIGN_THEME_LABELS;

function buildPalette(theme: ServiceTheme): ThemePalette {
  const t = resolveDesignTokens(theme, { noColor: false });
  return {
    id: t.id,
    label: t.label,
    background: t.bg.base ?? '#0B1120',
    panel: t.bg.surface ?? '#111827',
    text: t.fg.primary ?? '#F1F5F9',
    muted: t.fg.muted ?? '#94A3B8',
    accent: t.accent.primary ?? '#38BDF8',
    border: t.border.inactive ?? '#334155',
    selected: t.bg.selected ?? '#1E3A5F',
    success: t.status.success ?? '#34D399',
    warning: t.status.warning ?? '#FBBF24',
    error: t.status.error ?? '#F87171',
  };
}

export const TUI_THEMES: Record<ServiceTheme, ThemePalette> = {
  dark: buildPalette('dark'),
  light: buildPalette('light'),
  green: buildPalette('green'),
  amber: buildPalette('amber'),
};

export function getThemePalette(theme: ServiceTheme = 'dark'): ThemePalette {
  return TUI_THEMES[theme] ?? TUI_THEMES.dark;
}
