/**
 * The height of a part of the page that stays at the top while it scrolls, for what stays just below it. Rounded down,
 * its borders included: what is below goes a little under it, rather than leave a line where the page is seen scrolling.
 */
export const stickyHeight = (element: Element): number => Math.floor(element.getBoundingClientRect().height);

/** Calls `onChange` with the height each time it changes, the borders included (e.g. that of another theme). */
export function observeStickyHeight(onChange: (height: number) => void) {
  const observer = new ResizeObserver(([entry]) => onChange(stickyHeight(entry.target)));
  return {
    follow(element: Element | null, previous?: Element | null): void {
      if (previous) observer.unobserve(previous);
      if (element) observer.observe(element, { box: 'border-box' });
    },
    stop: () => observer.disconnect(),
  };
}
