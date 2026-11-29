<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import type { DisciplineType } from '../types';
import { loadDisciplineTypes } from '../disciplineTypes';

/**
 * The types of discipline (/types, administration): named settings to give a discipline, when it is created on the
 * home page or from its settings page, as a copy. Each can be changed (on its own page) or removed; a new one is added
 * from the defaults or from the settings of a discipline.
 */
const { t } = useI18n();

const types = ref<DisciplineType[]>([]);
const problems = ref<string[]>([]);
const loaded = ref(false);
const error = ref<string | null>(null);

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function load(): Promise<void> {
  try {
    ({ types: types.value, problems: problems.value } = await loadDisciplineTypes());
    loaded.value = true;
    error.value = null;
  } catch (e) {
    error.value = t('disciplineTypes.loadError', { error: errorText(e) });
  }
}
onMounted(load);

/** A summary of the settings of a type: what it measures, and its attempts. */
function summary(type: DisciplineType): string {
  const { measure = 'time', attempts, attemptsPerDistance } = type.settings;
  const parts = [t(`settings.measure.${measure}`)];
  parts.push(attempts === null ? t('disciplineTypes.unlimitedAttempts') : t('disciplineTypes.attempts', attempts));
  if (measure === 'distance' && attemptsPerDistance != null) parts.push(t('disciplineTypes.attemptsPerDistance', attemptsPerDistance));
  return parts.join(' · ');
}

async function remove(type: DisciplineType): Promise<void> {
  if (!confirm(t('disciplineTypes.confirmRemove', { type: type.name }))) return;
  try {
    const response = await fetch(`/api/discipline-types/${encodeURIComponent(type.name)}`, { method: 'DELETE' });
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error(body?.problems?.join(' ') ?? `HTTP ${response.status}`);
  } catch (e) {
    error.value = t('disciplineTypes.removeError', { error: errorText(e) });
    return;
  }
  await load();
}
</script>

<template>
  <main class="page types-page">
    <p class="muted">{{ $t('disciplineTypes.intro') }}</p>
    <p v-if="error" class="alert error">{{ error }}</p>
    <ul v-if="problems.length > 0" class="alert warn problems" data-testid="type-problems">
      <li v-for="problem in problems" :key="problem">{{ problem }}</li>
    </ul>
    <section v-if="loaded" class="card">
      <p v-if="types.length === 0" class="muted">{{ $t('disciplineTypes.none') }}</p>
      <ul v-else class="types" data-testid="types">
        <li v-for="type in types" :key="type.name" class="type">
          <div>
            <RouterLink :to="{ name: 'disciplineType', params: { type: type.name } }" class="type-name">{{ type.name }}</RouterLink>
            <div class="muted small">{{ summary(type) }}</div>
          </div>
          <span class="buttons">
            <RouterLink :to="{ name: 'disciplineType', params: { type: type.name } }" class="button secondary">{{ $t('disciplineTypes.edit') }}</RouterLink>
            <button type="button" class="secondary" :aria-label="$t('disciplineTypes.removeOf', { type: type.name })" @click="remove(type)">
              {{ $t('disciplineTypes.remove') }}
            </button>
          </span>
        </li>
      </ul>
      <RouterLink :to="{ name: 'newDisciplineType' }" class="button add" data-testid="new-type">{{ $t('disciplineTypes.new') }}</RouterLink>
    </section>
    <p v-else-if="!error" class="muted small">{{ $t('common.loading') }}</p>
  </main>
</template>

<style scoped>
.types-page {
  max-width: 760px;
}
.types {
  list-style: none;
  margin: 0 0 16px;
  padding: 0;
}
.type {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 0;
  border-bottom: 1px solid var(--border);
}
.type-name {
  font-weight: 600;
}
.buttons {
  display: flex;
  gap: 8px;
}
.buttons > * {
  margin: 0;
}
.problems {
  margin: 0 0 12px;
  padding-left: 28px;
}
.small {
  font-size: 0.85em;
}
</style>
