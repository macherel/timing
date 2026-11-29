<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import type { EventType } from '../types';
import { loadEventTypes } from '../eventTypes';

/**
 * The types of event (/types, administration): named settings to give an event, when it is created on the
 * home page or from its settings page, as a copy. Each can be changed (on its own page) or removed; a new one is added
 * from the defaults or from the settings of an event.
 */
const { t } = useI18n();

const types = ref<EventType[]>([]);
const problems = ref<string[]>([]);
const loaded = ref(false);
const error = ref<string | null>(null);

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function load(): Promise<void> {
  try {
    ({ types: types.value, problems: problems.value } = await loadEventTypes());
    loaded.value = true;
    error.value = null;
  } catch (e) {
    error.value = t('eventTypes.loadError', { error: errorText(e) });
  }
}
onMounted(load);

/** A summary of the settings of a type: what it measures, and its attempts. */
function summary(type: EventType): string {
  const { measure = 'time', attempts, attemptsPerDistance } = type.settings;
  const parts = [t(`settings.measure.${measure}`)];
  parts.push(attempts === null ? t('eventTypes.unlimitedAttempts') : t('eventTypes.attempts', attempts));
  if (measure === 'distance' && attemptsPerDistance != null) parts.push(t('eventTypes.attemptsPerDistance', attemptsPerDistance));
  return parts.join(' · ');
}

async function remove(type: EventType): Promise<void> {
  if (!confirm(t('eventTypes.confirmRemove', { type: type.name }))) return;
  try {
    const response = await fetch(`/api/event-types/${encodeURIComponent(type.name)}`, { method: 'DELETE' });
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error(body?.problems?.join(' ') ?? `HTTP ${response.status}`);
  } catch (e) {
    error.value = t('eventTypes.removeError', { error: errorText(e) });
    return;
  }
  await load();
}
</script>

<template>
  <main class="page types-page">
    <p class="muted">{{ $t('eventTypes.intro') }}</p>
    <p v-if="error" class="alert error">{{ error }}</p>
    <ul v-if="problems.length > 0" class="alert warn problems" data-testid="type-problems">
      <li v-for="problem in problems" :key="problem">{{ problem }}</li>
    </ul>
    <section v-if="loaded" class="card">
      <p v-if="types.length === 0" class="muted">{{ $t('eventTypes.none') }}</p>
      <ul v-else class="types" data-testid="types">
        <li v-for="type in types" :key="type.name" class="type">
          <div>
            <RouterLink :to="{ name: 'eventType', params: { type: type.name } }" class="type-name">{{ type.name }}</RouterLink>
            <div class="muted small">{{ summary(type) }}</div>
          </div>
          <span class="buttons">
            <RouterLink :to="{ name: 'eventType', params: { type: type.name } }" class="button secondary">{{ $t('eventTypes.edit') }}</RouterLink>
            <button type="button" class="secondary" :aria-label="$t('eventTypes.removeOf', { type: type.name })" @click="remove(type)">
              {{ $t('eventTypes.remove') }}
            </button>
          </span>
        </li>
      </ul>
      <RouterLink :to="{ name: 'newEventType' }" class="button add" data-testid="new-type">{{ $t('eventTypes.new') }}</RouterLink>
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
