import fs from 'fs';
import path from 'path';
import yaml from 'yaml';
import { createLogger, errorMessage } from '../utils/logger.js';

/**
 * The themes: the colours and the mode of the pages. The general theme, in the theme.yaml of the working directory, is
 * that of every page; a competition can have its own, in the theme.yaml of its folder, for the pages of its events (race,
 * results, live and settings), the announcements of its finals and the PDF of their bracket. Both synced, written by the
 * pages (the configuration page, the settings of an event):
 *
 *   primary: '#7a1fd1'     # the main colour (buttons, links, highlights, the first finalist of a duel)
 *   secondary: '#e8590c'   # the second colour (the second finalist of a duel, the band under the title bar)
 *   mode: auto             # auto (that of the system), light or dark
 *   background: auto       # the background of the pages: auto (that of the mode) or a colour for each mode
 *   text: auto             # the colour of the text: auto (that of the mode) or a colour for each mode
 *   titleBar:              # the background of the title bar: auto (that of the mode) or a colour for each mode
 *     light: '#4c0f8f'
 *     dark: '#2a0a4f'
 *   titleBarText: auto     # the text of the title bar: auto (white or black, whichever is readable) or a colour for each mode
 *   highlight: secondary   # what is highlighted (the winner of a duel, a run that just ended, a participant found):
 *                          # secondary or primary (that colour of the theme), or a colour for each mode
 *
 * A setting missing or invalid is the one of the general theme (for a competition), else the default one. A
 * competition back to the general theme gets a theme.yaml without settings, rather than none: a removed file would come
 * back from a synced computer that still has it.
 */

const log = createLogger('Theme');

export const THEME_FILE = 'theme.yaml';
export const THEME_MODES = ['auto', 'light', 'dark'] as const;
export type ThemeMode = (typeof THEME_MODES)[number];

// The colours of a theme that can be auto: null (written "auto"), that of the mode
export const OPTIONAL_COLORS = ['background', 'text', 'titleBar', 'titleBarText'] as const;
type OptionalColor = (typeof OPTIONAL_COLORS)[number];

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
const KEYS = Object.keys(DEFAULT_THEME);

const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/** A colour as #rrggbb in lowercase (#abc: #aabbcc), or null when it is none. */
export function normalizeColor(value: unknown): string | null {
    if (typeof value !== 'string' || !COLOR.test(value.trim())) return null;
    const hex = value.trim().slice(1).toLowerCase();
    return `#${hex.length === 3 ? [...hex].map((digit) => digit + digit).join('') : hex}`;
}

/**
 * The colours of a mode-dependent setting ({ light, dark }; one colour for both), null when it is none (or "auto").
 */
export function modeColors(value: unknown): ModeColors | null {
    const single = normalizeColor(value);
    if (single) return { light: single, dark: single };
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const { light, dark, ...rest } = value as Record<string, unknown>;
    const [lightColor, darkColor] = [normalizeColor(light), normalizeColor(dark)];
    return lightColor && darkColor && Object.keys(rest).length === 0 ? { light: lightColor, dark: darkColor } : null;
}

/** The highlight of a theme: primary, secondary, or a colour for each mode (one colour: for both); null when it is none. */
export function highlightOf(value: unknown): Highlight | null {
    return value === 'primary' || value === 'secondary' ? value : modeColors(value);
}

/**
 * What is wrong with a theme sent by a page (primary, secondary and mode given; background, text, titleBar and
 * titleBarText null or missing for auto, highlight missing for secondary), or none.
 */
export function themeProblems(input: unknown): string[] {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return [`The theme is an object: { ${KEYS.join(', ')} }.`];
    const { primary, secondary, mode, background, text, titleBar, titleBarText, highlight, ...rest } = input as Record<string, unknown>;
    const problems: string[] = [];
    if (normalizeColor(primary) === null) problems.push('primary must be a colour such as #7a1fd1.');
    if (normalizeColor(secondary) === null) problems.push('secondary must be a colour such as #e8590c.');
    if (!THEME_MODES.includes(mode as ThemeMode)) problems.push(`mode must be ${THEME_MODES.join(', ')}.`);
    for (const [key, value] of Object.entries({ background, text, titleBar, titleBarText })) {
        if (value !== undefined && value !== null && modeColors(value) === null) problems.push(`${key} must be null (auto) or { light, dark }, colours such as #ffffff.`);
    }
    if (highlight !== undefined && highlightOf(highlight) === null) problems.push('highlight must be primary, secondary or { light, dark }, colours such as #ffffff.');
    problems.push(...Object.keys(rest).map((key) => `Unknown setting ${key}.`));
    return problems;
}

/** A theme sent by a page (checked by themeProblems), complete: the colours in lowercase, auto (null) for those missing. */
export function themeOf(input: Record<string, unknown>): Theme {
    const optional = (key: OptionalColor) => modeColors(input[key]);
    return {
        primary: normalizeColor(input.primary)!,
        secondary: normalizeColor(input.secondary)!,
        mode: input.mode as ThemeMode,
        background: optional('background'),
        text: optional('text'),
        titleBar: optional('titleBar'),
        titleBarText: optional('titleBarText'),
        highlight: highlightOf(input.highlight) ?? DEFAULT_THEME.highlight,
    };
}

export type ThemeSettings = Partial<Theme>;

/** The settings of the theme.yaml of a folder (those set and valid), and what is wrong in it. */
export async function readThemeFile(dir: string): Promise<{ settings: ThemeSettings; problems: string[] }> {
    const file = path.join(dir, THEME_FILE);
    let parsed: unknown;
    try {
        parsed = yaml.parse(await fs.promises.readFile(file, 'utf8'));
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { settings: {}, problems: [] };
        log.warn(`${file} cannot be read: ${errorMessage(error)}`);
        return { settings: {}, problems: [`${THEME_FILE} cannot be read: ${errorMessage(error)}`] };
    }
    const isObject = !!parsed && typeof parsed === 'object' && !Array.isArray(parsed);
    const values = isObject ? (parsed as Record<string, unknown>) : {};
    // An empty file has no settings
    const problems = isObject || parsed === null || parsed === undefined ? [] : [`${THEME_FILE} must hold primary, secondary and mode.`];
    const settings: ThemeSettings = {};
    for (const key of ['primary', 'secondary'] as const) {
        if (values[key] === undefined || values[key] === null) continue;
        const color = normalizeColor(values[key]);
        if (color) settings[key] = color;
        else problems.push(`${THEME_FILE}: ${key} must be a colour such as ${DEFAULT_THEME[key]}.`);
    }
    if (values.mode !== undefined && values.mode !== null) {
        if (THEME_MODES.includes(values.mode as ThemeMode)) settings.mode = values.mode as ThemeMode;
        else problems.push(`${THEME_FILE}: mode must be ${THEME_MODES.join(', ')}.`);
    }
    // Set to auto: that of the mode, not that of the general theme
    for (const key of OPTIONAL_COLORS) {
        if (values[key] === undefined || values[key] === null) continue;
        const colors = values[key] === 'auto' ? null : modeColors(values[key]);
        if (colors !== null || values[key] === 'auto') settings[key] = colors;
        else problems.push(`${THEME_FILE}: ${key} must be auto, a colour such as #ffffff, or { light, dark }.`);
    }
    if (values.highlight !== undefined && values.highlight !== null) {
        const highlight = highlightOf(values.highlight);
        if (highlight) settings.highlight = highlight;
        else problems.push(`${THEME_FILE}: highlight must be primary, secondary, a colour such as #ffffff, or { light, dark }.`);
    }
    for (const key of Object.keys(values).filter((key) => !KEYS.includes(key))) problems.push(`${THEME_FILE}: unknown setting ${key}.`);
    return { settings, problems };
}

/** The general theme (of the working directory), the default one for what it does not set, and what is wrong in its file. */
export async function loadGeneralTheme(workDir: string): Promise<{ theme: Theme; problems: string[] }> {
    const { settings, problems } = await readThemeFile(workDir);
    return { theme: { ...DEFAULT_THEME, ...settings }, problems };
}

/**
 * The theme of a competition: its own settings over the general theme; whether it sets any (else it is the general
 * theme), the general theme, and what is wrong in its file.
 */
export async function loadCompetitionTheme(workDir: string, dir: string): Promise<{ theme: Theme; own: boolean; general: Theme; problems: string[] }> {
    const general = (await loadGeneralTheme(workDir)).theme;
    const { settings, problems } = await readThemeFile(dir);
    return { theme: { ...general, ...settings }, own: Object.keys(settings).length > 0, general, problems };
}

/**
 * Writes the theme.yaml of a folder (a theme checked by themeProblems first), through a temporary file; null: without
 * settings (a competition back to the general theme).
 */
export async function saveTheme(dir: string, theme: Theme | null, general: boolean): Promise<Theme | null> {
    const content = [
        general ? '# The general theme of the pages, written by the app:' : '# The theme of the pages of the events of this competition, written by the app:',
        '# primary, the main colour (buttons, links, highlights, the first finalist of a duel);',
        '# secondary, the second colour (the second finalist of a duel, the band under the title bar);',
        '# mode, auto (that of the system), light or dark;',
        '# background, text and titleBar, the background of the pages, the colour of the text and the background of the',
        '# title bar: auto (those of the mode) or a colour for the light pages and one for the dark pages; titleBarText, the',
        '# text of the title bar: auto (white or black) or a colour for each mode; highlight, what is highlighted (the',
        '# winner of a duel, a run that just ended): primary or secondary (that colour), or a colour for each mode',
        ...(theme
            ? [
                  `primary: '${theme.primary}'`,
                  `secondary: '${theme.secondary}'`,
                  `mode: ${theme.mode}`,
                  ...OPTIONAL_COLORS.flatMap((key) => {
                      const colors = theme[key];
                      return colors === null ? [`${key}: auto`] : [`${key}:`, `  light: '${colors.light}'`, `  dark: '${colors.dark}'`];
                  }),
                  ...(typeof theme.highlight === 'string'
                      ? [`highlight: ${theme.highlight}`]
                      : ['highlight:', `  light: '${theme.highlight.light}'`, `  dark: '${theme.highlight.dark}'`]),
              ]
            : ['# None: the general theme']),
        '',
    ].join('\n');
    const file = path.join(dir, THEME_FILE);
    const temporary = `${file}.${process.pid}.tmp`;
    await fs.promises.writeFile(temporary, content);
    await fs.promises.rename(temporary, file);
    return theme;
}
