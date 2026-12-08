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
  const t = resolveDesignTokens(theme);
  return {
    id: t.baseTheme,
    label: t.label,
    background: t.bg.base ?? '',
    panel: t.bg.surface ?? '',
    text: t.fg.primary ?? '',
    muted: t.fg.muted ?? '',
    accent: t.accent.primary ?? '',
    border: t.border.inactive ?? '',
    selected: t.bg.selected ?? '',
    success: t.status.success ?? '',
    warning: t.status.warning ?? '',
    error: t.status.error ?? '',
  };
}

export const TUI_THEMES: Record<ServiceTheme, ThemePalette> = {
  dark: buildPalette('dark'),
  light: buildPalette('light'),
  green: buildPalette('green'),
  amber: buildPalette('amber'),
};

export function getThemePalette(theme: ServiceTheme = 'dark'): ThemePalette {
  return buildPalette(theme);
}
