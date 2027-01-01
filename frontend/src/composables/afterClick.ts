/**
 * A save may move what is on the page (e.g. a problem shown or gone). Started by a field that loses the focus, it would do
 * so between the press and the release of the click elsewhere, which would then miss its button: it waits for the click.
 */
let pressed = false;
const waiting = new Set<() => void>();

function release(): void {
  pressed = false;
  const ready = [...waiting];
  waiting.clear();
  // The click comes after the release
  if (ready.length > 0) setTimeout(() => ready.forEach((run) => run()));
}
window.addEventListener('pointerdown', () => (pressed = true), true);
window.addEventListener('pointerup', release, true);
window.addEventListener('pointercancel', release, true);
// Dragged: no release
window.addEventListener('dragend', release, true);

/** Runs at once, or after the click being made. */
export function afterClick(run: () => void): void {
  if (pressed) waiting.add(run);
  else run();
}
