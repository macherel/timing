<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { errorText, eventPath, postJson } from '../../api';
import { useUnsavedParts } from '../../composables/useUnsavedParts';
import { wholeNumberOf, type SettingsForm } from '../../event/settingsForm';
import type { Measure, UdaColumn, UdaFormat } from '../../types';
import { exportOf, isCustom, isDefault, loadUdaFormats } from '../../udaColumns';
import { DEFAULT_SORT, defaultColumns, MAX_UDA_COLUMNS } from '@shared/udaTemplate';
import HelpMark from '../HelpMark.vue';

/**
 * The export section of the settings of an event: whether the UDA export has a header line, its columns, one by
 * one (a title, in the header line, shown only with it, and a value for each participant, both templates), added,
 * removed and moved, or copied from another event,
 * its separator and the order of its lines, with a preview of the export of the results of the moment made by the
 * server with these settings, not saved yet, and a reminder of the template syntax.
 * Without event (for a type of event), the preview is made with the results of an event chosen beside it.
 */
const props = defineProps<{ competition: string | null; event: string | null }>();
// All the settings being edited: those of the export, and those that change its results
const form = defineModel<SettingsForm>({ required: true });

const { t } = useI18n();
const part = useUnsavedParts();

function addColumn(): void {
  form.value.udaColumns = [...form.value.udaColumns, { title: '', value: '' }];
}
function removeColumn(index: number): void {
  form.value.udaColumns = form.value.udaColumns.filter((_, other) => other !== index);
}
/** Moves a column one place earlier (-1) or later (1). */
function moveColumn(index: number, by: -1 | 1): void {
  const moved = [...form.value.udaColumns];
  [moved[index], moved[index + by]] = [moved[index + by], moved[index]];
  form.value.udaColumns = moved;
}
function setColumn(index: number, part: keyof UdaColumn, text: string): void {
  form.value.udaColumns = form.value.udaColumns.map((column, other) => (other === index ? { ...column, [part]: text } : column));
}
const usesDefault = computed(() => isDefault(form.value.udaColumns, form.value.measure));

// The formats of the other events that are not the UDA format, to copy one: those of the same measure first
const formats = ref<UdaFormat[]>([]);
const otherFormats = computed(() => formats.value.filter((format) => isCustom(format) && !(format.competition === props.competition && format.event === props.event)));
const formatGroups = computed(() =>
  [
    { label: t('settings.uda.sameMeasure'), formats: otherFormats.value.filter((format) => format.measure === form.value.measure) },
    { label: t('settings.uda.otherMeasure'), formats: otherFormats.value.filter((format) => format.measure !== form.value.measure) },
  ].filter((group) => group.formats.length > 0),
);
const formatKey = (format: UdaFormat) => `${format.competition}\n${format.event}`;
onMounted(async () => {
  try {
    formats.value = await loadUdaFormats();
    // The preview of a type shows the results of the last event saved that measures the same, at first
    const first = formats.value.find((format) => format.measure === form.value.measure) ?? formats.value[0];
    if (first && !previewChoice.value) previewChoice.value = formatKey(first);
  } catch {
    // Nothing to copy from, then
  }
});
/** Copies the format of another event (chosen in the menu, which goes back to its prompt). */
function copyFormat(event: Event): void {
  const select = event.target as HTMLSelectElement;
  const format = otherFormats.value.find((other) => formatKey(other) === select.value);
  select.value = '';
  if (!format) return;
  Object.assign(form.value, exportOf(format, form.value.measure));
}

const SEPARATORS = [
  { value: ',', key: 'comma' },
  { value: ';', key: 'semicolon' },
  { value: '\t', key: 'tab' },
  { value: '|', key: 'pipe' },
  { value: ' ', key: 'space' },
] as const;
// A separator of config.yaml that is none of these is kept, as it is
const separatorOptions = computed(() => {
  const options: { value: string; label: string }[] = SEPARATORS.map(({ value, key }) => ({ value, label: t(`settings.uda.separators.${key}`) }));
  if (!SEPARATORS.some((option) => option.value === form.value.udaSeparator)) options.push({ value: form.value.udaSeparator, label: `« ${form.value.udaSeparator} »` });
  return options;
});

// Variables of a participant, by measure, with the name of their description in the texts
const VARIABLES: { name: string; measure?: Measure }[] = [
  { name: 'bib' },
  { name: 'name' },
  { name: 'firstName' },
  { name: 'lastName' },
  { name: 'category' },
  { name: 'status' },
  { name: 'rank' },
  { name: 'categoryRank' },
  { name: 'runs' },
  { name: 'okRuns' },
  { name: 'attempts' },
  { name: 'bestRun' },
  { name: 'bestAttempt' },
  { name: 'minutes', measure: 'time' },
  { name: 'seconds', measure: 'time' },
  { name: 'fraction', measure: 'time' },
  { name: 'units', measure: 'time' },
  { name: 'timeMs', measure: 'time' },
  { name: 'distance', measure: 'distance' },
  { name: 'count' },
  { name: 'competition' },
  { name: 'event' },
];
const variables = computed(() => VARIABLES.filter((variable) => !variable.measure || variable.measure === form.value.measure));

// The syntax, by example: the code is not translated, its explanation is
const SYNTAX = [
  { code: '{bib}', key: 'variable' },
  { code: '{minutes * 60 + seconds}', key: 'formula' },
  { code: '{distance / 100}', key: 'division' },
  { code: '{distance % 100}', key: 'remainder' },
  { code: '{name + " " + upper(lastName)}', key: 'join' },
  { code: '{if status == "OK"}…{elif status == "DQ"}…{else}…{end}', key: 'condition' },
  { code: '== != < <= > >=   && || !', key: 'operators' },
  { code: '{pad(fraction, 2)}', key: 'pad' },
  { code: 'upper(x) lower(x) trim(x) len(x) left(x, n) right(x, n)', key: 'texts' },
  { code: 'min(a, b…) max(a, b…) abs(x)', key: 'numbers' },
  { code: '{col("Country")}', key: 'column' },
  { code: '{{ }}', key: 'braces' },
] as const;

// The preview: the first lines of the export, and the problems found
const PREVIEW_LINES = 15;
const previewText = ref<string | null>(null);
const previewProblems = ref<string[]>([]);
const previewError = ref<string | null>(null);
const previewLines = computed(() => (previewText.value ?? '').split('\r\n').filter((text, index, all) => index < all.length - 1 || text !== ''));
const shownLines = computed(() => previewLines.value.slice(0, PREVIEW_LINES));
const hiddenLines = computed(() => Math.max(0, previewLines.value.length - PREVIEW_LINES));
// The fields with a problem, as "<column number> title" or "<column number> value" (a problem of a participant is in
// the value)
const wrongFields = computed(
  () =>
    new Set(
      previewProblems.value.flatMap((problem) => {
        const match = /column (\d+)(,? (title|value|bib))/.exec(problem);
        return match ? [`${match[1]} ${match[3] === 'title' ? 'title' : 'value'}`] : [];
      }),
    ),
);
const isWrong = (index: number, part: keyof UdaColumn) => wrongFields.value.has(`${index + 1} ${part}`);

let timer: ReturnType<typeof setTimeout> | undefined;
let previewRequest = 0;
const PREVIEW_DELAY_MS = 300;

// Without event: the one whose results the preview shows, chosen among those that have settings (the last saved
// that measures the same first)
const previewChoice = ref('');
const previewOptions = computed(() => [...formats.value].sort((a, b) => Number(b.measure === form.value.measure) - Number(a.measure === form.value.measure)));
const previewTarget = computed(() => {
  if (props.competition !== null && props.event !== null) return { competition: props.competition, event: props.event };
  const chosen = formats.value.find((format) => formatKey(format) === previewChoice.value) ?? previewOptions.value[0];
  return chosen ? { competition: chosen.competition, event: chosen.event } : null;
});

// The settings that change the export, as typed (an attempts field still wrong: unlimited)
const exportSettings = computed(() => {
  const { measure, best, precision, rounding, udaHeader, udaColumns, udaSeparator, udaSort } = form.value;
  return { measure, attempts: wholeNumberOf(form.value, 'attempts'), best, precision, rounding, udaHeader, udaColumns, udaSeparator, udaSort: udaSort.trim() || DEFAULT_SORT };
});

async function preview(): Promise<void> {
  const request = ++previewRequest;
  const target = previewTarget.value;
  if (!target) return;
  try {
    const body = await postJson<{ text: string; problems: string[] }>(eventPath(target.competition, target.event, 'uda-preview'), {
      settings: exportSettings.value,
    });
    if (request !== previewRequest) return;
    previewText.value = body.text;
    previewProblems.value = body.problems;
    previewError.value = null;
  } catch (e) {
    if (request === previewRequest) previewError.value = t('settings.uda.previewError', { error: errorText(e) });
  }
}

watch(
  () => [exportSettings.value, previewTarget.value?.competition, previewTarget.value?.event],
  () => {
    clearTimeout(timer);
    timer = setTimeout(preview, PREVIEW_DELAY_MS);
  },
  { immediate: true, deep: true },
);
onUnmounted(() => clearTimeout(timer));

// The tab of a line made visible in the preview
const visible = (text: string) => text.replace(/\t/g, '→');
</script>

<template>
  <label v-if="formatGroups.length > 0" class="field copy">
    {{ $t('settings.uda.copyFrom') }}
    <select data-testid="uda-copy" @change="copyFormat">
      <option value="">{{ $t('settings.uda.copyPrompt') }}</option>
      <optgroup v-for="group in formatGroups" :key="group.label" :label="group.label">
        <option v-for="format in group.formats" :key="formatKey(format)" :value="formatKey(format)">{{ format.competition }} · {{ format.event }}</option>
      </optgroup>
    </select>
  </label>

  <label class="check" v-bind="part('udaHeader')">
    <input v-model="form.udaHeader" type="checkbox" data-testid="uda-header" />
    {{ $t('settings.uda.header') }}
    <HelpMark :text="$t('settings.uda.headerHint')" />
  </label>

  <h4>{{ $t('settings.uda.columns') }} <HelpMark :text="$t('settings.uda.columnsHint')" /></h4>
  <ol class="columns" :class="{ 'with-titles': form.udaHeader }" v-bind="part('udaColumns')" data-testid="uda-columns">
    <li class="column-head" aria-hidden="true">
      <span></span>
      <span v-if="form.udaHeader">{{ $t('settings.uda.columnTitle') }}</span>
      <span>{{ $t('settings.uda.columnValue') }}</span>
      <span></span>
    </li>
    <li v-for="(column, index) in form.udaColumns" :key="index" class="column" data-testid="uda-column">
      <span class="number">{{ index + 1 }}</span>
      <input
        v-if="form.udaHeader"
        :value="column.title"
        type="text"
        class="mono title"
        :class="{ wrong: isWrong(index, 'title') }"
        :placeholder="$t('settings.uda.noTitle')"
        :aria-label="$t('settings.uda.titleOf', { n: index + 1 })"
        spellcheck="false"
        data-testid="uda-column-title"
        @input="setColumn(index, 'title', ($event.target as HTMLInputElement).value)"
      />
      <input
        :value="column.value"
        type="text"
        class="mono value"
        :class="{ wrong: isWrong(index, 'value') }"
        :aria-label="$t('settings.uda.valueOf', { n: index + 1 })"
        spellcheck="false"
        data-testid="uda-column-value"
        @input="setColumn(index, 'value', ($event.target as HTMLInputElement).value)"
      />
      <span class="buttons">
        <button
          type="button"
          class="icon secondary"
          :disabled="index === 0"
          :title="$t('settings.uda.moveEarlier', { n: index + 1 })"
          :aria-label="$t('settings.uda.moveEarlier', { n: index + 1 })"
          @click="moveColumn(index, -1)"
        >
          ↑
        </button>
        <button
          type="button"
          class="icon secondary"
          :disabled="index === form.udaColumns.length - 1"
          :title="$t('settings.uda.moveLater', { n: index + 1 })"
          :aria-label="$t('settings.uda.moveLater', { n: index + 1 })"
          @click="moveColumn(index, 1)"
        >
          ↓
        </button>
        <button
          type="button"
          class="icon secondary remove"
          :disabled="form.udaColumns.length === 1"
          :title="$t('settings.uda.removeColumn', { n: index + 1 })"
          :aria-label="$t('settings.uda.removeColumn', { n: index + 1 })"
          @click="removeColumn(index)"
        >
          ✕
        </button>
      </span>
    </li>
  </ol>
  <div class="column-actions">
    <button type="button" class="secondary" :disabled="form.udaColumns.length >= MAX_UDA_COLUMNS" data-testid="uda-add-column" @click="addColumn">
      {{ $t('settings.uda.addColumn') }}
    </button>
    <button v-if="!usesDefault" type="button" class="secondary" data-testid="uda-reset-columns" @click="form.udaColumns = defaultColumns(form.measure)">
      {{ $t('settings.uda.resetColumns') }}
    </button>
  </div>

  <div class="row">
    <label class="field" v-bind="part('udaSeparator')">
      {{ $t('settings.uda.separator') }}
      <select v-model="form.udaSeparator" data-testid="uda-separator">
        <option v-for="option in separatorOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
      </select>
    </label>
    <label class="field" v-bind="part('udaSort')">
      <span>{{ $t('settings.uda.sort') }} <HelpMark :text="$t('settings.uda.sortHint')" /></span>
      <input v-model="form.udaSort" type="text" class="mono" placeholder="bib" spellcheck="false" data-testid="uda-sort" />
    </label>
  </div>

  <h4>{{ $t('settings.uda.preview') }}</h4>
  <label v-if="competition === null && previewOptions.length > 0" class="field">
    {{ $t('settings.uda.previewWith') }}
    <select v-model="previewChoice" data-testid="uda-preview-with">
      <option v-for="format in previewOptions" :key="formatKey(format)" :value="formatKey(format)">{{ format.competition }} · {{ format.event }}</option>
    </select>
  </label>
  <p v-if="previewError" class="alert error">{{ previewError }}</p>
  <ul v-if="previewProblems.length > 0" class="alert error problems" data-testid="uda-problems">
    <li v-for="problem in previewProblems.slice(0, 5)" :key="problem">{{ problem }}</li>
    <li v-if="previewProblems.length > 5">{{ $t('settings.uda.moreProblems', { count: previewProblems.length - 5 }) }}</li>
  </ul>
  <pre v-if="shownLines.length > 0" class="preview" data-testid="uda-preview">{{ shownLines.map(visible).join('\n') }}</pre>
  <p v-else-if="previewText !== null" class="muted small">{{ $t('settings.uda.previewEmpty') }}</p>
  <p v-if="hiddenLines > 0" class="muted small">{{ $t('settings.uda.moreLines', { count: hiddenLines }) }}</p>

  <details class="help">
    <summary>{{ $t('settings.uda.help') }}</summary>
    <table>
      <tbody>
        <tr v-for="item in SYNTAX" :key="item.key">
          <td><code>{{ item.code }}</code></td>
          <td>{{ $t(`settings.uda.syntax.${item.key}`) }}</td>
        </tr>
      </tbody>
    </table>
    <h4>{{ $t('settings.uda.variables') }}</h4>
    <table>
      <tbody>
        <tr v-for="variable in variables" :key="variable.name">
          <td><code>{{ variable.name }}</code></td>
          <td>{{ $t(`settings.uda.vars.${variable.name}`) }}</td>
        </tr>
      </tbody>
    </table>
  </details>
</template>

<style scoped>
input,
select {
  font: inherit;
  padding: 5px 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg);
  color: var(--text-h);
  min-width: 0;
}
.mono {
  font-family: var(--mono);
}
input.wrong {
  border-color: var(--error);
  outline: 1px solid var(--error);
}
.columns {
  list-style: none;
  margin: 8px 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.column,
.column-head {
  display: grid;
  grid-template-columns: 1.5em minmax(10em, 1fr) auto;
  gap: 6px;
  align-items: center;
}
.with-titles .column,
.with-titles .column-head {
  grid-template-columns: 1.5em minmax(6em, 1fr) minmax(10em, 2.5fr) auto;
}
.copy {
  margin: 0 0 12px;
}
.copy select {
  align-self: flex-start;
  max-width: 100%;
}
.check {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
  font-weight: 600;
}
.column-head {
  font-size: 0.85em;
  color: var(--text-muted);
}
.number {
  color: var(--text-muted);
  text-align: right;
}
.buttons {
  display: flex;
  gap: 2px;
}
.icon {
  padding: 4px 8px;
  min-width: 2em;
}
.remove:not(:disabled) {
  color: var(--error);
}
/* On a narrow screen, the value goes under the title, the buttons beside it */
@media (max-width: 600px) {
  .column-head {
    display: none;
  }
  .with-titles .column {
    grid-template-columns: 1.5em 1fr auto;
  }
  .with-titles .column .number,
  .with-titles .column .title,
  .with-titles .column .buttons {
    grid-row: 1;
  }
  .with-titles .column .value {
    grid-row: 2;
    grid-column: 2 / 4;
  }
}
.column-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin: 8px 0 12px;
}
.field {
  margin-top: 12px;
}
.row {
  display: flex;
  gap: 16px;
  flex-wrap: wrap;
}
.row input {
  width: 14em;
}
.row + .muted {
  margin-bottom: 12px;
}
.preview {
  margin: 4px 0;
  padding: 8px 10px;
  max-height: 22em;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--code-bg);
  font-family: var(--mono);
  font-size: 0.9em;
}
.problems {
  margin: 4px 0;
  padding-left: 28px;
}
.help {
  margin-top: 16px;
}
.help summary {
  cursor: pointer;
  font-weight: 600;
}
.help table {
  border-collapse: collapse;
  font-size: 0.9em;
  margin-top: 6px;
}
.help td {
  padding: 3px 12px 3px 0;
  vertical-align: top;
}
.help td:first-child {
  overflow-wrap: anywhere;
}
</style>
