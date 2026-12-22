import { onMounted, onUnmounted, watch } from 'vue';

/**
 * Keeps the screen on, and the computer awake, while `active()` and the page is shown (Screen Wake Lock API). The
 * browser lets it go when the page is hidden (another tab, window minimised): it is asked again once shown again.
 *
 * Browsers only allow it in a secure context (https, or the page opened at localhost): elsewhere, and in a browser
 * without it, nothing happens.
 */
export function useWakeLock(active: () => boolean) {
  let lock: WakeLockSentinel | null = null;
  // A request on its way: not a second one meanwhile
  let requesting = false;

  async function update(): Promise<void> {
    const wanted = active() && document.visibilityState === 'visible';
    if (!wanted) {
      const held = lock;
      lock = null;
      await held?.release().catch(() => {});
      return;
    }
    if ((lock && !lock.released) || requesting || !('wakeLock' in navigator)) return;
    requesting = true;
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      lock = sentinel;
      // No longer wanted while it was asked for
      if (!(active() && document.visibilityState === 'visible')) await update();
    } catch {
      // Refused (e.g. battery saver): the screen may go to sleep
    } finally {
      requesting = false;
    }
  }

  const onVisibility = () => void update();
  watch(active, () => void update());
  onMounted(() => {
    document.addEventListener('visibilitychange', onVisibility);
    void update();
  });
  onUnmounted(() => {
    document.removeEventListener('visibilitychange', onVisibility);
    const held = lock;
    lock = null;
    held?.release().catch(() => {});
  });
}
