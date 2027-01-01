import { computed, ref, watch, type Ref } from 'vue';
import { duelsJustWon, duelsOnLines, type Announcement } from '../race/announcements';
import { podiumOf } from '../race/finals';
import { takenParticipants } from '../race/takenParticipants';
import { competitionName, event } from '../selection';
import type { EventSettings, Finals, LiveInstance } from '../types';

/**
 * The announcements of finals on the whole screen, one after the other: each duel once formed (each time), and its
 * winner. Not those of what was there already when the page opened (or showed this event): only what happens while it
 * is open
 */
export function useAnnouncements(finals: Ref<Finals | null>, settings: Ref<EventSettings>, instances: Ref<LiveInstance[]>, liveLoaded: Ref<boolean>) {
  const announcements = ref<Announcement[]>([]);
  // The winners announced
  const announced = new Set<string>();
  // The finalists selected on a race page, ready or running, as the race pages see them to wait for the announcement of
  // their duel (a card of a line can show the last result of a finalist still selected)
  const duelBibs = computed(() => new Set(takenParticipants(instances.value, competitionName.value, event.value ?? '', { line: null, bib: null }).keys()));
  // The finalists of the duels formed on the lines: their duel starts. The lines show them from the start of its
  // announcement, ready at its end
  const startedDuelBibs = computed(() =>
    !finals.value || finals.value.problem
      ? new Set<string>()
      : new Set(duelsOnLines(finals.value, duelBibs.value).flatMap(({ duel }) => duel.sides.map((side) => side.bib!))),
  );
  // The duels formed at the last update: one is announced again once formed again
  let formed = new Set<string>();
  let watchedEvent: string | null = null;
  const eventKey = () => `${competitionName.value}\n${event.value}`;
  function announce(found: Announcement[]): void {
    for (const announcement of found) {
      if (announced.has(announcement.key)) continue;
      // Not announced later either when the setting is turned on
      announced.add(announcement.key);
      if (settings.value.announcements) announcements.value.push(announcement);
    }
  }
  watch([finals, duelBibs, liveLoaded], ([current]) => {
    if (!current || current.problem || !liveLoaded.value) return;
    const found = duelsOnLines(current, duelBibs.value);
    const before = formed;
    formed = new Set(found.map(({ key }) => key));
    if (watchedEvent !== eventKey()) {
      watchedEvent = eventKey();
      announced.clear();
      announcements.value = [];
      return;
    }
    for (const announcement of found) {
      if (before.has(announcement.key) || !settings.value.announcements) continue;
      // Once: one formed again before its turn came is not announced twice
      if (!announcements.value.some(({ key }) => key === announcement.key)) announcements.value.push(announcement);
    }
  });
  watch(finals, (current, previous) => {
    if (!current || !previous || watchedEvent !== eventKey()) return;
    announce(duelsJustWon(previous, current));
    // Not again for a result changed once the finals are over
    if (previous.current !== null || current.current !== null) podiumAnimated.value = current.current === null && settings.value.announcements;
  });
  // The podium, once the finals are over and their last winner announced. Animated as the announcements: when the finals get
  // over while the page is open, unless they are turned off
  const podiumAnimated = ref(false);
  const showPodium = computed(() => !!finals.value && podiumOf(finals.value).length > 0 && announcements.value.length === 0);
  watch([competitionName, event], () => {
    watchedEvent = null;
    podiumAnimated.value = false;
    announcements.value = [];
  });
  // Those waiting are dropped when the setting is turned off
  watch(
    () => settings.value.announcements, (on) => {
    if (on) return;
    announcements.value = [];
    podiumAnimated.value = false;
  });

  return { announcements, startedDuelBibs, podiumAnimated, showPodium };
}
