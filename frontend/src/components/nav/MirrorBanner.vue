<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { interruptedSince } from '../../mirrorLink';
import { serverNow } from '../../serverClock';
import { showDay, showTime } from '../../race/dateTime';

/**
 * On the public mirror, below the title: the connection to the competition is lost, and until when the page is up to
 * date. After half a day, the competition is over rather than cut: only the date is told, discreetly.
 */
const RECENT_MS = 12 * 3600_000;

const { t, locale } = useI18n();
const now = ref(serverNow());
const timer = setInterval(() => (now.value = serverNow()), 60_000);
onUnmounted(() => clearInterval(timer));

const recent = computed(() => interruptedSince.value !== null && now.value - Date.parse(interruptedSince.value) < RECENT_MS);
const text = computed(() => {
  if (!interruptedSince.value) return '';
  const date = new Date(interruptedSince.value);
  const time = showTime(date, locale.value);
  return recent.value ? t('mirrorBanner.interrupted', { time }) : t('mirrorBanner.last', { day: showDay(date, locale.value), time });
});
</script>

<template>
  <p v-if="interruptedSince" class="mirror-banner" :class="{ recent }" role="status" data-testid="mirror-banner">{{ text }}</p>
</template>

<style scoped>
/* A line of its own in the title bar, in the colours of the page whatever those of the bar */
.mirror-banner {
  grid-column: 1 / -1;
  order: 4;
  flex: 1 0 100%;
  box-sizing: border-box;
  margin: 0;
  padding: 4px 12px;
  border-radius: 6px;
  background: var(--page-surface);
  color: var(--page-text-muted);
  font-size: 0.85em;
  text-align: center;
}
.mirror-banner.recent {
  background: linear-gradient(var(--warn-bg), var(--warn-bg)), var(--page-surface);
  color: var(--page-text-h);
}
</style>
