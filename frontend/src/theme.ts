import { computed, ref } from 'vue';

/**
 * The themes (their theme.yaml, see the server): the colours and the mode of the pages. The general theme is that of
 * every page; a competition can have its own, for the pages of its events. App.vue applies the one of the page; the
 * theme tabs of the configuration page and of the settings of an event show a change at once, before it is saved.
 *
 * The main colour is that of the buttons, links and highlights, unless it is red: red is kept for the risky actions
 * (disqualify, delete) and the errors, so a red main colour only colours the large areas (the announcements of the
 * duels, the band under the title bar, the icon, the PDF), and the buttons take the second colour, else a neutral one.
 * The colours chosen may be too light on a light page, or too dark on a dark one: the text and the lines take them
 * darkened, or lightened, until they are readable (contrast of 4.5 at least, as asked for text). The large areas of
 * colour take them as they are.
 *
 * The background of the pages, the colour of their text and the background of the title bar are those of the mode
 * (auto, null), or chosen, one colour for the light pages and one for the dark pages: the cards and the lines follow
 * the background, the text stays readable on it, and the text of the title bar is white or black, whichever is
 * readable. A colour of one mode can be proposed from that of the other (counterpart).
 */

export type ThemeMode = 'auto' | 'light' | 'dark';
export interface Theme {
  primary: string;
  secondary: string;
  mode: ThemeMode;
  // null: that of the mode
  background: ModeColors | null;
  text: ModeColors | null;
  titleBar: ModeColors | null;
  // null: white or black, whichever is readable on the title bar
  titleBarText: ModeColors | null;
  // The colour of what is highlighted (the winner of a duel, a run that just ended, a participant found): a colour of
  // the theme, or one for each mode
  highlight: Highlight;
}
export type Highlight = 'primary' | 'secondary' | ModeColors;
/** A colour for the light pages and one for the dark pages. */
export interface ModeColors {
  light: string;
  dark: string;
}
export type PageMode = keyof ModeColors;
export const PAGE_MODES: PageMode[] = ['light', 'dark'];
/** The colours that can be those of the mode (null). */
export const OPTIONAL_COLORS = ['background', 'text', 'titleBar', 'titleBarText'] as const;
export type OptionalColor = (typeof OPTIONAL_COLORS)[number];
export interface ThemeResponse {
  theme: Theme;
  problems: string[];
}
/** The theme of a competition: its own over the general one, whether it has its own, and the general one. */
export interface CompetitionThemeResponse extends ThemeResponse {
  own: boolean;
  general: Theme;
}

/** The URL of the theme of a competition, or of the general one (null). */
export const themeUrl = (competition: string | null) => (competition === null ? '/api/theme' : `/api/competitions/${encodeURIComponent(competition)}/theme`);

export const THEME_MODES: ThemeMode[] = ['auto', 'light', 'dark'];
export const DEFAULT_THEME: Theme = { primary: '#7a1fd1', secondary: '#e8590c', mode: 'auto', background: null, text: null, titleBar: null, titleBarText: null, highlight: 'secondary' };

/**
 * Ready-made themes, by name (their label in the locales: theme.presets.<name>): their two colours and the background of
 * their title bar and of their pages, light and dark; the text is kept, and the mode unless they have one.
 */
export interface ThemePreset {
  name: string;
  primary: string;
  secondary: string;
  titleBar: ModeColors;
  background: ModeColors;
  mode?: ThemeMode;
}
export const THEME_PRESETS: ThemePreset[] = [
  { name: 'violet', primary: '#7a1fd1', secondary: '#e8590c', titleBar: { light: '#4c0f8f', dark: '#2a0a4f' }, background: { light: '#fbf8ff', dark: '#15111d' } },
  { name: 'ocean', primary: '#0b6bcb', secondary: '#f5a623', titleBar: { light: '#0a3d6e', dark: '#062440' }, background: { light: '#f3f8fd', dark: '#0b1622' } },
  { name: 'forest', primary: '#1f7a3d', secondary: '#c9a227', titleBar: { light: '#14532d', dark: '#0b2e19' }, background: { light: '#f5f9f2', dark: '#101710' } },
  // Not red as the main colour: the buttons would look like risky actions
  { name: 'fire', primary: '#e8590c', secondary: '#c62828', titleBar: { light: '#7c2d12', dark: '#431407' }, background: { light: '#fff8f1', dark: '#1a120d' } },
  { name: 'night', primary: '#38bdf8', secondary: '#f472b6', titleBar: { light: '#1e293b', dark: '#020617' }, background: { light: '#f1f5f9', dark: '#0f172a' }, mode: 'dark' },
  { name: 'candy', primary: '#d6336c', secondary: '#7048e8', titleBar: { light: '#d6336c', dark: '#7a1d3e' }, background: { light: '#fff5f9', dark: '#1c1016' } },
  // The red and the pink of the logo of the CFM: the red for the title bar (a little deeper, for its white text), the
  // announcements and the icon; the buttons in charcoal on the light pages (the pink darkened would turn red), in pink
  // on the dark pages
  { name: 'cfm', primary: '#e83b3b', secondary: '#f5aeb0', titleBar: { light: '#d32f2f', dark: '#7f1d1d' }, background: { light: '#fff7f7', dark: '#1a1011' } },
];

const sameColors = (a: ModeColors | null, b: ModeColors | null) =>
  a === null || b === null ? a === b : a.light.toLowerCase() === b.light.toLowerCase() && a.dark.toLowerCase() === b.dark.toLowerCase();

/** Whether a theme has the colours (and mode) of a preset. */
export const hasPreset = (theme: Theme, preset: ThemePreset) =>
  theme.primary.toLowerCase() === preset.primary &&
  theme.secondary.toLowerCase() === preset.secondary &&
  sameColors(theme.titleBar, preset.titleBar) &&
  sameColors(theme.background, preset.background) &&
  (!preset.mode || theme.mode === preset.mode);

// The page backgrounds and texts of style.css, light and dark
const LIGHT_BG = '#ffffff';
const DARK_BG = '#16171d';
const LIGHT_TEXT = '#2b2833';
const DARK_TEXT = '#d1d5db';
const MIN_CONTRAST = 4.5;

type Rgb = [number, number, number];

const toRgb = (hex: string): Rgb => {
  const digits = hex.replace('#', '');
  const full = digits.length === 3 ? [...digits].map((digit) => digit + digit).join('') : digits;
  return [0, 2, 4].map((start) => parseInt(full.slice(start, start + 2), 16)) as Rgb;
};
const toHex = (rgb: Rgb) => `#${rgb.map((value) => Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, '0')).join('')}`;

/** Whether a text is a colour #rgb or #rrggbb. */
export const isColor = (value: string) => /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value);

/** A colour mixed with another: `amount` of the other one (0: the colour, 1: the other). */
export function mix(color: string, other: string, amount: number): string {
  const [a, b] = [toRgb(color), toRgb(other)];
  return toHex(a.map((value, index) => value + (b[index] - value) * amount) as Rgb);
}

function luminance(color: string): number {
  const linear = toRgb(color).map((value) => {
    const channel = value / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

/** The contrast between two colours, from 1 (the same) to 21 (black on white). */
export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/**
 * A colour darkened (on a light background) or lightened (on a dark one) until it is readable on it, its hue and
 * saturation kept: it stays vivid rather than greyed.
 */
export function readableOn(color: string, background: string, min = MIN_CONTRAST): string {
  const darker = luminance(background) > 0.5;
  const [hue, saturation, lightness] = hsl(color);
  const STEPS = 40;
  for (let step = 0; step <= STEPS; step++) {
    const shade = darker ? lightness * (1 - step / STEPS) : lightness + (1 - lightness) * (step / STEPS);
    const candidate = step === 0 ? mix(color, color, 0) : fromHsl(hue, saturation, shade);
    if (contrast(candidate, background) >= min) return candidate;
  }
  return darker ? '#000000' : '#ffffff';
}

/** The hue (0 to 360), saturation and lightness (0 to 1) of a colour. */
function hsl(color: string): [number, number, number] {
  const [r, g, b] = toRgb(color).map((value) => value / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  const delta = max - min;
  if (delta === 0) return [0, 0, lightness];
  const saturation = delta / (1 - Math.abs(2 * lightness - 1));
  const hue = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return [(hue * 60 + 360) % 360, saturation, lightness];
}

/** Whether a colour reads as the red of the errors and the risky actions: a vivid red, neither pink nor orange. */
export function isAlarmRed(color: string): boolean {
  const [hue, saturation, lightness] = hsl(color);
  return (hue >= 345 || hue <= 15) && saturation >= 0.45 && lightness >= 0.2 && lightness <= 0.75;
}

// The colour of the buttons when both colours of a theme are red: a charcoal grey
const NEUTRAL = '#3f3f46';

/**
 * The colour of the buttons, links and highlights of a theme on a background (that of the light pages by default): its
 * main colour, else its second colour, else a neutral one, the first that is not red, neither as chosen nor once made
 * readable on the background (a pink darkened on a light page turns red); and which one it is, and as made readable.
 */
export function actionColor(theme: Theme, background = LIGHT_BG): { color: string; readable: string; source: 'primary' | 'secondary' | 'neutral' } {
  for (const source of ['primary', 'secondary'] as const) {
    const color = theme[source];
    const readable = readableOn(color, background);
    if (!isAlarmRed(color) && !isAlarmRed(readable)) return { color, readable, source };
  }
  return { color: NEUTRAL, readable: readableOn(NEUTRAL, background), source: 'neutral' };
}

/** A colour with some transparency, as rgba(). */
const translucent = (color: string, alpha: number) => `rgba(${toRgb(color).join(', ')}, ${alpha})`;

/** The colour of large text on a colour: white, unless it is too light for it (contrast under 3), then black. */
export const textOn = (color: string) => (contrast(color, '#ffffff') >= 3 ? '#ffffff' : '#000000');

/** The colour of the accents on white paper (the PDF of finals), as on a light page. */
export const printAccent = (theme: Theme) => readableOn(theme.primary, LIGHT_BG);

const sameColor = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const sameHighlight = (a: Highlight, b: Highlight) => (typeof a === 'string' || typeof b === 'string' ? a === b : sameColors(a, b));
export const sameTheme = (a: Theme, b: Theme) =>
  sameHighlight(a.highlight, b.highlight) &&
  sameColor(a.primary, b.primary) && sameColor(a.secondary, b.secondary) && OPTIONAL_COLORS.every((key) => sameColors(a[key], b[key])) && a.mode === b.mode;

/** Whether a colour is dark. */
export const isDark = (color: string) => luminance(color) < 0.25;

/** The colour of a hue, saturation and lightness (0 to 360, 0 to 1, 0 to 1). */
function fromHsl(hue: number, saturation: number, lightness: number): string {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const x = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = lightness - chroma / 2;
  const [r, g, b] = hue < 60 ? [chroma, x, 0] : hue < 120 ? [x, chroma, 0] : hue < 180 ? [0, chroma, x] : hue < 240 ? [0, x, chroma] : hue < 300 ? [x, 0, chroma] : [chroma, 0, x];
  return toHex([r, g, b].map((value) => (value + m) * 255) as Rgb);
}

/**
 * The colour of a setting for one mode proposed from that of the other mode: a background or a text of the same hue,
 * its lightness the other way round (a very light background, a very dark one; a dark text, a light one); a title bar of
 * the same hue, darker for the dark pages, lighter for the light ones.
 */
export function counterpart(key: OptionalColor, color: string, to: PageMode): string {
  const [hue, saturation, lightness] = hsl(color);
  if (key === 'titleBar') return fromHsl(hue, saturation, to === 'dark' ? Math.max(0.06, lightness * 0.55) : Math.min(0.42, lightness / 0.55));
  const inverted = 1 - lightness;
  if (key === 'background') return fromHsl(hue, to === 'dark' ? saturation * 0.6 : saturation, to === 'dark' ? Math.min(inverted, 0.12) : Math.max(inverted, 0.95));
  return fromHsl(hue, saturation, to === 'dark' ? Math.max(inverted, 0.8) : Math.min(inverted, 0.25));
}

// Whether the system asks for dark pages (the mode auto), followed when it changes
const systemDark = ref(typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches);
if (typeof matchMedia === 'function') matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', (event) => (systemDark.value = event.matches));

/** The mode of the pages of a theme now: its own, or that of the system. */
export const shownMode = (theme: Theme): PageMode => (theme.mode === 'auto' ? (systemDark.value ? 'dark' : 'light') : theme.mode);

/**
 * The icon of the app (a stopwatch) in a colour: that of public/favicon.svg (the browser tab and the menu button) with
 * the default theme, the main colour of the theme otherwise (a test checks that both stay the same). Its dial is white
 * and its hand black, unless given: on a title bar, the icon in the colour of its text has its dial in that of the bar.
 */
export function appIconSvg(color: string, dial = '#fff', hand = '#08060d'): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
  <!-- Stopwatch: the icon of the app (browser tab and menu button) -->
  <rect x="13" y="1.5" width="6" height="3" rx="1" fill="${color}"/>
  <rect x="15" y="4" width="2" height="3" fill="${color}"/>
  <rect x="24.2" y="5.6" width="4" height="2.6" rx="1" transform="rotate(45 26.2 6.9)" fill="${color}"/>
  <circle cx="16" cy="18" r="12.5" fill="${color}"/>
  <circle cx="16" cy="18" r="9.8" fill="${dial}"/>
  <path d="M16 9.6v1.8M24.4 18h-1.8M16 26.4v-1.8M7.6 18h1.8" stroke="${color}" stroke-width="1.4" stroke-linecap="round"/>
  <path d="M16 18l4.6-4.6" stroke="${hand}" stroke-width="2" stroke-linecap="round"/>
  <circle cx="16" cy="18" r="1.6" fill="${hand}"/>
</svg>
`;
}

const DEFAULT_ICON = '/favicon.svg';
/** The URL of the icon of the app in the colour of a theme: the file of the default one, else an image of its own. */
export const appIconUrl = (theme: Theme) =>
  theme.primary.toLowerCase() === DEFAULT_THEME.primary ? DEFAULT_ICON : `data:image/svg+xml,${encodeURIComponent(appIconSvg(theme.primary.toLowerCase()))}`;

/** The theme shown on the page now. */
export const currentTheme = ref<Theme>({ ...DEFAULT_THEME });
/** Whether it is another one than the default one (the band under the title bar shows its colours). */
export const customTheme = computed(() => !sameTheme(currentTheme.value, DEFAULT_THEME));
/** The icon of the app in the colour of the theme shown. */
export const appIcon = computed(() => appIconUrl(currentTheme.value));
/**
 * The icon of the menu button, on the title bar: that of the app, unless the title bar has a colour its main colour does
 * not stand out on (contrast under 3), then in the colour of the text of the bar, its dial in that of the bar (a white
 * dial would merge with a white icon).
 */
export const barIcon = computed(() => {
  const bars = barColors(currentTheme.value, shownMode(currentTheme.value));
  if (!bars || contrast(currentTheme.value.primary, bars.bar) >= 3) return appIcon.value;
  return `data:image/svg+xml,${encodeURIComponent(appIconSvg(bars.text, bars.bar, bars.text))}`;
});

// The surface of the default pages (the title bar of the mode), light and dark
const SURFACE: Record<PageMode, string> = { light: '#faf9fb', dark: '#1d1e25' };

/**
 * The title bar of a theme on the pages of a mode, when it has a colour or a text of its own: its colour (else that of
 * the mode), and its text, the one chosen made readable on it, else white or black, whichever is readable.
 */
export function barColors(theme: Theme, mode: PageMode): { bar: string; text: string } | null {
  if (!theme.titleBar && !theme.titleBarText) return null;
  const pole = mode === 'dark' ? '#ffffff' : '#000000';
  const bar = theme.titleBar?.[mode] ?? (theme.background ? mix(theme.background[mode], pole, 0.035) : SURFACE[mode]);
  const chosen = theme.titleBarText?.[mode];
  const text = chosen ? readableOn(chosen, bar) : contrast(bar, '#ffffff') >= MIN_CONTRAST ? '#ffffff' : '#08060d';
  return { bar, text };
}

/** The colour of what a theme highlights on the pages of a mode, as chosen. */
export const highlightColor = (theme: Theme, mode: PageMode) =>
  theme.highlight === 'primary' ? theme.primary : theme.highlight === 'secondary' ? theme.secondary : theme.highlight[mode];

/** The colours of the light or dark pages of a theme, for its CSS variables (with the suffix of the mode). */
function pageVariables(theme: Theme, mode: PageMode, colors: boolean): Record<string, string> {
  const variables: Record<string, string> = {};
  const suffix = mode === 'dark' ? '-dark' : '';
  const background = theme.background?.[mode].toLowerCase() ?? (mode === 'dark' ? DARK_BG : LIGHT_BG);
  const defaultText = mode === 'dark' ? DARK_TEXT : LIGHT_TEXT;
  // Toward black on a light page, toward white on a dark one: the cards, the lines and the titles
  const pole = isDark(background) ? '#ffffff' : '#000000';
  if (theme.background) {
    variables[`--theme-bg${suffix}`] = background;
    variables[`--theme-surface${suffix}`] = mix(background, pole, 0.035);
    variables[`--theme-code-bg${suffix}`] = mix(background, pole, 0.06);
    variables[`--theme-border${suffix}`] = mix(background, pole, 0.13);
  }
  if (theme.text || theme.background) {
    const text = readableOn(theme.text?.[mode] ?? defaultText, background);
    variables[`--theme-text${suffix}`] = text;
    variables[`--theme-text-h${suffix}`] = readableOn(mix(text, pole, 0.6), background);
    variables[`--theme-text-muted${suffix}`] = readableOn(mix(text, background, 0.35), background);
  }
  if (colors || theme.background) {
    const accent = actionColor(theme, background).readable;
    variables[`--theme-accent${suffix}`] = accent;
    variables[`--theme-accent-bg${suffix}`] = translucent(accent, suffix ? 0.15 : 0.1);
  }
  if (colors || theme.background || theme.highlight !== DEFAULT_THEME.highlight) {
    // A tint, and a line that stands out on the background (a contrast of 3, as asked for what is not text)
    const highlight = highlightColor(theme, mode);
    variables[`--theme-highlight${suffix}`] = readableOn(highlight, background, 3);
    variables[`--theme-highlight-bg${suffix}`] = translucent(highlight, mode === 'dark' ? 0.22 : 0.14);
  }
  const bars = barColors(theme, mode);
  if (bars) {
    const { bar, text } = bars;
    variables[`--theme-bar${suffix}`] = bar;
    variables[`--theme-bar-text${suffix}`] = text;
    variables[`--theme-bar-muted${suffix}`] = mix(text, bar, 0.3);
    variables[`--theme-bar-tint${suffix}`] = translucent(text, 0.16);
  }
  return variables;
}

/**
 * The CSS variables of a theme, for style.css: those of a light page and those of a dark one (-dark), each taken by the
 * mode of the page. None for what the default theme has, so its pages are exactly those
 * of style.css.
 */
export function themeVariables(theme: Theme): Record<string, string> {
  const colors = !sameColor(theme.primary, DEFAULT_THEME.primary) || !sameColor(theme.secondary, DEFAULT_THEME.secondary);
  const variables: Record<string, string> = { ...pageVariables(theme, 'light', colors), ...pageVariables(theme, 'dark', colors) };
  if (colors) {
    Object.assign(variables, {
      '--theme-primary': theme.primary,
      '--theme-secondary': theme.secondary,
      '--theme-on-primary': textOn(theme.primary),
      '--theme-on-secondary': textOn(theme.secondary),
    });
  }
  return variables;
}

const BOTH = { light: '#000000', dark: '#000000' };
const VARIABLES = Object.keys(themeVariables({ ...DEFAULT_THEME, primary: '#000000', background: BOTH, text: BOTH, titleBar: BOTH, titleBarText: BOTH }));

/**
 * Shows a theme on the page (null: the default one): its colours, its mode (data-mode on the document), and the icon of
 * the app in its colour, in the browser tab too.
 */
export function applyTheme(theme: Theme | null): void {
  const shown = theme ?? DEFAULT_THEME;
  currentTheme.value = { ...shown };
  const root = document.documentElement;
  const variables = themeVariables(shown);
  for (const name of VARIABLES) {
    if (variables[name]) root.style.setProperty(name, variables[name]);
    else root.style.removeProperty(name);
  }
  if (shown.mode === 'auto') delete root.dataset.mode;
  else root.dataset.mode = shown.mode;
  if (shown.titleBar || shown.titleBarText) root.dataset.titleBar = '';
  else delete root.dataset.titleBar;
  const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (icon && icon.getAttribute('href') !== appIcon.value) icon.setAttribute('href', appIcon.value);
}

/** The theme of a competition (its own, else the general one), or the general one (null). */
export async function fetchTheme(competition: string | null): Promise<Theme> {
  const response = await fetch(themeUrl(competition));
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body: ThemeResponse = await response.json();
  return body.theme;
}
