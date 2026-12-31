<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, shallowRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { EventSettings, Participant, ParticipantsResponse, ResultsResponse, RunResult, ServerMessage, StandingsResponse, UdaColumn } from '../types';
import { cellText, emptyStandings, rankingColumns, toStandings, type CellKind, type RankingColumn } from '../race/rankingColumns';
import { useRaceSocket } from '../composables/useRaceSocket';
import { readPageData } from '../pageData';
import { formatTime, formatValue, parseInstant } from '../format';
import { rankAt, rankParticipants, type RankingEntry } from '../race/ranking';
import { bestRule, countsAsAttempt, valueOf, withinAttempts } from '../race/results';
import { searchParticipants } from '../race/participantSearch';
import FinalsBracket from '../components/race/FinalsBracket.vue';
import UnrankedMark from '../components/race/UnrankedMark.vue';
import { unrankedBibs } from '../race/finals';
import { remoteViewer } from '../adminLock';
import { observeStickyHeight } from '../stickyHeight';
import FinalsExport from '../components/race/FinalsExport.vue';
import { useFinals } from '../composables/useFinals';
import { useWakeLock } from '../composables/useWakeLock';
import { event, eventExists, competitionName, competitionsLoaded, loadCompetitions } from '../selection';

/**
 * The complete ranking of the selected competition and event, kept up to date: every participant who ran, by best
 * result, then those who did not run yet, in the columns of the settings (templates, as those of the UDA export), with
 * a note that it is not official. A search finds a participant and goes to their row; a click on a participant (the
 * cell of their name, or of the first column) opens their details, with all their runs. In finals, the bracket, then the
 * finalists by place.
 */

// Matches of the search offered at once
const MATCHES = 8;
// How long the row of a participant found stays highlighted
const FOUND_MS = 4000;

const { t, locale } = useI18n();

const results = ref<RunResult[]>([]);
const participants = ref<Participant[]>([]);
const attempts = ref<number | null>(null);
const measure = ref<NonNullable<EventSettings['measure']>>('time');
const bestSetting = ref<EventSettings['best']>('shortest');
const precision = ref<EventSettings['precision']>('hundredth');
const bracketSeeds = ref<EventSettings['bracketSeeds']>();
const error = ref<string | null>(null);
const isDistance = computed(() => measure.value === 'distance');
const best = computed(() => bestRule({ measure: measure.value, best: bestSetting.value }));
const showValue = (value: number) => formatValue(value, measure.value, precision.value);
const valueOfResult = (result: RunResult) => valueOf(result, measure.value);

const isHere = (item: { competition: string; event: string }) => item.competition === competitionName.value && item.event === event.value;

const { finals, error: finalsError, loadFinals, onFinalsMessage } = useFinals();
// The screen stays on, and the computer awake, while the results page is shown
useWakeLock(() => true);
// The finalists without a place of their own, marked after their name
const unranked = computed(() => unrankedBibs(finals.value));
const ranking = computed(() => rankParticipants(results.value, { attempts: attempts.value, measure: measure.value, best: best.value }));
const categoryOf = computed(() => new Map(participants.value.map((p) => [p.bib, p.category])));
// The columns of the ranking (null: the usual ones), and the variables of their templates for each participant
const resultsColumns = ref<UdaColumn[] | null>(null);
const standings = shallowRef(emptyStandings());
const columns = computed(() => rankingColumns(resultsColumns.value, 'results', standings.value.common, locale.value, t, measure.value));
// The column whose cell opens the details of the participant: the first one with their name, else the first one
const detailsColumn = computed(() => columns.value.find((column) => column.usesName) ?? columns.value[0]);
// How the cells of a kind of column are shown
const CELL_CLASSES: Record<CellKind, string> = { rank: 'rank', name: 'name', time: 'time mono', runs: 'runs muted', bib: 'mono', text: '' };
/** The text of a cell of a row: the value of its column for the participant, with their rank and best result as shown. */
const rowCell = (column: RankingColumn, row: Row) =>
  cellText(column, standings.value, row, { rank: row.rank ?? '', best: row.best === null ? '' : showValue(row.best), lang: locale.value });

// A row of the table: a participant of the ranking with their rank, then the participants without a run yet
interface Row extends RankingEntry {
  rank: number | null;
  category: string;
}
const rows = computed<Row[]>(() => {
  const ranked = ranking.value.map((entry, index): Row => ({ ...entry, rank: rankAt(ranking.value, index), category: categoryOf.value.get(entry.bib) ?? '' }));
  if (finals.value) {
    const byBib = new Map(ranked.map((row) => [row.bib, row]));
    return finals.value.ranking.map(({ bib, name, rank }): Row => ({
      ...(byBib.get(bib) ?? { bib, name, best: null, bestAttempt: 0, runs: 0, category: categoryOf.value.get(bib) ?? '' }),
      rank,
    }));
  }
  const inRanking = new Set(ranked.map((row) => row.bib));
  const notYet = participants.value
    .filter((p) => !inRanking.has(p.bib))
    .sort((a, b) => Number(a.bib) - Number(b.bib))
    .map((p): Row => ({ bib: p.bib, name: p.name, best: null, bestAttempt: 0, runs: 0, rank: null, category: p.category }));
  return [...ranked, ...notYet];
});
const rowOf = computed(() => new Map(rows.value.map((row) => [row.bib, row])));

// Search: by partial bib and/or name, as on the race page
const query = ref('');
const matches = computed(() => (query.value.trim() === '' ? [] : searchParticipants(rows.value, query.value, MATCHES)));
const table = ref<HTMLElement | null>(null);
// The participant found, highlighted for a while
const found = ref<string | null>(null);
let foundTimer: ReturnType<typeof setTimeout> | undefined;

async function goTo(bib: string): Promise<void> {
  query.value = '';
  found.value = bib;
  clearTimeout(foundTimer);
  foundTimer = setTimeout(() => (found.value = null), FOUND_MS);
  await nextTick();
  const row = table.value?.querySelector<HTMLElement>(`tr[data-bib="${CSS.escape(bib)}"]`);
  row?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  row?.querySelector<HTMLElement>('button.who')?.focus({ preventScroll: true });
}

function onSearchKey(event: KeyboardEvent): void {
  if (event.key === 'Enter' && matches.value.length > 0) {
    event.preventDefault();
    goTo(matches.value[0].bib);
  } else if (event.key === 'Escape') {
    query.value = '';
  }
}

// The title and the search stay at the top of the window while the page scrolls (below the title bar), the header of
// the table just below them: its offset follows their height (e.g. wrapped on a narrow window)
const head = ref<HTMLElement | null>(null);
const headHeight = ref(0);
const headObserver = observeStickyHeight((height) => (headHeight.value = height));
watch(head, (element, previous) => headObserver.follow(element, previous));
onUnmounted(headObserver.stop);

// Details of a participant, in a dialog
const dialog = ref<HTMLDialogElement | null>(null);
const shownBib = ref<string | null>(null);
const shown = computed(() => (shownBib.value === null ? null : (rowOf.value.get(shownBib.value) ?? null)));

async function showDetails(bib: string): Promise<void> {
  shownBib.value = bib;
  await nextTick();
  if (!dialog.value?.open) dialog.value?.showModal();
}

function closeDetails(): void {
  dialog.value?.close();
}

// A click on the backdrop (outside the content of the dialog) closes it
function onDialogClick(event: MouseEvent): void {
  if (event.target === dialog.value) closeDetails();
}

// The runs of the participant shown, the first one first, numbered; those beyond the attempts allowed marked
const shownRuns = computed(() => {
  if (shownBib.value === null) return [];
  const runs = results.value.filter((r) => r.bib === shownBib.value).sort((a, b) => parseInstant(a.start) - parseInstant(b.start));
  const within = new Set(withinAttempts(runs, attempts.value));
  let attempt = 0;
  return runs.map((result, index) => ({
    result,
    n: index + 1,
    attempt: countsAsAttempt(result) ? ++attempt : null,
    beyond: !within.has(result),
  }));
});
const usedAttempts = computed(() => shownRuns.value.filter((run) => run.attempt !== null).length);
// The best run is marked once there are several valid ones to tell apart
const validRuns = computed(() => shownRuns.value.filter((run) => !run.beyond && run.result.status === 'ok' && valueOfResult(run.result) !== null).length);
const isBest = (run: (typeof shownRuns.value)[number]) =>
  validRuns.value > 1 &&
  !run.beyond && run.result.status === 'ok' && shown.value?.best !== null && valueOfResult(run.result) === shown.value?.best;

const eventPath = () => `/api/competitions/${encodeURIComponent(competitionName.value)}/${encodeURIComponent(event.value)}`;

let resultsRequest = 0;
async function loadResults(): Promise<void> {
  const request = ++resultsRequest;
  if (!eventExists.value) {
    results.value = [];
    participants.value = [];
    resultsColumns.value = null;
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
    standings.value = toStandings(standingsBody);
    resultsColumns.value = participantsBody.settings?.resultsColumns ?? null;
    results.value = resultsBody.results ?? [];
    participants.value = participantsBody.participants ?? [];
    // In finals, the attempts are those of each duel
    attempts.value = participantsBody.settings?.format === 'finals' ? null : (participantsBody.settings?.attempts ?? null);
    measure.value = participantsBody.settings?.measure ?? 'time';
    bestSetting.value = participantsBody.settings?.best ?? 'shortest';
    precision.value = participantsBody.settings?.precision ?? 'hundredth';
    bracketSeeds.value = participantsBody.settings?.bracketSeeds;
    error.value = null;
  } catch (e) {
    if (request === resultsRequest) error.value = t('race.errors.loadResults', { error: e instanceof Error ? e.message : String(e) });
  }
}

function onMessage(message: ServerMessage): void {
  onFinalsMessage(message);
  if (
    (message.type === 'RUN_RESULT' ||
      message.type === 'RESULT_UPDATE' ||
      message.type === 'SYNC_UPDATE' ||
      message.type === 'SETTINGS_UPDATE') &&
    isHere(message)
  ) {
    loadResults();
  }
}

useRaceSocket({
  onMessage,
  onConnect: () => {
    loadFinals();
    loadResults();
  },
});
if (!competitionsLoaded.value) loadCompetitions();
watch([competitionName, event, eventExists], () => {
  closeDetails();
  loadResults();
}, { immediate: true });
</script>

<template>
  <main class="page results">
    <p v-if="error || finalsError" class="alert error">{{ error ?? finalsError }}</p>

    <div v-if="competitionsLoaded && !eventExists" class="alert hint choose">
      <span>{{ $t('results.choose') }}</span>
      <RouterLink to="/?open=results" class="button">{{ $t('common.choose') }}</RouterLink>
    </div>

    <template v-else-if="eventExists">
      <p v-if="finals?.problem" class="alert hint">{{ $t(`finals.problem.${finals.problem}`, { source: finals.source ?? '' }) }}</p>
      <template v-else-if="finals">
        <FinalsBracket :finals="finals" :measure="measure" :precision="precision" :seeds="bracketSeeds" without-places />
        <!-- Not on the other computers of the network -->
        <FinalsExport v-if="!remoteViewer" :competition="competitionName" :event="event" :finals="finals" />
      </template>
      <div ref="head" class="head">
        <h2>{{ $t('live.provisionalRanking') }}</h2>
        <div class="search">
          <input
            v-model="query"
            type="search"
            :placeholder="$t('results.searchPlaceholder')"
            :aria-label="$t('results.search')"
            autocomplete="off"
            data-testid="ranking-search"
            @keydown="onSearchKey"
          />
          <ul v-if="query.trim() !== ''" class="matches" :aria-label="$t('results.matches')">
            <li v-if="matches.length === 0" class="muted">{{ $t('results.noMatch') }}</li>
            <li v-for="match in matches" :key="match.bib">
              <button type="button" @click="goTo(match.bib)">
                <span class="match-rank">{{ match.rank ?? '–' }}</span>
                <span class="mono bib">{{ match.bib }}</span>
                {{ match.name }} <UnrankedMark v-if="unranked.has(match.bib)" />
              </button>
            </li>
          </ul>
        </div>
      </div>

      <p v-if="rows.length === 0" class="muted">{{ $t('live.noResult') }}</p>
      <table v-else ref="table" class="ranking-table" :style="{ '--head-height': `${headHeight}px` }">
        <thead>
          <tr>
            <th v-for="column in columns" :key="column.key" :class="CELL_CLASSES[column.kind]">{{ column.title }}</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in rows"
            :key="row.bib"
            :data-bib="row.bib"
            :class="{ found: found === row.bib, 'no-time': row.best === null }"
          >
            <td v-for="column in columns" :key="column.key" :class="CELL_CLASSES[column.kind]">
              <button v-if="column === detailsColumn" type="button" class="who" :title="$t('results.details')" @click="showDetails(row.bib)">
                {{ rowCell(column, row) }}
              </button>
              <template v-else>{{ rowCell(column, row) }}</template>
              {{ ' ' }}<UnrankedMark v-if="column.kind === 'name' && unranked.has(row.bib)" />
            </td>
          </tr>
        </tbody>
      </table>
      <p class="muted not-official" data-testid="not-official-note">{{ $t('results.notOfficial') }}</p>
    </template>

    <dialog ref="dialog" class="details" :aria-label="shown ? `${shown.bib} ${shown.name}` : undefined" @click="onDialogClick" @close="shownBib = null">
      <div v-if="shown" class="content">
        <header>
          <h3><span class="mono bib">{{ shown.bib }}</span> {{ shown.name }} <UnrankedMark v-if="unranked.has(shown.bib)" /></h3>
          <button type="button" class="close" :aria-label="$t('results.close')" :title="$t('results.close')" @click="closeDetails">✕</button>
        </header>
        <dl>
          <template v-if="shown.category">
            <dt>{{ $t('live.category') }}</dt>
            <dd>{{ shown.category }}</dd>
          </template>
          <dt>{{ $t('results.rank') }}</dt>
          <dd data-testid="details-rank">{{ shown.rank ?? '–' }}</dd>
          <dt>{{ $t(isDistance ? 'live.bestDistance' : 'live.bestTime') }}</dt>
          <dd class="mono">{{ shown.best === null ? '—' : showValue(shown.best) }}</dd>
          <dt>{{ $t('results.attempts') }}</dt>
          <dd>{{ attempts === null ? usedAttempts : $t('results.attemptsOf', { n: usedAttempts, total: attempts }) }}</dd>
        </dl>
        <p v-if="shownRuns.length === 0" class="muted">{{ $t('run.noRun') }}</p>
        <table v-else data-testid="details-runs">
          <thead>
            <tr>
              <th>{{ $t('run.run') }}</th>
              <th class="time">{{ $t(isDistance ? 'run.distance' : 'run.time') }}</th>
              <th>{{ $t(isDistance ? 'run.typedAt' : 'run.startedAt') }}</th>
              <th>{{ $t('run.status') }}</th>
              <th>{{ $t('results.where') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="run in shownRuns" :key="run.result.start" :class="{ best: isBest(run), void: run.result.status !== 'ok' || run.beyond }">
              <td>{{ run.n }}</td>
              <td class="time mono">
                <s v-if="run.result.status !== 'ok' && valueOfResult(run.result) !== null">{{ showValue(valueOfResult(run.result)!) }}</s>
                <template v-else-if="valueOfResult(run.result) !== null">{{ showValue(valueOfResult(run.result)!) }}</template>
                <span v-else class="muted">—</span>
                <span v-if="isBest(run)" class="badge ok">{{ $t('run.best') }}</span>
                <span v-if="run.beyond" class="badge warn" :title="$t('run.beyondAttemptsTitle', { n: attempts ?? 0 })">{{ $t('run.beyondAttempts') }}</span>
              </td>
              <td class="mono muted">{{ formatTime(run.result.start) }}</td>
              <td :class="['status', run.result.status]">{{ $t(`common.status.${run.result.status}`) }}</td>
              <td class="muted">{{ [run.result.computer, run.result.line].filter(Boolean).join(' · ') }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </dialog>
  </main>
</template>

<style scoped>
.choose {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
/* The title and the search, always at hand at the top of the window, below the title bar */
.head {
  position: sticky;
  top: var(--nav-height, 0px);
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 8px;
  padding: 8px 0;
  background: var(--bg);
}
.head h2 {
  margin: 0;
}
.not-official {
  margin: 8px 0 0;
  font-size: 0.8em;
}
.search {
  position: relative;
  width: min(320px, 100%);
}
.search input {
  width: 100%;
  box-sizing: border-box;
}
/* The participants matching the search, over the table */
.matches {
  position: absolute;
  z-index: 10;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  margin: 0;
  padding: 4px;
  list-style: none;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.15);
}
.matches li.muted {
  padding: 6px 8px;
}
.matches button {
  display: flex;
  align-items: baseline;
  gap: 8px;
  width: 100%;
  margin: 0;
  padding: 6px 8px;
  border: none;
  background: transparent;
  color: var(--text-h);
  text-align: left;
}
.matches button:hover,
.matches button:focus-visible {
  background: var(--accent-bg);
  outline: none;
}
.match-rank {
  min-width: 2em;
  font-weight: 700;
}
.bib {
  color: var(--accent);
}
.rank {
  width: 3em;
  font-weight: 700;
  color: var(--text-h);
}
.name {
  font-weight: 600;
}
/* The name opens the details of the participant */
button.who {
  margin: 0;
  padding: 0;
  border: none;
  background: none;
  color: var(--text-h);
  font: inherit;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
}
button.who:hover,
button.who:focus-visible {
  color: var(--accent);
  text-decoration: underline;
}
.time {
  text-align: right;
}
td.time {
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  color: var(--text-h);
}
.runs {
  text-align: right;
  width: 4em;
}
/* The header of the ranking stays below the search while the page scrolls (its border drawn by a shadow, as collapsed
   borders do not follow it) */
.ranking-table thead th {
  position: sticky;
  top: calc(var(--nav-height, 0px) + var(--head-height, 0px));
  z-index: 1;
  background: var(--bg);
  box-shadow: inset 0 -1px 0 var(--border);
}
tr.found {
  background: var(--highlight-bg);
  outline: 2px solid var(--highlight);
  outline-offset: -2px;
}
tr.no-time .time,
tr.no-time .rank {
  color: var(--text-muted);
  font-weight: normal;
}
.details {
  width: min(640px, calc(100vw - 32px));
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--bg);
  color: var(--text);
}
.details::backdrop {
  background: rgba(0, 0, 0, 0.4);
}
.details .content {
  padding: 16px 20px 20px;
}
.details header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.details h3 {
  margin: 0 0 12px;
}
.close {
  margin: 0;
  padding: 2px 8px;
  border: none;
  background: transparent;
  color: var(--text-muted);
}
.close:hover {
  color: var(--text-h);
}
dl {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 4px 16px;
  margin: 0 0 16px;
}
dt {
  color: var(--text-muted);
}
dd {
  margin: 0;
  font-weight: 600;
  color: var(--text-h);
}
.details tr.best .time {
  color: var(--ok);
}
.details tr.void .time {
  color: var(--text-muted);
  font-weight: normal;
}
.details td.status.invalid {
  color: var(--warn);
}
.details td.status.dq {
  color: var(--error);
}
.badge {
  margin-left: 6px;
}
/* A phone: the search on the whole width, and the ranking without the runs, which the details of a participant give */
@media (max-width: 720px) {
  .head {
    gap: 8px;
  }
  .head h2 {
    padding-bottom: 0;
    border-bottom: none;
  }
  .search {
    width: 100%;
  }
  .search input {
    min-height: 42px;
  }
  .matches button {
    min-height: 42px;
    align-items: center;
  }
  .ranking-table th,
  .ranking-table td {
    padding: 9px 5px;
  }
  .ranking-table th {
    white-space: normal;
  }
  .rank {
    width: 1.8em;
  }
  .ranking-table .runs {
    display: none;
  }
  .details .content {
    padding: 14px;
  }
  .close {
    min-width: 40px;
    min-height: 40px;
  }
  .details th,
  .details td {
    padding: 6px 4px;
  }
  /* The computer and the line of a run */
  .details th:last-child,
  .details td:last-child {
    display: none;
  }
}
</style>
