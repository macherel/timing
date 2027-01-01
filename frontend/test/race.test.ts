import { describe, expect, it } from 'vitest';
import { formatDistance, formatDuration, formatTime, formatValue, hexByte } from '../src/format';
import { fromLocalInput, showDateTime, toLocalInput } from '../src/race/dateTime';
import { normalize, searchParticipants } from '../src/race/participantSearch';
import { rankingRows } from '../src/race/rankingRows';
import { cellText, defaultRankingColumns, rankingColumns, sameColumns, templateProblem, toStandings, usualTitle, variablesOf } from '../src/race/rankingColumns';
import { rankAt, rankParticipants } from '../src/race/ranking';
import { countsAsAttempt, eliminatedAt, failedAt, openDistance, parseInstant, recentRunsOf, sameRun } from '@shared/results';
import { takenParticipants } from '../src/race/takenParticipants';
import { clockOffset } from '../src/serverClock';
import type { LiveInstance, Participant, RunResult } from '../src/types';

describe('server clock', () => {
  it('is measured from the quickest request, halfway through it', () => {
    expect(clockOffset([])).toBeNull();
    expect(
      clockOffset([
        { sentAt: 1000, receivedAt: 1900, serverTime: 6800 },
        { sentAt: 2000, receivedAt: 2040, serverTime: 7020 },
      ]),
    ).toBe(5000);
  });
});

describe('format', () => {
  it('shows race times with milliseconds, and minutes from one minute', () => {
    expect(formatDuration(12345)).toBe('12.345');
    expect(formatDuration(62345)).toBe('1:02.345');
    expect(formatDuration(600000)).toBe('10:00.000');
  });

  it('shows distances in centimetres', () => {
    expect(formatDistance(345)).toBe('345 cm');
    expect(formatValue(345, 'distance', 'thousandth')).toBe('345 cm');
    expect(formatValue(12345, 'time', 'hundredth')).toBe('12.34');
  });

  it('cuts (does not round) a running clock to its decimals', () => {
    expect(formatDuration(12399, 1)).toBe('12.3');
    expect(formatDuration(59999, 1)).toBe('59.9');
  });

  it('shows 0 for a negative duration (clocks slightly apart)', () => {
    expect(formatDuration(-5)).toBe('0.000');
  });

  it('formats a time without decimals, in whole seconds', () => {
    expect(formatDuration(12000, 0)).toBe('12');
    expect(formatDuration(62000, 0)).toBe('1:02');
  });

  it('reads backend instants with nanoseconds', () => {
    expect(parseInstant('2026-11-05T10:00:12.345678901Z')).toBe(Date.parse('2026-11-05T10:00:12.345Z'));
    const local = new Date('2026-11-05T10:00:12.345Z');
    const pad = (n: number) => String(n).padStart(2, '0');
    expect(formatTime('2026-11-05T10:00:12.345678901Z')).toBe(
      `${pad(local.getHours())}:${pad(local.getMinutes())}:${pad(local.getSeconds())}.345`,
    );
  });

  it('shows a byte in hex', () => {
    expect(hexByte(1)).toBe('0x01');
    expect(hexByte(255)).toBe('0xff');
  });
});

describe('event period date-times', () => {
  it('converts UTC to the browser time for the inputs, and back', () => {
    const local = toLocalInput('2026-11-05T07:00Z');
    expect(local).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    expect(fromLocalInput(local)).toBe('2026-11-05T07:00Z');
  });

  it('keeps empty values empty', () => {
    expect(toLocalInput(null)).toBe('');
    expect(toLocalInput('not a date')).toBe('');
    expect(fromLocalInput('')).toBeNull();
  });

  it('shows a date-time with its offset', () => {
    expect(showDateTime('2026-11-05T07:00Z')).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} [+-]\d{2}:\d{2}$/);
  });
});

describe('searchParticipants', () => {
  const people: Participant[] = [
    { bib: '1', name: 'Hugo Guérin', category: '' },
    { bib: '12', name: 'Éloïse Dupont', category: '' },
    { bib: '21', name: 'Jean-Luc Martin', category: '' },
    { bib: '120', name: 'Léa Dupuis', category: '' },
  ];
  const bibs = (query: string, limit = 10) => searchParticipants(people, query, limit).map((p) => p.bib);

  it('ignores case and accents', () => {
    expect(normalize('Éloïse')).toBe('eloise');
    expect(bibs('ELOISE')).toEqual(['12']);
  });

  it('puts the exact bib first, then bibs starting with the number, then bibs containing it', () => {
    expect(bibs('12')).toEqual(['12', '120']);
    expect(bibs('1')).toEqual(['1', '12', '120', '21']);
  });

  it('matches the start of each part of the name, then anywhere in it', () => {
    expect(bibs('luc')).toEqual(['21']);
    expect(bibs('dup')).toEqual(['12', '120']);
    expect(bibs('tin')).toEqual(['21']);
  });

  it('needs every word to match, bib and name together', () => {
    expect(bibs('12 dup')).toEqual(['12', '120']);
    expect(bibs('12 lea')).toEqual(['120']);
    expect(bibs('hugo martin')).toEqual([]);
  });

  it('lists everyone for an empty search, and limits a search', () => {
    expect(bibs('  ')).toEqual(['1', '12', '21', '120']);
    expect(bibs('1', 2)).toEqual(['1', '12']);
  });
});

describe('distance attempts', () => {
  const jump = (distanceCm: number, status: RunResult['status']): RunResult => ({
    bib: '7', name: 'X', start: '2026-11-05T10:00:00Z', finish: null, timeMs: null, distanceCm, status, computer: null, line: null,
  });

  it('eliminates at the distance where all the attempts allowed are used without validating it, invalid runs not counted', () => {
    // Validated at the last attempt: not eliminated
    expect(eliminatedAt([jump(345, 'dq'), jump(345, 'ok')], 2)).toBeNull();
    const runs = [jump(345, 'ok'), jump(360, 'dq'), jump(360, 'invalid'), jump(360, 'dq')];
    expect(eliminatedAt(runs, 2)).toBe(360);
    expect(eliminatedAt(runs, 3)).toBeNull();
    expect(eliminatedAt(runs, null)).toBeNull();
    // A validation resets the count at its distance, so failing it again afterwards eliminates
    const again = [jump(345, 'dq'), jump(345, 'ok'), jump(345, 'dq'), jump(345, 'dq')];
    expect(eliminatedAt(again, 2)).toBe(345);
    expect(eliminatedAt(again, 3)).toBeNull();
    expect(failedAt(again, 345)).toBe(2);
    expect(failedAt(again.slice(0, 2), 345)).toBe(0);
  });

  it('keeps the participant at the last distance started until it is validated', () => {
    expect(openDistance([])).toBeNull();
    expect(openDistance([jump(345, 'ok'), jump(360, 'dq')])).toBe(360);
    expect(openDistance([jump(360, 'dq'), jump(360, 'ok')])).toBeNull();
    // Failed again after its validation: started again
    expect(openDistance([jump(360, 'ok'), jump(360, 'dq')])).toBe(360);
    // An invalid run does not start a distance
    expect(openDistance([jump(345, 'ok'), jump(360, 'invalid')])).toBeNull();
  });
});

describe('results', () => {
  const run = (extra: Partial<RunResult>): RunResult => ({
    distanceCm: null,
    bib: '7',
    name: 'Hugo',
    start: '2026-11-05T10:00:00Z',
    finish: null,
    timeMs: null,
    status: 'ok',
    computer: 'PC',
    line: 'Line 1',
    ...extra,
  });

  it('identifies a run by bib and start together', () => {
    expect(sameRun(run({}), run({ status: 'dq' }))).toBe(true);
    expect(sameRun(run({}), run({ bib: '8' }))).toBe(false);
    expect(sameRun(run({}), run({ start: '2026-11-05T10:01:00Z' }))).toBe(false);
  });

  it('does not count invalid runs as attempts', () => {
    expect(countsAsAttempt(run({ status: 'ok' }))).toBe(true);
    expect(countsAsAttempt(run({ status: 'dq' }))).toBe(true);
    expect(countsAsAttempt(run({ status: 'invalid' }))).toBe(false);
  });

  it('keeps the last runs of a line of a computer, the latest first', () => {
    const at = (minute: number) => `2026-11-05T10:0${minute}:00Z`;
    const results = [
      run({ bib: '1', start: at(1) }),
      run({ bib: '2', start: at(2), line: 'Line 2' }),
      run({ bib: '3', start: at(3), computer: 'Other PC' }),
      run({ bib: '4', start: at(4), computer: null, line: null }),
      run({ bib: '5', start: at(5) }),
      run({ bib: '6', start: at(6) }),
      run({ bib: '7', start: at(7) }),
    ];
    expect(recentRunsOf(results, 'PC', 'Line 1', 3).map((r) => r.bib)).toEqual(['7', '6', '5']);
    expect(recentRunsOf(results, 'PC', 'Line 1', 10).map((r) => r.bib)).toEqual(['7', '6', '5', '1']);
    expect(recentRunsOf(results, 'PC', 'Line 1', 0)).toEqual([]);
  });
});

describe('rankingRows', () => {
  it('shows the first entries, and an ellipsis for the others', () => {
    expect(rankingRows(3, 10, [])).toEqual([0, 1, 2]);
    expect(rankingRows(10, 10, [])).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(rankingRows(12, 3, [])).toEqual([0, 1, 2, null]);
    expect(rankingRows(0, 10, [5])).toEqual([]);
  });

  it('shows an entry just ranked, with the entries before and after it', () => {
    expect(rankingRows(20, 3, [10])).toEqual([0, 1, 2, null, 9, 10, 11, null]);
    // The last one: no entry after it, no ellipsis at the end
    expect(rankingRows(20, 3, [19])).toEqual([0, 1, 2, null, 18, 19]);
    // Right after the first ones, or one further: no ellipsis between them
    expect(rankingRows(20, 3, [3])).toEqual([0, 1, 2, 3, 4, null]);
    expect(rankingRows(20, 3, [4])).toEqual([0, 1, 2, 3, 4, 5, null]);
    // Among the first ones: with its neighbours too, the next one after the last of them
    expect(rankingRows(20, 3, [1])).toEqual([0, 1, 2, null]);
    expect(rankingRows(20, 3, [2])).toEqual([0, 1, 2, 3, null]);
    expect(rankingRows(20, 3, [0])).toEqual([0, 1, 2, null]);
    expect(rankingRows(3, 3, [2])).toEqual([0, 1, 2]);
  });

  it('shows each entry just ranked, joining the neighbours they share', () => {
    expect(rankingRows(30, 3, [20, 10])).toEqual([0, 1, 2, null, 9, 10, 11, null, 19, 20, 21, null]);
    expect(rankingRows(30, 3, [10, 12])).toEqual([0, 1, 2, null, 9, 10, 11, 12, 13, null]);
  });
});

describe('rankParticipants', () => {
  const run = (bib: string, minute: number, timeMs: number | null, status: RunResult['status'] = 'ok'): RunResult => ({
    distanceCm: null,
    bib,
    name: `P${bib}`,
    start: `2026-11-05T10:${String(minute).padStart(2, '0')}:00Z`,
    finish: null,
    timeMs,
    status,
    computer: 'PC',
    line: 'Line 1',
  });

  it('ranks by best, then by the attempt that reached it, invalid runs and runs beyond the attempts left out', () => {
    const results = [
      run('1', 0, 12000),
      run('1', 1, 11000),
      run('2', 2, 11000),
      run('3', 3, 9000, 'invalid'),
      run('3', 4, null, 'dq'),
      run('4', 5, 13000),
      run('4', 6, 10000),
      run('4', 7, 10000, 'invalid'),
      run('4', 8, 9000),
    ];
    const ranking = rankParticipants(results, { attempts: 2, measure: 'time', best: 'shortest' });
    expect(ranking.map((entry) => [entry.bib, entry.best, entry.bestAttempt, entry.runs])).toEqual([
      ['4', 10000, 2, 2],
      ['2', 11000, 1, 1],
      ['1', 11000, 2, 2],
      ['3', null, 0, 1],
    ]);
    expect(ranking.map((_, index) => rankAt(ranking, index))).toEqual([1, 2, 3, null]);
  });

  it('shares a rank for the same best reached at the same attempt, the longest first for a slow race', () => {
    const ranking = rankParticipants([run('1', 0, 5000), run('2', 1, 5000), run('3', 2, 4000)], {
      attempts: null,
      measure: 'time',
      best: 'longest',
    });
    expect(ranking.map((entry) => entry.bib)).toEqual(['1', '2', '3']);
    expect(ranking.map((_, index) => rankAt(ranking, index))).toEqual([1, 1, 3]);
  });
});

describe('rankingColumns', () => {
  const t = (key: string) =>
    ({ 'live.bib': 'Bib', 'live.name': 'Name', 'live.bestTime': 'Best time', 'live.bestDistance': 'Best distance', 'live.runs': 'Runs', 'live.category': 'Category' })[key] ?? key;
  const standings = toStandings({
    common: { competition: 'CFM26', event: '100m', measure: 'time', count: 2 },
    lines: [
      { bib: '7', vars: { bib: '7', name: 'Hugo Guérin', status: 'OK', rank: 1, attempts: 2, minutes: 0, seconds: 10, fraction: 25 }, columns: { 'Club sportif': 'CNM' } },
      { bib: '12', vars: { bib: '12', name: 'Léa Martin', status: 'DNS', rank: '', attempts: 0 }, columns: {} },
    ],
  });

  it('shows the usual columns without settings, titled in the language of the page', () => {
    const columns = rankingColumns(null, 'results', standings.common, 'en', t, 'time');
    expect(columns.map((column) => column.title)).toEqual(['#', 'Bib', 'Name', 'Best time', 'Runs']);
    expect(columns.map((column) => column.kind)).toEqual(['rank', 'bib', 'name', 'time', 'runs']);
    const hugo = { bib: '7', name: 'Hugo Guérin' };
    expect(columns.map((column) => cellText(column, standings, hugo, { rank: 1, best: '10.25' }))).toEqual(['1', '7', 'Hugo Guérin', '10.25', '2']);
    const lea = { bib: '12', name: 'Léa Martin' };
    expect(columns.map((column) => cellText(column, standings, lea, { rank: '', best: '' }))).toEqual(['–', '12', 'Léa Martin', '—', '0']);
    // The usual columns have no title: the same in every language and for every measure
    expect(defaultRankingColumns('live').map((column) => column.title)).toEqual(['', '', '', '', '']);
    expect(defaultRankingColumns('live')[3].value).toBe('{liveBest}');
    expect(rankingColumns(null, 'live', {}, 'en', t, 'distance')[3].title).toBe('Best distance');
  });

  it('gives an empty title the usual title of the variable of its value', () => {
    expect(usualTitle('{upper(name)}', 'results', t, 'time')).toBe('Name');
    expect(usualTitle('{if lang == "fr"}{category}{end}', 'results', t, 'time')).toBe('Category');
    expect(usualTitle('{bib} {name}', 'results', t, 'time')).toBe('');
    expect(usualTitle('{liveBest}', 'results', t, 'time')).toBe('');
    expect(usualTitle('{if best}{best}{else}—{end}', 'results', t, 'distance')).toBe('Best distance');
  });

  it('writes columns of the settings with the variables of the server and of the page', () => {
    const columns = rankingColumns(
      [
        { title: '{event}', value: '{upper(name)} ({col("club sportif")})' },
        { title: 'Time', value: '{liveBest}' },
        { title: '{{x}}', value: '{minutes}:{pad(seconds, 2)}.{pad(fraction, 2)}' },
      ],
      'live',
      standings.common,
      'en',
      t,
      'time',
    );
    expect(columns.map((column) => column.title)).toEqual(['100m', 'Time', '{x}']);
    // A title and a value in the language of the page
    const lang = '{if lang == "fr"}Rang{elif lang == "de"}Platz{else}Rank{end}';
    const titled = (code: string) => rankingColumns([{ title: lang, value: '{rank}' }], 'live', {}, code, t, 'time')[0].title;
    expect([titled('fr'), titled('de'), titled('en')]).toEqual(['Rang', 'Platz', 'Rank']);
    const valued = rankingColumns([{ title: '', value: lang }], 'results', {}, 'fr', t, 'time')[0];
    expect(cellText(valued, standings, { bib: '7', name: 'Hugo Guérin' }, { lang: 'de' })).toBe('Platz');
    expect(columns.map((column) => [column.kind, column.liveBest, column.usesName])).toEqual([
      ['name', false, true],
      ['time', true, false],
      ['time', false, false],
    ]);
    expect(columns.map((column) => cellText(column, standings, { bib: '7', name: 'Hugo Guérin' }, { liveBest: '10.25' }))).toEqual(['HUGO GUÉRIN (CNM)', '10.25', '0:10.25']);
    // A participant the server does not know yet: their bib and name
    expect(cellText(columns[0], standings, { bib: '99', name: 'New' }, {})).toBe('NEW ()');
  });

  it('falls back on the usual columns when one cannot be read, and tells the problems of a template', () => {
    expect(rankingColumns([{ title: '', value: '{liveBest}' }], 'results', {}, 'en', t, 'time').map((column) => column.title)).toEqual(['#', 'Bib', 'Name', 'Best time', 'Runs']);
    expect(templateProblem('{liveBest}', variablesOf('results'))).toMatch(/unknown variable "liveBest"/);
    expect(templateProblem('{liveBest}', variablesOf('live'))).toBeNull();
    expect(templateProblem('{lang}', variablesOf('results'))).toBeNull();
    expect(sameColumns(defaultRankingColumns('results'), defaultRankingColumns('results'))).toBe(true);
    expect(sameColumns(defaultRankingColumns('results'), defaultRankingColumns('live'))).toBe(false);
  });
});

describe('takenParticipants', () => {
  const ready = (line: string, bib: string, event = 'E') => ({
    line,
    enabled: true,
    ready: true,
    run: { status: 'ready' as const, competition: 'C', event, participant: { bib, name: `P${bib}`, category: '' } },
    lastResult: null,
  });
  const view = (line: string | null, bib: string | null, event = 'E') => ({
    competition: 'C',
    event,
    line,
    participant: bib ? { bib, name: `P${bib}` } : null,
  });
  const instance = (name: string, self: boolean, lines: any[], viewing: any[]): LiveInstance =>
    ({ id: name, name, self, clockOffsetMs: 0, lines, viewing }) as LiveInstance;

  it('takes the participants selected, ready or running elsewhere, here or on a synced computer, in the same event', () => {
    const taken = takenParticipants(
      [
        instance('Here', true, [ready('Line 1', '1'), ready('Line 2', '2')], [view('Line 1', '1'), view('Line 2', '2'), view('Line 2', '3')]),
        instance('There', false, [ready('Line 1', '4'), ready('Line 2', '5', 'Other')], [view('Manuel', '6'), view(null, '7', 'Other')]),
      ],
      'C',
      'E',
      { line: 'Line 1', bib: '1' },
    );
    expect([...taken.keys()].sort()).toEqual(['2', '3', '4', '6']);
    expect(taken.get('4')).toEqual({ computer: 'There', line: 'Line 1' });
  });

  it('leaves out the run of its own line and what it shows itself', () => {
    const taken = takenParticipants([instance('Here', true, [ready('Line 1', '1')], [view('Line 1', '1')])], 'C', 'E', {
      line: 'Line 1',
      bib: '1',
    });
    expect(taken.size).toBe(0);
  });

  it('leaves out the participant it just let go, still in the last update', () => {
    const instances = [instance('Here', true, [], [view('Line 1', '1'), view('Line 2', '2')])];
    const taken = takenParticipants(instances, 'C', 'E', { line: 'Line 1', bib: null, previous: '1' });
    expect([...taken.keys()]).toEqual(['2']);
  });
});
