/**
 * The clock of the server, on this browser: the running clocks and the time since the end of a run are counted on the
 * clocks of the computers that time, while that of a phone may be seconds or minutes away from them.
 *
 * The offset is measured from GET /api/status: the server gives its time halfway through the request, more or less half
 * its duration. The quickest of a few requests is kept.
 */
import { appUrl } from './basePath';

const SAMPLES = 3;

let offsetMs = 0;

/** The time now on the clock of the server: that of this browser until it was measured. */
export const serverNow = () => Date.now() + offsetMs;

export interface ClockSample {
  sentAt: number;
  receivedAt: number;
  // On the clock of the server
  serverTime: number;
}

/** How far the clock of the server is ahead of this one, from the quickest request; null without any. */
export function clockOffset(samples: ClockSample[]): number | null {
  const [best] = [...samples].sort((a, b) => a.receivedAt - a.sentAt - (b.receivedAt - b.sentAt));
  return best ? best.serverTime - (best.sentAt + best.receivedAt) / 2 : null;
}

let measuring: Promise<void> | null = null;

async function measure(): Promise<void> {
  const samples: ClockSample[] = [];
  for (let i = 0; i < SAMPLES; i++) {
    try {
      const sentAt = Date.now();
      const response = await fetch(appUrl('/api/status'), { cache: 'no-store' });
      const { timestamp } = await response.json();
      const receivedAt = Date.now();
      // The clock of this browser was changed meanwhile: not a duration
      if (response.ok && typeof timestamp === 'number' && receivedAt >= sentAt) samples.push({ sentAt, receivedAt, serverTime: timestamp });
    } catch {
      // Server unreachable: the last offset is kept
    }
  }
  offsetMs = clockOffset(samples) ?? offsetMs;
}

/** Measures the offset again (one measure at a time). */
export function syncServerClock(): Promise<void> {
  measuring ??= measure().finally(() => (measuring = null));
  return measuring;
}
