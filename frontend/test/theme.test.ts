import { DEFAULT_THEME } from '@shared/theme';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { actionColor, appIconSvg, appIconUrl, contrast, counterpart, isAlarmRed, readableOn, THEME_PRESETS, themeVariables } from '../src/theme';

describe('the icon of the app', () => {
  it('is public/favicon.svg in the default colour', () => {
    const file = fs.readFileSync(path.resolve(import.meta.dirname, '../public/favicon.svg'), 'utf8');
    expect(appIconSvg(DEFAULT_THEME.primary)).toBe(file);
    expect(appIconUrl(DEFAULT_THEME)).toBe('/favicon.svg');
  });

  it('takes the main colour of another theme', () => {
    const url = appIconUrl({ ...DEFAULT_THEME, primary: '#0B6BCB' });
    expect(url.startsWith('data:image/svg+xml,')).toBe(true);
    const svg = decodeURIComponent(url.slice('data:image/svg+xml,'.length));
    expect(svg).toContain('fill="#0b6bcb"');
    expect(svg).not.toContain('#7a1fd1');
  });
});

describe('readable colours', () => {
  it('keeps a readable colour, darkens one too light on white and lightens one too dark on a dark page', () => {
    expect(readableOn('#7a1fd1', '#ffffff')).toBe('#7a1fd1');
    const yellow = readableOn('#ffee00', '#ffffff');
    expect(contrast(yellow, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    const navy = readableOn('#1a1a40', '#16171d');
    expect(contrast(navy, '#16171d')).toBeGreaterThanOrEqual(4.5);
  });
});

describe('red, kept for the risky actions', () => {
  it('tells a vivid red from pink, orange, and a red too dark or too pale', () => {
    for (const red of ['#c62828', '#ff0000', '#dc2626', '#b91c1c', '#e03e1a']) expect(isAlarmRed(red), red).toBe(true);
    for (const other of ['#d6336c', '#e8590c', '#f59e0b', '#7a1fd1', '#3b0a0a', '#f8c8c8', '#8a7070']) expect(isAlarmRed(other), other).toBe(false);
  });

  it('gives the buttons the second colour of a red theme, else a neutral one', () => {
    expect(actionColor(DEFAULT_THEME)).toMatchObject({ color: '#7a1fd1', source: 'primary' });
    expect(actionColor({ ...DEFAULT_THEME, primary: '#c62828', secondary: '#0b6bcb' })).toMatchObject({ color: '#0b6bcb', source: 'secondary' });
    expect(actionColor({ ...DEFAULT_THEME, primary: '#c62828', secondary: '#ff0000' }).source).toBe('neutral');
    expect(themeVariables({ ...DEFAULT_THEME, primary: '#c62828', secondary: '#0b6bcb' })['--theme-accent']).toBe('#0b6bcb');
    // The red stays for the large areas
    expect(themeVariables({ ...DEFAULT_THEME, primary: '#c62828', secondary: '#0b6bcb' })['--theme-primary']).toBe('#c62828');
  });

  it('leaves a pink that would turn red once darkened for a light page: charcoal there, pink on a dark page', () => {
    const cfm = { ...DEFAULT_THEME, primary: '#e83b3b', secondary: '#f5aeb0' };
    expect(actionColor(cfm, '#fff7f7').source).toBe('neutral');
    expect(actionColor(cfm, '#1a1011')).toMatchObject({ source: 'secondary', readable: '#f5aeb0' });
  });

  it('has no preset whose buttons look red, on the light or the dark pages', () => {
    for (const preset of THEME_PRESETS) {
      for (const mode of ['light', 'dark'] as const) {
        expect(isAlarmRed(actionColor({ ...DEFAULT_THEME, ...preset }, preset.background[mode]).readable), `${preset.name} ${mode}`).toBe(false);
      }
    }
  });

  it('darkens a colour keeping it vivid, not greyed', () => {
    // A blue too light for white: still a blue, not a grey
    const [r, g, b] = readableOn('#7dd3fc', '#ffffff').match(/[0-9a-f]{2}/g)!.map((hex) => parseInt(hex, 16));
    expect(b - r).toBeGreaterThan(80);
    expect(g).toBeGreaterThan(r);
  });
});

describe('the background, the text and the title bar', () => {
  const both = (light: string, dark: string) => ({ light, dark });

  it('has a colour for each mode, the text kept readable on the background of its mode', () => {
    const theme = { ...DEFAULT_THEME, background: both('#fff8e7', '#0f172a'), text: both('#eeeeee', '#111111') };
    const variables = themeVariables(theme);
    expect(variables['--theme-bg']).toBe('#fff8e7');
    expect(variables['--theme-bg-dark']).toBe('#0f172a');
    for (const [suffix, background] of [['', '#fff8e7'], ['-dark', '#0f172a']]) {
      for (const name of ['--theme-text', '--theme-text-muted', '--theme-accent']) {
        expect(contrast(variables[`${name}${suffix}`], background), `${name}${suffix}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('writes white or black on the title bar of each mode, whichever is readable', () => {
    const variables = themeVariables({ ...DEFAULT_THEME, titleBar: both('#ffe066', '#0a3d6e') });
    expect(variables['--theme-bar-text']).toBe('#08060d');
    expect(variables['--theme-bar-text-dark']).toBe('#ffffff');
  });

  it('keeps the text chosen for the title bar, made readable on it; on the bar of the mode when the theme has none', () => {
    const variables = themeVariables({ ...DEFAULT_THEME, titleBar: both('#0a3d6e', '#0a3d6e'), titleBarText: both('#ffe066', '#ffe066') });
    expect(variables['--theme-bar-text']).toBe('#ffe066');
    expect(variables['--theme-bar']).toBe('#0a3d6e');
    // A yellow is too light on the light bar of the mode: darkened, of the same hue
    const own = themeVariables({ ...DEFAULT_THEME, titleBarText: both('#ffe066', '#ffe066') });
    expect(own['--theme-bar']).toBe('#faf9fb');
    expect(contrast(own['--theme-bar-text'], '#faf9fb')).toBeGreaterThanOrEqual(4.5);
    expect(own['--theme-bar-text-dark']).toBe('#ffe066');
  });

  it('highlights in a colour of the theme or one of each mode, standing out on the background', () => {
    expect(themeVariables({ ...DEFAULT_THEME, secondary: '#0b6bcb' })['--theme-highlight']).toBe('#0b6bcb');
    expect(themeVariables({ ...DEFAULT_THEME, highlight: 'primary' })['--theme-highlight']).toBe('#7a1fd1');
    const variables = themeVariables({ ...DEFAULT_THEME, highlight: both('#ffe066', '#15803d') });
    expect(contrast(variables['--theme-highlight'], '#ffffff')).toBeGreaterThanOrEqual(3);
    expect(contrast(variables['--theme-highlight-dark'], '#16171d')).toBeGreaterThanOrEqual(3);
    expect(variables['--theme-highlight-bg']).toMatch(/^rgba\(255, 224, 102, /);
  });

  it('proposes the colour of a mode from that of the other: the same hue, its lightness the other way round', () => {
    const dark = counterpart('background', '#f3f8fd', 'dark');
    expect(contrast(dark, '#000000')).toBeLessThan(2);
    const light = counterpart('background', '#0f172a', 'light');
    expect(contrast(light, '#ffffff')).toBeLessThan(1.2);
    expect(contrast(counterpart('text', '#1e293b', 'dark'), '#16171d')).toBeGreaterThanOrEqual(4.5);
    // A title bar: darker for the dark pages, its text still readable
    const bar = counterpart('titleBar', '#0b6bcb', 'dark');
    expect(contrast(bar, '#ffffff')).toBeGreaterThan(contrast('#0b6bcb', '#ffffff'));
  });

  it('sets nothing for the default theme', () => {
    expect(themeVariables(DEFAULT_THEME)).toEqual({});
  });

  it('has presets whose colours make readable pages in both modes', () => {
    for (const preset of THEME_PRESETS) {
      const variables = themeVariables({ ...DEFAULT_THEME, ...preset });
      expect(contrast(variables['--theme-accent'], preset.background.light), preset.name).toBeGreaterThanOrEqual(4.5);
      expect(contrast(variables['--theme-accent-dark'], preset.background.dark), preset.name).toBeGreaterThanOrEqual(4.5);
      expect(contrast(variables['--theme-bar-text'], preset.titleBar.light), preset.name).toBeGreaterThanOrEqual(4.5);
      expect(contrast(variables['--theme-bar-text-dark'], preset.titleBar.dark), preset.name).toBeGreaterThanOrEqual(4.5);
    }
  });
});
