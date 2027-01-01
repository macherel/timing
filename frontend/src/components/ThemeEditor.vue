<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRaceSocket } from '../composables/useRaceSocket';
import { competitions, competitionsLoaded, loadCompetitions } from '../selection';
import {
  actionColor,
  barColors,
  barIcon,
  applyTheme,
  counterpart,
  hasPreset,
  PAGE_MODES,
  shownMode,
  type PageMode,
  type ThemePreset,
  isColor,
  readableOn,
  sameTheme,
  THEME_PRESETS,
  themeUrl,
} from '../theme';
import type { CompetitionThemeResponse, ThemeResponse } from '@shared/api';
import { DEFAULT_THEME, OPTIONAL_COLORS, THEME_MODES, type ModeColors, type OptionalColor, type Theme } from '@shared/theme';

/**
 * A theme: its colours, from a ready-made theme or chosen one by one, its mode, light, dark or that of the system, and
 * the background of the pages, the colour of their text, the background and the text of the title bar, those of the mode
 * or chosen, one for the light pages and one for the dark pages (each can be proposed from the other), and the colour of
 * what is highlighted (the winner of a duel), a colour of the theme or one for each mode.
 * The general theme (competition null, on the theme tab of the configuration page), or that of a competition (on the
 * theme tab of the settings of its events), which is the general one until it is changed here, and can go back to it.
 * The page shows a change at once, as the pages it is for will; each change is saved at once, for the synced computers
 * too.
 */
const props = defineProps<{ competition: string | null; event?: string }>();

const { t } = useI18n();
const theme = ref<Theme>({ ...DEFAULT_THEME });
// What is wrong in its theme.yaml (written by hand)
const problems = ref<string[]>([]);
const error = ref<string | null>(null);
const saving = ref(false);
const saved = ref(false);
// For a competition: whether it has its own theme, else it is the general one
const own = ref(false);
// The colours typed in their text fields, saved once they are colours: the two colours, and those of each mode of the
// colours of the page
type MainColor = 'primary' | 'secondary';
// The colours chosen for each mode: those of the page, and the highlight when it is not a colour of the theme
type ModeColor = OptionalColor | 'highlight';
const MODE_KEYS: ModeColor[] = [...OPTIONAL_COLORS, 'highlight'];
type Typed = Record<MainColor, string> & Record<ModeColor, Record<PageMode, string>>;
/** The colours of a mode chosen in a theme, null when it is auto (or a colour of the theme for the highlight). */
const chosen = (value: Theme, key: ModeColor): ModeColors | null =>
  key === 'highlight' ? (typeof value.highlight === 'string' ? null : value.highlight) : value[key];
const typedOf = (value: Theme): Typed => ({
  primary: value.primary,
  secondary: value.secondary,
  ...(Object.fromEntries(MODE_KEYS.map((key) => [key, { light: chosen(value, key)?.light ?? '', dark: chosen(value, key)?.dark ?? '' }])) as Record<ModeColor, Record<PageMode, string>>),
});
const typed = ref(typedOf(theme.value));

const url = computed(() => themeUrl(props.competition));

/** The answer of the server: the theme, and for a competition whether it has its own. */
function received(body: ThemeResponse | CompetitionThemeResponse): void {
  theme.value = body.theme;
  own.value = 'own' in body && body.own;
  problems.value = body.problems;
  error.value = null;
}

async function load(): Promise<void> {
  try {
    const response = await fetch(url.value);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    received(await response.json());
  } catch (e) {
    error.value = t('theme.loadError', { error: e instanceof Error ? e.message : String(e) });
  }
}
onMounted(() => {
  load();
  // For the title of the preview of the general theme
  if (!competitionsLoaded.value) loadCompetitions();
});
watch(() => props.competition, load);
// Only the fields whose colour changed: not one being typed in meanwhile
watch(theme, (value, previous) => {
  const [next, before] = [typedOf(value), typedOf(previous)];
  for (const key of ['primary', 'secondary'] as const) if (next[key] !== before[key]) typed.value[key] = next[key];
  for (const key of MODE_KEYS) {
    for (const mode of PAGE_MODES) if (next[key][mode] !== before[key][mode]) typed.value[key][mode] = next[key][mode];
  }
});

/** Saves a theme, shown at once; null: a competition back to the general theme. */
async function save(next: Theme | null): Promise<void> {
  if (next) {
    theme.value = next;
    applyTheme(next);
  }
  saving.value = true;
  saved.value = false;
  try {
    const init = next ? { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(next) } : { method: 'DELETE' };
    const response = await fetch(url.value, init);
    const body: ThemeResponse | CompetitionThemeResponse | { problems: string[] } = await response.json();
    if (!response.ok) throw new Error(body.problems.join(' '));
    received(body as ThemeResponse);
    applyTheme(theme.value);
    saved.value = true;
  } catch (e) {
    error.value = t('theme.saveError', { error: e instanceof Error ? e.message : String(e) });
  } finally {
    saving.value = false;
  }
}

/** The theme with a colour changed: one of the two colours, or that of a mode of a colour of the page or of the highlight. */
function withColor(key: MainColor | ModeColor, value: string, mode?: PageMode): Theme {
  if (key === 'primary' || key === 'secondary') return { ...theme.value, [key]: value };
  return { ...theme.value, [key]: { ...(chosen(theme.value, key) ?? startColors(key)), [mode!]: value } };
}

/** A colour moved in its picker: shown at once, saved once chosen (change). */
const preview = (key: MainColor | ModeColor, value: string, mode?: PageMode) => applyTheme(withColor(key, value, mode));
const setColor = (key: MainColor | ModeColor, value: string, mode?: PageMode) => isColor(value) && save(withColor(key, value, mode));
/** A colour typed: saved when it is one, else back to the one saved. */
function typedColor(key: MainColor | ModeColor, mode?: PageMode): void {
  const value = (key === 'primary' || key === 'secondary' ? typed.value[key] : typed.value[key][mode!]).trim();
  const color = value.startsWith('#') ? value : `#${value}`;
  if (isColor(color)) save(withColor(key, color, mode));
  else typed.value = typedOf(theme.value);
}

const isPreset = (preset: ThemePreset) => hasPreset(theme.value, preset);
const applyPreset = ({ primary, secondary, titleBar, background, mode }: ThemePreset) =>
  save({ ...theme.value, primary, secondary, titleBar, titleBarText: null, background, mode: mode ?? theme.value.mode });

// The colours of each mode, where a colour of the page that is that of the mode starts from when it is chosen
const MODE_COLORS: Record<'background' | 'text' | 'titleBar', Record<PageMode, string>> = {
  background: { light: '#ffffff', dark: '#16171d' },
  text: { light: '#2b2833', dark: '#d1d5db' },
  titleBar: { light: '#faf9fb', dark: '#1d1e25' },
};
/** Where a colour chosen for each mode starts from: that shown now (the text of the title bar, the highlight), or of the mode. */
function startColors(key: ModeColor): ModeColors {
  if (key === 'titleBarText') return { light: barText('light'), dark: barText('dark') };
  if (key === 'highlight') {
    const color = theme.value.highlight === 'primary' ? theme.value.primary : theme.value.secondary;
    return { light: color, dark: color };
  }
  return { ...MODE_COLORS[key] };
}
// The title bar of a mode, and its text as shown with the text auto
const barOf = (mode: PageMode) => barColors({ ...theme.value, titleBarText: null, titleBar: theme.value.titleBar ?? { ...MODE_COLORS.titleBar } }, mode)!.bar;
const barText = (mode: PageMode) => barColors({ ...theme.value, titleBarText: null, titleBar: { light: barOf('light'), dark: barOf('dark') } }, mode)!.text;
const colorOf = (key: ModeColor, mode: PageMode) => chosen(theme.value, key)?.[mode] ?? startColors(key)[mode];
const isChosen = (key: ModeColor) => chosen(theme.value, key) !== null;
/** A colour of the page of the mode (auto) or chosen: chosen, it starts from those of the modes. */
const setAuto = (key: OptionalColor, auto: boolean) => save({ ...theme.value, [key]: auto ? null : startColors(key) });
/** The highlight: a colour of the theme, or one for each mode (starting from the colour of the theme it was). */
const setHighlight = (choice: 'primary' | 'secondary' | 'custom') => save({ ...theme.value, highlight: choice === 'custom' ? startColors('highlight') : choice });
const highlightChoice = computed(() => (typeof theme.value.highlight === 'string' ? theme.value.highlight : 'custom'));
/**
 * The colour of a mode proposed from that of the other mode: the text of the title bar the same, readable on the bar of
 * the mode; the highlight the same, standing out on the background of the mode.
 */
function propose(key: ModeColor, mode: PageMode): void {
  const other = colorOf(key, mode === 'light' ? 'dark' : 'light');
  const color =
    key === 'titleBarText' ? readableOn(other, barOf(mode)) : key === 'highlight' ? readableOn(other, colorOf('background', mode), 3) : counterpart(key, other, mode);
  save(withColor(key, color, mode));
}
// The mode shown on the page now, that of the preview
const previewMode = computed(() => shownMode(theme.value));
// The title of the preview: that of the event whose settings are open, else of a competition
const previewTitle = computed(() =>
  props.competition !== null && props.event ? `${props.competition} · ${props.event}` : (competitions.value[0] ? `${competitions.value[0].name} · ${competitions.value[0].events[0] ?? ''}` : t('theme.sampleTitle')),
);
const isDefault = computed(() => sameTheme(theme.value, DEFAULT_THEME));
// A red main colour: the buttons take the second colour, else a neutral one
// On the pages of the mode shown (a pink is fine on a dark page, red once darkened for a light one)
const actionSource = computed(() => actionColor(theme.value, colorOf('background', previewMode.value)).source);
// The title bar of the preview: coloured as the pages will be when the theme has a colour or a text for it
const coloredBar = computed(() => theme.value.titleBar !== null || theme.value.titleBarText !== null);
const general = computed(() => props.competition === null);
// A colour too light (or too dark) for text: the text takes it darker on a light page, lighter on a dark one
const adjusted = computed(() =>
  (['primary', 'secondary'] as const).filter(
    (key) => readableOn(theme.value[key], '#ffffff') !== theme.value[key].toLowerCase() || readableOn(theme.value[key], '#16171d') !== theme.value[key].toLowerCase(),
  ),
);

// Changed on another page, or copied by the sync
useRaceSocket({
  onMessage: (message) => {
    // A competition without its own theme follows the general one
    if (message.type === 'THEME_UPDATE' && (message.competition === props.competition || message.competition === null) && !saving.value) load();
  },
});
</script>

<template>
  <div class="theme-editor" data-testid="theme-editor">
    <p class="muted small">{{ general ? $t('theme.generalHint') : $t('theme.competitionHint', { competition }) }}</p>
    <p v-if="!general" class="alert hint" data-testid="theme-source">
      <template v-if="own">{{ $t('theme.own', { competition }) }}</template>
      <i18n-t v-else keypath="theme.usesGeneral" tag="span">
        <template #link>
          <RouterLink :to="{ name: 'config', params: { tab: 'theme' } }">{{ $t('pages.config') }} › {{ $t('config.tabs.theme') }}</RouterLink>
        </template>
      </i18n-t>
    </p>
    <p v-if="error" class="alert error">{{ error }}</p>
    <div v-if="problems.length > 0" class="alert warn">
      <div v-for="problem in problems" :key="problem">{{ problem }}</div>
    </div>

    <section aria-labelledby="theme-presets">
      <h3 id="theme-presets">{{ $t('theme.presets.title') }}</h3>
      <div class="presets">
        <button
          v-for="preset in THEME_PRESETS"
          :key="preset.name"
          type="button"
          class="preset secondary"
          :class="{ chosen: isPreset(preset) }"
          :aria-pressed="isPreset(preset)"
          :data-testid="`preset-${preset.name}`"
          @click="applyPreset(preset)"
        >
          <span
            class="swatch"
            :style="{ background: `linear-gradient(135deg, ${preset.titleBar[previewMode]} 34%, ${preset.primary} 34% 67%, ${preset.secondary} 67%)` }"
            aria-hidden="true"
          />
          {{ $t(`theme.presets.${preset.name}`) }}
        </button>
      </div>
    </section>

    <section aria-labelledby="theme-colors">
      <h3 id="theme-colors">{{ $t('theme.colors') }}</h3>
      <div class="colors">
        <label v-for="key in ['primary', 'secondary'] as const" :key="key" class="field">
          <span>{{ $t(`theme.${key}`) }}</span>
          <span class="color">
            <input
              type="color"
              :value="theme[key]"
              :aria-label="$t(`theme.${key}`)"
              :data-testid="`theme-${key}`"
              @input="preview(key, ($event.target as HTMLInputElement).value)"
              @change="setColor(key, ($event.target as HTMLInputElement).value)"
            />
            <input v-model="typed[key]" type="text" class="mono short" spellcheck="false" :data-testid="`theme-${key}-text`" @change="typedColor(key)" />
          </span>
          <span class="muted small">{{ $t(`theme.${key}Hint`) }}</span>
        </label>
      </div>
      <p v-if="actionSource !== 'primary'" class="alert hint" data-testid="theme-red">{{ $t(`theme.redReserved.${actionSource}`) }}</p>
      <p v-if="adjusted.length > 0" class="adjusted-note muted small" data-testid="theme-adjusted">{{ $t('theme.adjusted') }}</p>
    </section>

    <section aria-labelledby="theme-page">
      <h3 id="theme-page">{{ $t('theme.page') }}</h3>
      <div class="page-colors">
        <div v-for="key in MODE_KEYS" :key="key" class="page-color" :data-testid="`theme-${key}-field`">
          <div class="page-color-head">
            <strong :id="`theme-${key}-label`">{{ $t(`theme.${key}`) }}</strong>
            <!-- The highlight: a colour of the theme, or one for each mode -->
            <span v-if="key === 'highlight'" class="highlight-choices" role="radiogroup" aria-labelledby="theme-highlight-label">
              <label v-for="choice in ['secondary', 'primary', 'custom'] as const" :key="choice" class="switch auto">
                <input
                  type="radio"
                  name="theme-highlight"
                  :checked="highlightChoice === choice"
                  :data-testid="`theme-highlight-${choice}`"
                  @change="setHighlight(choice)"
                />
                {{ $t(`theme.highlightChoices.${choice}`) }}
              </label>
            </span>
            <label v-else class="switch auto">
              <input type="checkbox" :checked="theme[key] === null" :data-testid="`theme-${key}-auto`" @change="setAuto(key, ($event.target as HTMLInputElement).checked)" />
              {{ $t('theme.auto') }}
            </label>
            <span class="muted small">{{ $t(`theme.${key}Hint`) }}</span>
          </div>
          <!-- Chosen: a colour for the light pages and one for the dark pages, each proposed from the other -->
          <div v-if="isChosen(key)" class="modes-colors">
            <div v-for="mode in PAGE_MODES" :key="mode" class="color" :class="{ shown: mode === previewMode }">
              <span class="mode-name">{{ $t(`theme.modes.${mode}`) }}</span>
              <input
                type="color"
                :value="colorOf(key, mode)"
                :aria-label="`${$t(`theme.${key}`)} · ${$t(`theme.modes.${mode}`)}`"
                :data-testid="`theme-${key}-${mode}`"
                @input="preview(key, ($event.target as HTMLInputElement).value, mode)"
                @change="setColor(key, ($event.target as HTMLInputElement).value, mode)"
              />
              <input
                v-model="typed[key][mode]"
                type="text"
                class="mono short"
                spellcheck="false"
                :aria-label="`${$t(`theme.${key}`)} · ${$t(`theme.modes.${mode}`)}`"
                :data-testid="`theme-${key}-${mode}-text`"
                @change="typedColor(key, mode)"
              />
              <button
                type="button"
                class="secondary small"
                :title="$t(`theme.proposeTitle.${mode}`)"
                :data-testid="`theme-${key}-${mode}-propose`"
                @click="propose(key, mode)"
              >
                {{ $t(`theme.propose.${mode}`) }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section aria-labelledby="theme-mode">
      <h3 id="theme-mode">{{ $t('theme.mode') }}</h3>
      <div class="modes" role="radiogroup" :aria-label="$t('theme.mode')">
        <label v-for="mode in THEME_MODES" :key="mode" class="switch">
          <input type="radio" name="theme-mode" :value="mode" :checked="theme.mode === mode" :data-testid="`theme-mode-${mode}`" @change="save({ ...theme, mode })" />
          {{ $t(`theme.modes.${mode}`) }}
        </label>
      </div>
    </section>

    <section aria-labelledby="theme-preview">
      <h3 id="theme-preview">{{ $t('theme.preview') }}</h3>
      <p class="muted small" data-testid="theme-preview-mode">{{ $t('theme.previewMode', { mode: $t(`theme.modes.${previewMode}`) }) }}</p>
      <div class="preview">
        <div class="bar" :class="{ colored: coloredBar }" aria-hidden="true">
          <img :src="barIcon" alt="" />
          <strong data-testid="theme-preview-title">{{ previewTitle }}</strong>
        </div>
        <div class="band" aria-hidden="true" />
        <div class="sample">
          <button type="button" tabindex="-1">{{ $t('theme.sampleButton') }}</button>
          <button type="button" class="secondary" tabindex="-1">{{ $t('theme.sampleButton') }}</button>
          <button type="button" class="danger" tabindex="-1">{{ $t('theme.sampleDanger') }}</button>
          <span class="accent">{{ $t('theme.sampleText') }}</span>
          <span class="highlighted" data-testid="theme-preview-highlight">{{ $t('theme.sampleHighlight') }}</span>
        </div>
        <div class="duel" aria-hidden="true">
          <span class="left">1</span>
          <span class="vs">VS</span>
          <span class="right">2</span>
        </div>
      </div>
    </section>

    <div class="actions">
      <button v-if="!general" type="button" class="secondary" :disabled="!own || saving" data-testid="theme-general" @click="save(null)">
        {{ $t('theme.backToGeneral') }}
      </button>
      <button v-else type="button" class="secondary" :disabled="isDefault || saving" data-testid="theme-reset" @click="save({ ...DEFAULT_THEME })">
        {{ $t('theme.reset') }}
      </button>
      <span v-if="saved" class="muted small" role="status">{{ $t('theme.saved') }}</span>
    </div>
  </div>
</template>

<style scoped>
.theme-editor section + section {
  margin-top: 20px;
}
h3 {
  margin-bottom: 8px;
}
.presets {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.preset {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  border-color: var(--border);
  color: var(--text-h);
}
.preset.chosen {
  border-color: var(--accent);
  background: var(--accent-bg);
  color: var(--accent);
  font-weight: 600;
}
.swatch {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.15);
}
.colors {
  display: flex;
  flex-wrap: wrap;
  gap: 16px 32px;
}
.color {
  display: flex;
  align-items: center;
  gap: 8px;
}
input[type='color'] {
  width: 44px;
  height: 34px;
  padding: 2px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg);
  cursor: pointer;
}
.adjusted-note {
  margin: 12px 0 0;
}
.modes {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 24px;
}
.preview {
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg);
}
.bar {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 8px;
  background: var(--surface);
  color: var(--text-h);
}
.bar.colored {
  background: var(--bar);
  color: var(--bar-text);
}
.page-colors {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.page-color-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 12px;
}
.modes-colors {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 28px;
  margin-top: 6px;
}
.mode-name {
  min-width: 4.5em;
  font-size: 0.9em;
  color: var(--text-muted);
}
/* The mode shown now, that of the preview */
.color.shown .mode-name {
  color: var(--accent);
  font-weight: 600;
}
.bar img {
  width: 20px;
  height: 20px;
}
.switch.auto {
  padding: 0;
  font-size: 0.95em;
  color: var(--text);
}
input[type='color']:disabled {
  opacity: 0.5;
  cursor: default;
}
.band {
  height: 6px;
  background: linear-gradient(90deg, var(--primary), var(--secondary));
}
.sample {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  padding: 12px;
}
.accent {
  color: var(--accent);
  font-weight: 600;
}
/* As the winner of a duel in the bracket */
.highlighted {
  padding: 4px 10px 4px 14px;
  border-radius: 4px;
  background: var(--highlight-bg);
  box-shadow: inset 4px 0 0 var(--highlight);
  color: var(--text-h);
  font-weight: 700;
}
.highlight-choices {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 4px 16px;
}
.duel {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  height: 56px;
  font-size: 1.4rem;
  font-weight: 800;
}
.duel .left,
.duel .right {
  display: grid;
  place-items: center;
  height: 100%;
}
.duel .left {
  background: var(--primary);
  color: var(--on-primary);
}
.duel .right {
  background: var(--secondary);
  color: var(--on-secondary);
}
.duel .vs {
  display: grid;
  place-items: center;
  width: 56px;
  height: 100%;
  background: #0b0613;
  color: #fff;
  font-style: italic;
}
.actions {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 20px;
}
</style>
