<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { competitionPath, errorText } from '../../api';
import { adminLocked, putAsAdmin } from '../../adminLock';
import { loadCompetitions } from '../../selection';

/**
 * The globe on the row of a competition, beside its padlock: a click publishes it on the public mirror, once confirmed,
 * or withdraws it. While the administration is locked, it only shows that a competition is published; without a mirror on
 * this computer (`available`), the published ones can only be withdrawn.
 */
const props = defineProps<{ competition: string; published: boolean; available: boolean }>();
const emit = defineEmits<{ change: [] }>();
const { t } = useI18n();

const saving = ref(false);
const label = computed(() =>
  adminLocked.value ? t('competitionGlobe.published') : t(props.published ? 'competitionGlobe.withdraw' : 'competitionGlobe.publish', { competition: props.competition }),
);
const title = computed(() => (adminLocked.value ? label.value : `${label.value}\n${t(props.published ? 'competitionGlobe.publishedHint' : 'competitionGlobe.publishHint')}`));

async function toggle(): Promise<void> {
  if (!props.published && !confirm(t('competitionGlobe.confirm', { competition: props.competition }))) return;
  saving.value = true;
  try {
    await putAsAdmin(competitionPath(props.competition, 'published'), { published: !props.published });
    await loadCompetitions();
    emit('change');
  } catch (e) {
    alert(t('competitionGlobe.error', { error: errorText(e) }));
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <component
    :is="adminLocked ? 'span' : 'button'"
    v-if="published || (available && !adminLocked)"
    v-bind="adminLocked ? { role: 'img' } : { type: 'button', disabled: saving }"
    class="competition-mark competition-globe"
    :class="{ on: published }"
    :title="title"
    :aria-label="label"
    @click="adminLocked || toggle()"
  >
    <svg viewBox="0 0 16 16" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
      <circle cx="8" cy="8" r="6.2" />
      <ellipse cx="8" cy="8" rx="2.7" ry="6.2" />
      <path d="M2.2 6h11.6M2.2 10h11.6" />
    </svg>
  </component>
</template>

<style scoped>
.competition-mark.competition-globe.on {
  color: var(--ok);
}
</style>
