import { onUnmounted, ref, watch, type Ref } from 'vue';
import { serverNow, syncServerClock } from '../serverClock';

// Refresh rate of the running clocks, and otherwise of the "just finished" highlight
const CLOCK_INTERVAL_MS = 100;
const IDLE_INTERVAL_MS = 1000;
const CLOCK_SYNC_INTERVAL_MS = 60_000;

/** The time of the server (that of a phone may be wrong), refreshed often while a clock is `running`. */
export function useServerNow(running: Ref<boolean>) {
  const now = ref(serverNow());
  let clockTimer: ReturnType<typeof setInterval> | undefined;
  watch(
    running,
    (isRunning) => {
      clearInterval(clockTimer);
      clockTimer = setInterval(() => (now.value = serverNow()), isRunning ? CLOCK_INTERVAL_MS : IDLE_INTERVAL_MS);
    },
    { immediate: true },
  );
  onUnmounted(() => clearInterval(clockTimer));
  // Measured on each connection too, and again when the page is shown: a phone may have set its clock meanwhile
  const clockSyncTimer = setInterval(syncServerClock, CLOCK_SYNC_INTERVAL_MS);
  const onVisible = () => {
    if (document.visibilityState === 'visible') syncServerClock();
  };
  document.addEventListener('visibilitychange', onVisible);
  onUnmounted(() => {
    clearInterval(clockSyncTimer);
    document.removeEventListener('visibilitychange', onVisible);
  });

  return now;
}
