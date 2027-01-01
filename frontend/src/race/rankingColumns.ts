import type { Measure, StandingsResponse, UdaColumn } from '../types';
import { DISPLAY_VARIABLES, LIVE_VARIABLES, RANKING_HEADER_VARIABLES, parseTemplate, renderTemplate, templateVariables, TemplateError, type Template, type Value } from '@shared/udaTemplate';

/**
 * The columns of the ranking of the live page and of the results page: as those of the UDA export, each has the
 * template of its title (with the variables of the header) and of its value (with the variables of a line of the UDA
 * export, given by the server for each participant, and best, the best result as the page shows it; on the live page
 * also liveBest). Both also have lang, the language of the page (en, fr or de), to be written in each language. An
 * empty title is the usual title of the variable of the value (e.g. Name for {name}), in the language of the page.
 * Without columns in the settings, the usual ones.
 */

export type RankingPage = 'live' | 'results';

/** The variables of the value of a column of the ranking of a page. */
export const variablesOf = (page: RankingPage): ReadonlySet<string> => (page === 'live' ? LIVE_VARIABLES : DISPLAY_VARIABLES);

type Translate = (key: string) => string;

/**
 * The usual columns of the ranking of a page: rank, bib, name, best result and number of runs, without titles: they
 * get the usual ones, in the language of the page.
 */
export function defaultRankingColumns(page: RankingPage): UdaColumn[] {
  return ['{if rank}{rank}{else}–{end}', '{bib}', '{name}', page === 'live' ? '{liveBest}' : '{if best}{best}{else}—{end}', '{attempts}'].map((value) => ({
    title: '',
    value,
  }));
}

// The usual title of a column whose value uses one of these variables only: a text, or the key of its translation
const USUAL_TITLES: Record<string, string | ((measure: Measure) => string)> = {
  rank: '#',
  bib: 'live.bib',
  name: 'live.name',
  category: 'live.category',
  best: (measure) => (measure === 'distance' ? 'live.bestDistance' : 'live.bestTime'),
  liveBest: (measure) => (measure === 'distance' ? 'live.bestDistance' : 'live.bestTime'),
  attempts: 'live.runs',
};

/**
 * The title of a column with an empty title: the usual title of the variable its value uses (when it uses one only,
 * among rank, bib, name, category, best, liveBest and attempts), in the language of the page; else none.
 */
export function usualTitle(value: string, page: RankingPage, t: Translate, measure: Measure): string {
  let used: Set<string>;
  try {
    used = templateVariables(parseTemplate(value, variablesOf(page)));
  } catch (error) {
    if (error instanceof TemplateError) return '';
    throw error;
  }
  used.delete('lang');
  const usual = used.size === 1 ? USUAL_TITLES[[...used][0]] : undefined;
  if (usual === undefined) return '';
  const key = typeof usual === 'function' ? usual(measure) : usual;
  return key.startsWith('live.') ? t(key) : key;
}

/** Whether columns are the same as others, title and value. */
export const sameColumns = (a: UdaColumn[], b: UdaColumn[]) =>
  a.length === b.length && a.every((column, index) => column.title === b[index].title && column.value === b[index].value);

/** How a cell is shown, from the variables its value uses: aligned and weighted as the usual columns. */
export type CellKind = 'rank' | 'name' | 'time' | 'runs' | 'bib' | 'text';
const KINDS: [CellKind, string[]][] = [
  ['time', ['liveBest', 'best', 'timeMs', 'units', 'minutes', 'seconds', 'fraction', 'distance']],
  ['rank', ['rank', 'categoryRank']],
  ['name', ['name', 'firstName', 'lastName']],
  ['runs', ['runs', 'okRuns', 'attempts', 'bestRun', 'bestAttempt']],
  ['bib', ['bib']],
];

/** A column ready to be shown: its title, the template of its value, how its cells are shown. */
export interface RankingColumn {
  key: string;
  title: string;
  value: Template;
  kind: CellKind;
  // Its value is {liveBest} alone: the live page shows the cell of the best result as it does (running clock…)
  liveBest: boolean;
  // Its value uses the name of the participant (the results page opens their details from it)
  usesName: boolean;
}

/** The problem of a template of a column, or null when it can be used. */
export function templateProblem(text: string, variables: ReadonlySet<string>): string | null {
  try {
    parseTemplate(text, variables);
    return null;
  } catch (error) {
    if (error instanceof TemplateError) return error.message;
    throw error;
  }
}

/**
 * The columns of a page, ready to be shown (titles written with the variables of the header and lang, the language of
 * the page, or the usual title of their value when empty): those of the settings,
 * or the usual ones when there are none, or when one cannot be read (the server checked them: it should not happen).
 */
export function rankingColumns(
  columns: UdaColumn[] | null | undefined,
  page: RankingPage,
  common: Record<string, Value>,
  lang: string,
  t: Translate,
  measure: Measure,
): RankingColumn[] {
  const parse = (list: UdaColumn[]): RankingColumn[] =>
    list.map((column, index) => {
      const value = parseTemplate(column.value, variablesOf(page));
      const used = templateVariables(value);
      return {
        key: `${index}\n${column.title}\n${column.value}`,
        title:
          column.title.trim() === ''
            ? usualTitle(column.value, page, t, measure)
            : renderTemplate(parseTemplate(column.title, RANKING_HEADER_VARIABLES), { vars: { ...common, lang } }),
        value,
        kind: KINDS.find(([, names]) => names.some((name) => used.has(name)))?.[0] ?? 'text',
        liveBest: page === 'live' && column.value.replace(/\s+/g, '') === '{liveBest}',
        usesName: used.has('name') || used.has('firstName') || used.has('lastName'),
      };
    });
  if (columns) {
    try {
      return parse(columns);
    } catch (error) {
      if (!(error instanceof TemplateError)) throw error;
    }
  }
  return parse(defaultRankingColumns(page));
}

/** A column name of a participant file compared without case, accents, spaces, dashes nor underscores (as the server). */
const headerKey = (cell: string) =>
  cell
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\s_-]/g, '')
    .toLowerCase();

/** The variables of each participant given by the server, with the cells of their row in their file, by bib. */
export interface Standings {
  common: Record<string, Value>;
  byBib: Map<string, { vars: Record<string, Value>; cells: Map<string, string> }>;
}

export const emptyStandings = (): Standings => ({ common: {}, byBib: new Map() });

export function toStandings(response: StandingsResponse): Standings {
  return {
    common: response.common ?? {},
    byBib: new Map(
      (response.lines ?? []).map(({ bib, vars, columns }) => [
        bib,
        { vars, cells: new Map(Object.entries(columns ?? {}).map(([title, value]) => [headerKey(title), value])) },
      ]),
    ),
  };
}

/**
 * The text of a cell of a participant: the value of its column with the variables the server gave for them (or, for
 * a participant it does not know yet, their bib and name only), changed by those of the page (e.g. the rank of a run
 * in progress at its virtual rank). An expression that cannot be evaluated writes #ERROR.
 */
export function cellText(
  column: RankingColumn,
  standings: Standings,
  participant: { bib: string; name: string },
  vars: Record<string, Value>,
): string {
  const known = standings.byBib.get(participant.bib);
  const scope = {
    vars: { ...standings.common, status: 'DNS', ...participant, ...known?.vars, ...vars },
    column: (name: string) => known?.cells.get(headerKey(name)) ?? '',
  };
  return renderTemplate(column.value, scope);
}
