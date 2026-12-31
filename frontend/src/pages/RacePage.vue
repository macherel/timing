<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { onBeforeRouteLeave } from 'vue-router';
import type {
  DuelSide,
  EventSettings,
  LineRun,
  LinesResponse,
  LiveInstance,
  RunStatus,
  Participant,
  ParticipantsResponse,
  ResultsResponse,
  RunResult,
  RunState,
  ServerMessage,
} from '../types';
import { useRaceSocket } from '../composables/useRaceSocket';
import { useFocusAlert } from '../composables/useFocusAlert';
import ParticipantPicker from '../components/race/ParticipantPicker.vue';
import { countsAsAttempt, eliminatedAt, recentRunsOf, sameRun } from '../race/results';
import { claimManualLine, manualLine } from '../race/manualLine';
import { takenParticipants, type TakenBy } from '../race/takenParticipants';
import RunPanel from '../components/race/RunPanel.vue';
import FinalsBracket from '../components/race/FinalsBracket.vue';
import { useFinals } from '../composables/useFinals';
import { awaitedOpponents, currentDuels, duelJustOver, duelSide, openDuels, roundLabel, unrankedBibs } from '../race/finals';
import UnrankedMark from '../components/race/UnrankedMark.vue';
import { animationSecondsOf, duelsOnLines } from '../race/announcements';
import RecentRuns from '../components/race/RecentRuns.vue';
import { showDateTime } from '../race/dateTime';
import { isModifierKey, keyLabel } from '../race/keys';
import { useWakeLock } from '../composables/useWakeLock';
import RulesButton from '../components/race/RulesButton.vue';
import {
  currentCompetition,
  event,
  eventExists,
  competitionName,
  competitionsError,
  competitionsLoaded,
  loadCompetitions,
  pageLock,
  select,
  selectedLine,
  selectLine,
  selectionLock,
} from '../selection';

const { t, locale } = useI18n();

const loadError = ref<string | null>(null);

const participants = ref<Participant[]>([]);
const problems = ref<string[]>([]);
const NO_SETTINGS: EventSettings = {
  measure: 'time',
  attempts: null,
  start: null,
  end: null,
  access: 'auto',
  best: 'shortest',
  precision: 'hundredth',
  rounding: 'up',
  recentRuns: 3,
  resultRows: 5,
  trigger: 'gates',
  triggerKey: 'Space',
  focusFlash: true,
  focusSound: true,
};
const settings = ref<EventSettings>({ ...NO_SETTINGS });
// The competition and event whose settings are loaded: until then, whether it is timed by hand is not known
const settingsOf = ref<string | null>(null);
const eventKey = () => `${competitionName.value}\n${event.value}`;
const settingsKnown = computed(() => !eventExists.value || settingsOf.value === eventKey());
// What a run of the event measures: a time, or a distance typed by the operator
const measure = computed(() => settings.value.measure ?? 'time');
const isDistance = computed(() => measure.value === 'distance');
// An event timed by hand runs on the manual line of this computer, with the space bar, and so does one that measures
// a distance (without key): no line to choose
const manual = computed(() => eventExists.value && (isDistance.value || settings.value.trigger === 'keyboard'));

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
const loadingParticipants = ref(false);
const selected = ref<Participant | null>(null);
const picker = ref<InstanceType<typeof ParticipantPicker> | null>(null);

// The lines of this computer and their runs are kept by the backend and pushed to every open page
const lines = ref<LineRun[]>([]);
const linesLoaded = ref(false);
// The name of this computer, as written with each result beside its line
const computer = ref<string | null>(null);
// A line can start runs when it is enabled and the app listens to its start and finish devices. Any line can be chosen
// though, to edit its results, or to invalidate a run in progress after a device is unplugged
// The lines of config.yaml, to choose from for an event timed by the gates (the manual line is not one of them)
const gateLines = computed(() => lines.value.filter((item) => !item.manual));
const readyLines = computed(() => gateLines.value.filter((item) => item.ready));
// Why a line cannot start a run, or null when it can
const notReadyReason = (item: LineRun) =>
  item.ready ? null : item.enabled ? t('race.lineNotReady') : t('race.lineDisabled');
// Green: ready and free; orange or green: a participant is ready or running; red: no run can start
const dotClass = (item: LineRun) => (item.run.status !== 'idle' ? item.run.status : item.ready ? 'idle' : 'unusable');
// The manual line of this tab (see manualLine), taken once the page times by hand or measures a distance. Not listed by
// the backend until a run used it: idle until then
watch(manual, (isManual) => isManual && claimManualLine(), { immediate: true });
const manualLineRun = computed<LineRun | null>(() => {
  const name = manualLine.value;
  if (name === null || !linesLoaded.value) return null;
  return lines.value.find((l) => l.line === name) ?? { line: name, enabled: true, ready: true, manual: true, run: { status: 'idle' }, lastResult: null };
});
// The line this page times on: the manual line of this tab for an event timed by hand or measuring a distance,
// otherwise the one chosen in this tab. None is chosen for the user: until they choose one, the page only shows the
// lines to choose from
const line = computed(() =>
  manual.value ? manualLineRun.value : (gateLines.value.find((l) => l.line === selectedLine.value) ?? null),
);
const startBlocked = computed(() => (line.value ? notReadyReason(line.value) : null));
// A chosen line removed from config.yaml is let go, back to the choice of a line: the page never moves to another line
// by itself
watch([line, linesLoaded], ([current, loaded]) => {
  if (!current && loaded && selectedLine.value && !manual.value) leaveLine();
});
const run = computed<RunState>(() => line.value?.run ?? { status: 'idle' });
const results = ref<RunResult[]>([]);
const lastResult = ref<RunResult | null>(null);
const busy = ref(false);
// While a participant is ready or running on the line, the competition, event and participant cannot change
const locked = computed(() => run.value.status !== 'idle');
watch(
  [locked, locale],
  ([isLocked]) => {
    selectionLock.value = isLocked ? t('race.runInProgress') : null;
    pageLock.value = isLocked ? t('race.pageLocked') : null;
  },
  { immediate: true },
);
onUnmounted(() => {
  selectionLock.value = null;
  pageLock.value = null;
});
// Nor can the page be left for another one until the run ends (the menu and the race / live switch are disabled; this
// also stops the back button of the browser), which the page says for a while
const PAGE_LOCK_NOTICE_MS = 4000;
const pageLockNotice = ref(false);
let pageLockTimer: ReturnType<typeof setTimeout> | undefined;
onBeforeRouteLeave(() => {
  if (!locked.value) return true;
  pageLockNotice.value = true;
  clearTimeout(pageLockTimer);
  pageLockTimer = setTimeout(() => (pageLockNotice.value = false), PAGE_LOCK_NOTICE_MS);
  return false;
});
watch(locked, (isLocked) => isLocked || (pageLockNotice.value = false));
onUnmounted(() => clearTimeout(pageLockTimer));

// The page alerts that it lost the focus during the run, as the settings of the event say (both by default)
const { alerting: focusAlerting, flashing: focusFlashing } = useFocusAlert(
  () => locked.value,
  () => ({ flash: settings.value.focusFlash ?? true, sound: settings.value.focusSound ?? true }),
  () => t('race.focusLostTitle'),
);
// The screen stays on, and the computer awake, while a participant is ready or running on the line
useWakeLock(() => locked.value);
// What every race page of this computer and of the synced ones shows, pushed by the backend (see the live page)
const instances = ref<LiveInstance[]>([]);
const liveLoaded = ref(false);
async function loadLive(): Promise<void> {
  try {
    instances.value = (await getJson<{ instances: LiveInstance[] }>('/api/live')).instances;
    liveLoaded.value = true;
  } catch {
    // Only used to tell the participants taken elsewhere: the next update brings them
  }
}
// The participant selected here before: the live updates say they still are, until they follow
const previousBib = ref<string | null>(null);
watch(selected, (_, before) => before && (previousBib.value = before.bib), { flush: 'sync' });
// The participants of the event already selected on another race page, or ready or running on another line, here or
// on a synced computer: they cannot be selected here, a participant runs on one line at a time
const takenBibs = computed<Map<string, TakenBy>>(() =>
  eventExists.value
    ? takenParticipants(instances.value, competitionName.value, event.value, {
        line: line.value?.line ?? null,
        bib: selected.value?.bib ?? null,
        previous: previousBib.value,
      })
    : new Map(),
);
// Where each of them is taken, to show in the list of the participants
const takenLabels = computed(
  () =>
    new Map(
      [...takenBibs.value].map(([bib, by]) => [
        bib,
        by.line ? t('picker.takenOn', { line: by.line, computer: by.computer }) : t('picker.takenBy', { computer: by.computer }),
      ]),
    ),
);
// Why the participant selected here cannot get ready: taken elsewhere meanwhile (selected at the same time), or null
const selectedTaken = computed(() => {
  const participant = selected.value;
  const where = participant ? takenLabels.value.get(participant.bib) : undefined;
  return participant && where ? t('race.participantTaken', { bib: participant.bib, name: participant.name, where }) : null;
});
// Quick selection from the last runs: a participant of the participant files, while no run is in progress
const participantBibs = computed(() => new Set(participants.value.map((p) => p.bib)));
function selectByBib(bib: string, duel?: string): void {
  if (locked.value || takenBibs.value.has(bib)) return;
  selected.value = participants.value.find((p) => p.bib === bib) ?? selected.value;
  chosenDuel.value = duel ?? null;
}
// In a round robin, the duel chosen for the participant selected, null until the operator chooses one
const chosenDuel = ref<string | null>(null);
watch(selected, () => (chosenDuel.value = null), { flush: 'sync' });
// Finals: their duels, null for an event won by its ranking. Only the finalists of the current round can be chosen (those
// who have no run left in it are shown as done); the others can be opened from the last runs or the bracket, to change
// their results
const { finals, error: finalsError, loadFinals, onFinalsMessage } = useFinals();
// The finalists without a place of their own, marked after their name
const unranked = computed(() => unrankedBibs(finals.value));
watch(finals, (current, previous) => {
  if (!current) return;
  participants.value = current.finalists.map(({ bib, name, category }) => ({ bib, name, category }));
  // A duel over frees the line for the next one. A participant opened later, to change their results, stays
  if (previous && selected.value && !locked.value && duelJustOver(previous, current, selected.value.bib)) selected.value = null;
});
const roundBibs = computed(() => new Set(finals.value ? currentDuels(finals.value).flatMap((duel) => duel.sides.map((side) => side.bib)) : []));
const selectable = computed(() => (finals.value ? participants.value.filter((p) => roundBibs.value.has(p.bib)) : participants.value));
// The duels the participant selected can run now: two at first in a round robin, to choose from
const selectedDuels = computed(() => (finals.value && selected.value ? openDuels(finals.value, selected.value.bib) : []));
// Not asked when the start waits for the opponent: the first of them to be ready makes the duel, whoever was chosen
const choosesOpponent = computed(() => selectedDuels.value.length > 1 && !(settings.value.waitForOpponent && measure.value === 'time'));
// Their duel: that of the run on the line, else the one chosen, else the likely one
const selectedDuel = computed(() => {
  if (!finals.value || !selected.value) return null;
  const current = run.value;
  const wanted = current.status !== 'idle' && current.participant.bib === selected.value.bib ? current.duel : chosenDuel.value;
  return selectedDuels.value.find(({ duel }) => duel.id === wanted) ?? duelSide(finals.value, selected.value.bib, new Set(takenBibs.value.keys()));
});
// The opponents of the finalists taken on the other lines, highlighted to be chosen here, with who they meet. Also while
// another participant is selected here, e.g. the one of another duel. Not once one of
// these opponents is selected here, nor during a run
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
  if (measure.value === 'time' && settings.value.waitForOpponent && candidates.length > 0 && absent) {
    return t('finals.opponentNotOnLine', { who: candidates.map(({ opponent }) => `${opponent.bib} ${opponent.name}`).join(' / ') });
  }
  return announcing.value.has(own.duel.id) ? t('finals.announcing') : null;
});
// The attempts of the participant selected: those of their duel, or those they used when they have no run left
const selectedAttempts = computed(() => {
  if (!finals.value) return settings.value.attempts;
  if (selectedDuel.value?.side.canRun) return selectedDuel.value.side.allowed;
  return participantResults.value.filter(countsAsAttempt).length || null;
});
// Bibs of the participants who used all their attempts, or all those allowed at one distance (eliminated)
const attemptsPerDistance = computed(() => (isDistance.value ? (settings.value.attemptsPerDistance ?? null) : null));
const finishedBibs = computed(() => {
  const limit = settings.value.attempts;
  const finished = new Set<string>();
  if (finals.value) return new Set(selectable.value.filter((p) => openDuels(finals.value!, p.bib).length === 0).map((p) => p.bib));
  if (limit === null && attemptsPerDistance.value === null) return finished;
  const byBib = new Map<string, RunResult[]>();
  for (const result of results.value) byBib.set(result.bib, [...(byBib.get(result.bib) ?? []), result]);
  for (const [bib, runs] of byBib) {
    if (limit !== null && runs.filter(countsAsAttempt).length >= limit) finished.add(bib);
    else if (eliminatedAt(runs, attemptsPerDistance.value) !== null) finished.add(bib);
  }
  return finished;
});
const remainingCount = computed(() => selectable.value.filter((p) => !finishedBibs.value.has(p.bib)).length);
// In finals, those of the duel of the current round, or all of them when the participant is not in it
const participantResults = computed(() =>
  results.value.filter((result) => result.bib === selected.value?.bib && (!selectedDuel.value || result.duel === selectedDuel.value.duel.id)),
);
// How many last runs are shown: as many as the event settings say, unless changed for now from the title of the
// list (until the page is reloaded, or the settings change)
const recentCountOverride = ref<number | null>(null);
const recentCount = computed(() => recentCountOverride.value ?? settings.value.recentRuns);
watch(() => settings.value.recentRuns, () => (recentCountOverride.value = null));
// The last runs of the event timed on this line of this computer, the latest first
const recentRuns = computed(() => {
  const name = line.value?.line;
  if (!name || computer.value === null) return [];
  return recentRunsOf(results.value, computer.value, name, recentCount.value);
});

// How many runs of the participant the results show at once: as many as the event settings say, unless changed
// for now from their title (until the page is reloaded, or the settings change)
const resultRowsOverride = ref<number | null>(null);
const settingsResultRows = computed(() => settings.value.resultRows ?? 5);
const resultRows = computed(() => resultRowsOverride.value ?? settingsResultRows.value);
watch(settingsResultRows, () => (resultRowsOverride.value = null));

// The last run of this line, whatever the participant: the distance suggested for the next one
const previousRun = computed(() => {
  const name = line.value?.line;
  if (!name || computer.value === null) return null;
  return recentRunsOf(results.value, computer.value, name, 1)[0] ?? null;
});

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.problems?.join(' ') ?? `HTTP ${response.status}`);
  return body;
}

const eventPath = () => `/api/competitions/${encodeURIComponent(competitionName.value)}/${encodeURIComponent(event.value)}`;
const runIsHere = () =>
  run.value.status !== 'idle' && run.value.competition === competitionName.value && run.value.event === event.value;

// Ignores the answer of a request when another one was started meanwhile (fast event changes)
let participantsRequest = 0;

async function loadResults(): Promise<void> {
  try {
    results.value = (await getJson<ResultsResponse>(`${eventPath()}/results`)).results;
    const last = lastResult.value;
    if (last) lastResult.value = results.value.find((result) => sameRun(result, last)) ?? last;
  } catch (e) {
    loadError.value = t('race.errors.loadResults', { error: errorText(e) });
  }
}

/** Shows the competition, event and participant of the run in progress on the line, e.g. started from another browser. */
function showRun(): void {
  const current = run.value;
  if (current.status === 'idle') return;
  if (current.competition !== competitionName.value || current.event !== event.value) {
    select(current.competition, current.event);
  } else if (selected.value?.bib !== current.participant.bib) {
    selected.value = participants.value.find((p) => p.bib === current.participant.bib) ?? null;
  }
}

async function loadLines(): Promise<void> {
  try {
    const response = await getJson<LinesResponse>('/api/lines');
    computer.value = response.computer;
    lines.value = response.lines;
    linesLoaded.value = true;
    showRun();
  } catch (e) {
    loadError.value = t('race.errors.loadRun', { error: errorText(e) });
  }
}

/** Sets the run of a line, as the backend reported it. */
function setRun(name: string, next: RunState): void {
  let entry = lines.value.find((l) => l.line === name);
  // The manual line of this tab, used for the first time: the list of the lines may come after
  if (!entry && name === manualLine.value) {
    lines.value.push({ line: name, enabled: true, ready: true, manual: true, run: next, lastResult: null });
    entry = lines.value.at(-1);
  }
  if (!entry) return;
  entry.run = next;
  if (entry === line.value) {
    if (next.status === 'ready') lastResult.value = null;
    showRun();
  }
}

/**
 * Back to the choice of a line. The participant selected belongs to the line left: the next line chosen would otherwise
 * show them too, here and on the live page. One ready or running is found again with their line (see showRun).
 */
function leaveLine(): void {
  selectLine('');
  selected.value = null;
}

async function chooseLine(name: string): Promise<void> {
  selectLine(name);
  lastResult.value = null;
  showRun();
  // The participant field appears with the line
  await nextTick();
  if (!selected.value) picker.value?.focus();
}

function onMessage(message: ServerMessage): void {
  onFinalsMessage(message);
  if (message.type === 'RUN_UPDATE') {
    if (message.line === line.value?.line) runReports++;
    setRun(message.line, message.run);
  } else if (message.type === 'LIVE_UPDATE') {
    instances.value = message.instances;
    liveLoaded.value = true;
  } else if (message.type === 'LINES_UPDATE') {
    lines.value = message.lines;
    showRun();
  } else if (message.type === 'RUN_RESULT' && message.competition === competitionName.value && message.event === event.value) {
    results.value = [...results.value, message.result];
    if (message.result.bib === selected.value?.bib) lastResult.value = message.result;
  } else if (message.type === 'RESULT_UPDATE' && message.competition === competitionName.value && message.event === event.value) {
    replaceResult(message.result);
  } else if (message.type === 'SETTINGS_UPDATE' && message.competition === competitionName.value && message.event === event.value) {
    settings.value = message.settings;
    // The times depend on the precision and rounding
    loadResults();
  } else if (message.type === 'COMPETITIONS_UPDATE') {
    // A competition or event was created: the lists of the title menu
    loadCompetitions();
  } else if (message.type === 'SYNC_UPDATE') {
    // Another computer added or changed files: new competitions or events, participants, settings or results
    loadCompetitions().then(() => {
      if (message.competition === competitionName.value && message.event === event.value) loadParticipants();
    });
  }
}

function replaceResult(result: RunResult): void {
  results.value = results.value.map((r) => (sameRun(r, result) ? result : r));
  if (lastResult.value && sameRun(lastResult.value, result)) lastResult.value = result;
}

/** Changes the status of a saved run (valid, invalid or disqualified). */
async function setStatus(result: RunResult, status: RunStatus): Promise<void> {
  if (status === result.status) return;
  busy.value = true;
  try {
    replaceResult(
      await getJson<RunResult>(`${eventPath()}/results`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bib: result.bib, start: result.start, status }),
      }),
    );
    loadError.value = null;
  } catch (e) {
    loadError.value = t('race.errors.changeResult', { error: errorText(e) });
  } finally {
    busy.value = false;
  }
}

// Tells the backend which competition, event, line and participant this race page shows, for the live page of every
// synced computer
function sendViewing(): void {
  send({
    type: 'VIEWING',
    competition: eventExists.value ? competitionName.value : null,
    event: eventExists.value ? event.value : null,
    line: line.value?.line ?? null,
    participant: eventExists.value && selected.value ? { bib: selected.value.bib, name: selected.value.name, ...(alone.value ? { alone: true } : {}) } : null,
  });
}
// Reloads the lines on each WebSocket (re)connection, so a run that changed while disconnected is shown
const { send } = useRaceSocket({
  onMessage,
  onConnect: () => {
    loadLines();
    loadLive();
    loadFinals();
    sendViewing();
  },
});
watch([competitionName, event, eventExists, selected, () => line.value?.line, alone], sendViewing);

// How many times the server reported the run of the line of this page: an answer older than its last report is not shown
let runReports = 0;

async function postRun(action: 'ready' | 'validate' | 'cancel' | 'invalidate' | 'disqualify', distance?: number, unlock = false): Promise<void> {
  const name = line.value?.line;
  if (!name) return;
  busy.value = true;
  const reports = runReports;
  try {
    const body = action === 'ready' ? { competition: competitionName.value, event: event.value, bib: selected.value?.bib, distance, unlock, duel: selectedDuel.value?.side.canRun ? selectedDuel.value.duel.id : undefined, alone: alone.value || undefined } : {};
    const next = await getJson<RunState>(`/api/lines/${encodeURIComponent(name)}/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    // The reports come in order, the answer may come after a newer one (in finals, the opponent got ready meanwhile)
    if (runReports === reports) setRun(name, next);
    if (action === 'ready') lastResult.value = null;
    loadError.value = null;
  } catch (e) {
    loadError.value = t(`race.errors.${action}`, { error: errorText(e) });
  } finally {
    busy.value = false;
  }
}

/**
 * A participant is disqualified without a run, e.g. absent at their start, after a confirmation: the one selected, or a
 * finalist of the bracket in their duel. A failed run is saved for them (one of their attempts; in finals, their run in
 * their duel), and they are no longer selected.
 */
async function disqualifyAbsent(bib?: string, duelId?: string): Promise<void> {
  const name = line.value?.line;
  const participant = bib === undefined ? selected.value : participants.value.find((p) => p.bib === bib);
  if (!name || !participant || !confirm(t('run.absentConfirm', { bib: participant.bib, name: participant.name }))) return;
  busy.value = true;
  try {
    const duel = duelId ?? (selectedDuel.value?.side.canRun ? selectedDuel.value.duel.id : undefined);
    await getJson<RunState>(`/api/lines/${encodeURIComponent(name)}/disqualify-absent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ competition: competitionName.value, event: event.value, bib: participant.bib, duel }),
    });
    if (selected.value?.bib === participant.bib) selected.value = null;
    loadError.value = null;
  } catch (e) {
    loadError.value = t('race.errors.absent', { error: errorText(e) });
  } finally {
    busy.value = false;
  }
}

/**
 * A finalist is qualified in their duel without a run, e.g. when their opponent does not show up, after a confirmation:
 * the one selected, or one of the bracket. They win the duel at once. With cancel, the qualification of a duel is
 * cancelled: its finalists run it again.
 */
async function qualify(bib?: string, duelId?: string, cancel = false): Promise<void> {
  const participant = bib === undefined ? selected.value : participants.value.find((p) => p.bib === bib);
  const duel = duelId ?? (selectedDuel.value?.side.canRun ? selectedDuel.value.duel.id : undefined);
  if (!participant || !duel) return;
  if (!confirm(t(cancel ? 'finals.cancelQualifiedConfirm' : 'run.qualifyConfirm', { bib: participant.bib, name: participant.name }))) return;
  busy.value = true;
  try {
    const path = `/api/competitions/${encodeURIComponent(competitionName.value)}/${encodeURIComponent(event.value)}/finals/duels/${encodeURIComponent(duel)}/qualified`;
    await getJson(path, cancel ? { method: 'DELETE' } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bib: participant.bib, line: line.value?.line }) });
    loadError.value = null;
  } catch (e) {
    loadError.value = t('race.errors.qualify', { error: errorText(e) });
  } finally {
    busy.value = false;
  }
}

// Only a participant ready to start: a run started ends invalidated or disqualified
function cancel(): void {
  postRun('cancel');
}

/**
 * Ends the running run now, saved as INVALID or DQ, after a confirmation. A distance waiting to be validated is saved
 * so at once: the operator says whether it is valid.
 */
function voidRun(action: 'invalidate' | 'disqualify'): void {
  if (run.value.status === 'ready' && run.value.distanceCm !== undefined) {
    postRun(action);
    return;
  }
  if (run.value.status !== 'running') return;
  const { bib, name } = run.value.participant;
  if (!confirm(t(action === 'disqualify' ? 'race.confirmDisqualify' : 'race.confirmInvalidate', { bib, name }))) return;
  postRun(action);
}

// The manual line is started and finished with the trigger key of the event (the space bar by default), while a
// participant is ready or running on it. The press is sent at once: the backend timestamps it on arrival, and makes it
// the start or the finish. A distance is typed: no key
const keyboardLine = computed(() => (line.value?.manual && !isDistance.value ? line.value.line : null));
// The key, by its place on the keyboard (KeyboardEvent.code), and its name to show
const triggerKey = computed(() => settings.value.triggerKey ?? 'Space');
const triggerKeyLabel = computed(() => (keyboardLine.value ? keyLabel(triggerKey.value, t) : null));
// Whether the last press of the key was taken for the run: its release is then taken too
let keyTaken = false;
// When it was last taken: the menu key opens the context menu with its own event, after its release on Windows
let keyTakenAt = 0;
const CONTEXT_MENU_DELAY_MS = 500;

const isTriggerKey = (event: KeyboardEvent) => event.code === triggerKey.value;

/** Whether typing in this element is expected (a text field), so the press is left to it. */
function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target instanceof HTMLTextAreaElement) return true;
  return target instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'reset'].includes(target.type);
}

function onKeyDown(event: KeyboardEvent): void {
  const name = keyboardLine.value;
  if (!name || !isTriggerKey(event) || run.value.status === 'idle' || isTextField(event.target)) return;
  // Neither clicks a focused button nor scrolls the page
  event.preventDefault();
  keyTaken = true;
  keyTakenAt = Date.now();
  if (event.repeat) return;
  // A shortcut (Ctrl + the key…) is not a press, unless the key is a modifier itself
  if (!isModifierKey(event.code) && (event.ctrlKey || event.altKey || event.metaKey)) return;
  pressKey(name);
}

// A focused button is clicked when the space bar is released, Alt shows the menu of the browser: not when the press was
// taken for the run
function onKeyUp(event: KeyboardEvent): void {
  if (!isTriggerKey(event) || !keyTaken) return;
  keyTaken = false;
  keyTakenAt = Date.now();
  event.preventDefault();
}

// The context menu opened by the menu key, when it is the trigger key and its press was just taken for the run
function onContextMenu(event: MouseEvent): void {
  if (triggerKey.value === 'ContextMenu' && (keyTaken || Date.now() - keyTakenAt < CONTEXT_MENU_DELAY_MS)) event.preventDefault();
}

async function pressKey(name: string): Promise<void> {
  try {
    // The run is updated by the RUN_UPDATE message, in the order of the presses (two answers may come in any order)
    await getJson<RunState>(`/api/lines/${encodeURIComponent(name)}/key`, { method: 'POST' });
    loadError.value = null;
  } catch (e) {
    loadError.value = t('race.errors.key', { error: errorText(e) });
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  window.addEventListener('contextmenu', onContextMenu, true);
});
onUnmounted(() => {
  window.removeEventListener('keydown', onKeyDown, true);
  window.removeEventListener('keyup', onKeyUp, true);
  window.removeEventListener('contextmenu', onContextMenu, true);
});

async function loadParticipants(): Promise<void> {
  const request = ++participantsRequest;
  if (!eventExists.value) {
    participants.value = [];
    problems.value = [];
    settings.value = { ...NO_SETTINGS };
    results.value = [];
    selected.value = null;
    return;
  }

  loadingParticipants.value = true;
  try {
    const [list] = await Promise.all([getJson<ParticipantsResponse>(`${eventPath()}/participants`), loadResults()]);
    if (request !== participantsRequest) return;
    participants.value = list.participants;
    problems.value = list.problems;
    settings.value = list.settings;
    settingsOf.value = eventKey();
    loadError.value = null;
    // The participant of a run in progress here, or else the one selected before a reload when still in the list
    const wanted = runIsHere() && run.value.status !== 'idle' ? run.value.participant : selected.value;
    selected.value = list.participants.find((p) => p.bib === wanted?.bib && p.name === wanted?.name) ?? null;
  } catch (e) {
    if (request !== participantsRequest) return;
    loadError.value = t('race.errors.loadParticipants', { error: errorText(e) });
  } finally {
    if (request === participantsRequest) loadingParticipants.value = false;
  }
  await nextTick();
  if (!selected.value) picker.value?.focus();
}

async function reload(): Promise<void> {
  await loadCompetitions();
  await loadParticipants();
}

watch([competitionName, event], () => {
  selected.value = null;
  loadParticipants();
});
watch(selected, () => (lastResult.value = null));

onMounted(reload);
</script>

<template>
  <main class="page">
    <div v-if="focusAlerting" class="focus-alert" :class="{ flashing: focusFlashing }" role="alert" data-testid="focus-alert">
      <p>{{ $t('race.focusLost') }}</p>
    </div>
    <p v-if="loadError || competitionsError || finalsError" class="alert error">{{ loadError ?? competitionsError ?? finalsError }}</p>
    <p v-if="pageLockNotice && locked" class="alert warn" data-testid="page-locked">{{ $t('race.pageLocked') }}</p>

    <i18n-t v-if="linesLoaded && settingsKnown && !manual && gateLines.length === 0" keypath="race.noLine" tag="p" class="alert warn">
      <template #config><RouterLink to="/config">{{ $t('pages.config') }}</RouterLink></template>
    </i18n-t>
    <section v-else-if="linesLoaded && settingsKnown && !line" class="line-choice" data-testid="line-choice">
      <h2>{{ $t('race.chooseLine') }}</h2>
      <i18n-t v-if="readyLines.length === 0" keypath="race.noReadyLine" tag="p" class="alert warn">
        <template #config><RouterLink to="/config">{{ $t('pages.config') }}</RouterLink></template>
      </i18n-t>
      <div class="line-cards">
        <button
          v-for="item in gateLines"
          :key="item.line"
          type="button"
          class="line-card"
          :class="{ blocked: !item.ready && item.run.status === 'idle' }"
          :title="notReadyReason(item) ?? undefined"
          @click="chooseLine(item.line)"
        >
          <span class="line-card-name"><span class="dot" :class="dotClass(item)"></span>{{ item.line }}</span>
          <span class="muted small">
            <template v-if="item.run.status !== 'idle'">{{ $t(`race.lineState.${item.run.status}`) }} · {{ item.run.participant.bib }} {{ item.run.participant.name }}</template>
            <template v-else-if="item.ready">{{ $t('race.lineState.idle') }}</template>
            <template v-else>&nbsp;</template>
          </span>
        </button>
      </div>
    </section>
    <div v-else-if="line" class="line-bar">
    <button v-if="!manual" type="button" class="secondary icon back" :title="$t('race.backToLines')" :aria-label="$t('race.backToLines')" @click="leaveLine">
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" /></svg>
    </button>
    <p class="line-name" data-testid="current-line">
      <span class="dot" :class="dotClass(line)" :title="notReadyReason(line) ?? $t(`race.lineState.${line.run.status}`)"></span>
      {{ line.line }}
    </p>
    <!-- Not during a run timed by the keyboard: the PDF of the rules would take the key -->
    <RulesButton :competition="competitionName" :event="eventExists ? event : null" :disabled="locked && settings.trigger === 'keyboard'" />
    </div>

    <template v-if="line">
    <p v-if="startBlocked && run.status === 'idle'" class="alert warn" data-testid="start-blocked">{{ startBlocked }}</p>
    <div v-if="competitionsLoaded && !eventExists" class="alert hint choose">
      <span>{{ currentCompetition ? $t('race.chooseEventOf', { competition: competitionName }) : $t('race.chooseCompetitionAndEvent') }}</span>
      <RouterLink to="/" class="button">{{ $t('common.choose') }}</RouterLink>
    </div>

    <p v-if="finals?.problem" class="alert warn" data-testid="finals-problem">{{ $t(`finals.problem.${finals.problem}`, { source: finals.source ?? '' }) }}</p>
    <section v-else-if="finals" class="card" data-testid="finals">
      <h3 v-if="finals.current !== null">{{ finals.roundRobin ? $t('finals.roundRobin') : $t('finals.current', { round: roundLabel(finals.rounds[finals.current], finals.current, t) }) }}</h3>
      <p v-else>{{ $t('finals.over') }}</p>
      <FinalsBracket v-if="finals.current !== null" :seeds="settings.bracketSeeds" :finals="finals" :measure="measure" :precision="settings.precision" current-only :highlighted="awaitedSides" :selectable="!locked" :absentable="!locked && !busy && !!line" @select="selectByBib" @absent="disqualifyAbsent" @qualify="qualify" @unqualify="(bib, duel) => qualify(bib, duel, true)" />
      <details>
        <summary>{{ $t('finals.bracket') }}</summary>
        <FinalsBracket :seeds="settings.bracketSeeds" :finals="finals" :measure="measure" :precision="settings.precision" :highlighted="awaitedSides" :selectable="!locked" :absentable="!locked && !busy && !!line" @select="selectByBib" @absent="disqualifyAbsent" @qualify="qualify" @unqualify="(bib, duel) => qualify(bib, duel, true)" />
      </details>
    </section>

    <section v-if="eventExists" class="card">
      <div class="field participant">
        <span>
          {{ $t('race.participant') }}
          <span v-if="!loadingParticipants" class="muted">
            <template v-if="finals || settings.attempts !== null">{{ $t('race.remaining', { remaining: remainingCount, total: selectable.length }) }}</template>
            <template v-else>{{ $t('race.count', { total: participants.length }) }}</template>
          </span>
        </span>
        <ParticipantPicker
          ref="picker"
          v-model="selected"
          :participants="selectable"
          :finished="finishedBibs"
          :taken="takenLabels"
          :awaited="awaited"
          :unranked="unranked"
          :disabled="locked"
        />
      </div>
    </section>

    <p v-if="eventExists && !locked && selectedTaken" class="alert warn" data-testid="participant-taken">{{ selectedTaken }}</p>
    <p v-if="!locked && finalsBlocked" class="alert hint" data-testid="finals-no-run">{{ finalsBlocked }}</p>
    <p v-if="eventExists && !locked && !selectedTaken && !finalsBlocked && duelBlocked" class="alert hint duel-blocked" data-testid="duel-blocked">
      <span>{{ duelBlocked }}</span>
      <button type="button" class="secondary" data-testid="allow-anyway" @click="forcedBib = selected?.bib ?? null">{{ $t('finals.allowAnyway') }}</button>
    </p>
    <fieldset v-if="!locked && choosesOpponent" class="opponents" data-testid="opponents">
      <legend>{{ $t('finals.opponent') }}</legend>
      <label v-for="{ duel, opponent } in selectedDuels" :key="duel.id" :class="{ checked: selectedDuel?.duel.id === duel.id }">
        <input type="radio" name="opponent" :checked="selectedDuel?.duel.id === duel.id" @change="chosenDuel = duel.id" />
        {{ opponent.bib }} {{ opponent.name }} <UnrankedMark v-if="unranked.has(opponent.bib!)" />
      </label>
    </fieldset>
    <p v-if="eventExists && forcedOpen" class="alert hint">
      {{ $t('race.forcedOpen', { competition: competitionName, event, reason: outsidePeriod }) }}
    </p>

    <p v-if="eventExists && closedReason" class="alert warn">
      {{ $t('race.closed', { competition: competitionName, event, reason: closedReason }) }}
    </p>

    <i18n-t
      v-if="eventExists && !finals && settings.format !== 'finals' && !loadingParticipants && participants.length === 0"
      keypath="race.noParticipant"
      tag="p"
      class="alert warn"
    >
      <template #competition>{{ competitionName }}</template>
      <template #event>{{ event }}</template>
      <template #format><code>bib;name</code></template>
    </i18n-t>

    <details v-if="problems.length > 0" class="alert warn">
      <summary>{{ $t('race.problems', { event }, problems.length) }}</summary>
      <ul>
        <li v-for="problem in problems" :key="problem">{{ problem }}</li>
      </ul>
    </details>

    <RunPanel
      :closed="closedReason"
      :line="line?.line ?? null"
      :key-label="triggerKeyLabel"
      :start-blocked="startBlocked ?? selectedTaken ?? finalsBlocked ?? duelBlocked"
      :absentable="!!finals"
      :absent-blocked="selectedTaken ?? finalsBlocked"
      :attempts="selectedAttempts"
      :best="settings.best"
      :precision="settings.precision"
      :measure="measure"
      :attempts-per-distance="finals && (!selectedDuel?.side.canRun || selectedDuel.duel.tieBreak) ? null : attemptsPerDistance"
      :min-distance="settings.minDistance ?? null"
      :allow-distance-change="selectedDuel?.duel.tieBreak || (settings.allowDistanceChange ?? false)"
      v-if="selected"
      :participant="selected"
      :unranked="unranked.has(selected.bib)"
      :run="run"
      :results="participantResults"
      :last-result="lastResult"
      :previous-run="previousRun"
      :result-rows="resultRows"
      :settings-result-rows="settingsResultRows"
      :busy="busy"
      @ready="(distance, unlock) => postRun('ready', distance, unlock)"
      @validate="postRun('validate')"
      @cancel="cancel"
      @invalidate="voidRun('invalidate')"
      @disqualify="voidRun('disqualify')"
      @absent="disqualifyAbsent()"
      @qualify="qualify()"
      @set-status="setStatus"
      @resize-results="(rows) => (resultRowsOverride = rows === settingsResultRows ? null : rows)"
    />

    <RecentRuns
      v-if="eventExists && settings.recentRuns > 0"
      :results="recentRuns"
      :count="recentCount"
      :unranked="unranked"
      :settings-count="settings.recentRuns"
      :precision="settings.precision"
      :measure="measure"
      :selectable="locked ? undefined : participantBibs"
      @select="selectByBib"
      @resize="(count) => (recentCountOverride = count === settings.recentRuns ? null : count)"
    />
    </template>
  </main>
</template>

<style scoped>
.duel-blocked {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
}
.duel-blocked button {
  padding: 4px 10px;
  font-size: 0.9em;
}
.opponents {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0 0 16px;
  padding: 0;
  border: none;
}
.opponents legend {
  margin-bottom: 4px;
  font-size: 0.85em;
  color: var(--text-muted);
}
.opponents label {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 14px;
  border: 1px solid var(--border);
  border-radius: 6px;
  cursor: pointer;
}
.opponents label.checked {
  border-color: var(--accent);
  background: var(--accent-bg);
  color: var(--accent);
  font-weight: 600;
}
/* Over the whole page while it lost the focus during a run, letting the clicks through to take the focus back */
.focus-alert {
  position: fixed;
  inset: 0;
  z-index: 90;
  pointer-events: none;
  border: 8px solid var(--error);
}
.focus-alert p {
  margin: 0;
  padding: 10px 16px;
  background: var(--error);
  color: #fff;
  font-weight: 600;
  text-align: center;
}
.focus-alert.flashing {
  animation: focus-flash 1s steps(1, end) infinite;
}
@keyframes focus-flash {
  0% {
    background: color-mix(in srgb, var(--error) 35%, transparent);
  }
  50% {
    background: transparent;
  }
}
.choose {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.line-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 16px;
}
.back {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 4px 8px;
}
.dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--border);
}
/* Green: the line is ready (its devices are listened to); orange: a participant waits for the start */
.dot.idle {
  background: var(--ok);
}
.dot.ready {
  background: var(--warn);
}
.dot.running {
  background: var(--ok);
}
.dot.unusable {
  background: var(--error);
}
.line-name {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-weight: 600;
  color: var(--text-h);
}
.line-cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 12px;
}
.line-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  padding: 16px;
  text-align: left;
  background: var(--surface);
  color: var(--text-h);
  border: 1px solid var(--border);
  border-radius: 8px;
}
.line-card.blocked {
  opacity: 0.75;
}
.line-card-name {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 1.2em;
  font-weight: 600;
}
.small {
  font-size: 0.85em;
}
details ul {
  margin: 8px 0 0;
  padding-left: 24px;
}
</style>
