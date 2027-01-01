<script lang="ts">
/** The sections of the settings, each on its tab of the settings page. */
export type SettingsSection = 'basic' | 'advanced' | 'export';
</script>

<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  ACCESS_VALUES,
  BEST_VALUES,
  DEFAULT_SETTINGS,
  FORMAT_VALUES,
  MEASURE_VALUES,
  PRECISION_VALUES,
  ROUNDING_VALUES,
  TRIGGER_VALUES,
} from '@shared/eventSettings';
import { ApiError, errorText, eventPath, eventTypePath, getJson, postJson, putJson } from '../../api';
import { changedParts, useAutoSave, type Parts, type TabState } from '../../composables/useAutoSave';
import { provideUnsavedParts } from '../../composables/useUnsavedParts';
import { eventRulesUrl, typeRulesUrl } from '../../composables/useRules';
import { formProblems, settingParts, takeSettings, toSettings, toSettingsForm, typeSettingsOf, withSaved, type SettingName, type SettingsForm } from '../../event/settingsForm';
import { loadEventTypes } from '../../eventTypes';
import { DECIMALS, formatDuration } from '../../format';
import { defaultRankingColumns } from '../../race/rankingColumns';
import type { CompetitionsResponse, EventSettings, EventType, EventTypeSettings, RulesResponse, ServerMessage, UdaFormat } from '../../types';
import { defaultExport, exportOf, loadUdaFormats } from '../../udaColumns';
import HelpMark from '../HelpMark.vue';
import ChoiceField from './ChoiceField.vue';
import FinalsSettings from './FinalsSettings.vue';
import RankingColumnsEditor from './RankingColumnsEditor.vue';
import TriggerKeyField from './TriggerKeyField.vue';
import UdaExportSettings from './UdaExportSettings.vue';

/**
 * Edits an event's config.yaml, in sections shown one at a time (the tabs of the settings page). Each
 * change is saved when its field is left, or a moment later; a setting that is wrong, or refused, stays highlighted and as it
 * was in the file, and the others are saved:
 * - basic: its format (a ranking, or finals and who takes part in them), what a run measures (a time or a distance), for a distance the minimum distance, attempts (and for a
 *   distance, per distance), best time and what triggers the runs (gates, or a key
 *   for an event timed by hand), the last two for a time only; and its lock: period and access;
 * - advanced: in groups folded at first: precision and rounding of the times (a distance is in centimetres); what
 *   the pages show, a group for each: all of them (the display name), the race page, the live page (the rows of its
 *   ranking, the participant who just ran or is running, its columns) and the results page (the columns of its
 *   ranking); and how the race page alerts that it lost the focus during a run;
 * - export: the columns of the UDA export, its separator and the order of its lines, with a preview.
 * Loads the settings itself; the race pages get the saved ones through the SETTINGS_UPDATE message. Follows them when they
 * change elsewhere (onMessage, given by the page), but those with a change not saved.
 *
 * The settings of a type of event (with `forType`, of the type `typeName`, a new one when null) are edited the same
 * way, with a name, but no lock: the period and access belong to each competition. An event can take the settings
 * of a type, and a type those of an event, from a menu at the top of the basic section: once confirmed, they
 * replace those of the form (but the period and access).
 * A new type is added once it has a name; `named` tells the name of the type, new or changed.
 */
const props = defineProps<{ competition?: string; event?: string; forType?: boolean; typeName?: string | null; section: SettingsSection }>();
const emit = defineEmits<{ named: [name: string] }>();

const { t } = useI18n();

/** The values of a setting, with their texts: `keys`.<value>, and `keys`.<value>Hint. */
const optionsOf = <Value extends string>(keys: string, values: readonly Value[], withHint = true) =>
  computed(() => values.map((value) => ({ value, label: t(`${keys}.${value}`), ...(withHint ? { hint: t(`${keys}.${value}Hint`) } : {}) })));
const MEASURE_OPTIONS = optionsOf('settings.measure', MEASURE_VALUES);
const FORMAT_OPTIONS = optionsOf('finals.settings', FORMAT_VALUES);
const TRIGGER_OPTIONS = optionsOf('settings.trigger', TRIGGER_VALUES);
const ACCESS_OPTIONS = optionsOf('settings.access', ACCESS_VALUES);
const BEST_OPTIONS = optionsOf('settings.best', BEST_VALUES);
const PRECISION_OPTIONS = optionsOf('settings.precision', PRECISION_VALUES, false);
const ROUNDING_OPTIONS = optionsOf('settings.rounding', ROUNDING_VALUES);

// What the chosen precision and rounding make of a measured time (same rule as the backend), in tenths of a millisecond
const EXACT_TIME = 123_456; // 12.3456 s
const UNIT: Record<EventSettings['precision'], number> = { second: 10_000, tenth: 1_000, hundredth: 100, thousandth: 10 };
const timeExample = computed(() => {
  const unit = UNIT[form.value.precision];
  const round = { truncate: Math.floor, nearest: Math.round, up: Math.ceil }[form.value.rounding];
  const time = formatDuration((round(EXACT_TIME / unit) * unit) / 10, DECIMALS[form.value.precision]);
  return t('settings.timeExample', { exact: '12.3456', time });
});

// The name of a type of event: as typed, and as saved (null: not added yet)
const nameInput = ref('');
const savedName = ref<string | null>(null);
// The usual settings for a new type of event, which loads none
const form = ref<SettingsForm>(toSettingsForm(DEFAULT_SETTINGS));

/**
 * Another measure chosen: the UDA export takes the format of the last event saved that measures it (another one),
 * or the UDA format when there is none.
 */
function onMeasureChange(): void {
  const { measure } = form.value;
  const last = formats.find((other) => other.measure === measure && !(other.competition === props.competition && other.event === props.event));
  // At once: saved with the measure
  Object.assign(form.value, last ? exportOf(last, measure) : defaultExport(measure));
}
// Those of the other events; none when they cannot be read: the UDA format, then
let formats: UdaFormat[] = [];

const loaded = ref(false);
const error = ref<string | null>(null);
// Why some changes are not saved
const problems = ref<string[]>([]);
// Why the rules taken with settings could not be copied
const rulesError = ref<string | null>(null);
const formElement = ref<HTMLFormElement | null>(null);

// The settings as they are saved, in the form of their fields
const savedForm = shallowRef<SettingsForm>(form.value);
const partsOf = (settings: SettingsForm, name: string): Parts => ({ name: name.trim(), ...settingParts(settings) });
const { stateOf, flush, fieldLeft, dirty, unsaved, wrong, setWrong, markSaved } = useAutoSave(() => partsOf(form.value, nameInput.value), save);
// Of columns, the cells wrong are red themselves
const isTable = (name: string) => name.endsWith('Columns');
const part = provideUnsavedParts(
  (name) => unsaved.value.has(name),
  (name) => wrong.value.has(name) && !isTable(name),
);

// Back to what is saved: nothing wrong any more
watch(dirty, (changed) => changed || (problems.value = []));

/** What the browser finds wrong in the fields, by part, with the label of the field: it may be on another tab, or in a folded group. */
function invalidFields(): Map<string, string> {
  const found = new Map<string, string>();
  for (const field of formElement.value?.elements ?? []) {
    if (!(field instanceof HTMLInputElement || field instanceof HTMLSelectElement) || field.validity.valid) continue;
    const name = field.closest<HTMLElement>('[data-part]')?.dataset.part;
    if (!name || found.has(name)) continue;
    const label = [...(field.labels?.[0]?.childNodes ?? [])].map((node) => node.textContent?.trim()).find(Boolean) ?? field.getAttribute('aria-label');
    found.set(name, [label, field.validationMessage].filter(Boolean).join(' – '));
  }
  return found;
}

/** The settings changed on another page or computer: taken, but those being changed here. */
async function onMessage(message: ServerMessage): Promise<void> {
  if (props.forType || (message.type !== 'SETTINGS_UPDATE' && message.type !== 'SYNC_UPDATE')) return;
  if (message.competition !== props.competition || message.event !== props.event || !loaded.value) return;
  const settings = message.type === 'SETTINGS_UPDATE' ? message.settings : await readSettings(props.competition!, props.event!).catch(() => null);
  if (!settings) return;
  const next = toSettingsForm(settings);
  // Not those that are the same, but for what is being typed and says nothing yet (e.g. half a filter)
  const changed = [...changedParts(settingParts(next), settingParts(form.value))].filter((name) => !unsaved.value.has(name));
  savedForm.value = next;
  if (changed.length > 0) form.value = withSaved(form.value, next, changed as SettingName[]);
  markSaved(partsOf(next, ''));
}

// The settings of each section; the others are in the basic one
const SECTION_PARTS: Partial<Record<SettingsSection, readonly SettingName[]>> = {
  advanced: [
    'precision',
    'rounding',
    'allowDistanceChange',
    'displayName',
    'resultRows',
    'recentRuns',
    'rankingRows',
    'highlightSeconds',
    'highlightUntilNext',
    'virtualRanking',
    'liveColumns',
    'resultsColumns',
    'focusFlash',
    'focusSound',
  ],
  export: ['udaHeader', 'udaColumns', 'udaSeparator', 'udaSort'],
};
const sectionOf = (name: string) => (Object.keys(SECTION_PARTS) as SettingsSection[]).find((section) => (SECTION_PARTS[section] as readonly string[]).includes(name)) ?? 'basic';
/** The state of a section, for its tab: none until the settings are loaded, or a new type has something to save. */
function sectionState(section: SettingsSection): TabState | null {
  if (!loaded.value || (props.forType && savedName.value === null && !dirty.value)) return null;
  return stateOf((name) => sectionOf(name) === section);
}
defineExpose({ save: flush, onMessage, sectionState });

// What the menu at the top of the basic section offers: the types of event for an event, the events of
// every competition for a type
const types = ref<EventType[]>([]);
const events = ref<{ competition: string; event: string }[]>([]);
// The settings last taken from the menu, to say it
const applied = ref<string | null>(null);
// The rules of the type or event they were taken from, when it has some: copied once the form is saved
const takenRules = ref<{ from: string; body: object } | null>(null);

const readCompetitions = async () => (await getJson<CompetitionsResponse>('/api/competitions')).competitions;

/** The event that gives the finalists, from a type: when the competition has it, else the one chosen stays (`before`), and it is said. */
async function applyFinalsSource({ format, finalsSource }: EventTypeSettings, before: string): Promise<void> {
  form.value.finalsSource = before;
  if (format !== 'finals' || !finalsSource || finalsSource === before) return;
  const known = (await readCompetitions()).find(({ name }) => name === props.competition)?.events.includes(finalsSource);
  if (known && finalsSource !== props.event) form.value.finalsSource = finalsSource;
  else applied.value += ` ${t('eventTypes.sourceMissing', { source: finalsSource })}`;
}

/** Whether an event or an event type has rules. */
const hasRules = async (url: string): Promise<boolean> => (await getJson<RulesResponse>(url).catch(() => null))?.rules != null;

/** Remembers the rules to copy from the source just applied, and says it. */
async function takeRules(url: string, from: string, body: object): Promise<void> {
  rulesError.value = null;
  takenRules.value = (await hasRules(url)) ? { from, body } : null;
  if (takenRules.value) applied.value += ` ${t('eventTypes.withRules')}`;
}

/** Copies the rules taken with the settings, once these are saved. Those it has are only replaced once confirmed. */
async function copyTakenRules(): Promise<void> {
  if (!takenRules.value) return;
  const { from, body } = takenRules.value;
  takenRules.value = null;
  const own = props.forType ? typeRulesUrl(savedName.value!) : eventRulesUrl(props.competition!, props.event!);
  try {
    if (!(await hasRules(own)) || confirm(t('eventTypes.replaceRules', { from }))) await postJson(`${own}/copy`, body);
  } catch (e) {
    rulesError.value = t('rules.error', { error: errorText(e) });
  }
}

const readSettings = async (competition: string, event: string) => (await getJson<{ settings: EventSettings }>(eventPath(competition, event, 'settings'))).settings;

async function loadSources(): Promise<void> {
  try {
    if (props.forType) {
      events.value = (await readCompetitions()).flatMap((competition) => competition.events.map((event) => ({ competition: competition.name, event })));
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
  const source = props.forType ? events.value[Number(chosen)] : null;
  const from = source ? `${source.competition} · ${source.event}` : chosen;
  if (savedName.value !== null || !props.forType) {
    if (!confirm(t('eventTypes.applyConfirm', { from }))) return;
  }
  try {
    if (source) {
      form.value = takeSettings(form.value, await readSettings(source.competition, source.event));
      applied.value = t('eventTypes.copied', { competition: source.competition, event: source.event });
      await takeRules(eventRulesUrl(source.competition, source.event), from, source);
    } else {
      const type = types.value.find((other) => other.name === chosen);
      if (!type) return;
      const { finalsSource } = form.value;
      form.value = takeSettings(form.value, type.settings);
      applied.value = t('eventTypes.applied', { type: type.name });
      await applyFinalsSource(type.settings, finalsSource);
      await takeRules(typeRulesUrl(type.name), type.name, { type: type.name });
    }
    error.value = null;
    // The same settings, or saved already: only the rules are left to copy
    if (!dirty.value && (!props.forType || savedName.value !== null)) await copyTakenRules();
  } catch (e) {
    error.value = t('settings.loadError', { error: errorText(e) });
  }
}

onMounted(async () => {
  loadSources();
  const loadedFormats = loadUdaFormats().catch(() => []);
  try {
    if (!props.forType) {
      form.value = toSettingsForm(await readSettings(props.competition!, props.event!));
    } else if (props.typeName != null) {
      const type = (await loadEventTypes()).types.find((other) => other.name === props.typeName);
      if (!type) throw new Error(t('eventTypes.unknown', { type: props.typeName }));
      nameInput.value = type.name;
      savedName.value = type.name;
      form.value = toSettingsForm(type.settings);
    }
    formats = await loadedFormats;
    savedForm.value = form.value;
    form.value = { ...form.value };
    markSaved();
    loaded.value = true;
  } catch (e) {
    error.value = t('settings.loadError', { error: errorText(e) });
  }
});

/** Saves the settings of the event, or the type (a new one: added to the types). */
async function send(settings: EventSettings, name: string): Promise<void> {
  if (!props.forType) {
    await putJson(eventPath(props.competition!, props.event!, 'settings'), { settings });
    return;
  }
  const type = { name, settings: typeSettingsOf(settings) };
  await (savedName.value === null ? postJson('/api/event-types', type) : putJson(eventTypePath(savedName.value), type));
  if (name === savedName.value) return;
  savedName.value = name;
  emit('named', name);
}

// What the server checks together: refused together when it does not say which one is wrong
const FINALISTS: string[] = ['format', 'finalsSource', 'finalists'] satisfies SettingName[];

/** The parts changed that the server refuses, among those not refused yet: those it names, else the likely ones, else all. */
function refusedParts({ problems }: ApiError, changed: string[]): string[] {
  const named = changed.filter((name) => problems.some((problem) => /^\w+/.exec(problem)?.[0] === name));
  const likely = props.forType ? ['name'] : FINALISTS;
  return [named, changed.filter((name) => likely.includes(name)), changed].find((names) => names.length > 0) ?? [];
}

/** Saves the changes that can be: the settings wrong or refused are sent as they are saved, and why is shown. */
async function save(): Promise<Parts | 'retry'> {
  const typed = { ...form.value };
  const typedName = nameInput.value.trim();
  const changed = [...unsaved.value];
  const before = partsOf(savedForm.value, savedName.value ?? '');
  const refused = new Set<string>();
  const faulty = new Set<string>();
  const why: string[] = [];
  const refuse = (names: string[], reason: string) => {
    // A setting wrong in the file already is not in the way of the others
    const mine = names.filter((name) => changed.includes(name));
    if (mine.length === 0 || mine.every((name) => refused.has(name))) return;
    for (const name of mine) {
      refused.add(name);
      faulty.add(name);
    }
    why.push(reason);
  };
  // A new type is added once it has a name, whether it was typed or not
  if (props.forType && !typedName) {
    refused.add('name');
    faulty.add('name');
    why.push(t('eventTypes.nameMissing'));
  }
  const invalid = invalidFields();
  for (const [name, reason] of invalid) refuse([name], reason);
  for (const { settings, message, values } of formProblems(typed)) refuse(settings, t(message, values ?? {}));

  const tell = (reasons: string[]) => {
    problems.value = reasons;
    setWrong(faulty, partsOf(typed, typedName));
  };
  for (;;) {
    let kept = withSaved(typed, savedForm.value, [...refused].filter((name) => name !== 'name') as SettingName[]);
    // No finals without the event that gives the finalists
    if (!props.forType && kept.format === 'finals' && !kept.finalsSource && changed.includes('format')) {
      refused.add('format');
      // Not chosen yet, so not a change itself
      const missing = invalid.get('finalsSource');
      if (missing && !faulty.has('finalsSource')) {
        faulty.add('finalsSource');
        why.push(missing);
      }
      kept = withSaved(kept, savedForm.value, ['format']);
    }
    const name = refused.has('name') ? savedName.value : typedName;
    const rest = changed.filter((part) => !refused.has(part));
    if (rest.length === 0 || (props.forType && name === null)) {
      tell(why);
      return before;
    }
    try {
      await send(toSettings(kept), name ?? '');
    } catch (e) {
      const reason = t('settings.saveError', { error: errorText(e) });
      if (!(e instanceof ApiError)) {
        tell([...why, reason]);
        return 'retry';
      }
      refuse(refusedParts(e, rest), reason);
      continue;
    }
    tell(why);
    savedForm.value = kept;
    await copyTakenRules();
    return partsOf(kept, name ?? '');
  }
}
</script>

<template>
  <!-- A field left, or Enter, saves at once -->
  <form ref="formElement" class="settings" novalidate @submit.prevent="flush()" @change="fieldLeft">
    <template v-if="loaded">
      <div v-show="section === 'basic'" data-section="basic">
        <label v-if="forType" class="field" v-bind="part('name')">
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
        <ChoiceField v-model="form.format" v-bind="part('format')" name="format" :legend="$t('finals.settings.legend')" :options="FORMAT_OPTIONS" />
        <FinalsSettings v-if="form.format === 'finals'" v-model="form" :competition="forType ? null : (competition ?? null)" :event="event ?? null" />
        <ChoiceField v-model="form.measure" v-bind="part('measure')" name="measure" :legend="$t('settings.measure.legend')" :options="MEASURE_OPTIONS" @change="onMeasureChange" />
        <template v-if="form.measure === 'distance'">
          <label class="field" v-bind="part('minDistance')">
            <span>{{ $t('settings.minDistance') }} <HelpMark :text="$t('settings.minDistanceHint')" /></span>
            <span class="with-unit">
              <input v-model="form.minDistance" type="number" min="1" max="99999" step="1" :placeholder="$t('settings.noMinimum')" class="attempts" data-testid="min-distance" />
              cm
            </span>
          </label>
        </template>
        <label class="field" v-bind="part('attempts')">
          <span>{{ form.format === 'finals' ? $t('finals.settings.attempts') : $t('settings.attempts') }} <HelpMark :text="form.format === 'finals' ? $t('finals.settings.attemptsHint') : $t('settings.attemptsHint')" /></span>
          <input v-model="form.attempts" type="number" min="1" step="1" :placeholder="form.format === 'finals' ? '1' : $t('settings.unlimited')" class="attempts" />
        </label>
        <template v-if="form.measure === 'distance'">
          <label class="field" v-bind="part('attemptsPerDistance')">
            <span>{{ $t('settings.attemptsPerDistance') }} <HelpMark :text="$t('settings.attemptsPerDistanceHint')" /></span>
            <input v-model="form.attemptsPerDistance" type="number" min="1" step="1" :placeholder="$t('settings.unlimited')" class="attempts" data-testid="attempts-per-distance" />
          </label>
        </template>
        <ChoiceField v-if="form.measure === 'time'" v-model="form.best" v-bind="part('best')" name="best" :legend="$t('settings.best.legend')" :options="BEST_OPTIONS" />
        <ChoiceField v-if="form.measure === 'time'" v-model="form.trigger" v-bind="part('trigger')" name="trigger" :legend="$t('settings.trigger.legend')" :options="TRIGGER_OPTIONS" />
        <TriggerKeyField v-if="form.measure === 'time' && form.trigger === 'keyboard'" v-model="form.triggerKey" v-bind="part('triggerKey')" />
        <section v-if="!forType" class="lock" aria-labelledby="settings-lock">
          <h4 id="settings-lock">{{ $t('settings.paragraphs.lock') }} <HelpMark :text="$t('settings.periodHint')" /></h4>
          <div class="period">
            <label class="field" v-bind="part('start')">
              {{ $t('settings.start') }}
              <input v-model="form.start" type="datetime-local" :max="form.end || undefined" />
            </label>
            <label class="field" v-bind="part('end')">
              {{ $t('settings.end') }}
              <input v-model="form.end" type="datetime-local" :min="form.start || undefined" />
            </label>
          </div>
          <ChoiceField v-model="form.access" v-bind="part('access')" name="access" :legend="$t('settings.accessLegend')" :options="ACCESS_OPTIONS" />
        </section>
      </div>

      <div v-show="section === 'advanced'" data-section="advanced">
        <!-- In groups folded at first: how the results are measured, what each page shows, the alerts of the race page -->
        <details class="group" data-testid="group-measure">
          <summary>
            <h4>{{ $t('settings.paragraphs.measure') }}</h4>
          </summary>
          <ChoiceField v-if="form.measure === 'time'" v-model="form.precision" v-bind="part('precision')" name="precision" :legend="$t('settings.precision.legend')" :options="PRECISION_OPTIONS" />
          <ChoiceField v-if="form.measure === 'time'" v-model="form.rounding" v-bind="part('rounding')" name="rounding" :legend="$t('settings.rounding.legend')" :options="ROUNDING_OPTIONS">{{ timeExample }}</ChoiceField>
          <template v-if="form.measure === 'distance'">
            <label class="check" v-bind="part('allowDistanceChange')">
              <input v-model="form.allowDistanceChange" type="checkbox" data-testid="allow-distance-change" />
              {{ $t('settings.allowDistanceChange') }}
              <HelpMark :text="$t('settings.allowDistanceChangeHint')" />
            </label>
          </template>
        </details>
        <details v-if="!forType" class="group" data-testid="group-display">
          <summary>
            <h4>{{ $t('settings.paragraphs.display') }} · {{ $t('settings.paragraphs.allPages') }}</h4>
          </summary>
          <template v-if="!forType">
            <label class="field" v-bind="part('displayName')">
              <span>{{ $t('settings.displayName') }} <HelpMark :text="$t('settings.displayNameHint')" /></span>
              <input
                v-model="form.displayName"
                type="text"
                maxlength="100"
                class="name"
                :placeholder="`${competition} · ${event}`"
                data-testid="display-name-input"
              />
            </label>
          </template>
        </details>
        <details class="group" data-testid="group-race-page">
          <summary>
            <h4>{{ $t('settings.paragraphs.display') }} · {{ $t('settings.paragraphs.racePage') }}</h4>
          </summary>
          <label class="field" v-bind="part('resultRows')">
            <span>{{ $t('settings.resultRows') }} <HelpMark :text="$t('settings.resultRowsHint')" /></span>
            <input v-model="form.resultRows" type="number" min="1" step="1" placeholder="5" class="attempts" data-testid="result-rows-input" />
          </label>
          <label class="field" v-bind="part('recentRuns')">
            <span>{{ $t('settings.recentRuns') }} <HelpMark :text="$t('settings.recentRunsHint')" /></span>
            <input v-model="form.recentRuns" type="number" min="0" step="1" placeholder="3" class="attempts" data-testid="recent-runs-input" />
          </label>
        </details>
        <details class="group" data-testid="group-live-page">
          <summary>
            <h4>{{ $t('settings.paragraphs.display') }} · {{ $t('settings.paragraphs.livePage') }}</h4>
          </summary>
          <label class="field" v-bind="part('rankingRows')">
            <span>{{ $t('settings.rankingRows') }} <HelpMark :text="$t('settings.rankingRowsHint')" /></span>
            <input v-model="form.rankingRows" type="number" min="1" step="1" placeholder="5" class="attempts" data-testid="ranking-rows-input" />
          </label>
          <label class="field" v-bind="part('highlightSeconds')">
            <span>{{ $t('settings.highlightSeconds') }} <HelpMark :text="$t('settings.highlightSecondsHint')" /></span>
            <span class="with-unit">
              <input
                v-model="form.highlightSeconds"
                type="number"
                min="0"
                step="1"
                placeholder="15"
                class="attempts"
                :disabled="form.highlightUntilNext"
                data-testid="highlight-seconds-input"
              />
              s
            </span>
          </label>
          <label class="check option" v-bind="part('highlightUntilNext')">
            <input v-model="form.highlightUntilNext" type="checkbox" data-testid="highlight-until-next" />
            {{ $t('settings.highlightUntilNext') }}
          </label>
          <label class="check option" v-bind="part('virtualRanking')">
            <input v-model="form.virtualRanking" type="checkbox" data-testid="virtual-ranking" />
            {{ $t('settings.virtualRanking') }}
            <HelpMark :text="$t('settings.virtualRankingHint')" />
          </label>
          <h6 class="columns-title">{{ $t('settings.rankingColumns.label') }} <HelpMark :text="$t('settings.rankingColumns.liveHint')" /></h6>
          <div v-bind="part('liveColumns')">
            <RankingColumnsEditor v-model="form.liveColumns" page="live" :measure="form.measure" :defaults="defaultRankingColumns('live')" />
          </div>
        </details>
        <details class="group" data-testid="group-results-page">
          <summary>
            <h4>{{ $t('settings.paragraphs.display') }} · {{ $t('settings.paragraphs.resultsPage') }}</h4>
          </summary>
          <h6 class="columns-title">{{ $t('settings.rankingColumns.label') }} <HelpMark :text="$t('settings.rankingColumns.resultsHint')" /></h6>
          <div v-bind="part('resultsColumns')">
            <RankingColumnsEditor v-model="form.resultsColumns" page="results" :measure="form.measure" :defaults="defaultRankingColumns('results')" />
          </div>
        </details>
        <details class="group" data-testid="group-focus-alert">
          <summary>
            <h4>{{ $t('settings.paragraphs.focusAlert') }}</h4>
            <HelpMark :text="$t('settings.focusAlert.hint')" />
          </summary>
          <fieldset class="choice">
            <legend class="visually-hidden">{{ $t('settings.paragraphs.focusAlert') }}</legend>
            <label class="check" v-bind="part('focusFlash')">
              <input v-model="form.focusFlash" type="checkbox" data-testid="focus-flash" />
              {{ $t('settings.focusAlert.flash') }}
            </label>
            <label class="check" v-bind="part('focusSound')">
              <input v-model="form.focusSound" type="checkbox" data-testid="focus-sound" />
              {{ $t('settings.focusAlert.sound') }}
            </label>
          </fieldset>
        </details>
      </div>

      <div v-show="section === 'export'" data-section="export">
        <UdaExportSettings v-if="forType" v-model="form" :competition="null" :event="null" />
        <!-- Of an event: on its data tab, among the files, folded at first -->
        <details v-else class="export" data-testid="uda-export">
          <summary>
            <h3>{{ $t('eventConfig.tabs.export') }}</h3>
          </summary>
          <UdaExportSettings v-model="form" :competition="competition ?? null" :event="event ?? null" />
        </details>
      </div>
    </template>
    <p v-else-if="!error" class="muted small">{{ $t('common.loading') }}</p>
    <p v-if="rulesError" class="alert error">{{ rulesError }}</p>
    <p v-if="error" class="alert error">{{ error }}</p>
    <!-- Always in view: why some changes are not saved (the tabs tell which are) -->
    <div v-if="problems.length > 0" class="status alert error" role="status" data-testid="save-problems">
      <div>{{ $t('autoSave.failed') }}</div>
      <div v-for="problem in problems" :key="problem">{{ problem }}</div>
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
.lock {
  margin-top: 24px;
  border-top: 1px solid var(--border);
}
.export summary {
  cursor: pointer;
}
.export summary h3 {
  display: inline;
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
[data-section='basic'] > .field,
.group > .field {
  margin-top: 12px;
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
.status {
  position: sticky;
  bottom: 0;
  margin: 12px 0 0;
  /* What scrolls under it is not seen through */
  background: linear-gradient(var(--error-bg), var(--error-bg)), var(--surface);
}
.small {
  font-size: 0.85em;
  margin-top: 6px;
}
</style>
