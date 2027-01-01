import { computed, onUnmounted, ref, watch, type Ref } from 'vue';
import { t } from '../i18n';
import { animationSecondsOf, duelsOnLines } from '../race/announcements';
import { awaitedOpponents, currentDuels, duelSide, openDuels } from '../race/finals';
import { competitionName, event } from '../selection';
import type { DuelSide, EventSettings, Finals, Participant, RunState } from '../types';

/**
 * On the race page of finals: who can be chosen, the duel of the participant selected, and what their start waits for
 * (their opponent, or the end of the announcement of their duel on the live page).
 */
export function useRaceDuels({
  finals,
  settings,
  selected,
  run,
  locked,
  takenBibs,
  liveLoaded,
}: {
  finals: Ref<Finals | null>;
  settings: Ref<EventSettings>;
  selected: Ref<Participant | null>;
  // The run of the line of the page, and whether there is one
  run: Ref<RunState>;
  locked: Ref<boolean>;
  // The participants on the other lines and race pages, once known
  takenBibs: Ref<ReadonlyMap<string, unknown>>;
  liveLoaded: Ref<boolean>;
}) {
  // In a round robin, the duel chosen for the participant selected, null until the operator chooses one
  const chosenDuel = ref<string | null>(null);
  watch(selected, () => (chosenDuel.value = null), { flush: 'sync' });
  // The finalists of the current round
  const roundBibs = computed(() => new Set(finals.value ? currentDuels(finals.value).flatMap((duel) => duel.sides.map((side) => side.bib)) : []));
  // The duels the participant selected can run now: two at first in a round robin, to choose from
  const selectedDuels = computed(() => (finals.value && selected.value ? openDuels(finals.value, selected.value.bib) : []));
  // Not asked when the start waits for the opponent: the first of them to be ready makes the duel, whoever was chosen
  const choosesOpponent = computed(() => selectedDuels.value.length > 1 && !(settings.value.waitForOpponent && settings.value.measure === 'time'));
  // Their duel: that of the run on the line, else the one chosen, else the likely one
  const selectedDuel = computed(() => {
    if (!finals.value || !selected.value) return null;
    const current = run.value;
    const wanted = current.status !== 'idle' && current.participant.bib === selected.value.bib ? current.duel : chosenDuel.value;
    return selectedDuels.value.find(({ duel }) => duel.id === wanted) ?? duelSide(finals.value, selected.value.bib, new Set(takenBibs.value.keys()));
  });
  // The opponents of the finalists taken on the other lines, highlighted to be chosen here, with who they meet. Also while
  // another participant is selected here, e.g. the one of another duel. Not once one of these opponents is selected
  // here, nor during a run
  const awaitedSides = computed(() => {
    const opponents = finals.value && !locked.value ? awaitedOpponents(finals.value, takenBibs.value.keys()) : new Map<string, DuelSide>();
    return selected.value && opponents.has(selected.value.bib) ? new Map<string, DuelSide>() : opponents;
  });
  const awaited = computed(() => new Map([...awaitedSides.value].map(([bib, { bib: of, name }]) => [bib, t('finals.opponentOf', { bib: of, name })])));
  const finalsBlocked = computed(() => {
    const participant = selected.value;
    if (!finals.value || !participant || selectedDuel.value?.side.canRun) return null;
    return t('finals.noRun', { bib: participant.bib, name: participant.name });
  });
  // The duels formed, as the live page sees them: their two finalists on lines (selected, ready or running). The live page
  // announces each one once formed, and its finalists can only get ready once that announcement is over. Not one formed
  // already when the page opened
  const duelBibs = computed(() => new Set([...takenBibs.value.keys(), ...(selected.value ? [selected.value.bib] : [])]));
  const formedDuels = computed(() => (finals.value ? duelsOnLines(finals.value, duelBibs.value).map(({ duel }) => duel.id) : []));
  // The duels being announced, by id
  const announcing = ref(new Set<string>());
  const announcingTimers = new Map<string, ReturnType<typeof setTimeout>>();
  let formedBefore: Set<string> | null = null;
  function stopAnnouncing(): void {
    announcingTimers.forEach(clearTimeout);
    announcingTimers.clear();
    announcing.value = new Set();
  }
  watch([formedDuels, liveLoaded], ([ids]) => {
    if (!finals.value || !liveLoaded.value) {
      formedBefore = null;
      return;
    }
    const before = formedBefore;
    formedBefore = new Set(ids);
    if (!before || settings.value.announcements === false) return;
    for (const id of ids.filter((id) => !before.has(id))) {
      clearTimeout(announcingTimers.get(id));
      announcing.value = new Set([...announcing.value, id]);
      announcingTimers.set(
        id,
        setTimeout(() => {
          announcingTimers.delete(id);
          announcing.value = new Set([...announcing.value].filter((other) => other !== id));
        }, animationSecondsOf(settings.value).duel * 1000),
      );
    }
  });
  watch([competitionName, event], () => {
    formedBefore = null;
    stopAnnouncing();
  });
  onUnmounted(stopAnnouncing);
  // Why the finalist selected cannot get ready yet: when the start waits for the opponent, until they are on another line
  // (one of the two of a round robin, when no duel is chosen), then while their duel is announced. The operator can allow
  // it anyway, e.g. when the page of the opponent has a problem: until another participant is selected or a run starts
  const forcedBib = ref<string | null>(null);
  watch([selected, locked], () => (forcedBib.value = null));
  // Allowed to start without their opponent: they do not wait for them once ready, and the live pages show them at once
  const alone = computed(() => forcedBib.value !== null && forcedBib.value === selected.value?.bib);
  const duelBlocked = computed(() => {
    const own = selectedDuel.value;
    if (!finals.value || !own || !own.side.canRun || locked.value || forcedBib.value === selected.value?.bib) return null;
    const candidates = chosenDuel.value ? [own] : selectedDuels.value;
    const absent = candidates.every(({ opponent }) => opponent.canRun && !takenBibs.value.has(opponent.bib!));
    if (settings.value.measure === 'time' && settings.value.waitForOpponent && candidates.length > 0 && absent) {
      return t('finals.opponentNotOnLine', { who: candidates.map(({ opponent }) => `${opponent.bib} ${opponent.name}`).join(' / ') });
    }
    return announcing.value.has(own.duel.id) ? t('finals.announcing') : null;
  });

  return { roundBibs, selectedDuels, choosesOpponent, selectedDuel, awaitedSides, awaited, finalsBlocked, duelBlocked, forcedBib, alone, chosenDuel };
}
