import { onUnmounted, ref, watch, type Ref } from 'vue';
import { onBeforeRouteLeave } from 'vue-router';
import { locale, t } from '../i18n';
import { pageLock, selectionLock } from '../selection';

/**
 * While a participant is ready or running on the line of the page (`locked`), the competition, the event and the page
 * cannot be changed: the menus are disabled, and say why. Returns whether the page was just asked to be left, to say so.
 */
export function usePageLock(locked: Ref<boolean>) {
  watch(
    [locked, locale],
    ([isLocked]) => {
      selectionLock.value = isLocked ? t('race.runInProgress') : null;
      pageLock.value = isLocked ? t('race.pageLocked') : null;
    },
    { immediate: true },
  );
  onUnmounted(() => {
    selectionLock.value = null;
    pageLock.value = null;
  });
  // Nor can the page be left for another one until the run ends (the menu and the race / live switch are disabled; this
  // also stops the back button of the browser), which the page says for a while
  const PAGE_LOCK_NOTICE_MS = 4000;
  const pageLockNotice = ref(false);
  let pageLockTimer: ReturnType<typeof setTimeout> | undefined;
  onBeforeRouteLeave(() => {
    if (!locked.value) return true;
    pageLockNotice.value = true;
    clearTimeout(pageLockTimer);
    pageLockTimer = setTimeout(() => (pageLockNotice.value = false), PAGE_LOCK_NOTICE_MS);
    return false;
  });
  watch(locked, (isLocked) => isLocked || (pageLockNotice.value = false));
  onUnmounted(() => clearTimeout(pageLockTimer));

  return { pageLockNotice };
}
