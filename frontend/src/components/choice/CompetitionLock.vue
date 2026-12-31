<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { adminLocked } from '../../adminLock';
import { loadCompetitions } from '../../selection';

/**
 * The padlock on the row of a competition: a click locks the whole competition, or unlocks it, at once, whatever the
 * period and the access of its events, which are kept for when it is unlocked. While the administration is locked, it
 * only shows that a competition is locked.
 */
const props = defineProps<{ competition: string; locked: boolean }>();
const { t } = useI18n();

const saving = ref(false);
const title = computed(() => {
  if (adminLocked.value) return t('competitionLock.locked');
  const [action, hint] = props.locked ? ['unlock', 'lockedHint'] : ['lock', 'lockHint'];
  return `${t(`competitionLock.${action}`, { competition: props.competition })}\n${t(`competitionLock.${hint}`)}`;
});

async function toggle(): Promise<void> {
  saving.value = true;
  try {
    const response = await fetch(`/api/competitions/${encodeURIComponent(props.competition)}/lock`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ locked: !props.locked }),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new Error(body?.problems?.join(' ') ?? `HTTP ${response.status}`);
    }
    await loadCompetitions();
  } catch (e) {
    alert(t('competitionLock.error', { error: e instanceof Error ? e.message : String(e) }));
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <component
    :is="adminLocked ? 'span' : 'button'"
    v-if="locked || !adminLocked"
    v-bind="adminLocked ? { role: 'img' } : { type: 'button', disabled: saving }"
    class="competition-lock"
    :class="{ locked }"
    :title="title"
    :aria-label="adminLocked ? title : $t(locked ? 'competitionLock.unlock' : 'competitionLock.lock', { competition })"
    @click="adminLocked || toggle()"
  >
    <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true">
      <rect x="3" y="7" width="10" height="7" rx="1.5" fill="currentColor" />
      <path :d="locked ? 'M5 7V5a3 3 0 0 1 6 0v2' : 'M5 7V5a3 3 0 0 1 5.8-1'" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
    </svg>
  </component>
</template>

<style scoped>
/* Faded while the competition is not locked, as the padlock of the administration */
.competition-lock {
  display: inline-flex;
  align-items: center;
  margin: 0;
  padding: 0 16px;
  border: none;
  border-radius: 0;
  background: transparent;
  color: var(--text-muted);
}
.competition-lock svg {
  opacity: 0.4;
}
.competition-lock.locked {
  color: var(--warn);
}
.competition-lock.locked svg,
button.competition-lock:hover svg,
button.competition-lock:focus-visible svg {
  opacity: 1;
}
button.competition-lock:hover,
button.competition-lock:focus-visible {
  background: var(--accent-bg);
  outline: none;
}
</style>
