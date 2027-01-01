import { computed, shallowRef, watch, type Ref } from 'vue';
import { bestRule, isBetterTime, parseInstant, sameRun, valueOf } from '@shared/results';
import { formatDuration, formatValue } from '../format';
import { locale, t } from '../i18n';
import { rankAt, rankParticipants } from '../race/ranking';
import { cellText, type RankingColumn, type Standings } from '../race/rankingColumns';
import { rankingRows } from '../race/rankingRows';
import type { EventSettings, LastResult, LiveInstance, RunResult } from '../types';
import { isHere, type CardState, type Lane } from './useLanes';

export type Trend = 'lead' | 'improving' | 'slower';
// virtual.blocked: the time so far is not better than the participant's best, who stays at their real rank
export type BoardRow = ReturnType<typeof rankParticipants>[number] & { virtual: { elapsedMs: number; trend: Trend; blocked: boolean } | null };

/**
 * The provisional ranking of the live page: the participants by their best, those who just ran highlighted and, with
 * virtualRanking, those running at the rank of their time so far.
 */
export function useLiveRanking({
  instances,
  settings,
  results,
  standings,
  onTrack,
  cardState,
  now,
}: {
  instances: Ref<LiveInstance[]>;
  settings: Ref<EventSettings>;
  results: Ref<RunResult[]>;
  // The variables of the templates of the columns, for each participant
  standings: Ref<Standings>;
  onTrack: Ref<Lane[]>;
  cardState: (lane: Lane) => CardState;
  // The time of the server
  now: Ref<number>;
}) {
  // Which value is the best: the shortest time, or the longest for a slow race; the longest distance
  const best = computed(() => bestRule(settings.value));
  const showValue = (value: number) => formatValue(value, settings.value.measure, settings.value.precision);
  // On the clock of the computer that times the run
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
    const seconds = settings.value.highlightSeconds;
    if (!settings.value.highlightUntilNext && seconds <= 0) return runs;
    for (const { last, clockOffsetMs } of lastArrivals.value.values()) {
      if (!isHere(last)) continue;
      const age = now.value + clockOffsetMs - Date.parse(last.endedAt);
      if (settings.value.highlightUntilNext || age < seconds * 1000) {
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
    const value = valueOf(run, settings.value.measure);
    if (run.status !== 'ok' || value === null) return t(`common.status.${run.status}`);
    return value === best ? null : showValue(value);
  }
  const ranking = computed(() => rankParticipants(results.value, { attempts: settings.value.attempts, measure: settings.value.measure, best: best.value }));
  const bestOf = computed(() => new Map(ranking.value.map((entry) => [entry.bib, entry.best])));

  // The participants running now (a time is measured), by bib, with their time so far
  const runningNow = computed(() => {
    const running = new Map<string, { name: string; elapsedMs: number; duel?: string }>();
    if (settings.value.measure === 'distance') return running;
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
    const running = settings.value.virtualRanking ? runningNow.value : new Map<string, { name: string; elapsedMs: number }>();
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
      settings.value.rankingRows,
      board.value.flatMap((entry, index) =>
        entry.virtual || recentRuns.value.has(entry.bib) || (settings.value.virtualRanking && runningNow.value.has(entry.bib)) ? [index] : [],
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

  return { best, elapsed, ranking, bestOf, rankOf, virtualRun, runningNow, recentRuns, currentRunText, board, rankingShown, rowKey, boardCell };
}
