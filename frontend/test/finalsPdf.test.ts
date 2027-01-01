import { writeFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { setLocale, t } from '../src/i18n';
import { finalsPdf, printable } from '../src/race/finalsPdf';
import type { Duel, DuelSide, Finals, FinalsRound } from '../src/types';

const side = (name: string, bib: string, value?: number | null): DuelSide => ({
  kind: 'finalist', seed: 1, bib, name, forfeit: false, canRun: false, allowed: null,
  results: value === undefined ? [] : [{ value, dq: value === null }],
});
const nobody = (kind: 'pending' | 'empty'): DuelSide => ({ kind, seed: null, bib: null, name: '', forfeit: false, canRun: false, allowed: null, results: [] });
const duel = (id: string, a: DuelSide, b: DuelSide, winner: string | null = null): Duel => ({ id, sides: [a, b], decided: winner !== null, winner, tieBreak: false });
const round = (of: number, duels: Duel[], kind: FinalsRound['kind'] = 'knockout'): FinalsRound => ({ kind, of, duels });
const finalsOf = (rounds: FinalsRound[], more: Partial<Finals> = {}): Finals => ({
  source: '100m', problem: null, started: true, finalists: [], roundRobin: false, rounds, current: null, ranking: [], ...more,
});
/** A bracket of `count` finalists, not started. */
const blank = (count: number) => {
  const rounds: FinalsRound[] = [];
  for (let of = count; of >= 2; of /= 2) {
    rounds.push(round(of, Array.from({ length: of / 2 }, (_, n) => (of === count ? duel(`${of}-${n}`, side(`Rider ${n}`, `${n}`), side(`Other ${n}`, `${count + n}`)) : duel(`${of}-${n}`, nobody('pending'), nobody('pending'))))));
  }
  // Every finalist, none placed yet
  const ranking = rounds[0].duels.flatMap(({ sides }) => sides.map(({ bib, name }) => ({ bib: bib!, name, rank: null })));
  return finalsOf(rounds, { ranking });
};

/** The PDF, written to the folder FINALS_PDF_DIR when it is set, to look at it. */
async function pdf(name: string, finals: Finals, title: string) {
  const doc = await finalsPdf(finals, { title, competition: 'CFM26', measure: 'time', precision: 'hundredth', locale: name.startsWith('fr') ? 'fr' : 'en', t });
  if (process.env.FINALS_PDF_DIR) writeFileSync(`${process.env.FINALS_PDF_DIR}/${name}.pdf`, Buffer.from(doc.output('arraybuffer')));
  return { doc, text: doc.output() };
}

describe('finalsPdf', () => {
  beforeEach(() => setLocale('en'));

  it('draws the bracket with its results and the small final, in the language of the page', async () => {
    await setLocale('fr');
    const { doc, text } = await pdf(
      'fr-model',
      finalsOf([
        round(8, [
          duel('q1', side('Tilio', '59', 12550), side('Pierlou', '143', 10680), '143'),
          duel('q2', side('Nolan', '56', 16510), side('Tom', '64', 14780), '64'),
          duel('q3', side('Felix', '123', 11850), side('Jeremie', '67', 12690), '123'),
          duel('q4', side('Corentin', '124', 10580), side('Florent', '131', 11740), '124'),
        ]),
        round(4, [
          duel('s1', side('Pierlou', '143', 12580), side('Tom', '64', 11990), '64'),
          duel('s2', side('Felix', '123', 13690), side('Corentin', '124', 10990), '124'),
        ]),
        round(2, [duel('small', side('Pierlou', '143', 12890), side('Felix', '123', 10520), '123')], 'smallFinal'),
        round(2, [duel('final', side('Tom', '64', 15680), side('Corentin', '124', 14580), '124')]),
      ], {
        ranking: [['124', 'Corentin'], ['64', 'Tom'], ['123', 'Felix'], ['143', 'Pierlou']].map(([bib, name], index) => ({ bib, name, rank: index + 1 })),
      }),
      'Phase finale Espoir H',
    );
    // The bracket, then the ranking
    expect(doc.getNumberOfPages()).toBe(2);
    for (const shown of ['CFM26', 'Phase finale Espoir H', 'QUARTS DE FINALE', 'DEMI-FINALES', 'FINALE', 'PETITE FINALE', 'CLASSEMENT', 'Corentin', '124', '14,58', '10,52']) {
      expect(text).toContain(`(${shown}) Tj`);
    }
  });

  it('leaves what is not known blank, and shows a dash facing the exempt, the failed and the runs of a tie', async () => {
    const { text } = await pdf(
      'partial',
      finalsOf([
        round(4, [
          duel('s1', side('Maximilienne-Alexandrine de La Rochefoucauld', '1'), nobody('empty'), '1'),
          duel('s2', { ...side('Anna', '2', 62340), results: [{ value: 62340, dq: false }, { value: 61000, dq: false }] }, side('Łukasz Dvořák', '3', null), '2'),
        ]),
        round(2, [duel('small', nobody('pending'), nobody('pending'))], 'smallFinal'),
        round(2, [duel('final', side('Maximilienne-Alexandrine de La Rochefoucauld', '1'), side('Anna', '2'))]),
      ]),
      'A very long name of an event that would not fit on the width of the page at this size',
    );
    for (const shown of ['\x96', '1:02.34 / 1:01.00', 'Failed', 'SMALL FINAL']) expect(text).toContain(`(${shown}) Tj`);
    expect(text).toContain('(Lukasz Dvor\xe1k) Tj');
    expect(text).not.toContain('To be decided');
  });

  it('ranks on the second page, without a medal nor a place on the podium for those without a place of their own', async () => {
    await setLocale('fr');
    const finals = finalsOf(
      [
        round(4, [duel('s1', side('Ana', '1', 10000), side('Bea', '2', 11000), '1'), duel('s2', side('Cleo', '3', 10500), side('Dora', '4', 12000), '3')]),
        round(2, [duel('small', side('Bea', '2', 11000), side('Dora', '4', 12000), '2')], 'smallFinal'),
        round(2, [duel('final', side('Ana', '1', 10000), side('Cleo', '3', 10500), '1')]),
      ],
      {
        // Cleo (2nd) is a foreigner: ex aequo with Bea, the next one behind
        ranking: [
          { bib: '1', name: 'Ana', rank: 1 },
          { bib: '2', name: 'Bea', rank: 2 },
          { bib: '3', name: 'Cleo', rank: 2, unranked: true },
          { bib: '4', name: 'Dora', rank: 3 },
        ],
      },
    );
    const { doc, text } = await pdf('fr-unranked', finals, 'Finale Coupe de France');
    expect(doc.getNumberOfPages()).toBe(2);
    const times = (name: string) => text.split(`(${name}) Tj`).length - 1;
    // In their duels (Cleo marked), on the podium (not Cleo), then in the ranking of the second page
    expect(times('Bea')).toBe(2 + 1 + 1);
    expect(times('Cleo *')).toBe(2);
    expect(times('Cleo')).toBe(0 + 0 + 1);
    expect(times('hors classement')).toBe(1);
  });

  it('takes a larger page for a larger bracket', async () => {
    const width = async (count: number) => (await pdf(`blank-${count}`, blank(count), 'Finals')).doc.internal.pageSize.getWidth();
    expect(Math.round(await width(16))).toBe(842);
    expect(Math.round(await width(32))).toBe(1191);
    expect(Math.round(await width(64))).toBe(1684);
  });

  it('shows the three duels of a round robin, then the places', async () => {
    const { text } = await pdf(
      'robin',
      finalsOf(
        [
          round(3, [duel('r1', side('Bea', '2', 12000), side('Cleo', '3', 13000), '2')], 'roundRobin'),
          round(3, [duel('r2', side('Ana', '1', null), side('Cleo', '3', 12500), '3')], 'roundRobin'),
          round(3, [duel('r3', side('Ana', '1', 11000), side('Bea', '2', null), '1')], 'roundRobin'),
        ],
        {
          roundRobin: true,
          ranking: [
            { bib: '3', name: 'Cleo', rank: 1, wins: 1, valid: 2, average: 12750 },
            { bib: '1', name: 'Ana', rank: 2, wins: 1, valid: 1, average: 11000 },
            { bib: '2', name: 'Bea', rank: 3, wins: 1, valid: 1, average: 12000 },
          ],
        },
      ),
      'Finals',
    );
    for (const shown of ['DUEL 1 OF 3', 'PLACES', 'Cleo', '12.75']) expect(text).toContain(`(${shown}) Tj`);
  });
});

it('keeps the letters the fonts of a PDF have, and replaces the others', () => {
  expect(printable('Zoé Müller-Œuvre Š’')).toBe('Zoé Müller-Œuvre Š’');
  expect(printable('Łukasz Dvořák Őrsi 李')).toBe('Lukasz Dvorák Örsi ?');
});
