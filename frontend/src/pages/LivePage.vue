<script setup lang="ts">
import { rankingRows } from '../race/rankingRows';
import { rankAt, rankParticipants } from '../race/ranking';
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type {
  EventSettings,
  LastResult,
  LineRun,
  LiveInstance,
  ParticipantsResponse,
  ResultsResponse,
  RunResult,
  ServerMessage,
  StandingsResponse,
  UdaColumn,
  WaitingFor,
  DuelSide,
} from '../types';
import { cellText, emptyStandings, rankingColumns, toStandings, type CellKind, type RankingColumn } from '../race/rankingColumns';
import { useRaceSocket } from '../composables/useRaceSocket';
import { interruptedSince } from '../mirrorLink';
import { readPageData } from '../pageData';
import { serverNow, syncServerClock } from '../serverClock';
import { formatDuration, formatValue, parseInstant } from '../format';
import { bestRule, countsAsAttempt, eliminatedAt, isBetterTime, sameRun, valueOf } from '../race/results';
import FinalsBracket from '../components/race/FinalsBracket.vue';
import UnrankedMark from '../components/race/UnrankedMark.vue';
import FinalsPodium from '../components/race/FinalsPodium.vue';
import DuelAnnouncement from '../components/race/DuelAnnouncement.vue';
import { usePortraits } from '../composables/usePortraits';
import { DEFAULT_PORTRAIT_STYLE, genericPortrait, portraitStyleOf, type PortraitStyle } from '../race/genericPortrait';
import { animationSecondsOf, duelsJustWon, duelsOnLines, type Announcement } from '../race/announcements';
import { takenParticipants } from '../race/takenParticipants';
import { useFinals } from '../composables/useFinals';
import { useWakeLock } from '../composables/useWakeLock';
import { clockKey, duelLabel, duelSide, findDuel, openDuels, opponentValue, podiumOf, unrankedBibs, waitedFor } from '../race/finals';
import { event, eventExists, competitionName, competitionsLoaded, loadCompetitions } from '../selection';

/**
 * Public display of the selected competition and event: what every line of the synced computers showing it on a race
 * page is doing (participant selected or ready, running clock, last time), and the provisional ranking by best time,
 * in the columns of the settings, with a note that it is not official. In an event that measures a distance: the
 * distance waiting to be validated, the last distance, and the ranking by longest distance. In finals: the bracket
 * instead of the ranking, and on each card the opponent of the participant; on the whole screen, each duel once its two
 * finalists are on the lines, with their portraits, and its winner once it is decided. Once the finals are over,
 * the podium above the bracket, instead of the lines.
 */

// Refresh rate of the running clocks, and otherwise of the "just finished" highlight
const CLOCK_INTERVAL_MS = 100;
const IDLE_INTERVAL_MS = 1000;
const CLOCK_SYNC_INTERVAL_MS = 60_000;

const { t, locale } = useI18n();

const instances = ref<LiveInstance[]>([]);
const results = ref<RunResult[]>([]);
// Runs allowed per participant in the event, null: unlimited
const attempts = ref<number | null>(null);
// For a distance, runs allowed at one same distance, null: unlimited
const attemptsPerDistance = ref<number | null>(null);
// What a run measures: a time or a distance
const measure = ref<NonNullable<EventSettings['measure']>>('time');
const isDistance = computed(() => measure.value === 'distance');
// Which time is the best: shortest, or longest for a slow race; the longest distance
const bestSetting = ref<EventSettings['best']>('shortest');
const best = computed(() => bestRule({ measure: measure.value, best: bestSetting.value }));
// Unit of the times (or distances): they are shown with as many decimals
const precision = ref<EventSettings['precision']>('hundredth');
const bracketSeeds = ref<EventSettings['bracketSeeds']>();
// How many participants the ranking shows, the best first
const rankingRowsSetting = ref(5);
// How many seconds a participant who just ran stays highlighted in the ranking (and shown below the first ones)
const highlightSecondsSetting = ref(15);
// Or until another participant finishes on the same line: the last result of each line is highlighted, however old
const highlightUntilNext = ref(false);
// Whether, during a run, the ranking shows the participant running at their virtual rank, with the clock
const virtualRanking = ref(false);
// For finals: the portraits in the bracket and on the lines, the announcements on the whole screen
const livePortraits = ref(true);
// The style of the generic portraits, for the finalists without one
const portraitStyle = ref<PortraitStyle>(DEFAULT_PORTRAIT_STYLE);
const announcementsOn = ref(true);
// How long they last, and the animation of the podium
const animationSeconds = ref(animationSecondsOf());
// The columns of the ranking (null: the usual ones), and the variables of their templates for each participant
const liveColumns = ref<UdaColumn[] | null>(null);
const standings = shallowRef(emptyStandings());
const columns = computed(() => rankingColumns(liveColumns.value, 'live', standings.value.common, locale.value, t, measure.value));
const showValue = (value: number) => formatValue(value, measure.value, precision.value);
const valueOfResult = (result: RunResult) => valueOf(result, measure.value);
const error = ref<string | null>(null);

// The duels of finals, null for an event won by its ranking
const { finals, error: finalsError, loadFinals, onFinalsMessage } = useFinals();
// The finalists without a place of their own, marked after their name
const unranked = computed(() => unrankedBibs(finals.value));
// The screen stays on, and the computer awake, while the live page is shown
useWakeLock(() => true);

const isHere = (item: { competition: string; event: string } | null | undefined) =>
  !!item && item.competition === competitionName.value && item.event === event.value;

// A line of a computer, shown as a card
interface Lane {
  key: string;
  instance: LiveInstance;
  line: LineRun;
}

// The lines that a race page shows with this event, or that are timing a run in it: this computer first
// On the public mirror cut from the competition, nobody: a run may have ended since, and its clock would go on for ever
const onTrack = computed(() =>
  (interruptedSince.value ? [] : [...instances.value])
    .sort((a, b) => Number(b.self) - Number(a.self) || a.name.localeCompare(b.name))
    .flatMap((instance) =>
      instance.lines
        .filter(
          (line) =>
            (line.run.status !== 'idle' && isHere(line.run)) ||
            instance.viewing.some((view) => isHere(view) && view.line === line.line),
        )
        .map((line): Lane => ({ key: `${instance.id}\n${line.line}`, instance, line })),
    ),
);

type CardState =
  | { kind: 'running'; bib: string; name: string; startedAt: string; duel?: string }
  | { kind: 'ready'; bib: string; name: string; distanceCm: number | null; duel?: string; waitingFor?: WaitingFor }
  | { kind: 'selected'; bib: string; name: string }
  | { kind: 'finished'; result: RunResult }
  | { kind: 'waiting' };

/**
 * The participant a line shows before or during their run: running, ready, or selected on its race page, unless they
 * have no attempt left (they cannot run again). Not the one of its last result, which stays while they are selected
 * (e.g. just after their run). In finals, one selected shows only once their duel is formed on the lines (see
 * startedDuelBibs), or allowed to start without their opponent: until then, the live page shows what it did.
 */
function laneParticipant({ instance, line }: Lane): { bib: string; name: string } | null {
  const { run, lastResult } = line;
  if ((run.status === 'running' || run.status === 'ready') && isHere(run)) return run.participant;
  const selected = instance.viewing.find(
    (view) => isHere(view) && view.line === line.line && view.participant && !noAttemptLeft(view.participant.bib),
  )?.participant;
  const last = lastResult && isHere(lastResult) ? lastResult : null;
  if (!selected || selected.bib === last?.result.bib) return null;
  return !finals.value || finals.value.problem || selected.alone || startedDuelBibs.value.has(selected.bib) ? selected : null;
}

function cardState(lane: Lane): CardState {
  const { run, lastResult } = lane.line;
  if (run.status === 'running' && isHere(run)) {
    return { kind: 'running', bib: run.participant.bib, name: run.participant.name, startedAt: run.startedAt, duel: run.duel };
  }
  if (run.status === 'ready' && isHere(run)) {
    return { kind: 'ready', bib: run.participant.bib, name: run.participant.name, distanceCm: run.distanceCm ?? null, duel: run.duel, waitingFor: run.waitingFor };
  }
  const selected = laneParticipant(lane);
  if (selected) return { kind: 'selected', bib: selected.bib, name: selected.name };
  const last = lastResult && isHere(lastResult) ? lastResult : null;
  if (last && finals.value && !finals.value.problem) {
    // In finals, the result of a duel goes once a finalist of another one shows on another line (the next duel
    // starts), or had a run since (e.g. allowed to start without their opponent)
    const duel = findDuel(finals.value, last.result.bib, last.result.duel)?.duel;
    const inDuel = (bib: string) => bib === last.result.bib || !!duel?.sides.some((side) => side.bib === bib);
    const next = onTrack.value.some((other) => {
      if (other.key === lane.key) return false;
      const participant = laneParticipant(other);
      if (participant !== null) return !inDuel(participant.bib);
      const theirs = other.line.lastResult;
      return !!theirs && isHere(theirs) && !inDuel(theirs.result.bib) && Date.parse(theirs.endedAt) > Date.parse(last.endedAt);
    });
    if (next) return { kind: 'waiting' };
  }
  if (last) {
    // The saved result, so a status changed since (DQ, invalid, valid again) shows here too
    return { kind: 'finished', result: results.value.find((r) => sameRun(r, last.result)) ?? last.result };
  }
  return { kind: 'waiting' };
}

/** Whether a participant used all the attempts of the event, or is eliminated (same rule as the race page). */
function noAttemptLeft(bib: string): boolean {
  if (finals.value) return openDuels(finals.value, bib).length === 0;
  const runs = results.value.filter((result) => result.bib === bib);
  if (attempts.value !== null && runs.filter(countsAsAttempt).length >= attempts.value) return true;
  return isDistance.value && eliminatedAt(runs, attemptsPerDistance.value) !== null;
}

// Running clocks: the time of the server (that of a phone may be wrong) corrected by the clock offset of each computer
const now = ref(serverNow());
let clockTimer: ReturnType<typeof setInterval> | undefined;
const anyRunning = computed(() => onTrack.value.some((lane) => cardState(lane).kind === 'running'));
watch(
  anyRunning,
  (running) => {
    clearInterval(clockTimer);
    clockTimer = setInterval(() => (now.value = serverNow()), running ? CLOCK_INTERVAL_MS : IDLE_INTERVAL_MS);
  },
  { immediate: true },
);
onUnmounted(() => clearInterval(clockTimer));
// Measured on each connection too, and again when the page is shown: a phone may have set its clock meanwhile
const clockSyncTimer = setInterval(syncServerClock, CLOCK_SYNC_INTERVAL_MS);
const onVisible = () => {
  if (document.visibilityState === 'visible') syncServerClock();
};
document.addEventListener('visibilitychange', onVisible);
onUnmounted(() => {
  clearInterval(clockSyncTimer);
  document.removeEventListener('visibilitychange', onVisible);
});
const elapsed = (instance: LiveInstance, startedAt: string) => now.value + instance.clockOffsetMs - parseInstant(startedAt);

// The last run ended on each line of each computer, kept until another one ends on that line: the computers forget it
// as soon as the next participant is ready (their line card then shows that participant), but the ranking highlights
// it until the next participant finishes
const lastArrivals = shallowRef(new Map<string, { last: LastResult; clockOffsetMs: number }>());
watch(
  instances,
  (current) => {
    const next = new Map(lastArrivals.value);
    for (const instance of current) {
      for (const line of instance.lines) {
        if (line.lastResult) next.set(`${instance.id}\n${line.line}`, { last: line.lastResult, clockOffsetMs: instance.clockOffsetMs });
      }
    }
    lastArrivals.value = next;
  },
  { immediate: true },
);
// The participants who just ran, highlighted: the last one of each line, until another one finishes on it, or for the
// seconds of the settings, on the clock of the computer that timed them. Never with 0 seconds: the clock of the page,
// refreshed every 100 ms to 1 s, may be a little behind the end of a run that just arrived. By bib, with the run that
// just ended: the saved one, so a status changed since (DQ, invalid, valid again) shows too
const recentRuns = computed(() => {
  const runs = new Map<string, RunResult>();
  const seconds = highlightSecondsSetting.value;
  if (!highlightUntilNext.value && seconds <= 0) return runs;
  for (const { last, clockOffsetMs } of lastArrivals.value.values()) {
    if (!isHere(last)) continue;
    const age = now.value + clockOffsetMs - Date.parse(last.endedAt);
    if (highlightUntilNext.value || age < seconds * 1000) {
      runs.set(last.result.bib, results.value.find((r) => sameRun(r, last.result)) ?? last.result);
    }
  }
  return runs;
});
/**
 * What the run that just ended of a highlighted participant gave, shown for information beside their best when it is
 * not their best: its time or distance, or its status (DQ, invalid…). Null otherwise.
 */
function currentRunText(bib: string, best: number | null): string | null {
  const run = recentRuns.value.get(bib);
  if (!run) return null;
  const value = valueOfResult(run);
  if (run.status !== 'ok' || value === null) return t(`common.status.${run.status}`);
  return value === best ? null : showValue(value);
}
const ranking = computed(() => rankParticipants(results.value, { attempts: attempts.value, measure: measure.value, best: best.value }));
const bestOf = computed(() => new Map(ranking.value.map((entry) => [entry.bib, entry.best])));

type Trend = 'lead' | 'improving' | 'slower';
// virtual.blocked: the time so far is not better than the participant's best, who stays at their real rank
type BoardRow = (typeof ranking.value)[number] & { virtual: { elapsedMs: number; trend: Trend; blocked: boolean } | null };
// The participants running now (a time is measured), by bib, with their time so far
const runningNow = computed(() => {
  const running = new Map<string, { name: string; elapsedMs: number; duel?: string }>();
  if (isDistance.value) return running;
  for (const lane of onTrack.value) {
    const state = cardState(lane);
    if (state.kind === 'running') running.set(state.bib, { name: state.name, elapsedMs: elapsed(lane.instance, state.startedAt), duel: state.duel });
  }
  return running;
});
// The rows of the ranking table: the ranking, by best, where with virtualRanking a participant running now whose time
// so far is better than their best is shown a second time, with that time, at their virtual rank (after the
// participants whose best is not worse). Otherwise (blocked) they stay at their real rank only, their time so far
// beside their best. The ranks of the others do not change during the run
const board = computed<BoardRow[]>(() => {
  const running = virtualRanking.value ? runningNow.value : new Map<string, { name: string; elapsedMs: number }>();
  const rows: BoardRow[] = ranking.value.map((entry): BoardRow => {
    const run = running.get(entry.bib);
    const blocked = !!run && entry.best !== null && !isBetterTime(run.elapsedMs, entry.best, best.value);
    return { ...entry, virtual: run && blocked ? { elapsedMs: run.elapsedMs, trend: virtualRun(entry.bib, run.elapsedMs).trend, blocked } : null };
  });
  for (const [bib, { name, elapsedMs }] of running) {
    if (rows.some((row) => row.bib === bib && row.virtual)) continue;
    const own = ranking.value.find((entry) => entry.bib === bib);
    const row: BoardRow = {
      bib,
      name,
      best: own?.best ?? null,
      bestAttempt: own?.bestAttempt ?? 0,
      runs: own?.runs ?? 0,
      virtual: { elapsedMs, trend: virtualRun(bib, elapsedMs).trend, blocked: false },
    };
    const at = rows.findIndex((other) => {
      if (other.virtual && !other.virtual.blocked) return isBetterTime(elapsedMs, other.virtual.elapsedMs, best.value);
      return other.best === null || isBetterTime(elapsedMs, other.best, best.value);
    });
    rows.splice(at === -1 ? rows.length : at, 0, row);
  }
  return rows;
});
// The rows shown: the first participants, and those who just ran or are running (both rows of one shown twice), with
// the participants before and after them, even among the first ones; null: an ellipsis for the participants left out
const rankingShown = computed(() =>
  rankingRows(
    board.value.length,
    rankingRowsSetting.value,
    board.value.flatMap((entry, index) =>
      entry.virtual || recentRuns.value.has(entry.bib) || (virtualRanking.value && runningNow.value.has(entry.bib)) ? [index] : [],
    ),
  ),
);
// A key for each row of the table: the row of a run in progress at its virtual rank apart from the participant's own
const rowKey = (row: BoardRow) => (row.virtual && !row.virtual.blocked ? `run\n${row.bib}` : row.bib);
// Rank of a row of the table: a run in progress at its virtual rank, the others their real rank
function boardRank(index: number): number | null {
  const row = board.value[index];
  if (row.virtual && !row.virtual.blocked) return virtualRun(row.bib, row.virtual.elapsedMs).rank;
  return rankOf(ranking.value.findIndex((entry) => entry.bib === row.bib));
}

// How the cells of a kind of column are shown
const CELL_CLASSES: Record<CellKind, string> = { rank: 'rank', name: 'name', time: 'time mono', runs: 'runs muted', bib: 'mono', text: '' };

/**
 * The text of a cell of a row of the table: the value of its column for the participant, with their rank in the table
 * (a run in progress at its virtual rank: that rank), their best result as shown, and liveBest: the time so far of a
 * run at its virtual rank, else their best result.
 */
function boardCell(column: RankingColumn, index: number): string {
  const row = board.value[index];
  const best = row.best === null ? '' : showValue(row.best);
  const running = row.virtual && !row.virtual.blocked ? formatDuration(row.virtual.elapsedMs, 1) : null;
  return cellText(column, standings.value, row, { rank: boardRank(index) ?? '', best, liveBest: running ?? best, lang: locale.value });
}

// The participants on the lines, selected or not yet done
const onLines = computed(
  () => new Set(onTrack.value.map(cardState).flatMap((state) => (state.kind === 'selected' || state.kind === 'ready' || state.kind === 'running' ? [state.bib] : []))),
);

// The announcements of finals on the whole screen, one after the other: each duel once formed (each time), and its
// winner. Not those of what was there already when the page opened (or showed this event): only what happens while it
// is open
const { portraits, onPortraitsMessage } = usePortraits(
  computed(() => (eventExists.value ? competitionName.value : null)),
  computed(() => (eventExists.value ? event.value : null)),
);
const announcements = ref<Announcement[]>([]);
/** The generic portrait of a finalist without one, in the style of the settings, another one each competition. */
const genericOf = (bib: string) => genericPortrait(bib, competitionName.value ?? '', portraitStyle.value);
/** The portrait of the finalist on the card of a line (else a generic one), or null: nobody, or not shown. */
function lanePortrait(lane: Lane): string | null {
  if (!finals.value || !livePortraits.value) return null;
  const state = cardState(lane);
  const bib = state.kind === 'finished' ? state.result.bib : state.kind === 'waiting' ? null : state.bib;
  return bib === null ? null : (portraits.value.get(bib) ?? genericOf(bib));
}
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
const liveLoaded = ref(false);
let watchedEvent: string | null = null;
const eventKey = () => `${competitionName.value}\n${event.value}`;
function announce(found: Announcement[]): void {
  for (const announcement of found) {
    if (announced.has(announcement.key)) continue;
    // Not announced later either when the setting is turned on
    announced.add(announcement.key);
    if (announcementsOn.value) announcements.value.push(announcement);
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
    if (before.has(announcement.key) || !announcementsOn.value) continue;
    // Once: one formed again before its turn came is not announced twice
    if (!announcements.value.some(({ key }) => key === announcement.key)) announcements.value.push(announcement);
  }
});
watch(finals, (current, previous) => {
  if (!current || !previous || watchedEvent !== eventKey()) return;
  announce(duelsJustWon(previous, current));
  // Not again for a result changed once the finals are over
  if (previous.current !== null || current.current !== null) podiumAnimated.value = current.current === null && announcementsOn.value;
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
watch(announcementsOn, (on) => {
  if (on) return;
  announcements.value = [];
  podiumAnimated.value = false;
});
/** The result of a finalist in a duel, e.g. "10.58", "DQ" or "10.58 / 10.40" after a tie. */
const announcedResult = (side: DuelSide) =>
  side.results.map(({ value, dq }) => (dq || value === null ? t('common.status.dq') : showValue(value))).join(' / ') ||
  (side.forfeit ? t('finals.forfeit') : '');

/**
 * The duel of a participant of finals, with the result of their opponent, e.g. "Final · against 12 Léa (10.25)". Nothing
 * for one just selected in a round robin who can meet either of the others.
 */
function duelText(bib: string, duelId: string | undefined): string {
  const next = finals.value && !duelId ? duelSide(finals.value, bib, onLines.value) : null;
  const found = duelId ? finals.value && findDuel(finals.value, bib, duelId) : next?.sure ? next : null;
  if (!finals.value || !found) return '';
  const opponent = found.duel.sides.find((side) => side.bib !== bib);
  if (!opponent?.bib) return '';
  const text = t('finals.versus', { round: duelLabel(finals.value, found.duel.id, t), bib: opponent.bib, name: opponent.name });
  const value = opponentValue(found.duel, bib);
  return value === null ? text : t('finals.against', { duel: text, result: showValue(value) });
}

/** The colour of the clock of a participant of finals: ahead of the result of their opponent or not. */
function duelTrend(bib: string, duelId: string | undefined, elapsedMs: number): Trend {
  const found = finals.value && findDuel(finals.value, bib, duelId);
  const value = found ? opponentValue(found.duel, bib) : null;
  return value === null || isBetterTime(elapsedMs, value, best.value) ? 'lead' : 'slower';
}

// The clocks of the participants running, shown in the bracket
const bracketClocks = computed(() => new Map([...runningNow.value].map(([bib, { elapsedMs, duel }]) => [clockKey(duel ?? '', bib), formatDuration(elapsedMs, 1)])));

/** The best time so far of a participant on track, e.g. "Best: 2.378 (3rd)"; in finals, their duel. */
function bestText(bib: string, duelId?: string): string {
  if (finals.value) return duelText(bib, duelId);
  const best = bestOf.value.get(bib);
  if (best === undefined || best === null) return t(isDistance.value ? 'live.noDistance' : 'live.noTime');
  const rank = rankOf(ranking.value.findIndex((entry) => entry.bib === bib));
  return t('live.best', { time: showValue(best), rank });
}

/**
 * Where the run in progress of a participant would rank if it ended now (among the others, by their best), and how it
 * compares: lead (better than the first of the ranking), improving (better than their own best, or their first time),
 * slower (not better than their own best).
 */
function virtualRun(bib: string, elapsedMs: number): { rank: number; trend: Trend } {
  const others = ranking.value.filter((entry) => entry.bib !== bib && entry.best !== null);
  const rank = 1 + others.filter((entry) => !isBetterTime(elapsedMs, entry.best!, best.value)).length;
  const first = ranking.value[0]?.best ?? null;
  const own = bestOf.value.get(bib) ?? null;
  const trend =
    first === null || isBetterTime(elapsedMs, first, best.value)
      ? 'lead'
      : own === null || isBetterTime(elapsedMs, own, best.value)
        ? 'improving'
        : 'slower';
  return { rank, trend };
}

// Rank among the participants with a valid time (equal times reached at the same attempt share a rank)
const rankOf = (index: number) => rankAt(ranking.value, index);

const eventPath = () => `/api/competitions/${encodeURIComponent(competitionName.value)}/${encodeURIComponent(event.value)}`;

async function loadLive(): Promise<void> {
  try {
    const response = await fetch('/api/live');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    instances.value = (await response.json()).instances;
    liveLoaded.value = true;
  } catch (e) {
    error.value = t('live.loadError', { error: e instanceof Error ? e.message : String(e) });
  }
}

let resultsRequest = 0;
async function loadResults(): Promise<void> {
  const request = ++resultsRequest;
  if (!eventExists.value) {
    results.value = [];
    attempts.value = null;
    attemptsPerDistance.value = null;
    measure.value = 'time';
    bestSetting.value = 'shortest';
    precision.value = 'hundredth';
    bracketSeeds.value = undefined;
    rankingRowsSetting.value = 5;
    highlightSecondsSetting.value = 15;
    highlightUntilNext.value = false;
    virtualRanking.value = false;
    livePortraits.value = true;
    portraitStyle.value = DEFAULT_PORTRAIT_STYLE;
    announcementsOn.value = true;
    animationSeconds.value = animationSecondsOf();
    liveColumns.value = null;
    standings.value = emptyStandings();
    return;
  }
  try {
    const [resultsBody, participantsBody, standingsBody] = await Promise.all([
      readPageData<ResultsResponse>(`${eventPath()}/results`).then(({ body }) => body),
      readPageData<ParticipantsResponse>(`${eventPath()}/participants`).then(({ body }) => body),
      readPageData<StandingsResponse>(`${eventPath()}/standings`).then(({ body }) => body),
    ]);
    if (request !== resultsRequest) return;
    results.value = resultsBody.results ?? [];
    standings.value = toStandings(standingsBody);
    attempts.value = participantsBody.settings?.attempts ?? null;
    attemptsPerDistance.value = participantsBody.settings?.attemptsPerDistance ?? null;
    measure.value = participantsBody.settings?.measure ?? 'time';
    bestSetting.value = participantsBody.settings?.best ?? 'shortest';
    precision.value = participantsBody.settings?.precision ?? 'hundredth';
    bracketSeeds.value = participantsBody.settings?.bracketSeeds;
    rankingRowsSetting.value = participantsBody.settings?.rankingRows ?? 5;
    highlightSecondsSetting.value = participantsBody.settings?.highlightSeconds ?? 15;
    highlightUntilNext.value = participantsBody.settings?.highlightUntilNext ?? false;
    virtualRanking.value = participantsBody.settings?.virtualRanking ?? false;
    livePortraits.value = participantsBody.settings?.livePortraits ?? true;
    portraitStyle.value = portraitStyleOf(participantsBody.settings?.portraitStyle);
    announcementsOn.value = participantsBody.settings?.announcements ?? true;
    animationSeconds.value = animationSecondsOf(participantsBody.settings);
    liveColumns.value = participantsBody.settings?.liveColumns ?? null;
    error.value = null;
  } catch (e) {
    if (request === resultsRequest) error.value = t('race.errors.loadResults', { error: e instanceof Error ? e.message : String(e) });
  }
}

function onMessage(message: ServerMessage): void {
  onFinalsMessage(message);
  onPortraitsMessage(message);
  if (message.type === 'LIVE_UPDATE') {
    instances.value = message.instances;
  } else if (message.type === 'SETTINGS_UPDATE' && isHere(message)) {
    attempts.value = message.settings.attempts;
    attemptsPerDistance.value = message.settings.attemptsPerDistance ?? null;
    measure.value = message.settings.measure ?? 'time';
    bestSetting.value = message.settings.best;
    precision.value = message.settings.precision;
    bracketSeeds.value = message.settings.bracketSeeds;
    rankingRowsSetting.value = message.settings.rankingRows ?? 5;
    highlightSecondsSetting.value = message.settings.highlightSeconds ?? 15;
    highlightUntilNext.value = message.settings.highlightUntilNext ?? false;
    virtualRanking.value = message.settings.virtualRanking ?? false;
    livePortraits.value = message.settings.livePortraits ?? true;
    portraitStyle.value = portraitStyleOf(message.settings.portraitStyle);
    announcementsOn.value = message.settings.announcements ?? true;
    animationSeconds.value = animationSecondsOf(message.settings);
    liveColumns.value = message.settings.liveColumns ?? null;
    // The times depend on the precision and rounding
    loadResults();
  } else if (
    (message.type === 'RUN_RESULT' || message.type === 'RESULT_UPDATE' || message.type === 'SYNC_UPDATE') &&
    isHere(message)
  ) {
    loadResults();
  }
}

useRaceSocket({
  onMessage,
  onConnect: () => {
    syncServerClock();
    loadLive();
    loadFinals();
    loadResults();
  },
});
if (!competitionsLoaded.value) loadCompetitions();
watch([competitionName, event, eventExists], loadResults, { immediate: true });
</script>

<template>
  <main class="page live" :class="{ 'finals-live': finals && !finals.problem, 'lane-portraits': finals && livePortraits, 'with-podium': showPodium }">
    <DuelAnnouncement
      v-if="finals && announcementsOn && announcements.length > 0"
      :key="announcements[0].key"
      :announcement="announcements[0]"
      :seconds="announcements[0].kind === 'winner' ? animationSeconds.winner : animationSeconds.duel"
      :label="duelLabel(finals, announcements[0].duel.id, t)"
      :portraits="livePortraits ? portraits : undefined"
      :generic="genericOf"
      :unranked="unranked"
      :result="announcedResult"
      @done="announcements.shift()"
    />

    <p v-if="error || finalsError" class="alert error">{{ error ?? finalsError }}</p>

    <div v-if="competitionsLoaded && !eventExists" class="alert hint choose">
      <span>{{ $t('live.choose') }}</span>
      <RouterLink to="/?open=live" class="button">{{ $t('common.choose') }}</RouterLink>
    </div>

    <template v-else-if="eventExists">
      <section v-if="!showPodium" class="track" :aria-label="$t('live.onTrack')">
        <p v-if="interruptedSince" class="muted empty">{{ $t('mirrorBanner.live') }}</p>
        <p v-else-if="onTrack.length === 0" class="muted empty">{{ $t('live.nobody', { competition: competitionName, event }) }}</p>
        <article v-for="lane in onTrack" :key="lane.key" class="lane" :class="[cardState(lane).kind, { portrait: lanePortrait(lane) }]">
          <div class="lane-name">{{ lane.instance.name }} · {{ lane.line.line }}</div>
          <div class="lane-row">
            <img v-if="lanePortrait(lane)" class="lane-portrait" :src="lanePortrait(lane)!" alt="" />
            <div class="lane-body">
              <div class="lane-content">
                <template v-for="state in [cardState(lane)]" :key="state.kind">
                  <template v-if="state.kind === 'running'">
                    <div class="who"><span class="bib">{{ state.bib }}</span> {{ state.name }} <UnrankedMark v-if="unranked.has(state.bib)" /></div>
                    <template v-for="ms in [elapsed(lane.instance, state.startedAt)]" :key="state.startedAt">
                      <div class="clock mono" :class="finals ? duelTrend(state.bib, state.duel, ms) : virtualRun(state.bib, ms).trend" role="timer">{{ formatDuration(ms, 1) }}</div>
                      <div v-if="!finals" class="virtual-rank" data-testid="virtual-rank">{{ $t('live.virtualRank', { rank: virtualRun(state.bib, ms).rank }) }}</div>
                    </template>
                    <div class="best">{{ bestText(state.bib, state.duel) }}</div>
                  </template>
                  <template v-else-if="state.kind === 'ready'">
                    <div class="who"><span class="bib">{{ state.bib }}</span> {{ state.name }} <UnrankedMark v-if="unranked.has(state.bib)" /></div>
                    <template v-if="state.distanceCm !== null">
                      <div class="clock mono pending">{{ showValue(state.distanceCm) }}</div>
                      <div class="status-text">{{ $t('live.toValidate') }}</div>
                    </template>
                    <div v-else class="status-text">{{ $t('live.ready') }}</div>
                    <div v-if="state.waitingFor" class="status-text muted">{{ $t('finals.waitingFor', { who: waitedFor(state.waitingFor) }) }}</div>
                    <div class="best">{{ bestText(state.bib, state.duel) }}</div>
                  </template>
                  <template v-else-if="state.kind === 'selected'">
                    <div class="who"><span class="bib">{{ state.bib }}</span> {{ state.name }} <UnrankedMark v-if="unranked.has(state.bib)" /></div>
                    <div class="status-text muted">{{ $t('live.nextUp') }}</div>
                    <div class="best">{{ bestText(state.bib) }}</div>
                  </template>
                  <template v-else-if="state.kind === 'finished'">
                    <div class="who"><span class="bib">{{ state.result.bib }}</span> {{ state.result.name }} <UnrankedMark v-if="unranked.has(state.result.bib)" /></div>
                    <div v-if="state.result.status === 'ok' && valueOfResult(state.result) !== null" class="clock mono done">
                      {{ showValue(valueOfResult(state.result)!) }}
                    </div>
                    <div v-else class="status-text void">{{ $t(`common.status.${state.result.status}`) }}</div>
                    <div class="best">{{ bestText(state.result.bib, state.result.duel) }}</div>
                  </template>
                  <div v-else class="status-text muted">{{ $t('live.waiting') }}</div>
                </template>
              </div>
            </div>
          </div>
        </article>
      </section>

      <section v-if="finals" class="finals" :aria-label="$t('finals.title')">
        <p v-if="finals.problem" class="muted">{{ $t(`finals.problem.${finals.problem}`, { source: finals.source ?? '' }) }}</p>
        <FinalsPodium v-if="showPodium" :animated="podiumAnimated" :seconds="animationSeconds.podium" :finals="finals" :portraits="livePortraits ? portraits : undefined" :generic="genericOf" />
        <FinalsBracket v-if="!finals.problem" spectators without-places :seeds="bracketSeeds" :finals="finals" :measure="measure" :precision="precision" :clocks="bracketClocks" :portraits="livePortraits ? portraits : undefined" :generic="genericOf" />
      </section>
      <section v-else class="ranking" :aria-label="$t('live.provisionalRanking')">
        <h2>{{ $t('live.provisionalRanking') }}</h2>
        <p v-if="board.length === 0" class="muted">{{ $t('live.noResult') }}</p>
        <table v-else>
          <thead>
            <tr>
              <th v-for="column in columns" :key="column.key" :class="CELL_CLASSES[column.kind]">{{ column.title }}</th>
            </tr>
          </thead>
          <tbody>
            <template v-for="(index, row) in rankingShown" :key="index === null ? `gap-${row}` : rowKey(board[index])">
              <tr v-if="index === null" class="gap" :aria-label="$t('live.othersLeftOut')">
                <td :colspan="columns.length">…</td>
              </tr>
              <tr
                v-else
                :class="{
                  recent: board[index].virtual || recentRuns.has(board[index].bib),
                  running: board[index].virtual,
                  'no-time': !board[index].virtual && board[index].best === null,
                }"
              >
                <template v-for="column in columns" :key="column.key">
                  <!-- {liveBest} alone: blocked at their real rank, their best stays the main time, with the time so far
                       smaller before it, as once the run ended. At their virtual rank, the time so far (their best is on
                       their own row). Otherwise their best, with the run that just ended smaller before it -->
                  <td v-if="column.liveBest && board[index].virtual?.blocked" class="time mono">
                    <span class="current-run running-time" :class="board[index].virtual!.trend" data-testid="virtual-time">{{
                      formatDuration(board[index].virtual!.elapsedMs, 1)
                    }}</span>
                    {{ showValue(board[index].best!) }}
                  </td>
                  <td v-else-if="column.liveBest && board[index].virtual" class="time mono">
                    <span class="running-time" :class="board[index].virtual!.trend" data-testid="virtual-time">{{
                      formatDuration(board[index].virtual!.elapsedMs, 1)
                    }}</span>
                  </td>
                  <td v-else-if="column.liveBest" class="time mono">
                    <span
                      v-if="currentRunText(board[index].bib, board[index].best) !== null"
                      class="current-run"
                      :title="$t('live.currentRun')"
                      data-testid="current-run"
                    >{{ currentRunText(board[index].bib, board[index].best) }}</span>
                    {{ board[index].best === null ? '—' : showValue(board[index].best!) }}
                  </td>
                  <td v-else :class="CELL_CLASSES[column.kind]">{{ boardCell(column, index) }}</td>
                </template>
              </tr>
            </template>
          </tbody>
        </table>
        <p class="muted provisional" data-testid="provisional-note">{{ $t('live.provisionalNote') }}</p>
      </section>
    </template>
  </main>
</template>

<style scoped>
.live {
  font-size: 1.1em;
  /*
   * The room of a card of a line kept, with or without lines, so that what is below does not move when a line changes:
   * that of a card running (its virtual rank included), and in finals that of a card with its portrait. In rem (the
   * font of the page is 1.1rem), for the bracket of finals too, whose font is another
   */
  --lane-height: calc(13.6 * 1.1rem);
}
.live.lane-portraits {
  --lane-height: calc(15 * 1.1rem);
}
/* Finals: the whole width of the screen, the bracket on the height left under the lines */
.live.finals-live {
  display: flex;
  flex-direction: column;
  max-width: none;
  box-sizing: border-box;
  /* Under the title bar */
  min-height: calc(100dvh - 56px);
  padding-inline: clamp(16px, 2vw, 40px);
  padding-bottom: 16px;
  --podium-room: 0px;
  /*
   * The height left to the bracket: under the title bar, the margins of the page, the lines and the space above it, and
   * the podium
   */
  --bracket-room: calc(100dvh - 56px - 32px - 24px - var(--lane-height) - 8px - var(--podium-room));
}
.live.finals-live.with-podium {
  /* Instead of the lines */
  --lane-height: 0px;
  --podium-room: clamp(170px, 38vh, 480px);
}
.finals-live .podium {
  flex: none;
  margin-bottom: 24px;
}
.finals-live .finals {
  display: flex;
  flex: 1;
  flex-direction: column;
}
/*
 * Apart from the lines: only the height the bracket leaves (it is given its own first), up to a tenth of the height of
 * the screen, at least 8px
 */
.finals-live .finals::before {
  content: '';
  flex: 1 1 0;
  min-height: 8px;
  max-height: 10vh;
}
.finals-live .finals > .finals-bracket {
  /* No higher than some room around each duel of the first round (see FinalsBracket), unless it needs more */
  flex: 0 1 calc(var(--first-duels) * 6em + 2.5em);
}
.choose {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.track {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 16px;
  margin: 16px 0 8px;
  min-height: var(--lane-height);
}
.empty {
  grid-column: 1 / -1;
  align-self: center;
  text-align: center;
}
.lane {
  display: flex;
  flex-direction: column;
  gap: 6px;
  /* As high as in its highest state, whatever its state */
  min-height: var(--lane-height);
  box-sizing: border-box;
  padding: 16px 20px;
  border: 1px solid var(--border);
  border-left: 8px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
}
.lane-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  justify-content: center;
  min-width: 0;
  container: lane-body / inline-size;
}
.lane-content {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
/* A wide card: the time on the right, larger, beside the name, the state and the best */
@container lane-body (min-width: 420px) {
  .lane-content {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    column-gap: 24px;
    row-gap: 6px;
  }
  .lane-content > * {
    grid-column: 1;
  }
  .lane-content > .clock {
    grid-column: 2;
    grid-row: 1 / span 4;
    font-size: 5em;
  }
  /* On the height of the lines beside it, whatever their number, those then in the middle of it */
  .lane-content:has(> :last-child:nth-child(3)) > .clock {
    grid-row: 1 / span 2;
  }
  .lane-content:has(> :last-child:nth-child(4)) > .clock {
    grid-row: 1 / span 3;
  }
}
/* The portrait of the finalist, on the whole height of the card, its face in view */
.lane-row {
  display: flex;
  flex: 1;
  gap: 16px;
}
.lane.portrait .lane-row {
  min-height: 130px;
}
.lane-portrait {
  flex: none;
  align-self: stretch;
  width: min(34%, 140px);
  border-radius: 8px;
  object-fit: cover;
  object-position: 50% 30%;
}
.lane.ready {
  border-left-color: var(--warn);
}
.lane.running {
  border-left-color: var(--ok);
}
.lane.finished {
  border-left-color: var(--accent);
}
.lane-name {
  font-size: 0.8em;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--text-muted);
}
.who {
  font-size: 1.3em;
  font-weight: 600;
  color: var(--text-h);
}
.bib {
  color: var(--accent);
  margin-right: 6px;
}
.clock {
  font-size: 3.2em;
  font-weight: 700;
  line-height: 1.1;
  color: var(--ok);
  font-variant-numeric: tabular-nums;
}
.clock.improving {
  color: var(--warn);
}
.clock.slower {
  color: var(--error);
}
.virtual-rank {
  font-size: 1.3em;
  font-weight: 600;
  color: var(--text-h);
}
.clock.done {
  color: var(--text-h);
}
.clock.pending {
  color: var(--warn);
}
.best {
  font-size: 1.1em;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}
.status-text {
  font-size: 2em;
  font-weight: 700;
  color: var(--warn);
}
.status-text.void {
  color: var(--error);
}
.status-text.muted {
  font-size: 1.4em;
  font-weight: 600;
  color: var(--text-muted);
}
.provisional {
  margin: 8px 0 0;
  font-size: 0.8em;
}
.ranking table {
  font-size: 1.05em;
}
.ranking td {
  padding: 8px 10px;
}
.rank {
  width: 3em;
  font-weight: 700;
  color: var(--text-h);
}
.name {
  font-weight: 600;
  color: var(--text-h);
}
.time {
  text-align: right;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  color: var(--text-h);
}
.runs {
  text-align: right;
  width: 4em;
}
tr.gap td {
  text-align: center;
  color: var(--text-muted);
  line-height: 1;
}
tr.recent {
  background: var(--highlight-bg);
  box-shadow: inset 4px 0 0 var(--highlight);
}
/* The run that just ended, for information, beside the best when it is not the best */
.current-run {
  margin-right: 10px;
  font-size: 0.85em;
  font-weight: normal;
  color: var(--text-muted);
}
/* The time so far of a participant running, shown at their virtual rank, in the colour of their card's clock */
.running-time.lead {
  color: var(--ok);
}
.running-time.improving {
  color: var(--warn);
}
.running-time.slower {
  color: var(--error);
}
tr.no-time .time,
tr.no-time .rank {
  color: var(--text-muted);
  font-weight: normal;
}
/* A phone: low cards, the time beside the name, and the ranking on the width of the screen, without the runs */
@media (max-width: 720px), (max-height: 500px) {
  .live {
    --lane-height: 9rem;
    font-size: 1em;
  }
  .live.lane-portraits {
    --lane-height: 9.5rem;
  }
  .track {
    gap: 10px;
    margin-top: 4px;
  }
  /* Nobody on the lines: the ranking comes first */
  .track:not(:has(.lane)) {
    min-height: 0;
    padding: 12px 0;
  }
  .lane {
    gap: 4px;
    padding: 10px 14px;
    border-left-width: 6px;
  }
  .lane-row {
    gap: 12px;
  }
  .lane.portrait .lane-row {
    min-height: 0;
  }
  .lane-portrait {
    width: 72px;
  }
  .lane-content {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 2px 12px;
  }
  .lane-content > * {
    grid-column: 1;
  }
  .lane-content > .clock {
    grid-column: 2;
    grid-row: 1 / span 4;
    font-size: 2.4em;
  }
  .who {
    font-size: 1.15em;
    overflow-wrap: anywhere;
  }
  .status-text {
    font-size: 1.3em;
  }
  .status-text.muted,
  .virtual-rank {
    font-size: 1.05em;
  }
  .best {
    font-size: 0.95em;
  }
  .ranking table {
    font-size: 1em;
  }
  .ranking th,
  .ranking td {
    padding: 8px 5px;
  }
  .ranking th {
    white-space: normal;
  }
  .rank {
    width: 1.8em;
  }
}
@media (max-width: 720px) {
  .runs {
    display: none;
  }
}
</style>
