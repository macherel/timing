import { watch } from 'vue';
import { createI18n } from 'vue-i18n';
import type en from './locales/en';

/**
 * Languages of the interface. The texts are in src/locales: en.ts is the reference, and each other language has the
 * same keys (its file is typed with Messages, so a missing or extra key fails the build).
 *
 * The language is chosen in the page menu and remembered in the browser. The first time, the browser's preferred
 * language is used when available, English otherwise. Texts sent by the backend (validation problems, device
 * hints) stay in English. Only the texts of the language shown are loaded.
 *
 * To add a language: copy en.ts to <code>.ts, translate it, and add it to LOCALES and to TEXTS below.
 */

export type Messages = typeof en;

// Checks the keys given to t() and $t()
declare module 'vue-i18n' {
  export interface DefineLocaleMessage extends Messages {}
}

export const LOCALES = [
  { code: 'en', name: 'English' },
  { code: 'fr', name: 'Français' },
  { code: 'de', name: 'Deutsch' },
] as const;
export type Locale = (typeof LOCALES)[number]['code'];

const TEXTS: Record<Locale, () => Promise<{ default: Messages }>> = {
  en: () => import('./locales/en'),
  fr: () => import('./locales/fr'),
  de: () => import('./locales/de'),
};

const STORAGE_KEY = 'timing.locale';

const isLocale = (code: unknown): code is Locale => LOCALES.some((locale) => locale.code === code);

function initialLocale(): Locale {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (isLocale(saved)) return saved;
  } catch {
    // Private window or blocked storage: use the browser's language
  }
  for (const language of navigator.languages ?? [navigator.language]) {
    const code = language.split('-')[0].toLowerCase();
    if (isLocale(code)) return code;
  }
  return 'en';
}

/** French uses the singular for 0 and 1 ("0 problème"), English the plural for 0 ("0 problems"). */
function frenchPlural(choice: number, choicesLength: number): number {
  const count = Math.abs(choice);
  if (choicesLength === 2) return count <= 1 ? 0 : 1;
  return Math.min(count, 2);
}

export const i18n = createI18n({
  legacy: false,
  locale: initialLocale(),
  // Every language has every text: nothing to fall back to
  fallbackLocale: false,
  messages: {} as Record<Locale, Messages>,
  pluralRules: { fr: frenchPlural },
});

/** For modules outside components (in components, use $t in templates and useI18n() in scripts). */
export const t = i18n.global.t;
export const locale = i18n.global.locale;

const loaded = new Set<Locale>();
async function loadTexts(code: Locale): Promise<void> {
  if (loaded.has(code)) return;
  i18n.global.setLocaleMessage(code, (await TEXTS[code]()).default);
  loaded.add(code);
}

/** Loads the texts of the language the app starts with: before it is mounted. */
export const loadInitialTexts = (): Promise<void> => loadTexts(locale.value);

// The last language chosen: the texts of one chosen before may come after
let chosen: Locale | null = null;

/** Changes the language of the pages, once its texts are loaded. */
export async function setLocale(code: Locale): Promise<void> {
  chosen = code;
  await loadTexts(code);
  if (chosen !== code) return;
  locale.value = code;
  try {
    localStorage.setItem(STORAGE_KEY, code);
  } catch {
    // The choice is kept until the page is reloaded
  }
}

// Screen readers and the browser (spell checking, hyphenation) follow the page's language
watch(locale, (code) => (document.documentElement.lang = code), { immediate: true });
