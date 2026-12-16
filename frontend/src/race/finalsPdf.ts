import type { jsPDF } from 'jspdf';
import type { Duel, DuelSide, EventSettings, Finals, FinalsRound } from '../types';
import type { Locale } from '../i18n';
import { formatValue } from '../format';
import { roundLabel, type Translate } from './finals';

/**
 * The export of finals: their bracket on one landscape page, as a PDF. A column per round, a box per duel with its two
 * finalists and their results, the winner in bold, lines to the duel they go on to, and the small final below the
 * final. What is not known yet is left blank, to be filled in by hand on a printed page. The three duels of a round robin
 * are side by side, above the places.
 *
 * jsPDF is only loaded when an export is asked for.
 */

export interface FinalsPdfOptions {
  title: string;
  measure: EventSettings['measure'];
  precision: EventSettings['precision'];
  locale: Locale;
  t: Translate;
}

// The sizes are those of an A4 page, in points: a larger page scales them
const A4_WIDTH = 841.89;
const MARGIN = 40;
const TITLE_SIZE = 32;
const HEADING_SIZE = 13;
const BODY_TOP = 112;
const ROW_HEIGHT = 28;
const BOX_WIDTH = 240;
const GREY = 110;

// The characters of the fonts every PDF reader has (Windows-1252) that are not in Latin-1
const EXTRA_CHARACTERS = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
const PLAIN_LETTERS: Record<string, string> = { ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', ı: 'i', ő: 'ö', Ő: 'Ö', ű: 'ü', Ű: 'Ü' };

/** A text with the characters these fonts do not have replaced by their letter without accent (č by c), else by "?". */
export function printable(text: string): string {
  const isKnown = (character: string) => character.codePointAt(0)! <= 0xff || EXTRA_CHARACTERS.includes(character);
  return [...text.normalize('NFC')]
    .map((character) => {
      if (isKnown(character)) return character;
      const plain = PLAIN_LETTERS[character] ?? character.normalize('NFD').replace(/\p{M}/gu, '');
      return [...plain].every(isKnown) ? plain : '?';
    })
    .join('');
}

/** The PDF of finals that have a bracket (no `problem`). */
export async function finalsPdf(finals: Finals, options: FinalsPdfOptions): Promise<jsPDF> {
  const { jsPDF } = await import('jspdf');
  const firstDuels = finals.roundRobin ? 1 : finals.rounds[0].duels.length;
  // A larger page for the brackets that start with 16 or 32 duels
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: firstDuels > 16 ? 'a2' : firstDuels > 8 ? 'a3' : 'a4' });
  doc.setProperties({ title: options.title });
  const page = new Page(doc, options);
  page.text(options.title.toLocaleUpperCase(options.locale), page.width / 2, 66 * page.scale, {
    size: TITLE_SIZE * page.scale,
    maxWidth: page.width - 2 * MARGIN * page.scale,
    bold: true,
    align: 'center',
  });
  if (finals.roundRobin) drawRoundRobin(page, finals);
  else drawBracket(page, finals);
  return doc;
}

interface TextStyle {
  size: number;
  maxWidth: number;
  bold?: boolean;
  grey?: boolean;
  align?: 'left' | 'center' | 'right';
}

/** The page being drawn. */
class Page {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly options: FinalsPdfOptions;
  private readonly doc: jsPDF;

  constructor(doc: jsPDF, options: FinalsPdfOptions) {
    this.doc = doc;
    this.options = options;
    this.width = doc.internal.pageSize.getWidth();
    this.height = doc.internal.pageSize.getHeight();
    this.scale = this.width / A4_WIDTH;
    doc.setLineWidth(1.2 * this.scale);
  }

  /** A text on its baseline `y`, smaller when it is wider than `maxWidth`. */
  text(text: string, x: number, y: number, { size, maxWidth, bold = false, grey = false, align = 'left' }: TextStyle): void {
    const shown = printable(text);
    this.doc.setFont('helvetica', bold ? 'bold' : 'normal');
    this.doc.setFontSize(size);
    const width = this.doc.getTextWidth(shown);
    if (width > maxWidth) this.doc.setFontSize((size * maxWidth) / width);
    this.doc.setTextColor(grey ? GREY : 0);
    this.doc.text(shown, x, y, { align });
  }

  line(x1: number, y1: number, x2: number, y2: number): void {
    this.doc.line(x1, y1, x2, y2);
  }

  value(value: number): string {
    const text = formatValue(value, this.options.measure ?? 'time', this.options.precision);
    return this.options.locale === 'en' ? text : text.replace('.', ',');
  }

  /** The title of a round, above its duels. */
  heading(round: FinalsRound, index: number, x: number, y: number, width: number): void {
    const { t, locale } = this.options;
    this.text(roundLabel(round, index, t).toLocaleUpperCase(locale), x + width / 2, y, {
      size: HEADING_SIZE * this.scale,
      maxWidth: width,
      bold: true,
      align: 'center',
    });
  }

  /** The box of a duel, around `middle`: a row per finalist, their name and bib, then their result. */
  duel(duel: Duel, x: number, middle: number, width: number, rowHeight: number): void {
    const valueWidth = width * 0.31;
    const padding = rowHeight * 0.25;
    const size = rowHeight * 0.56;
    this.doc.rect(x, middle - rowHeight, width, 2 * rowHeight);
    this.line(x, middle, x + width, middle);
    this.line(x + width - valueWidth, middle - rowHeight, x + width - valueWidth, middle + rowHeight);
    duel.sides.forEach((side, index) => {
      const baseline = middle + (index - 0.5) * rowHeight + size * 0.36;
      const style = { size, bold: duel.decided && side.bib !== null && side.bib === duel.winner };
      const grey = side.kind === 'empty';
      this.text(this.who(side), x + padding, baseline, { ...style, grey, maxWidth: width - valueWidth - 2 * padding });
      this.text(this.result(side, duel), x + width - valueWidth / 2, baseline, { ...style, maxWidth: valueWidth - padding, align: 'center' });
    });
  }

  private who(side: DuelSide): string {
    if (side.bib !== null) return `${side.name} ${side.bib}`.trim();
    return side.kind === 'empty' ? this.options.t('finals.exempt', {}) : '';
  }

  private result(side: DuelSide, duel: Duel): string {
    const { t } = this.options;
    if (side.results.length > 0) return side.results.map(({ value }) => (value === null ? t('common.status.dq', {}) : this.value(value))).join(' / ');
    return side.forfeit && duel.winner !== side.bib ? t('finals.forfeit', {}) : '';
  }
}

/** Columns of the same width, centred on the page. */
function columnsOf(page: Page, count: number): { x: (column: number) => number; width: number; gap: number } {
  const gap = (count > 3 ? 30 : 46) * page.scale;
  const available = page.width - 2 * MARGIN * page.scale;
  const width = Math.min(BOX_WIDTH * page.scale, (available - (count - 1) * gap) / count);
  const left = (page.width - count * width - (count - 1) * gap) / 2;
  return { x: (column) => left + column * (width + gap), width, gap };
}

function drawBracket(page: Page, finals: Finals): void {
  const rounds = finals.rounds.map((round, index) => ({ round, index }));
  const knockout = rounds.filter(({ round }) => round.kind === 'knockout');
  const small = rounds.find(({ round }) => round.kind === 'smallFinal');
  const { x, width, gap } = columnsOf(page, knockout.length);
  const top = BODY_TOP * page.scale;
  const height = page.height - top - MARGIN * page.scale;
  const firstDuels = knockout[0].round.duels.length;
  const rowHeight = Math.min(ROW_HEIGHT * page.scale, (height / firstDuels) * 0.38);
  /** The middle of a duel: between the two whose winners meet in it. */
  const middle = (duels: number, index: number) => top + ((index + 0.5) * height) / duels;

  knockout.forEach(({ round, index }, column) => {
    page.heading(round, index, x(column), 100 * page.scale, width);
    round.duels.forEach((duel, n) => {
      const y = middle(round.duels.length, n);
      page.duel(duel, x(column), y, width, rowHeight);
      if (column === knockout.length - 1) return;
      const turn = x(column) + width + gap / 2;
      const next = middle(round.duels.length / 2, Math.floor(n / 2));
      page.line(x(column) + width, y, turn, y);
      page.line(turn, y, turn, next);
      if (n % 2 === 0) page.line(turn, next, x(column + 1), next);
    });
  });
  if (small) {
    // Level with the last duel of the first round
    const y = middle(firstDuels, firstDuels - 1);
    const last = x(knockout.length - 1);
    page.heading(small.round, small.index, last, y - rowHeight - 7 * page.scale, width);
    page.duel(small.round.duels[0], last, y, width, rowHeight);
  }
}

function drawRoundRobin(page: Page, finals: Finals): void {
  const { t } = page.options;
  const { x, width } = columnsOf(page, finals.rounds.length);
  finals.rounds.forEach((round, index) => {
    page.heading(round, index, x(index), 130, width);
    page.duel(round.duels[0], x(index), 170, width, ROW_HEIGHT);
  });

  const left = x(0);
  const right = x(finals.rounds.length - 1) + width;
  // The right edge of the columns of numbers
  const numbers = [right - 260, right - 120, right];
  const row = (y: number, cells: string[], bold: boolean) => {
    page.text(cells[0], left, y, { size: 14, maxWidth: 30, bold });
    page.text(cells[1], left + 40, y, { size: 14, maxWidth: numbers[0] - left - 140, bold });
    cells.slice(2).forEach((cell, index) => page.text(cell, numbers[index], y, { size: 14, maxWidth: 115, bold, align: 'right' }));
    page.line(left, y + 9, right, y + 9);
  };
  page.text(t('finals.ranking', {}).toLocaleUpperCase(page.options.locale), left, 270, { size: HEADING_SIZE, maxWidth: width, bold: true });
  row(300, ['#', t('live.name', {}), t('finals.wins', {}), t('finals.valid', {}), t('finals.average', {})], true);
  finals.ranking.forEach((entry, index) => {
    const average = entry.average == null ? '—' : page.value(Math.round(entry.average));
    row(330 + index * 30, [String(entry.rank ?? '–'), `${entry.name} ${entry.bib}`, String(entry.wins ?? 0), String(entry.valid ?? 0), average], false);
  });
}

/** Name of the PDF of the finals of an event: <competition>-<event>-finals.pdf */
export const finalsPdfName = (competition: string, event: string) => `${competition}-${event}-finals.pdf`;
