import type { jsPDF } from 'jspdf';
import type { Duel, DuelSide, EventSettings, Finals, FinalsRound } from '../types';
import type { Locale } from '../i18n';
import { formatValue } from '../format';
import { podiumOf, roundLabel, UNRANKED_MARK, unrankedBibs, type Translate } from './finals';

/**
 * The export of finals: their bracket on one landscape page, as a PDF. A column per round, a card per duel with its two
 * finalists and their results, the winner in bold on a tinted row, coloured lines from the winners to their next duel, the
 * small final below the final, and the podium above it once the finals are over; then, on a second page, the ranking: the
 * places known, the others after them. What is not known yet is left blank, to be filled in by hand on a printed page.
 * The three duels of a round robin are side by side, above the places. The finalists without a place of their own (see
 * rankedFilter) have no medal, and are not on the podium.
 *
 * jsPDF is only loaded when an export is asked for.
 */

export interface FinalsPdfOptions {
  title: string;
  competition: string;
  measure: EventSettings['measure'];
  precision: EventSettings['precision'];
  locale: Locale;
  t: Translate;
  /** The accent colour, #rrggbb (that of the theme of the competition, readable on white); the violet of the app when not given. */
  accent?: string;
}

// The sizes are those of an A4 page, in points: a larger page scales them
const A4_WIDTH = 841.89;
const MARGIN = 40;
const TITLE_SIZE = 28;
const HEADING_SIZE = 9.5;
const HEADING_Y = 118;
const BODY_TOP = 128;
const ROW_HEIGHT = 27;
// At most: that of two columns on the whole width
const BOX_WIDTH = 360;

type Color = [number, number, number];
const INK: Color = [24, 20, 33];
const MUTED: Color = [112, 104, 124];
const BORDER: Color = [212, 208, 219];
// The accent colour of the app, and its tint, unless the options give another one
const ACCENT: Color = [122, 31, 209];
const TINT: Color = [243, 234, 252];
const WHITE: Color = [255, 255, 255];
// Gold, silver and bronze
const MEDALS: Color[] = [[214, 158, 18], [140, 146, 158], [176, 108, 58]];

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
  const format = firstDuels > 16 ? 'a2' : firstDuels > 8 ? 'a3' : 'a4';
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format });
  doc.setProperties({ title: options.title });
  const page = new Page(doc, options);
  page.header();
  if (finals.roundRobin) drawRoundRobin(page, finals);
  else {
    drawBracket(page, finals);
    // The ranking on a page of the same size
    doc.addPage(format, 'landscape');
    drawRanking(page, finals);
  }
  return doc;
}

interface TextStyle {
  size: number;
  maxWidth: number;
  bold?: boolean;
  color?: Color;
  align?: 'left' | 'center' | 'right';
}

/** The page being drawn. */
class Page {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly options: FinalsPdfOptions;
  // The accent colour, and its tint (a tenth of it on white)
  readonly accent: Color;
  readonly tint: Color;
  private readonly doc: jsPDF;

  constructor(doc: jsPDF, options: FinalsPdfOptions) {
    this.doc = doc;
    this.options = options;
    this.width = doc.internal.pageSize.getWidth();
    this.height = doc.internal.pageSize.getHeight();
    this.scale = this.width / A4_WIDTH;
    const accent = options.accent?.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
    this.accent = accent ? (accent.slice(1).map((hex) => parseInt(hex, 16)) as Color) : ACCENT;
    this.tint = accent ? (this.accent.map((value) => Math.round(255 - (255 - value) * 0.1)) as Color) : TINT;
    doc.setLineCap('round');
    doc.setLineJoin('round');
  }

  /** The names of the competition and of the event at the top of the page, above a line. */
  header(): void {
    const { scale } = this;
    const maxWidth = this.width - 2 * MARGIN * scale;
    this.text(this.options.competition, MARGIN * scale, 44 * scale, { size: 12 * scale, maxWidth, bold: true, color: this.accent });
    this.text(this.options.title, MARGIN * scale, 73 * scale, { size: TITLE_SIZE * scale, maxWidth, bold: true });
    this.line(MARGIN * scale, 90 * scale, this.width - MARGIN * scale, 90 * scale);
  }

  /** A text on its baseline `y`, smaller when it is wider than `maxWidth`. Returns its width. */
  text(text: string, x: number, y: number, { size, maxWidth, bold = false, color = INK, align = 'left' }: TextStyle): number {
    const shown = printable(text);
    this.doc.setFont('helvetica', bold ? 'bold' : 'normal');
    this.doc.setFontSize(size);
    const width = this.doc.getTextWidth(shown);
    if (width > maxWidth) this.doc.setFontSize((size * maxWidth) / width);
    this.doc.setTextColor(...color);
    this.doc.text(shown, x, y, { align });
    return Math.min(width, maxWidth);
  }

  line(x1: number, y1: number, x2: number, y2: number, color: Color = BORDER, width = 0.8): void {
    this.doc.setDrawColor(...color);
    this.doc.setLineWidth(width * this.scale);
    this.doc.line(x1, y1, x2, y2);
  }

  /** The line from a duel to the next one, with rounded corners: across to `turn`, up or down, then across. */
  connector(x1: number, y1: number, turn: number, x2: number, y2: number, won: boolean): void {
    this.doc.setDrawColor(...(won ? this.accent : BORDER));
    this.doc.setLineWidth((won ? 1.6 : 1) * this.scale);
    const radius = Math.min(6 * this.scale, Math.abs(y2 - y1) / 2, turn - x1, x2 - turn);
    const down = Math.sign(y2 - y1) * radius;
    // How far the control points of a Bézier curve are from its ends, for a quarter of a circle
    const bend = 0.55;
    this.doc.lines(
      [
        [turn - radius - x1, 0],
        [radius * bend, 0, radius, down * (1 - bend), radius, down],
        [0, y2 - y1 - 2 * down],
        [0, down * bend, radius * (1 - bend), down, radius, down],
        [x2 - turn - radius, 0],
      ],
      x1,
      y1,
    );
  }

  value(value: number): string {
    const text = formatValue(value, this.options.measure ?? 'time', this.options.precision);
    return this.options.locale === 'en' ? text : text.replace('.', ',');
  }

  /** A small title above duels or places. */
  heading(text: string, x: number, y: number, maxWidth: number, color: Color = MUTED): void {
    this.text(text.toLocaleUpperCase(this.options.locale), x, y, { size: HEADING_SIZE * this.scale, maxWidth, bold: true, color });
  }

  /** The place of a finalist: in a disc of the colour of its medal for the first three, unless they have no place of their own. */
  place(rank: number | null, x: number, middle: number, radius: number, unranked = false): void {
    const medal = rank === null || unranked ? undefined : MEDALS[rank - 1];
    if (medal) {
      this.doc.setFillColor(...medal);
      this.doc.circle(x, middle, radius, 'F');
    }
    const size = radius * 1.25;
    this.text(String(rank ?? '–'), x, middle + size * 0.36, { size, maxWidth: radius * 2, bold: true, color: medal ? WHITE : MUTED, align: 'center' });
  }

  /** The card of a duel, around `middle`: a row per finalist, their bib and name, then their result. */
  duel(duel: Duel, x: number, middle: number, width: number, rowHeight: number, unranked: ReadonlySet<string>): void {
    const size = rowHeight * 0.5;
    const padding = rowHeight * 0.38;
    const bibWidth = rowHeight * 1.2;
    const inset = rowHeight * 0.09;
    const corner = rowHeight * 0.24;
    this.doc.setFillColor(...WHITE);
    this.doc.setDrawColor(...BORDER);
    this.doc.setLineWidth(this.scale);
    this.doc.roundedRect(x, middle - rowHeight, width, 2 * rowHeight, corner, corner, 'FD');
    if (!duel.decided) this.line(x + padding, middle, x + width - padding, middle);
    duel.sides.forEach((side, index) => {
      const top = middle + (index - 1) * rowHeight;
      const baseline = top + rowHeight / 2 + size * 0.36;
      const bold = duel.decided && side.bib !== null && side.bib === duel.winner;
      const color = duel.decided && !bold ? MUTED : INK;
      if (bold) {
        this.doc.setFillColor(...this.tint);
        this.doc.roundedRect(x + inset, top + inset, width - 2 * inset, rowHeight - 2 * inset, corner - inset, corner - inset, 'F');
      }
      const result = this.result(side, duel);
      const resultWidth = result ? this.text(result, x + width - padding, baseline, { size, bold, color, maxWidth: width * 0.4, align: 'right' }) + padding : 0;
      if (side.bib !== null) {
        this.text(side.bib, x + padding, baseline, { size: size * 0.85, bold: true, color: bold ? this.accent : MUTED, maxWidth: bibWidth - padding * 0.4 });
      }
      const name = side.bib !== null ? this.marked(side.name, unranked.has(side.bib)) : side.kind === 'empty' ? '–' : side.kind === 'none' ? this.options.t('finals.nobody', {}) : '';
      const left = side.bib !== null ? padding + bibWidth : padding;
      if (name) this.text(name, x + left, baseline, { size, bold, color: side.kind === 'empty' || side.kind === 'none' ? MUTED : color, maxWidth: width - left - padding - resultWidth });
    });
  }

  /** A name, with the mark of a finalist without a place of their own. */
  marked(name: string, unranked = false): string {
    return unranked ? `${name} ${UNRANKED_MARK}` : name;
  }

  private result(side: DuelSide, duel: Duel): string {
    const { t } = this.options;
    if (side.results.length > 0) return side.results.map(({ value }) => (value === null ? t('common.status.dq', {}) : this.value(value))).join(' / ');
    return side.forfeit && duel.winner !== side.bib ? t('finals.forfeit', {}) : '';
  }
}

/** Columns of the same width, from the left margin, under the title. */
function columnsOf(page: Page, count: number): { x: (column: number) => number; width: number; gap: number } {
  const gap = (count > 3 ? 28 : 46) * page.scale;
  const available = page.width - 2 * MARGIN * page.scale;
  const width = Math.min(BOX_WIDTH * page.scale, (available - (count - 1) * gap) / count);
  const left = MARGIN * page.scale;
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
  const rowHeight = Math.min(ROW_HEIGHT * page.scale, (height / firstDuels) * 0.4);
  /** The middle of a duel: between the two whose winners meet in it. */
  const middle = (duels: number, index: number) => top + ((index + 0.5) * height) / duels;

  const label = ({ round, index }: { round: FinalsRound; index: number }) => roundLabel(round, index, page.options.t);
  const aboveDuel = (y: number) => y - rowHeight - 8 * page.scale;

  knockout.forEach((shown, column) => {
    const { duels } = shown.round;
    const isFinal = column === knockout.length - 1;
    // That of the final is just above it: the podium is at the top of the column
    if (isFinal) page.heading(label(shown), x(column), aboveDuel(middle(1, 0)), width, page.accent);
    else page.heading(label(shown), x(column), HEADING_Y * page.scale, width);
    if (!isFinal) {
      // The lines of the winners last, over the others
      for (const won of [false, true]) {
        duels.forEach((duel, n) => {
          if ((duel.decided && duel.winner !== null) !== won) return;
          page.connector(x(column) + width, middle(duels.length, n), x(column) + width + gap / 2, x(column + 1), middle(duels.length / 2, Math.floor(n / 2)), won);
        });
      }
    }
    duels.forEach((duel, n) => page.duel(duel, x(column), middle(duels.length, n), width, rowHeight, unrankedBibs(finals)));
  });
  const last = x(knockout.length - 1);
  if (small) {
    // Level with the last duel of the first round
    const y = middle(firstDuels, firstDuels - 1);
    page.heading(label(small), last, aboveDuel(y), width);
    page.duel(small.round.duels[0], last, y, width, rowHeight, unrankedBibs(finals));
  }
  drawPodium(page, finals, last, width);
}

/** The first three places, at the top of the column of the final, once the finals are over. */
function drawPodium(page: Page, finals: Finals, x: number, width: number): void {
  const { scale } = page;
  const podium = podiumOf(finals);
  if (podium.length === 0) return;
  page.heading(page.options.t('finals.ranking', {}), x, HEADING_Y * scale, width);
  podium.forEach(({ rank, name, bib }, index) => {
    const y = (140 + index * 25) * scale;
    const size = (index === 0 ? 15 : 12) * scale;
    page.place(rank, x + 9 * scale, y, 9 * scale);
    const bibWidth = page.text(bib, x + width, y + size * 0.36, { size: 11 * scale, maxWidth: width * 0.2, bold: true, color: MUTED, align: 'right' });
    page.text(name, x + 27 * scale, y + size * 0.36, { size, maxWidth: width - 35 * scale - bibWidth, bold: index === 0 });
  });
}

/**
 * The ranking of the finals on a page of its own: the places known, the best first, then the finalists still running.
 * In two columns when one would make the rows too small.
 */
function drawRanking(page: Page, finals: Finals): void {
  const { scale } = page;
  const { t } = page.options;
  page.header();
  const entries = [...finals.ranking].sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity));
  const top = BODY_TOP * scale;
  const height = page.height - top - MARGIN * scale;
  const columns = height / entries.length < 20 * scale ? 2 : 1;
  const perColumn = Math.ceil(entries.length / columns);
  const rowHeight = Math.min(30 * scale, height / perColumn);
  const { x, width } = columnsOf(page, 2);
  page.heading(t('finals.ranking', {}), x(0), HEADING_Y * scale, width, page.accent);
  const size = Math.min(14 * scale, rowHeight * 0.5);
  entries.forEach((entry, index) => {
    const left = x(Math.floor(index / perColumn));
    const middle = top + (index % perColumn + 0.5) * rowHeight;
    const baseline = middle + size * 0.36;
    const first = entry.rank === 1 && !entry.unranked;
    const radius = Math.min(10.5 * scale, rowHeight * 0.38);
    page.place(entry.rank, left + radius, middle, radius, entry.unranked);
    const bibLeft = left + 2 * radius + 8 * scale;
    page.text(entry.bib, bibLeft, baseline, { size: size * 0.85, bold: true, color: first ? page.accent : MUTED, maxWidth: 36 * scale });
    const nameLeft = bibLeft + 42 * scale;
    const note = entry.unranked ? t('finals.unranked', {}) : '';
    const noteWidth = note ? page.text(note, left + width, baseline, { size: size * 0.8, maxWidth: width * 0.3, color: MUTED, align: 'right' }) + 8 * scale : 0;
    page.text(entry.name, nameLeft, baseline, { size, bold: first, color: entry.unranked ? MUTED : INK, maxWidth: left + width - nameLeft - noteWidth });
    page.line(left, middle + rowHeight / 2, left + width, middle + rowHeight / 2);
  });
}

function drawRoundRobin(page: Page, finals: Finals): void {
  const { t } = page.options;
  const { x, width } = columnsOf(page, finals.rounds.length);
  finals.rounds.forEach((round, index) => {
    page.heading(roundLabel(round, index, t), x(index), 128, width);
    page.duel(round.duels[0], x(index), 138 + ROW_HEIGHT, width, ROW_HEIGHT, unrankedBibs(finals));
  });

  const left = x(0);
  const right = x(finals.rounds.length - 1) + width;
  // The right edge of the columns of numbers
  const numbers = [right - 270, right - 130, right - 14];
  page.heading(t('finals.ranking', {}), left, 248, width, page.accent);
  page.heading(t('live.name', {}), left + 78, 272, numbers[0] - left - 190);
  [t('finals.wins', {}), t('finals.valid', {}), t('finals.average', {})].forEach((title, index) =>
    page.text(title.toLocaleUpperCase(page.options.locale), numbers[index], 272, { size: HEADING_SIZE, maxWidth: 115, bold: true, color: MUTED, align: 'right' }),
  );
  page.line(left, 281, right, 281);
  finals.ranking.forEach((entry, index) => {
    const middle = 301 + index * 38;
    const first = entry.rank === 1;
    const style = { size: 14, bold: first };
    const baseline = middle + 5;
    page.place(entry.rank, left + 17, middle, 10.5, entry.unranked);
    page.text(entry.bib, left + 42, baseline, { size: 12, bold: true, color: first ? page.accent : MUTED, maxWidth: 30 });
    page.text(page.marked(entry.name, entry.unranked), left + 78, baseline, { ...style, maxWidth: numbers[0] - left - 190 });
    const average = entry.average == null ? '—' : page.value(Math.round(entry.average));
    [String(entry.wins ?? 0), String(entry.valid ?? 0), average].forEach((cell, n) => page.text(cell, numbers[n], baseline, { ...style, maxWidth: 110, align: 'right' }));
    page.line(left, middle + 19, right, middle + 19);
  });
}

/** Name of the PDF of the finals of an event: <competition>-<event>-finals.pdf */
export const finalsPdfName = (competition: string, event: string) => `${competition}-${event}-finals.pdf`;
