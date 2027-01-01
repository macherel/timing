import { computed, onUnmounted, ref, type Ref } from 'vue';
import { t } from '../i18n';
import { showDateTime } from '../race/dateTime';
import { currentCompetition } from '../selection';
import type { EventSettings } from '../types';

/** Whether runs can be timed and results changed in the selected event, by its settings and its competition. */
export function useEventAccess(settings: Ref<EventSettings>) {
  // The current time, refreshed often enough that the page opens and closes on the minute
  const now = ref(Date.now());
  const clockTimer = setInterval(() => (now.value = Date.now()), 5_000);
  onUnmounted(() => clearInterval(clockTimer));

  // Why the start - end period closes the event now, or null when it is within the period
  const outsidePeriod = computed(() => {
    const { start, end } = settings.value;
    if (start && now.value < Date.parse(start)) return t('race.reason.notStarted', { date: showDateTime(start) });
    if (end && now.value >= Date.parse(end)) return t('race.reason.ended', { date: showDateTime(end) });
    return null;
  });

  // Why runs and result changes are disabled (locked, or outside the period unless access is open), or null.
  // The backend checks it too: this only avoids offering actions that would be refused.
  const closedReason = computed(() => {
    if (currentCompetition.value?.locked) return t('race.reason.competitionLocked');
    if (settings.value.access === 'locked') return t('race.reason.locked');
    if (settings.value.access === 'open') return null;
    return outsidePeriod.value;
  });
  // Open although the period would close it: shown as a reminder, so it is not left open by mistake
  const forcedOpen = computed(() => !currentCompetition.value?.locked && settings.value.access === 'open' && outsidePeriod.value !== null);

  return { closedReason, forcedOpen, outsidePeriod };
}
