import { onUnmounted, ref, watch, type Ref } from 'vue';
import { getJson } from '../api';
import type { PublishStatus } from '../types';

const REFRESH_MS = 3000;

/** Whether this computer publishes on the public mirror (GET /api/mirror), read every few seconds while `active`. */
export function useMirror(active: Ref<boolean>) {
  const mirror = ref<PublishStatus | null>(null);
  let timer: ReturnType<typeof setInterval> | undefined;

  async function refresh(): Promise<void> {
    try {
      mirror.value = await getJson('/api/mirror');
    } catch {
      mirror.value = null;
    }
  }

  watch(
    active,
    (on) => {
      clearInterval(timer);
      if (!on) return;
      refresh();
      timer = setInterval(refresh, REFRESH_MS);
    },
    { immediate: true },
  );
  onUnmounted(() => clearInterval(timer));
  return { mirror, refresh };
}
