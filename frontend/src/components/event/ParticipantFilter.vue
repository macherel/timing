<script setup lang="ts">
import type { FinalsFilter } from '../../types';

/**
 * A filter of participants (see FinalsFilter): a column (the category, or one of their files), a kind of match and a
 * value. None while its column is empty. The test ids of its fields start with `testId` (e.g. filter-column).
 */
defineProps<{ legend: string; columns: string[]; disabled?: boolean; testId: string }>();
const filter = defineModel<FinalsFilter>({ required: true });

const FILTER_MATCHES: FinalsFilter['match'][] = ['contains', 'startsWith', 'endsWith', 'equals'];
const setFilter = (changes: Partial<FinalsFilter>) => (filter.value = { ...filter.value, ...changes });
</script>

<template>
  <fieldset class="filter" :disabled="disabled" :data-testid="`finals-${testId}`">
    <legend>{{ legend }}</legend>
    <select :value="filter.column" :aria-label="`${legend} · ${$t('finals.settings.filterColumn')}`" :data-testid="`${testId}-column`" @change="setFilter({ column: ($event.target as HTMLSelectElement).value })">
      <option value="">{{ $t('finals.settings.noFilter') }}</option>
      <option value="category">{{ $t('finals.settings.category') }}</option>
      <option v-for="title in columns" :key="title" :value="title">{{ title }}</option>
    </select>
    <template v-if="filter.column">
      <select :value="filter.match" :aria-label="`${legend} · ${$t('finals.settings.filterMatch')}`" :data-testid="`${testId}-match`" @change="setFilter({ match: ($event.target as HTMLSelectElement).value as FinalsFilter['match'] })">
        <option v-for="match in FILTER_MATCHES" :key="match" :value="match">{{ $t(`finals.settings.match.${match}`) }}</option>
      </select>
      <input :value="filter.value" type="text" class="value" :aria-label="`${legend} · ${$t('finals.settings.filterValue')}`" :data-testid="`${testId}-value`" @input="setFilter({ value: ($event.target as HTMLInputElement).value })" />
    </template>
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
.filter .value {
  font: inherit;
  padding: 5px 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg);
  color: var(--text-h);
}
.filter .value {
  width: 8em;
}
.filter:disabled {
  opacity: 0.5;
}
</style>
