/** The themes of the pages: their colours and mode (see services/theme.ts). */

export const THEME_MODES = ['auto', 'light', 'dark'] as const;
export type ThemeMode = (typeof THEME_MODES)[number];

// The colours of a theme that can be auto: null (written "auto"), that of the mode
export const OPTIONAL_COLORS = ['background', 'text', 'titleBar', 'titleBarText'] as const;
export type OptionalColor = (typeof OPTIONAL_COLORS)[number];

/** A colour for the light pages and one for the dark pages. */
export interface ModeColors {
    light: string;
    dark: string;
}

export interface Theme {
    primary: string;
    secondary: string;
    mode: ThemeMode;
    background: ModeColors | null;
    text: ModeColors | null;
    titleBar: ModeColors | null;
    titleBarText: ModeColors | null;
    // A colour of the theme, or one for each mode
    highlight: Highlight;
}
export type Highlight = 'primary' | 'secondary' | ModeColors;

export const DEFAULT_THEME: Theme = { primary: '#7a1fd1', secondary: '#e8590c', mode: 'auto', background: null, text: null, titleBar: null, titleBarText: null, highlight: 'secondary' };
