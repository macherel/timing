<script lang="ts">
/** The sections of the settings, each on its tab of the settings page. */
export type SettingsSection = 'basic' | 'advanced' | 'lock' | 'export';
</script>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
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
import { errorText, eventPath, eventTypePath, getJson, postJson, putJson } from '../../api';
import { eventRulesUrl, typeRulesUrl } from '../../composables/useRules';
import { fingerprint, takeSettings, toSettings, toSettingsForm, typeSettingsOf, type SettingsForm } from '../../event/settingsForm';
import { loadEventTypes } from '../../eventTypes';
import { DECIMALS, formatDuration } from '../../format';
import { defaultRankingColumns } from '../../race/rankingColumns';
import type { CompetitionsResponse, EventSettings, EventType, EventTypeSettings, RulesResponse } from '../../types';
import { defaultExport, exportOf, loadUdaFormats, type UdaExport } from '../../udaColumns';
import ChoiceField from './ChoiceField.vue';
import FinalsSettings from './FinalsSettings.vue';
import RankingColumnsEditor from './RankingColumnsEditor.vue';
import TriggerKeyField from './TriggerKeyField.vue';
import UdaExportSettings from './UdaExportSettings.vue';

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

// The name of a type of event
const nameInput = ref('');
// The usual settings for a new type of event, which loads none
const form = ref<SettingsForm>(toSettingsForm(DEFAULT_SETTINGS));

/**
 * Another measure chosen: the UDA export takes the format of the last event saved that measures it (another one),
 * or the UDA format when there is none.
 */
async function onMeasureChange(): Promise<void> {
  const { measure } = form.value;
  let format: UdaExport = defaultExport(measure);
  try {
    const last = (await loadUdaFormats()).find((other) => other.measure === measure && !(other.competition === props.competition && other.event === props.event));
    if (last) format = exportOf(last, measure);
  } catch {
    // The UDA format, then
  }
  // Unless the measure changed again meanwhile
  if (form.value.measure === measure) Object.assign(form.value, format);
}

const loaded = ref(false);
const error = ref<string | null>(null);
const saving = ref(false);

// What the form said when it was loaded or last saved, to tell whether it was changed since
const fields = () => `${nameInput.value.trim()}\n${fingerprint(form.value)}`;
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

// What the menu at the top of the basic section offers: the types of event for an event, the events of
// every competition for a type
const types = ref<EventType[]>([]);
const events = ref<{ competition: string; event: string }[]>([]);
// The settings last taken from the menu, said until the form is saved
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
  takenRules.value = (await hasRules(url)) ? { from, body } : null;
  if (takenRules.value) applied.value += ` ${t('eventTypes.withRules')}`;
}

/** Copies the rules taken with the settings, once these are saved. Those it has are only replaced once confirmed. */
async function copyTakenRules(): Promise<void> {
  if (!takenRules.value) return;
  const { from, body } = takenRules.value;
  const own = props.forType ? typeRulesUrl(nameInput.value.trim()) : eventRulesUrl(props.competition!, props.event!);
  if (!(await hasRules(own)) || confirm(t('eventTypes.replaceRules', { from }))) {
    await postJson(`${own}/copy`, body);
  }
  takenRules.value = null;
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
  try {
    if (props.forType) {
      const source = events.value[Number(chosen)];
      form.value = takeSettings(form.value, await readSettings(source.competition, source.event));
      applied.value = t('eventTypes.copied', { competition: source.competition, event: source.event });
      await takeRules(eventRulesUrl(source.competition, source.event), `${source.competition} · ${source.event}`, source);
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
  } catch (e) {
    error.value = t('settings.loadError', { error: errorText(e) });
  }
}

onMounted(async () => {
  loadSources();
  try {
    if (!props.forType) {
      form.value = toSettingsForm(await readSettings(props.competition!, props.event!));
    } else if (props.typeName != null) {
      const type = (await loadEventTypes()).types.find((other) => other.name === props.typeName);
      if (!type) throw new Error(t('eventTypes.unknown', { type: props.typeName }));
      nameInput.value = type.name;
      form.value = toSettingsForm(type.settings);
    }
    savedFields.value = fields();
    loaded.value = true;
  } catch (e) {
    error.value = t('settings.loadError', { error: errorText(e) });
  }
});

/** Saves the settings of the event, or the type (a new one: added to the types). */
async function send(settings: EventSettings): Promise<void> {
  if (!props.forType) {
    await putJson(eventPath(props.competition!, props.event!, 'settings'), { settings });
    return;
  }
  const type = { name: nameInput.value.trim(), settings: typeSettingsOf(settings) };
  await (props.typeName == null ? postJson('/api/event-types', type) : putJson(eventTypePath(props.typeName), type));
}

async function save(): Promise<void> {
  const typed = toSettings(form.value);
  if ('problem' in typed) {
    error.value = t(typed.problem.message, typed.problem.values ?? {});
    return;
  }
  if (props.forType && !nameInput.value.trim()) {
    error.value = t('eventTypes.nameMissing');
    return;
  }
  saving.value = true;
  try {
    await send(typed.settings);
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
        <ChoiceField v-model="form.format" name="format" :legend="$t('finals.settings.legend')" :options="FORMAT_OPTIONS" />
        <FinalsSettings v-if="form.format === 'finals'" v-model="form" :competition="forType ? null : (competition ?? null)" :event="event ?? null" />
        <ChoiceField v-model="form.measure" name="measure" :legend="$t('settings.measure.legend')" :options="MEASURE_OPTIONS" hint-test-id="measure-hint" @change="onMeasureChange" />
        <template v-if="form.measure === 'distance'">
          <label class="field">
            {{ $t('settings.minDistance') }}
            <span class="with-unit">
              <input v-model="form.minDistance" type="number" min="1" max="99999" step="1" :placeholder="$t('settings.noMinimum')" class="attempts" data-testid="min-distance" />
              cm
            </span>
          </label>
          <p class="muted small">{{ $t('settings.minDistanceHint') }}</p>
        </template>
        <label class="field">
          {{ form.format === 'finals' ? $t('finals.settings.attempts') : $t('settings.attempts') }}
          <input v-model="form.attempts" type="number" min="1" step="1" :placeholder="form.format === 'finals' ? '1' : $t('settings.unlimited')" class="attempts" />
        </label>
        <p class="muted small">{{ form.format === 'finals' ? $t('finals.settings.attemptsHint') : $t('settings.attemptsHint') }}</p>
        <template v-if="form.measure === 'distance'">
          <label class="field">
            {{ $t('settings.attemptsPerDistance') }}
            <input v-model="form.attemptsPerDistance" type="number" min="1" step="1" :placeholder="$t('settings.unlimited')" class="attempts" data-testid="attempts-per-distance" />
          </label>
          <p class="muted small">{{ $t('settings.attemptsPerDistanceHint') }}</p>
        </template>
        <ChoiceField v-if="form.measure === 'time'" v-model="form.best" name="best" :legend="$t('settings.best.legend')" :options="BEST_OPTIONS" />
        <ChoiceField v-if="form.measure === 'time'" v-model="form.trigger" name="trigger" :legend="$t('settings.trigger.legend')" :options="TRIGGER_OPTIONS" hint-test-id="trigger-hint" />
        <TriggerKeyField v-if="form.measure === 'time' && form.trigger === 'keyboard'" v-model="form.triggerKey" />
      </div>

      <div v-show="section === 'advanced'" data-section="advanced">
        <!-- In groups folded at first: how the results are measured, what each page shows, the alerts of the race page -->
        <details class="group" data-testid="group-measure">
          <summary>
            <h4>{{ $t('settings.paragraphs.measure') }}</h4>
          </summary>
          <ChoiceField v-if="form.measure === 'time'" v-model="form.precision" name="precision" :legend="$t('settings.precision.legend')" :options="PRECISION_OPTIONS" />
          <ChoiceField v-if="form.measure === 'time'" v-model="form.rounding" name="rounding" :legend="$t('settings.rounding.legend')" :options="ROUNDING_OPTIONS">. {{ timeExample }}</ChoiceField>
          <template v-if="form.measure === 'distance'">
            <label class="check">
              <input v-model="form.allowDistanceChange" type="checkbox" data-testid="allow-distance-change" />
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
                v-model="form.displayName"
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
            <input v-model="form.resultRows" type="number" min="1" step="1" placeholder="5" class="attempts" data-testid="result-rows-input" />
          </label>
          <p class="muted small">{{ $t('settings.resultRowsHint') }}</p>
          <label class="field">
            {{ $t('settings.recentRuns') }}
            <input v-model="form.recentRuns" type="number" min="0" step="1" placeholder="3" class="attempts" data-testid="recent-runs-input" />
          </label>
          <p class="muted small">{{ $t('settings.recentRunsHint') }}</p>
        </details>
        <details class="group" data-testid="group-live-page">
          <summary>
            <h4>{{ $t('settings.paragraphs.display') }} · {{ $t('settings.paragraphs.livePage') }}</h4>
          </summary>
          <label class="field">
            {{ $t('settings.rankingRows') }}
            <input v-model="form.rankingRows" type="number" min="1" step="1" placeholder="5" class="attempts" data-testid="ranking-rows-input" />
          </label>
          <p class="muted small">{{ $t('settings.rankingRowsHint') }}</p>
          <label class="field">
            {{ $t('settings.highlightSeconds') }}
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
          <label class="check option">
            <input v-model="form.highlightUntilNext" type="checkbox" data-testid="highlight-until-next" />
            {{ $t('settings.highlightUntilNext') }}
          </label>
          <p class="muted small">{{ $t('settings.highlightSecondsHint') }}</p>
          <label class="check option">
            <input v-model="form.virtualRanking" type="checkbox" data-testid="virtual-ranking" />
            {{ $t('settings.virtualRanking') }}
          </label>
          <p class="muted small">{{ $t('settings.virtualRankingHint') }}</p>
          <h6 class="columns-title">{{ $t('settings.rankingColumns.label') }}</h6>
          <p class="muted small">{{ $t('settings.rankingColumns.liveHint') }}</p>
          <RankingColumnsEditor v-model="form.liveColumns" page="live" :measure="form.measure" :defaults="defaultRankingColumns('live')" />
        </details>
        <details class="group" data-testid="group-results-page">
          <summary>
            <h4>{{ $t('settings.paragraphs.display') }} · {{ $t('settings.paragraphs.resultsPage') }}</h4>
          </summary>
          <h6 class="columns-title">{{ $t('settings.rankingColumns.label') }}</h6>
          <p class="muted small">{{ $t('settings.rankingColumns.resultsHint') }}</p>
          <RankingColumnsEditor v-model="form.resultsColumns" page="results" :measure="form.measure" :defaults="defaultRankingColumns('results')" />
        </details>
        <details class="group" data-testid="group-focus-alert">
          <summary>
            <h4>{{ $t('settings.paragraphs.focusAlert') }}</h4>
          </summary>
          <fieldset class="choice">
            <legend class="visually-hidden">{{ $t('settings.paragraphs.focusAlert') }}</legend>
            <label class="check">
              <input v-model="form.focusFlash" type="checkbox" data-testid="focus-flash" />
              {{ $t('settings.focusAlert.flash') }}
            </label>
            <label class="check">
              <input v-model="form.focusSound" type="checkbox" data-testid="focus-sound" />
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
            <input v-model="form.start" type="datetime-local" :max="form.end || undefined" />
          </label>
          <label class="field">
            {{ $t('settings.end') }}
            <input v-model="form.end" type="datetime-local" :min="form.start || undefined" />
          </label>
        </div>
        <p class="muted small">{{ $t('settings.periodHint') }}</p>
        <ChoiceField v-model="form.access" name="access" :legend="$t('settings.accessLegend')" :options="ACCESS_OPTIONS" />
      </div>

      <div v-show="section === 'export'" data-section="export">
        <UdaExportSettings v-model="form" :competition="competition ?? null" :event="event ?? null" />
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
