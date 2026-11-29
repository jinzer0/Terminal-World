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
    background: t.bg.base ?? '#141413',
    panel: t.bg.surface ?? '#1B1B19',
    text: t.fg.primary ?? '#EAE6DF',
    muted: t.fg.muted ?? '#7A756B',
    accent: t.accent.primary ?? '#D98A4E',
    border: t.border.inactive ?? '#383631',
    selected: t.bg.selected ?? '#2E2B25',
    success: t.status.success ?? '#8FB573',
    warning: t.status.warning ?? '#E2B55A',
    error: t.status.error ?? '#D66A63',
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
