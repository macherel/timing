import { computed, ref } from 'vue';
import { serverNow } from './serverClock';
import type { MirrorUpdateMessage } from './types';

/**
 * On the public mirror: whether what the page shows is still up to date. It is not once the computer of the competition
 * no longer publishes (told by the mirror), nor when this page lost the mirror. Always up to date in the timing app.
 */

// A short cut is not worth a word: the page reconnects by itself (the mirror waits as long before it tells its own)
const GRACE_MS = 10_000;

const publisher = ref<{ connected: boolean; seenAt: string | null } | null>(null);
const pageLostAt = ref<string | null>(null);
let graceTimer: ReturnType<typeof setTimeout> | undefined;

/** Until when what the page shows is up to date, when it no longer is; null when it is. */
export const interruptedSince = computed<string | null>(() => {
  if (!publisher.value) return null;
  return publisher.value.connected ? pageLostAt.value : publisher.value.seenAt;
});

export function onMirrorUpdate({ connected, seenAt }: MirrorUpdateMessage): void {
  publisher.value = { connected, seenAt };
}

/** The page has, or lost, its connection to the server. */
export function onPageConnection(connected: boolean): void {
  clearTimeout(graceTimer);
  if (connected) {
    pageLostAt.value = null;
    return;
  }
  if (pageLostAt.value) return;
  const lostAt = new Date(serverNow()).toISOString();
  graceTimer = setTimeout(() => (pageLostAt.value = lostAt), GRACE_MS);
}
