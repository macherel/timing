/**
 * The rows of a ranking of `count` entries to show, by index: the first `first`, and each highlighted entry (e.g. a
 * participant who just ran) with the entries just before and after it, even among the first ones (the last of them is
 * then followed by the next entry). null stands for the entries left out, between the rows shown and after the last one.
 */
export function rankingRows(count: number, first: number, highlighted: Iterable<number>): (number | null)[] {
  const shown = new Set<number>();
  for (let index = 0; index < Math.min(first, count); index++) shown.add(index);
  for (const index of highlighted) {
    if (index < 0 || index >= count) continue;
    for (const near of [index - 1, index, index + 1]) if (near >= 0 && near < count) shown.add(near);
  }
  const rows: (number | null)[] = [];
  let previous = -1;
  for (const index of [...shown].sort((a, b) => a - b)) {
    if (index > previous + 1) rows.push(null);
    rows.push(index);
    previous = index;
  }
  if (previous < count - 1) rows.push(null);
  return rows;
}
