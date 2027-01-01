<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { Measure, UdaColumn } from '../../types';
import { MAX_UDA_COLUMNS, RANKING_HEADER_VARIABLES } from '@shared/udaTemplate';
import { sameColumns, templateProblem, usualTitle, variablesOf, type RankingPage } from '../../race/rankingColumns';

/**
 * The columns of the ranking of the live page or of the results page, as those of the UDA export: each with a title
 * and a value, both templates, added, removed and moved, or set back to the usual ones. A template that cannot be read
 * is said beside its field, which the browser then refuses to send. An empty title shows, as placeholder, the usual title
 * it gets on the page, in its language. A reminder of the syntax and of the variables.
 */
const props = defineProps<{
  page: RankingPage;
  measure: Measure;
  // The usual columns of the page
  defaults: UdaColumn[];
}>();
const columns = defineModel<UdaColumn[]>({ required: true });

const { t } = useI18n();
// The page, in the labels of the fields and buttons (the settings hold the editors of both pages, and the UDA export)
const pageName = computed(() => t(props.page === 'live' ? 'settings.paragraphs.livePage' : 'settings.paragraphs.resultsPage'));

function addColumn(): void {
  columns.value = [...columns.value, { title: '', value: '' }];
}
function removeColumn(index: number): void {
  columns.value = columns.value.filter((_, other) => other !== index);
}
/** Moves a column one place earlier (-1) or later (1). */
function moveColumn(index: number, by: -1 | 1): void {
  const moved = [...columns.value];
  [moved[index], moved[index + by]] = [moved[index + by], moved[index]];
  columns.value = moved;
}
function setColumn(index: number, part: keyof UdaColumn, text: string): void {
  columns.value = columns.value.map((column, other) => (other === index ? { ...column, [part]: text } : column));
}
const usesDefault = computed(() => sameColumns(columns.value, props.defaults));

// The problem of each field, null when it can be read
const problems = computed(() =>
  columns.value.map((column) => ({
    title: templateProblem(column.title, RANKING_HEADER_VARIABLES),
    value: templateProblem(column.value, variablesOf(props.page)),
  })),
);
/** Tells the browser the problem of a field, so that it refuses to send the form (and shows it). */
function validity(element: unknown, problem: string | null): void {
  if (element instanceof HTMLInputElement) element.setCustomValidity(problem ?? '');
}

// Variables of a participant, by measure: their description is that of the UDA export, but for those of the pages
const VARIABLES: { name: string; measure?: Measure; page?: RankingPage }[] = [
  { name: 'rank' },
  { name: 'bib' },
  { name: 'name' },
  { name: 'firstName' },
  { name: 'lastName' },
  { name: 'category' },
  { name: 'best' },
  { name: 'liveBest', page: 'live' },
  { name: 'status' },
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
  { name: 'lang' },
];
const variables = computed(() =>
  VARIABLES.filter((variable) => (!variable.measure || variable.measure === props.measure) && (!variable.page || variable.page === props.page)),
);
const describe = (name: string) => (['best', 'liveBest', 'lang'].includes(name) ? `settings.rankingColumns.vars.${name}` : `settings.uda.vars.${name}`);

// The syntax, by example: the code is not translated, its explanation is (that of the UDA export)
const SYNTAX = [
  { code: '{rank}', key: 'variable' },
  { code: '{if lang == "fr"}Rang{elif lang == "de"}Platz{else}Rank{end}', key: 'lang' },
  { code: '{if rank}{rank}{else}–{end}', key: 'condition' },
  { code: '{name + " (" + category + ")"}', key: 'join' },
  { code: '{distance / 100}', key: 'division' },
  { code: '{distance % 100}', key: 'remainder' },
  { code: '== != < <= > >=   && || !', key: 'operators' },
  { code: '{pad(fraction, 2)}', key: 'pad' },
  { code: 'upper(x) lower(x) trim(x) len(x) left(x, n) right(x, n)', key: 'texts' },
  { code: 'min(a, b…) max(a, b…) abs(x)', key: 'numbers' },
  { code: '{col("Club")}', key: 'column' },
  { code: '{{ }}', key: 'braces' },
] as const;
</script>

<template>
  <ol class="columns" :data-testid="`${page}-columns`">
    <li class="column-head" aria-hidden="true">
      <span></span>
      <span>{{ $t('settings.uda.columnTitle') }}</span>
      <span>{{ $t('settings.uda.columnValue') }}</span>
      <span></span>
    </li>
    <li v-for="(column, index) in columns" :key="index" class="column" :data-testid="`${page}-column`">
      <span class="number">{{ index + 1 }}</span>
      <input
        :ref="(element) => validity(element, problems[index]?.title ?? null)"
        :value="column.title"
        type="text"
        class="mono title"
        :class="{ wrong: problems[index]?.title }"
        :placeholder="usualTitle(column.value, page, t, measure) || $t('settings.uda.noTitle')"
        :aria-label="$t('settings.rankingColumns.titleOf', { n: index + 1, page: pageName })"
        :title="problems[index]?.title ?? undefined"
        spellcheck="false"
        :data-testid="`${page}-column-title`"
        @input="setColumn(index, 'title', ($event.target as HTMLInputElement).value)"
      />
      <input
        :ref="(element) => validity(element, problems[index]?.value ?? null)"
        :value="column.value"
        type="text"
        class="mono value"
        :class="{ wrong: problems[index]?.value }"
        :aria-label="$t('settings.rankingColumns.valueOf', { n: index + 1, page: pageName })"
        :title="problems[index]?.value ?? undefined"
        spellcheck="false"
        :data-testid="`${page}-column-value`"
        @input="setColumn(index, 'value', ($event.target as HTMLInputElement).value)"
      />
      <span class="buttons">
        <button
          type="button"
          class="icon secondary"
          :disabled="index === 0"
          :title="$t('settings.rankingColumns.moveEarlier', { n: index + 1, page: pageName })"
          :aria-label="$t('settings.rankingColumns.moveEarlier', { n: index + 1, page: pageName })"
          @click="moveColumn(index, -1)"
        >
          ↑
        </button>
        <button
          type="button"
          class="icon secondary"
          :disabled="index === columns.length - 1"
          :title="$t('settings.rankingColumns.moveLater', { n: index + 1, page: pageName })"
          :aria-label="$t('settings.rankingColumns.moveLater', { n: index + 1, page: pageName })"
          @click="moveColumn(index, 1)"
        >
          ↓
        </button>
        <button
          type="button"
          class="icon secondary remove"
          :disabled="columns.length === 1"
          :title="$t('settings.rankingColumns.removeColumn', { n: index + 1, page: pageName })"
          :aria-label="$t('settings.rankingColumns.removeColumn', { n: index + 1, page: pageName })"
          @click="removeColumn(index)"
        >
          ✕
        </button>
      </span>
      <p v-if="problems[index]?.title || problems[index]?.value" class="problem small" role="alert">
        {{ problems[index].title ?? problems[index].value }}
      </p>
    </li>
  </ol>
  <div class="column-actions">
    <button type="button" class="secondary" :disabled="columns.length >= MAX_UDA_COLUMNS" :data-testid="`${page}-add-column`" @click="addColumn">
      {{ $t('settings.uda.addColumn') }}
    </button>
    <button v-if="!usesDefault" type="button" class="secondary" :data-testid="`${page}-reset-columns`" @click="columns = defaults">
      {{ $t('settings.rankingColumns.reset') }}
    </button>
  </div>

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
    <h5>{{ $t('settings.uda.variables') }}</h5>
    <table>
      <tbody>
        <tr v-for="variable in variables" :key="variable.name">
          <td><code>{{ variable.name }}</code></td>
          <td>{{ $t(describe(variable.name)) }}</td>
        </tr>
      </tbody>
    </table>
  </details>
</template>

<style scoped>
input {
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
  grid-template-columns: 1.5em minmax(6em, 1fr) minmax(10em, 2.5fr) auto;
  gap: 6px;
  align-items: center;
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
.problem {
  grid-column: 2 / -1;
  margin: 0;
  color: var(--error);
}
.small {
  font-size: 0.85em;
}
.column-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 8px;
}
.help {
  margin-top: 12px;
}
.help summary {
  cursor: pointer;
  color: var(--accent);
}
.help table {
  margin-top: 6px;
  font-size: 0.85em;
}
.help td {
  padding: 3px 8px;
  vertical-align: top;
}
.help code {
  white-space: nowrap;
}
.help h5 {
  margin: 12px 0 0;
}
/* On a narrow screen, the value goes under the title, the buttons beside it */
@media (max-width: 600px) {
  .column-head {
    display: none;
  }
  .column {
    grid-template-columns: 1.5em minmax(0, 1fr) auto;
  }
  .column .value {
    grid-column: 2;
  }
}
</style>
