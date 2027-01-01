<script setup lang="ts">
import type { FinalsFilter } from '../../types';
import HelpMark from '../HelpMark.vue';

/**
 * A filter of participants (see FinalsFilter): a column, a kind of match and a value. None while its column is empty.
 * The column is written by its title, as the files of the participants are not always there yet, or chosen among
 * `columns`, the known ones (none for a type of event), listed under the fields. The test ids of its fields start with `testId` (e.g. filter-column).
 */
defineProps<{ legend: string; help: string; columns: string[]; disabled?: boolean; testId: string }>();
const filter = defineModel<FinalsFilter>({ required: true });

const FILTER_MATCHES: FinalsFilter['match'][] = ['contains', 'startsWith', 'endsWith', 'equals'];
const setFilter = (changes: Partial<FinalsFilter>) => (filter.value = { ...filter.value, ...changes });
</script>

<template>
  <fieldset class="filter" :disabled="disabled" :data-testid="`finals-${testId}`">
    <legend>{{ legend }} <HelpMark :text="help" /></legend>
    <input
      :value="filter.column"
      type="text"
      class="column"
      autocomplete="off"
      :placeholder="$t('finals.settings.noFilter')"
      :aria-label="`${legend} · ${$t('finals.settings.filterColumn')}`"
      :data-testid="`${testId}-column`"
      @input="setFilter({ column: ($event.target as HTMLInputElement).value })"
      @change="setFilter({ column: ($event.target as HTMLInputElement).value.trim() })"
    />
    <template v-if="filter.column">
      <select :value="filter.match" :aria-label="`${legend} · ${$t('finals.settings.filterMatch')}`" :data-testid="`${testId}-match`" @change="setFilter({ match: ($event.target as HTMLSelectElement).value as FinalsFilter['match'] })">
        <option v-for="match in FILTER_MATCHES" :key="match" :value="match">{{ $t(`finals.settings.match.${match}`) }}</option>
      </select>
      <input :value="filter.value" type="text" class="value" :aria-label="`${legend} · ${$t('finals.settings.filterValue')}`" :data-testid="`${testId}-value`" @input="setFilter({ value: ($event.target as HTMLInputElement).value })" />
    </template>
    <div v-if="columns.length > 0" class="columns" role="group" :aria-label="`${legend} · ${$t('finals.settings.columns')}`" :data-testid="`${testId}-columns`">
      <span class="muted">{{ $t('finals.settings.columns') }}</span>
      <button v-for="title in columns" :key="title" type="button" :aria-pressed="title === filter.column" @click="setFilter({ column: title === filter.column ? '' : title })">{{ title }}</button>
    </div>
  </fieldset>
</template>

<style scoped>
.filter {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 12px 0 0;
  padding: 0;
  border: none;
}
.filter legend {
  margin-bottom: 4px;
  padding: 0;
  font-size: 0.85em;
  color: var(--text-muted);
}
.filter select,
.filter .column,
.filter .value {
  font: inherit;
  padding: 5px 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg);
  color: var(--text-h);
}
.filter .column {
  width: 14em;
  max-width: 100%;
}
.filter .value {
  width: 8em;
}
.columns {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  width: 100%;
  font-size: 0.85em;
}
.columns button {
  font: inherit;
  padding: 2px 10px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--bg);
  color: var(--text-h);
  cursor: pointer;
}
.columns button[aria-pressed='true'] {
  border-color: var(--accent);
  color: var(--accent);
}
.filter:disabled button {
  cursor: default;
}
.filter:disabled {
  opacity: 0.5;
}
</style>
