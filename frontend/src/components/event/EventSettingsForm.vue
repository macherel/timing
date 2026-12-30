<script lang="ts">
/** The sections of the settings, each on its tab of the settings page. */
export type SettingsSection = 'basic' | 'advanced' | 'lock' | 'export';
</script>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { BracketSeeds, EventSettings, EventType, EventTypeSettings, CompetitionsResponse, UdaColumn, FinalsFilter } from '../../types';
import { fromLocalInput, toLocalInput } from '../../race/dateTime';
import { DECIMALS, formatDuration } from '../../format';
import { canTrigger, keyLabel } from '../../race/keys';
import UdaExportSettings from './UdaExportSettings.vue';
import FinalsSettings from './FinalsSettings.vue';
import RankingColumnsEditor from './RankingColumnsEditor.vue';
import { defaultRankingColumns, sameColumns, type RankingPage } from '../../race/rankingColumns';
import { defaultColumns, defaultExport, exportOf, isDefault, loadUdaFormats, type UdaExport } from '../../udaColumns';
import { loadEventTypes } from '../../eventTypes';
import { eventRulesUrl, typeRulesUrl } from '../../composables/useRules';
import { ANIMATION_SECONDS, animationSecondsOf, MAX_ANIMATION_SECONDS, MIN_ANIMATION_SECONDS, type AnimationSeconds } from '../../race/announcements';
import { DEFAULT_PORTRAIT_STYLE, portraitStyleOf, type PortraitStyle } from '../../race/genericPortrait';

/**
 * Edits an event's config.yaml, in three sections shown one at a time (the tabs of the settings page) and saved
 * together:
 * - basic: its format (a ranking, or finals and who takes part in them), what a run measures (a time or a distance), for a distance the minimum distance, attempts (and for a
 *   distance, per distance), best time and what triggers the runs (gates, or a key
 *   for an event timed by hand), the last two for a time only;
 * - advanced: in groups folded at first: precision and rounding of the times (a distance is in centimetres); what
 *   the pages show, a group for each: all of them (the display name), the race page, the live page (the rows of its
 *   ranking, the participant who just ran or is running, its columns) and the results page (the columns of its
 *   ranking); and how the race page alerts that it lost the focus during a run;
 * - lock: period and access;
 * - export: the columns of the UDA export, its separator and the order of its lines, with a preview.
 * Loads the settings itself; the race pages get the saved ones through the SETTINGS_UPDATE message. Tells whether it
 * has unsaved changes (dirty).
 *
 * The settings of a type of event (with `forType`, of the type `typeName`, a new one when null) are edited the same
 * way, with a name, but no lock section: the period and access belong to each competition. An event can take the settings
 * of a type, and a type those of an event, from a menu at the top of the basic section: they fill the form (but the
 * period and access), to save or change first.
 */
const props = defineProps<{ competition?: string; event?: string; forType?: boolean; typeName?: string | null; section: SettingsSection }>();
const emit = defineEmits<{ done: []; showSection: [section: SettingsSection] }>();

const { t } = useI18n();

const MEASURE_OPTIONS = computed(() =>
  (['time', 'distance'] as const).map((value) => ({
    value,
    label: t(`settings.measure.${value}`),
    hint: t(`settings.measure.${value}Hint`),
  })),
);

const FORMAT_OPTIONS = computed(() =>
  (['ranking', 'finals'] as const).map((value) => ({
    value,
    label: t(`finals.settings.${value}`),
    hint: t(`finals.settings.${value}Hint`),
  })),
);

const TRIGGER_OPTIONS = computed(() =>
  (['gates', 'keyboard'] as const).map((value) => ({
    value,
    label: t(`settings.trigger.${value}`),
    hint: t(`settings.trigger.${value}Hint`),
  })),
);

const ACCESS_OPTIONS = computed(() =>
  (['auto', 'open', 'locked'] as const).map((value) => ({
    value,
    label: t(`settings.access.${value}`),
    hint: t(`settings.access.${value}Hint`),
  })),
);

const BEST_OPTIONS = computed(() =>
  (['shortest', 'longest'] as const).map((value) => ({
    value,
    label: t(`settings.best.${value}`),
    hint: t(`settings.best.${value}Hint`),
  })),
);

const PRECISION_OPTIONS = computed(() =>
  (['second', 'tenth', 'hundredth', 'thousandth'] as const).map((value) => ({ value, label: t(`settings.precision.${value}`) })),
);

const ROUNDING_OPTIONS = computed(() =>
  (['truncate', 'nearest', 'up'] as const).map((value) => ({
    value,
    label: t(`settings.rounding.${value}`),
    hint: t(`settings.rounding.${value}Hint`),
  })),
);

// What the chosen precision and rounding make of a measured time (same rule as the backend), in tenths of a millisecond
const EXACT_TIME = 123_456; // 12.3456 s
const UNIT: Record<EventSettings['precision'], number> = { second: 10_000, tenth: 1_000, hundredth: 100, thousandth: 10 };
const timeExample = computed(() => {
  const unit = UNIT[precisionInput.value];
  const round = { truncate: Math.floor, nearest: Math.round, up: Math.ceil }[roundingInput.value];
  const time = formatDuration((round(EXACT_TIME / unit) * unit) / 10, DECIMALS[precisionInput.value]);
  return t('settings.timeExample', { exact: '12.3456', time });
});

// The name of a type of event
const nameInput = ref('');
const measureInput = ref<NonNullable<EventSettings['measure']>>('time');
// How the event is won; for finals: the event that gives the finalists (empty: not chosen), how many, the bibs set aside
// (these two not kept by a type), and whether there is a small final
const formatInput = ref<NonNullable<EventSettings['format']>>('ranking');
const finalsSourceInput = ref('');
const finalistsInput = ref<string | number>(8);
// The filter of the finalists, and that of those who have a place of their own in their ranking: none while its column
// or value is empty
const finalsFilterInput = ref<FinalsFilter>({ column: '', match: 'endsWith', value: '' });
const rankedFilterInput = ref<FinalsFilter>({ column: '', match: 'equals', value: '' });
const finalsFilterOf = ({ column, match, value }: FinalsFilter): FinalsFilter | null => (column && value.trim() ? { column, match, value: value.trim() } : null);
const finalsExcludedInput = ref<string[]>([]);
const smallFinalInput = ref(false);
const waitForOpponentInput = ref(true);
const livePortraitsInput = ref(true);
const bracketSeedsInput = ref<BracketSeeds>('first');
const portraitStyleInput = ref<PortraitStyle>(DEFAULT_PORTRAIT_STYLE);
const announcementsInput = ref(true);
// The durations of the animations of the live page in finals as typed, the usual ones when empty
const animationSecondsInput = ref<Record<keyof AnimationSeconds, string | number>>({ ...ANIMATION_SECONDS });
// For a distance, the attempts at one same distance as typed, empty for unlimited
const attemptsPerDistanceInput = ref<string | number>('');
// For a distance, the minimum distance in centimetres as typed, empty for none
const minDistanceInput = ref<string | number>('');
// For a distance, whether a participant can change distance before validating the last one they tried
const allowDistanceChangeInput = ref(false);
// The attempts as typed, empty for unlimited (Vue gives a number input's value as a number)
const attemptsInput = ref<string | number>('');
// Local YYYY-MM-DDTHH:MM from the datetime inputs, empty for no limit
const startInput = ref('');
const endInput = ref('');
const accessInput = ref<EventSettings['access']>('auto');
const bestInput = ref<EventSettings['best']>('shortest');
const precisionInput = ref<EventSettings['precision']>('hundredth');
const roundingInput = ref<EventSettings['rounding']>('up');
const recentRunsInput = ref<string | number>(3);
const resultRowsInput = ref<string | number>(5);
const rankingRowsInput = ref<string | number>(5);
const highlightSecondsInput = ref<string | number>(15);
const highlightUntilNextInput = ref(false);
const virtualRankingInput = ref(false);
// The columns of the ranking of the live page and of the results page (the usual ones until changed)
// The usual ones for a new type of event, which loads no settings
const liveColumnsInput = ref<UdaColumn[]>(defaultRankingColumns('live'));
const resultsColumnsInput = ref<UdaColumn[]>(defaultRankingColumns('results'));
const defaultColumnsOf = (page: RankingPage) => defaultRankingColumns(page);
// Columns as saved: none when they are the usual ones
const savedColumns = (page: RankingPage) => {
  const columns = page === 'live' ? liveColumnsInput.value : resultsColumnsInput.value;
  return sameColumns(columns, defaultColumnsOf(page)) ? null : columns;
};
// The title of the pages of the event in full screen, empty: the competition and event (not kept by a type)
const displayNameInput = ref('');
const triggerInput = ref<EventSettings['trigger']>('gates');
// How the race page alerts that it lost the focus during a run
const focusFlashInput = ref(true);
const focusSoundInput = ref(true);
// The UDA export: its columns (those of the UDA format until changed), the separator and the order
const udaHeaderInput = ref(false);
const udaColumnsInput = ref<UdaColumn[]>(defaultColumns('time'));
const udaSeparatorInput = ref(',');
const udaSortInput = ref('bib');
/** Sets the UDA export settings being edited. */
function setExport(format: UdaExport): void {
  udaHeaderInput.value = format.header;
  udaColumnsInput.value = format.columns;
  udaSeparatorInput.value = format.separator;
  udaSortInput.value = format.sort;
}

/**
 * Another measure chosen: the UDA export takes the format of the last event saved that measures it (another one),
 * or the UDA format when there is none.
 */
async function onMeasureChange(): Promise<void> {
  const measure = measureInput.value;
  let format: UdaExport = defaultExport(measure);
  try {
    const last = (await loadUdaFormats()).find((other) => other.measure === measure && !(other.competition === props.competition && other.event === props.event));
    if (last) format = exportOf(last, measure);
  } catch {
    // The UDA format, then
  }
  // Unless the measure changed again meanwhile
  if (measureInput.value === measure) setExport(format);
}
// The attempts as typed, as the preview of the export counts them (null: unlimited or not a valid number)
const attemptsValue = computed(() => {
  const value = Number(String(attemptsInput.value ?? '').trim());
  return Number.isInteger(value) && value >= 1 ? value : null;
});
// The trigger key as its KeyboardEvent.code, and what it typed when it was chosen here (its name on this keyboard)
const triggerKeyInput = ref('Space');
const triggerKeyTyped = ref<string | undefined>(undefined);
const triggerKeyName = computed(() => keyLabel(triggerKeyInput.value, t, triggerKeyTyped.value));
// Waiting for the press of the new key
const choosingKey = ref(false);
// Keys pressed while choosing and not released yet: their release is taken too
const heldKeys = new Set<string>();
const KEY_EVENTS = ['keydown', 'keypress', 'keyup'] as const;

function chooseKey(): void {
  choosingKey.value = true;
  heldKeys.clear();
  for (const type of KEY_EVENTS) window.addEventListener(type, onKeyWhileChoosing, true);
  window.addEventListener('blur', onWindowBlur);
  clearTimeout(contextMenuTimer);
  window.addEventListener('contextmenu', preventContextMenu, true);
}

// The menu key opens the context menu with its own event, after its release on Windows: it is refused while choosing,
// and a moment after
let contextMenuTimer: ReturnType<typeof setTimeout> | undefined;
const CONTEXT_MENU_DELAY_MS = 500;

function preventContextMenu(event: Event): void {
  event.preventDefault();
}

function stopChoosingKey(): void {
  choosingKey.value = false;
  if (heldKeys.size === 0) stopListening();
}

function stopListening(): void {
  for (const type of KEY_EVENTS) window.removeEventListener(type, onKeyWhileChoosing, true);
  window.removeEventListener('blur', onWindowBlur);
  clearTimeout(contextMenuTimer);
  contextMenuTimer = setTimeout(() => window.removeEventListener('contextmenu', preventContextMenu, true), CONTEXT_MENU_DELAY_MS);
}

// The window gets no release of the keys held when it loses the focus (e.g. Alt+Tab): they are not waited for any more,
// so the keyboard works again once the key is chosen
function onWindowBlur(): void {
  heldKeys.clear();
  if (!choosingKey.value) stopListening();
}

// Any key can be chosen, Tab, Esc, Shift, Ctrl and Alt too, but the Windows key (see canTrigger): only the Cancel button
// stops the choice. The press and the
// release are taken before the page and the browser see them, so the key does nothing else: Enter would save the form,
// the space bar click the button, Tab move the focus, Esc close a menu, Alt open the menu of the browser, the menu key
// open the context menu
function onKeyWhileChoosing(event: KeyboardEvent): void {
  event.preventDefault();
  event.stopPropagation();
  if (event.type === 'keyup') {
    heldKeys.delete(event.code);
    if (!choosingKey.value && heldKeys.size === 0) stopListening();
    return;
  }
  if (event.type !== 'keydown') return;
  heldKeys.add(event.code);
  if (!choosingKey.value || !canTrigger(event.code)) return;
  triggerKeyInput.value = event.code;
  triggerKeyTyped.value = event.key;
  stopChoosingKey();
}
onUnmounted(() => {
  choosingKey.value = false;
  stopListening();
  clearTimeout(contextMenuTimer);
  window.removeEventListener('contextmenu', preventContextMenu, true);
});
const loaded = ref(false);
const error = ref<string | null>(null);
const saving = ref(false);

// The fields as loaded or last saved, to tell whether they were changed since
const fields = () =>
  JSON.stringify([
    nameInput.value.trim(),
    measureInput.value,
    formatInput.value,
    finalsSourceInput.value,
    String(finalistsInput.value ?? '').trim(),
    [...finalsExcludedInput.value].sort(),
    finalsFilterOf(finalsFilterInput.value),
    finalsFilterOf(rankedFilterInput.value),
    smallFinalInput.value,
    waitForOpponentInput.value,
    livePortraitsInput.value,
    bracketSeedsInput.value,
    portraitStyleInput.value,
    announcementsInput.value,
    Object.values(animationSecondsInput.value).map(String),
    String(attemptsInput.value ?? '').trim(),
    String(attemptsPerDistanceInput.value ?? '').trim(),
    String(minDistanceInput.value ?? '').trim(),
    allowDistanceChangeInput.value,
    startInput.value,
    endInput.value,
    accessInput.value,
    bestInput.value,
    precisionInput.value,
    roundingInput.value,
    String(recentRunsInput.value ?? '').trim(),
    String(resultRowsInput.value ?? '').trim(),
    String(rankingRowsInput.value ?? '').trim(),
    String(highlightSecondsInput.value ?? '').trim(),
    highlightUntilNextInput.value,
    virtualRankingInput.value,
    savedColumns('live'),
    savedColumns('results'),
    displayNameInput.value.trim(),
    triggerInput.value,
    triggerKeyInput.value,
    focusFlashInput.value,
    focusSoundInput.value,
    udaHeaderInput.value,
    udaColumnsInput.value,
    udaSeparatorInput.value,
    udaSortInput.value.trim(),
  ]);
const savedFields = ref('');
/** Whether the form has changes not saved yet. */
const dirty = computed(() => loaded.value && fields() !== savedFields.value);
defineExpose({ dirty });

// The browser refuses to send the form while a field is invalid, and says why beside it: a field of a hidden section
// is shown first, and its folded groups unfolded. Only the first invalid field of a submission counts: the browser
// checks them all, one after the other
let showingInvalid = false;
let submissionChecked = false;
async function onInvalid(event: Event): Promise<void> {
  if (showingInvalid || submissionChecked) return;
  submissionChecked = true;
  setTimeout(() => (submissionChecked = false));
  const field = event.target as HTMLInputElement;
  const section = field.closest<HTMLElement>('[data-section]')?.dataset.section as SettingsSection | undefined;
  const folded: HTMLDetailsElement[] = [];
  for (let group = field.closest('details'); group; group = group.parentElement?.closest('details') ?? null) {
    if (!group.open) folded.push(group);
  }
  if (!section || (section === props.section && folded.length === 0)) return;
  showingInvalid = true;
  for (const group of folded) group.open = true;
  if (section === props.section) {
    await nextTick();
    field.reportValidity();
    showingInvalid = false;
    return;
  }
  emit('showSection', section);
  // The tab follows the URL, so it changes a little later: the field can only show why once its section is shown
  await new Promise<void>((resolve) => {
    const done = () => {
      stop();
      clearTimeout(timer);
      resolve();
    };
    const stop = watch(() => props.section, (shown) => shown === section && done());
    const timer = setTimeout(done, 1000);
  });
  await nextTick();
  // Fires invalid again, ignored while showingInvalid is set
  if (props.section === section) field.reportValidity();
  showingInvalid = false;
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// Where the settings are saved: those of the event, or the type (a new one: the list of types)
const settingsPath = () =>
  props.forType
    ? `/api/event-types${props.typeName == null ? '' : `/${encodeURIComponent(props.typeName)}`}`
    : `/api/competitions/${encodeURIComponent(props.competition ?? '')}/${encodeURIComponent(props.event ?? '')}/settings`;

async function request(init?: RequestInit, path = settingsPath()): Promise<{ settings: EventSettings | EventTypeSettings }> {
  const response = await fetch(path, init);
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.problems?.join(' ') ?? `HTTP ${response.status}`);
  return body;
}

/** Fills the form with settings: those of the event, or of a type (without period nor access). */
function applySettings(settings: EventTypeSettings | EventSettings): void {
  // Missing from a server of an older version: a time, as without the setting
  measureInput.value = settings.measure ?? 'time';
  // Missing from a server of an older version: a ranking
  formatInput.value = settings.format ?? 'ranking';
  finalistsInput.value = settings.finalists ?? 8;
  finalsFilterInput.value = settings.finalsFilter ? { ...settings.finalsFilter } : { column: '', match: 'endsWith', value: '' };
  rankedFilterInput.value = settings.rankedFilter ? { ...settings.rankedFilter } : { column: '', match: 'equals', value: '' };
  smallFinalInput.value = settings.smallFinal ?? false;
  waitForOpponentInput.value = settings.waitForOpponent ?? true;
  livePortraitsInput.value = settings.livePortraits ?? true;
  bracketSeedsInput.value = settings.bracketSeeds ?? 'first';
  portraitStyleInput.value = portraitStyleOf(settings.portraitStyle);
  announcementsInput.value = settings.announcements ?? true;
  animationSecondsInput.value = animationSecondsOf(settings);
  attemptsInput.value = settings.attempts === null ? '' : String(settings.attempts);
  attemptsPerDistanceInput.value = settings.attemptsPerDistance == null ? '' : String(settings.attemptsPerDistance);
  minDistanceInput.value = settings.minDistance == null ? '' : String(settings.minDistance);
  allowDistanceChangeInput.value = settings.allowDistanceChange ?? false;
  // That of a type applied to an event: see applyFinalsSource
  if (props.forType || 'access' in settings) finalsSourceInput.value = settings.finalsSource ?? '';
  if ('access' in settings) {
    startInput.value = toLocalInput(settings.start);
    endInput.value = toLocalInput(settings.end);
    accessInput.value = settings.access;
    // Missing from a server of an older version: none
    displayNameInput.value = settings.displayName ?? '';
    finalsExcludedInput.value = settings.finalsExcluded ?? [];
  }
  bestInput.value = settings.best;
  precisionInput.value = settings.precision;
  roundingInput.value = settings.rounding;
  recentRunsInput.value = settings.recentRuns;
  resultRowsInput.value = settings.resultRows ?? 5;
  rankingRowsInput.value = settings.rankingRows ?? 5;
  highlightSecondsInput.value = settings.highlightSeconds ?? 15;
  highlightUntilNextInput.value = settings.highlightUntilNext ?? false;
  virtualRankingInput.value = settings.virtualRanking ?? false;
  // Missing from a server of an older version: the usual ones
  liveColumnsInput.value = settings.liveColumns ?? defaultColumnsOf('live');
  resultsColumnsInput.value = settings.resultsColumns ?? defaultColumnsOf('results');
  // Missing from a server of an older version: the gates, as without the setting
  triggerInput.value = settings.trigger ?? 'gates';
  triggerKeyInput.value = settings.triggerKey ?? 'Space';
  triggerKeyTyped.value = undefined;
  // Missing from a server of an older version: both, as without the setting
  focusFlashInput.value = settings.focusFlash ?? true;
  focusSoundInput.value = settings.focusSound ?? true;
  // Missing from a server of an older version: the UDA format
  udaHeaderInput.value = settings.udaHeader ?? false;
  udaColumnsInput.value = settings.udaColumns ?? defaultColumns(measureInput.value);
  udaSeparatorInput.value = settings.udaSeparator ?? ',';
  udaSortInput.value = settings.udaSort ?? 'bib';
}

// What the menu at the top of the basic section offers: the types of event for an event, the events of
// every competition for a type
const types = ref<EventType[]>([]);
const events = ref<{ competition: string; event: string }[]>([]);
// The settings last taken from the menu, said until the form is saved
const applied = ref<string | null>(null);
// The rules of the type or event they were taken from, when it has some: copied once the form is saved
const takenRules = ref<{ from: string; body: object } | null>(null);

/** The event that gives the finalists, from a type: when the competition has it, else the one chosen stays, and it is said. */
async function applyFinalsSource({ format, finalsSource }: EventTypeSettings): Promise<void> {
  if (format !== 'finals' || !finalsSource || finalsSource === finalsSourceInput.value) return;
  const response = await fetch('/api/competitions');
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const { competitions }: CompetitionsResponse = await response.json();
  const known = competitions.find(({ name }) => name === props.competition)?.events.includes(finalsSource);
  if (known && finalsSource !== props.event) finalsSourceInput.value = finalsSource;
  else applied.value += ` ${t('eventTypes.sourceMissing', { source: finalsSource })}`;
}

/** Whether an event or an event type has rules (not on a server of an older version). */
async function hasRules(url: string): Promise<boolean> {
  const response = await fetch(url);
  return response.ok && !!(await response.json()).rules;
}

/** Remembers the rules to copy from the source just applied, and says it. */
async function takeRules(url: string, from: string, body: object): Promise<void> {
  takenRules.value = (await hasRules(url)) ? { from, body } : null;
  if (takenRules.value) applied.value += ` ${t('eventTypes.withRules')}`;
}

/** Copies the rules taken with the settings, once these are saved. Those it has are only replaced once confirmed. */
async function copyTakenRules(): Promise<void> {
  if (!takenRules.value) return;
  const { from, body } = takenRules.value;
  const own = props.forType ? typeRulesUrl(nameInput.value.trim()) : eventRulesUrl(props.competition!, props.event!);
  if (!(await hasRules(own)) || confirm(t('eventTypes.replaceRules', { from }))) {
    const response = await fetch(`${own}/copy`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!response.ok) throw new Error((await response.json().catch(() => null))?.problems?.join(' ') ?? `HTTP ${response.status}`);
  }
  takenRules.value = null;
}

async function loadSources(): Promise<void> {
  try {
    if (props.forType) {
      const response = await fetch('/api/competitions');
      if (!response.ok) return;
      const { competitions }: CompetitionsResponse = await response.json();
      events.value = competitions.flatMap((competition) => competition.events.map((event) => ({ competition: competition.name, event })));
    } else {
      types.value = (await loadEventTypes()).types;
    }
  } catch {
    // Nothing to take settings from, then
  }
}

/** Takes the settings of the type or event chosen in the menu, which goes back to its prompt. */
async function applySource(event: Event): Promise<void> {
  const select = event.target as HTMLSelectElement;
  const chosen = select.value;
  select.value = '';
  if (!chosen) return;
  try {
    if (props.forType) {
      const source = events.value[Number(chosen)];
      const { settings } = await request(undefined, `/api/competitions/${encodeURIComponent(source.competition)}/${encodeURIComponent(source.event)}/settings`);
      const { start: _start, end: _end, access: _access, finalsExcluded: _excluded, ...kept } = settings as EventSettings;
      applySettings(kept);
      applied.value = t('eventTypes.copied', { competition: source.competition, event: source.event });
      await takeRules(eventRulesUrl(source.competition, source.event), `${source.competition} · ${source.event}`, source);
    } else {
      const type = types.value.find((other) => other.name === chosen);
      if (!type) return;
      applySettings(type.settings);
      applied.value = t('eventTypes.applied', { type: type.name });
      await applyFinalsSource(type.settings);
      await takeRules(typeRulesUrl(type.name), type.name, { type: type.name });
    }
    error.value = null;
  } catch (e) {
    error.value = t('settings.loadError', { error: errorText(e) });
  }
}

onMounted(async () => {
  loadSources();
  try {
    if (!props.forType) {
      applySettings((await request()).settings as EventSettings);
    } else if (props.typeName != null) {
      const type = (await loadEventTypes()).types.find((other) => other.name === props.typeName);
      if (!type) throw new Error(t('eventTypes.unknown', { type: props.typeName }));
      nameInput.value = type.name;
      applySettings(type.settings);
    }
    savedFields.value = fields();
    loaded.value = true;
  } catch (e) {
    error.value = t('settings.loadError', { error: errorText(e) });
  }
});

async function save(): Promise<void> {
  const text = String(attemptsInput.value ?? '').trim();
  const attempts = text === '' ? null : Number(text);
  if (attempts !== null && !(Number.isInteger(attempts) && attempts >= 1)) {
    error.value = t('settings.attemptsInvalid');
    return;
  }
  const perDistanceText = String(attemptsPerDistanceInput.value ?? '').trim();
  const attemptsPerDistance = perDistanceText === '' ? null : Number(perDistanceText);
  if (attemptsPerDistance !== null && !(Number.isInteger(attemptsPerDistance) && attemptsPerDistance >= 1)) {
    error.value = t('settings.attemptsPerDistanceInvalid');
    return;
  }
  const minDistanceText = String(minDistanceInput.value ?? '').trim();
  const minDistance = minDistanceText === '' ? null : Number(minDistanceText);
  if (minDistance !== null && !(Number.isInteger(minDistance) && minDistance >= 1 && minDistance < 100_000)) {
    error.value = t('settings.minDistanceInvalid');
    return;
  }
  const recentRuns = Number(String(recentRunsInput.value ?? '').trim() || 3);
  if (!(Number.isInteger(recentRuns) && recentRuns >= 0)) {
    error.value = t('settings.recentRunsInvalid');
    return;
  }
  const resultRows = Number(String(resultRowsInput.value ?? '').trim() || 5);
  if (!(Number.isInteger(resultRows) && resultRows >= 1)) {
    error.value = t('settings.resultRowsInvalid');
    return;
  }
  const rankingRows = Number(String(rankingRowsInput.value ?? '').trim() || 5);
  if (!(Number.isInteger(rankingRows) && rankingRows >= 1)) {
    error.value = t('settings.rankingRowsInvalid');
    return;
  }
  const highlightSeconds = Number(String(highlightSecondsInput.value ?? '').trim() || 15);
  if (!(Number.isInteger(highlightSeconds) && highlightSeconds >= 0)) {
    error.value = t('settings.highlightSecondsInvalid');
    return;
  }
  const secondsOf = (kind: keyof AnimationSeconds) => Number(String(animationSecondsInput.value[kind] ?? '').trim() || ANIMATION_SECONDS[kind]);
  const animation: AnimationSeconds = { duel: secondsOf('duel'), winner: secondsOf('winner'), podium: secondsOf('podium') };
  if (!Object.values(animation).every((seconds) => seconds >= MIN_ANIMATION_SECONDS && seconds <= MAX_ANIMATION_SECONDS)) {
    // Not shown: nothing to correct, the usual ones
    if (formatInput.value === 'finals' && announcementsInput.value) {
      error.value = t('finals.settings.seconds.invalid', { min: MIN_ANIMATION_SECONDS, max: MAX_ANIMATION_SECONDS });
      return;
    }
    Object.assign(animation, ANIMATION_SECONDS);
  }
  if (props.forType && !nameInput.value.trim()) {
    error.value = t('eventTypes.nameMissing');
    return;
  }
  if (startInput.value && endInput.value && startInput.value >= endInput.value) {
    error.value = t('settings.startAfterEnd');
    return;
  }
  saving.value = true;
  try {
    await request({
      method: props.forType && props.typeName == null ? 'POST' : 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: props.forType ? nameInput.value.trim() : undefined,
        settings: {
          measure: measureInput.value,
          format: formatInput.value,
          finalists: Number(String(finalistsInput.value ?? '').trim() || 8),
          finalsFilter: finalsFilterOf(finalsFilterInput.value),
          rankedFilter: finalsFilterOf(rankedFilterInput.value),
          smallFinal: smallFinalInput.value,
          waitForOpponent: waitForOpponentInput.value,
          livePortraits: livePortraitsInput.value,
          bracketSeeds: bracketSeedsInput.value,
          portraitStyle: portraitStyleInput.value,
          announcements: announcementsInput.value,
          duelSeconds: animation.duel,
          winnerSeconds: animation.winner,
          podiumSeconds: animation.podium,
          finalsSource: finalsSourceInput.value.trim() || null,
          ...(props.forType ? {} : { finalsExcluded: finalsExcludedInput.value }),
          attempts,
          attemptsPerDistance,
          minDistance,
          allowDistanceChange: allowDistanceChangeInput.value,
          start: fromLocalInput(startInput.value),
          end: fromLocalInput(endInput.value),
          access: accessInput.value,
          best: bestInput.value,
          precision: precisionInput.value,
          rounding: roundingInput.value,
          recentRuns,
          resultRows,
          rankingRows,
          highlightSeconds,
          highlightUntilNext: highlightUntilNextInput.value,
          virtualRanking: virtualRankingInput.value,
          liveColumns: savedColumns('live'),
          resultsColumns: savedColumns('results'),
          ...(props.forType ? {} : { displayName: displayNameInput.value.trim() }),
          trigger: triggerInput.value,
          triggerKey: triggerKeyInput.value,
          focusFlash: focusFlashInput.value,
          focusSound: focusSoundInput.value,
          udaHeader: udaHeaderInput.value,
          // The UDA format is saved as no columns: it follows the measure
          udaColumns: isDefault(udaColumnsInput.value, measureInput.value) ? null : udaColumnsInput.value,
          udaSeparator: udaSeparatorInput.value,
          udaSort: udaSortInput.value.trim() || 'bib',
        },
      }),
    });
    savedFields.value = fields();
    await copyTakenRules();
    applied.value = null;
    emit('done');
  } catch (e) {
    error.value = t('settings.saveError', { error: errorText(e) });
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <form class="settings" @submit.prevent="save" @invalid.capture="onInvalid">
    <template v-if="loaded">
      <div v-show="section === 'basic'" data-section="basic">
        <label v-if="forType" class="field">
          {{ $t('eventTypes.name') }}
          <input v-model="nameInput" type="text" maxlength="64" required class="name" data-testid="type-name" />
        </label>
        <label v-if="forType ? events.length > 0 : types.length > 0" class="field source">
          {{ forType ? $t('eventTypes.copyFrom') : $t('eventTypes.apply') }}
          <select data-testid="settings-source" @change="applySource">
            <option value="">{{ forType ? $t('eventTypes.copyPrompt') : $t('eventTypes.applyPrompt') }}</option>
            <template v-if="forType">
              <option v-for="(source, index) in events" :key="index" :value="index">{{ source.competition }} · {{ source.event }}</option>
            </template>
            <template v-else>
              <option v-for="type in types" :key="type.name" :value="type.name">{{ type.name }}</option>
            </template>
          </select>
        </label>
        <p v-if="applied" class="alert hint small" role="status" data-testid="settings-applied">{{ applied }}</p>
        <fieldset class="choice">
          <legend>{{ $t('finals.settings.legend') }}</legend>
          <div class="segmented" role="radiogroup">
            <label v-for="option in FORMAT_OPTIONS" :key="option.value" :class="{ checked: formatInput === option.value }" :title="option.hint">
              <input v-model="formatInput" type="radio" name="format" :value="option.value" />
              {{ option.label }}
            </label>
          </div>
          <p class="muted small">{{ FORMAT_OPTIONS.find((option) => option.value === formatInput)?.hint }}</p>
        </fieldset>
        <FinalsSettings
          v-if="formatInput === 'finals'"
          v-model:source="finalsSourceInput"
          v-model:finalists="finalistsInput"
          v-model:excluded="finalsExcludedInput"
          v-model:filter="finalsFilterInput"
          v-model:ranked-filter="rankedFilterInput"
          v-model:small-final="smallFinalInput"
          v-model:wait-for-opponent="waitForOpponentInput"
          v-model:live-portraits="livePortraitsInput"
          v-model:bracket-seeds="bracketSeedsInput"
          v-model:portrait-style="portraitStyleInput"
          v-model:announcements="announcementsInput"
          v-model:seconds="animationSecondsInput"
          :measure="measureInput"
          :competition="forType ? null : (competition ?? null)"
          :event="event ?? null"
        />
        <fieldset class="choice">
          <legend>{{ $t('settings.measure.legend') }}</legend>
          <div class="segmented" role="radiogroup">
            <label v-for="option in MEASURE_OPTIONS" :key="option.value" :class="{ checked: measureInput === option.value }" :title="option.hint">
              <input v-model="measureInput" type="radio" name="measure" :value="option.value" @change="onMeasureChange" />
              {{ option.label }}
            </label>
          </div>
          <p class="muted small" data-testid="measure-hint">{{ MEASURE_OPTIONS.find((option) => option.value === measureInput)?.hint }}</p>
        </fieldset>
        <template v-if="measureInput === 'distance'">
          <label class="field">
            {{ $t('settings.minDistance') }}
            <span class="with-unit">
              <input v-model="minDistanceInput" type="number" min="1" max="99999" step="1" :placeholder="$t('settings.noMinimum')" class="attempts" data-testid="min-distance" />
              cm
            </span>
          </label>
          <p class="muted small">{{ $t('settings.minDistanceHint') }}</p>
        </template>
        <label class="field">
          {{ formatInput === 'finals' ? $t('finals.settings.attempts') : $t('settings.attempts') }}
          <input v-model="attemptsInput" type="number" min="1" step="1" :placeholder="formatInput === 'finals' ? '1' : $t('settings.unlimited')" class="attempts" />
        </label>
        <p class="muted small">{{ formatInput === 'finals' ? $t('finals.settings.attemptsHint') : $t('settings.attemptsHint') }}</p>
        <template v-if="measureInput === 'distance'">
          <label class="field">
            {{ $t('settings.attemptsPerDistance') }}
            <input v-model="attemptsPerDistanceInput" type="number" min="1" step="1" :placeholder="$t('settings.unlimited')" class="attempts" data-testid="attempts-per-distance" />
          </label>
          <p class="muted small">{{ $t('settings.attemptsPerDistanceHint') }}</p>
        </template>
        <fieldset v-if="measureInput === 'time'" class="choice">
          <legend>{{ $t('settings.best.legend') }}</legend>
          <div class="segmented" role="radiogroup">
            <label v-for="option in BEST_OPTIONS" :key="option.value" :class="{ checked: bestInput === option.value }" :title="option.hint">
              <input v-model="bestInput" type="radio" name="best" :value="option.value" />
              {{ option.label }}
            </label>
          </div>
          <p class="muted small">{{ BEST_OPTIONS.find((option) => option.value === bestInput)?.hint }}</p>
        </fieldset>
        <fieldset v-if="measureInput === 'time'" class="choice">
          <legend>{{ $t('settings.trigger.legend') }}</legend>
          <div class="segmented" role="radiogroup">
            <label v-for="option in TRIGGER_OPTIONS" :key="option.value" :class="{ checked: triggerInput === option.value }" :title="option.hint">
              <input v-model="triggerInput" type="radio" name="trigger" :value="option.value" />
              {{ option.label }}
            </label>
          </div>
          <p class="muted small" data-testid="trigger-hint">{{ TRIGGER_OPTIONS.find((option) => option.value === triggerInput)?.hint }}</p>
        </fieldset>
        <div v-if="measureInput === 'time' && triggerInput === 'keyboard'" class="trigger-key">
          <span class="key-label">{{ $t('settings.triggerKey.label') }}</span>
          <div class="key-row">
            <kbd data-testid="trigger-key">{{ triggerKeyName }}</kbd>
            <button v-if="!choosingKey" type="button" class="secondary" @click="chooseKey">{{ $t('settings.triggerKey.change') }}</button>
            <template v-else>
              <span class="choosing" role="status">{{ $t('settings.triggerKey.press') }}</span>
              <button type="button" class="secondary" @click="stopChoosingKey">{{ $t('common.cancel') }}</button>
            </template>
          </div>
          <p class="muted small">{{ $t('settings.triggerKey.hint') }}</p>
        </div>
      </div>

      <div v-show="section === 'advanced'" data-section="advanced">
        <!-- In groups folded at first: how the results are measured, what each page shows, the alerts of the race page -->
        <details class="group" data-testid="group-measure">
          <summary>
            <h4>{{ $t('settings.paragraphs.measure') }}</h4>
          </summary>
          <fieldset v-if="measureInput === 'time'" class="choice">
            <legend>{{ $t('settings.precision.legend') }}</legend>
            <div class="segmented" role="radiogroup">
              <label v-for="option in PRECISION_OPTIONS" :key="option.value" :class="{ checked: precisionInput === option.value }">
                <input v-model="precisionInput" type="radio" name="precision" :value="option.value" />
                {{ option.label }}
              </label>
            </div>
          </fieldset>
          <fieldset v-if="measureInput === 'time'" class="choice">
            <legend>{{ $t('settings.rounding.legend') }}</legend>
            <div class="segmented" role="radiogroup">
              <label v-for="option in ROUNDING_OPTIONS" :key="option.value" :class="{ checked: roundingInput === option.value }" :title="option.hint">
                <input v-model="roundingInput" type="radio" name="rounding" :value="option.value" />
                {{ option.label }}
              </label>
            </div>
            <p class="muted small">
              {{ ROUNDING_OPTIONS.find((option) => option.value === roundingInput)?.hint }}. {{ timeExample }}
            </p>
          </fieldset>
          <template v-if="measureInput === 'distance'">
            <label class="check">
              <input v-model="allowDistanceChangeInput" type="checkbox" data-testid="allow-distance-change" />
              {{ $t('settings.allowDistanceChange') }}
            </label>
            <p class="muted small">{{ $t('settings.allowDistanceChangeHint') }}</p>
          </template>
        </details>
        <details v-if="!forType" class="group" data-testid="group-display">
          <summary>
            <h4>{{ $t('settings.paragraphs.display') }} · {{ $t('settings.paragraphs.allPages') }}</h4>
          </summary>
          <template v-if="!forType">
            <label class="field">
              {{ $t('settings.displayName') }}
              <input
                v-model="displayNameInput"
                type="text"
                maxlength="100"
                class="name"
                :placeholder="`${competition} · ${event}`"
                data-testid="display-name-input"
              />
            </label>
            <p class="muted small">{{ $t('settings.displayNameHint') }}</p>
          </template>
        </details>
        <details class="group" data-testid="group-race-page">
          <summary>
            <h4>{{ $t('settings.paragraphs.display') }} · {{ $t('settings.paragraphs.racePage') }}</h4>
          </summary>
          <label class="field">
            {{ $t('settings.resultRows') }}
            <input v-model="resultRowsInput" type="number" min="1" step="1" placeholder="5" class="attempts" data-testid="result-rows-input" />
          </label>
          <p class="muted small">{{ $t('settings.resultRowsHint') }}</p>
          <label class="field">
            {{ $t('settings.recentRuns') }}
            <input v-model="recentRunsInput" type="number" min="0" step="1" placeholder="3" class="attempts" data-testid="recent-runs-input" />
          </label>
          <p class="muted small">{{ $t('settings.recentRunsHint') }}</p>
        </details>
        <details class="group" data-testid="group-live-page">
          <summary>
            <h4>{{ $t('settings.paragraphs.display') }} · {{ $t('settings.paragraphs.livePage') }}</h4>
          </summary>
          <label class="field">
            {{ $t('settings.rankingRows') }}
            <input v-model="rankingRowsInput" type="number" min="1" step="1" placeholder="5" class="attempts" data-testid="ranking-rows-input" />
          </label>
          <p class="muted small">{{ $t('settings.rankingRowsHint') }}</p>
          <label class="field">
            {{ $t('settings.highlightSeconds') }}
            <span class="with-unit">
              <input
                v-model="highlightSecondsInput"
                type="number"
                min="0"
                step="1"
                placeholder="15"
                class="attempts"
                :disabled="highlightUntilNextInput"
                data-testid="highlight-seconds-input"
              />
              s
            </span>
          </label>
          <label class="check option">
            <input v-model="highlightUntilNextInput" type="checkbox" data-testid="highlight-until-next" />
            {{ $t('settings.highlightUntilNext') }}
          </label>
          <p class="muted small">{{ $t('settings.highlightSecondsHint') }}</p>
          <label class="check option">
            <input v-model="virtualRankingInput" type="checkbox" data-testid="virtual-ranking" />
            {{ $t('settings.virtualRanking') }}
          </label>
          <p class="muted small">{{ $t('settings.virtualRankingHint') }}</p>
          <h6 class="columns-title">{{ $t('settings.rankingColumns.label') }}</h6>
          <p class="muted small">{{ $t('settings.rankingColumns.liveHint') }}</p>
          <RankingColumnsEditor v-model="liveColumnsInput" page="live" :measure="measureInput" :defaults="defaultColumnsOf('live')" />
        </details>
        <details class="group" data-testid="group-results-page">
          <summary>
            <h4>{{ $t('settings.paragraphs.display') }} · {{ $t('settings.paragraphs.resultsPage') }}</h4>
          </summary>
          <h6 class="columns-title">{{ $t('settings.rankingColumns.label') }}</h6>
          <p class="muted small">{{ $t('settings.rankingColumns.resultsHint') }}</p>
          <RankingColumnsEditor v-model="resultsColumnsInput" page="results" :measure="measureInput" :defaults="defaultColumnsOf('results')" />
        </details>
        <details class="group" data-testid="group-focus-alert">
          <summary>
            <h4>{{ $t('settings.paragraphs.focusAlert') }}</h4>
          </summary>
          <fieldset class="choice">
            <legend class="visually-hidden">{{ $t('settings.paragraphs.focusAlert') }}</legend>
            <label class="check">
              <input v-model="focusFlashInput" type="checkbox" data-testid="focus-flash" />
              {{ $t('settings.focusAlert.flash') }}
            </label>
            <label class="check">
              <input v-model="focusSoundInput" type="checkbox" data-testid="focus-sound" />
              {{ $t('settings.focusAlert.sound') }}
            </label>
            <p class="muted small">{{ $t('settings.focusAlert.hint') }}</p>
          </fieldset>
        </details>
      </div>

      <div v-if="!forType" v-show="section === 'lock'" data-section="lock">
        <div class="period">
          <label class="field">
            {{ $t('settings.start') }}
            <input v-model="startInput" type="datetime-local" :max="endInput || undefined" />
          </label>
          <label class="field">
            {{ $t('settings.end') }}
            <input v-model="endInput" type="datetime-local" :min="startInput || undefined" />
          </label>
        </div>
        <p class="muted small">{{ $t('settings.periodHint') }}</p>
        <fieldset class="choice">
          <legend>{{ $t('settings.accessLegend') }}</legend>
          <div class="segmented" role="radiogroup">
            <label v-for="option in ACCESS_OPTIONS" :key="option.value" :class="[option.value, { checked: accessInput === option.value }]" :title="option.hint">
              <input v-model="accessInput" type="radio" name="access" :value="option.value" />
              {{ option.label }}
            </label>
          </div>
          <p class="muted small">{{ ACCESS_OPTIONS.find((option) => option.value === accessInput)?.hint }}</p>
        </fieldset>
      </div>

      <div v-show="section === 'export'" data-section="export">
        <UdaExportSettings
          v-model:header="udaHeaderInput"
          v-model:columns="udaColumnsInput"
          v-model:separator="udaSeparatorInput"
          v-model:sort="udaSortInput"
          :competition="competition ?? null"
          :event="event ?? null"
          :measure="measureInput"
          :attempts="attemptsValue"
          :best="bestInput"
          :precision="precisionInput"
          :rounding="roundingInput"
        />
      </div>
    </template>
    <p v-else-if="!error" class="muted small">{{ $t('common.loading') }}</p>
    <p v-if="error" class="alert error">{{ error }}</p>
    <div class="actions">
      <button type="submit" :disabled="saving || !loaded">{{ $t('common.save') }}</button>
      <button type="button" class="secondary" @click="emit('done')">{{ $t('common.cancel') }}</button>
    </div>
  </form>
</template>

<style scoped>
/* The groups of a tab, folded at first, separated by a line but the first */
.group {
  padding: 12px 0;
  border-top: 1px solid var(--border);
}
.group:first-child {
  padding-top: 0;
  border-top: none;
}
.group:last-of-type {
  margin-bottom: 12px;
}
.group summary {
  cursor: pointer;
}
.group summary h4 {
  display: inline;
  margin: 0;
}
.group[open] summary {
  margin-bottom: 4px;
}
/* The title of the columns of a ranking */
.columns-title {
  margin: 16px 0 0;
  font-size: 0.85em;
  font-weight: 600;
  color: var(--text-muted);
}
.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.choice {
  margin: 12px 0 0;
  padding: 0;
  border: none;
}
.choice legend {
  font-size: 0.85em;
  color: var(--text-muted);
  margin-bottom: 4px;
}
.segmented {
  display: inline-flex;
  border: 1px solid var(--border);
  border-radius: 6px;
  overflow: hidden;
}
.segmented label {
  padding: 5px 14px;
  cursor: pointer;
  color: var(--text);
  border-left: 1px solid var(--border);
}
.segmented label:first-child {
  border-left: none;
}
.segmented input {
  position: absolute;
  opacity: 0;
  pointer-events: none;
}
.segmented label:has(input:focus-visible) {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.check {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 16px;
  font-weight: 600;
}
/* Several choices of one paragraph, one under the other, and an option of the field above */
.choice .check,
.check.option {
  margin-top: 6px;
  font-weight: normal;
}
.segmented label.checked {
  background: var(--accent-bg);
  color: var(--accent);
  font-weight: 600;
}
.segmented label.open.checked {
  background: var(--ok-bg);
  color: var(--ok);
}
.segmented label.locked.checked {
  background: var(--error-bg);
  color: var(--error);
}
.trigger-key {
  margin-top: 12px;
}
.key-label {
  font-size: 0.85em;
  color: var(--text-muted);
}
.key-row {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 4px;
}
.key-row kbd {
  font-family: inherit;
  font-weight: 600;
  min-width: 3em;
  text-align: center;
  padding: 3px 12px;
  border: 1px solid var(--border);
  border-bottom-width: 3px;
  border-radius: 6px;
  background: var(--surface);
  color: var(--text-h);
}
.choosing {
  color: var(--accent);
  font-weight: 600;
}
.period {
  display: flex;
  gap: 16px;
  flex-wrap: wrap;
  margin-top: 12px;
}
.settings input[type='datetime-local'] {
  font: inherit;
  padding: 4px 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg);
  color: var(--text-h);
}
.settings .name {
  font: inherit;
  width: 100%;
  max-width: 24em;
  padding: 5px 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg);
  color: var(--text-h);
}
.source {
  margin-bottom: 4px;
}
.settings .attempts:disabled {
  opacity: 0.5;
}
.settings .attempts {
  font: inherit;
  width: 8em;
  padding: 5px 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg);
  color: var(--text-h);
}
.with-unit {
  display: flex;
  align-items: center;
  gap: 6px;
}
.settings .actions {
  display: flex;
  gap: 8px;
}
.small {
  font-size: 0.85em;
  margin-top: 6px;
}
</style>
