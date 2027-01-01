<script setup lang="ts">
import { errorText, eventPath, getJson } from '../api';
import { computed, ref, shallowRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { DEFAULT_SETTINGS } from '../types';
import type {
  EventSettings,
  LiveInstance,
  ParticipantsResponse,
  ResultsResponse,
  RunResult,
  ServerMessage,
  StandingsResponse,
  DuelSide,
} from '../types';
import { emptyStandings, rankingColumns, toStandings, type CellKind } from '../race/rankingColumns';
import { useRaceSocket } from '../composables/useRaceSocket';
import { interruptedSince } from '../mirrorLink';
import { readPageData } from '../pageData';
import { syncServerClock } from '../serverClock';
import { formatDuration, formatValue } from '../format';
import { isBetterTime, valueOf } from '@shared/results';
import FinalsBracket from '../components/race/FinalsBracket.vue';
import UnrankedMark from '../components/race/UnrankedMark.vue';
import FinalsPodium from '../components/race/FinalsPodium.vue';
import DuelAnnouncement from '../components/race/DuelAnnouncement.vue';
import { usePortraits } from '../composables/usePortraits';
import { genericPortrait } from '../race/genericPortrait';
import { animationSecondsOf } from '../race/announcements';
import { useAnnouncements } from '../composables/useAnnouncements';
import { isHere, useLanes, type Lane } from '../composables/useLanes';
import { useLiveRanking, type Trend } from '../composables/useLiveRanking';
import { useServerNow } from '../composables/useServerNow';
import { useFinals } from '../composables/useFinals';
import { useWakeLock } from '../composables/useWakeLock';
import { clockKey, duelLabel, duelSide, findDuel, opponentValue, unrankedBibs, waitedFor } from '../race/finals';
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

const { t, locale } = useI18n();

const instances = ref<LiveInstance[]>([]);
const liveLoaded = ref(false);
const results = ref<RunResult[]>([]);
// The settings of the event, the default ones until they are loaded
const settings = ref<EventSettings>(DEFAULT_SETTINGS);
// What a run measures: a time or a distance
const measure = computed(() => settings.value.measure);
const isDistance = computed(() => measure.value === 'distance');
// How long the announcements and the animation of the podium last
const animationSeconds = computed(() => animationSecondsOf(settings.value));
// The variables of the templates of the columns of the ranking, for each participant
const standings = shallowRef(emptyStandings());
const columns = computed(() => rankingColumns(settings.value.liveColumns, 'live', standings.value.common, locale.value, t, measure.value));
const showValue = (value: number) => formatValue(value, measure.value, settings.value.precision);
const valueOfResult = (result: RunResult) => valueOf(result, measure.value);
const error = ref<string | null>(null);

// The duels of finals, null for an event won by its ranking
const { finals, error: finalsError, loadFinals, onFinalsMessage } = useFinals();
// The finalists without a place of their own, marked after their name
const unranked = computed(() => unrankedBibs(finals.value));
// The screen stays on, and the computer awake, while the live page is shown
useWakeLock(() => true);

const { announcements, startedDuelBibs, podiumAnimated, showPodium } = useAnnouncements(finals, settings, instances, liveLoaded);
const { onTrack, cardState, onLines } = useLanes({ instances, finals, settings, results, startedDuelBibs });
const now = useServerNow(computed(() => onTrack.value.some((lane) => cardState(lane).kind === 'running')));
const { best, elapsed, ranking, bestOf, rankOf, virtualRun, runningNow, recentRuns, currentRunText, board, rankingShown, rowKey, boardCell } = useLiveRanking({
  instances,
  settings,
  results,
  standings,
  onTrack,
  cardState,
  now,
});

// How the cells of a kind of column are shown
const CELL_CLASSES: Record<CellKind, string> = { rank: 'rank', name: 'name', time: 'time mono', runs: 'runs muted', bib: 'mono', text: '' };

const { portraits, onPortraitsMessage } = usePortraits(
  computed(() => (eventExists.value ? competitionName.value : null)),
  computed(() => (eventExists.value ? event.value : null)),
);
/** The generic portrait of a finalist without one, in the style of the settings, another one each competition. */
const genericOf = (bib: string) => genericPortrait(bib, competitionName.value ?? '', settings.value.portraitStyle);
/** The portrait of the finalist on the card of a line (else a generic one), or null: nobody, or not shown. */
function lanePortrait(lane: Lane): string | null {
  if (!finals.value || !settings.value.livePortraits) return null;
  const state = cardState(lane);
  const bib = state.kind === 'finished' ? state.result.bib : state.kind === 'waiting' ? null : state.bib;
  return bib === null ? null : (portraits.value.get(bib) ?? genericOf(bib));
}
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

const pathOf = (...parts: string[]) => eventPath(competitionName.value, event.value, ...parts);

async function loadLive(): Promise<void> {
  try {
    instances.value = (await getJson<{ instances: LiveInstance[] }>('/api/live')).instances;
    liveLoaded.value = true;
  } catch (e) {
    error.value = t('live.loadError', { error: errorText(e) });
  }
}

let resultsRequest = 0;
async function loadResults(): Promise<void> {
  const request = ++resultsRequest;
  if (!eventExists.value) {
    results.value = [];
    settings.value = DEFAULT_SETTINGS;
    standings.value = emptyStandings();
    return;
  }
  try {
    const [resultsBody, participantsBody, standingsBody] = await Promise.all([
      readPageData<ResultsResponse>(pathOf('results')).then(({ body }) => body),
      readPageData<ParticipantsResponse>(pathOf('participants')).then(({ body }) => body),
      readPageData<StandingsResponse>(pathOf('standings')).then(({ body }) => body),
    ]);
    if (request !== resultsRequest) return;
    results.value = resultsBody.results ?? [];
    standings.value = toStandings(standingsBody);
    settings.value = participantsBody.settings ?? DEFAULT_SETTINGS;
    error.value = null;
  } catch (e) {
    if (request === resultsRequest) error.value = t('race.errors.loadResults', { error: errorText(e) });
  }
}

function onMessage(message: ServerMessage): void {
  onFinalsMessage(message);
  onPortraitsMessage(message);
  if (message.type === 'LIVE_UPDATE') {
    instances.value = message.instances;
  } else if (message.type === 'SETTINGS_UPDATE' && isHere(message)) {
    settings.value = message.settings;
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
  <main class="page live" :class="{ 'finals-live': finals && !finals.problem, 'lane-portraits': finals && settings.livePortraits, 'with-podium': showPodium }">
    <DuelAnnouncement
      v-if="finals && settings.announcements && announcements.length > 0"
      :key="announcements[0].key"
      :announcement="announcements[0]"
      :seconds="announcements[0].kind === 'winner' ? animationSeconds.winner : animationSeconds.duel"
      :label="duelLabel(finals, announcements[0].duel.id, t)"
      :portraits="settings.livePortraits ? portraits : undefined"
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
        <FinalsPodium v-if="showPodium" :animated="podiumAnimated" :seconds="animationSeconds.podium" :finals="finals" :portraits="settings.livePortraits ? portraits : undefined" :generic="genericOf" />
        <FinalsBracket v-if="!finals.problem" spectators without-places :seeds="settings.bracketSeeds" :finals="finals" :measure="measure" :precision="settings.precision" :clocks="bracketClocks" :portraits="settings.livePortraits ? portraits : undefined" :generic="genericOf" />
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
