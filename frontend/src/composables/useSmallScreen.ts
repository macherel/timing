import { onUnmounted, ref } from 'vue';

/** Whether the window is as small as a phone, upright (the width of the styles for phones) or on its side. */
export function useSmallScreen() {
  const query = window.matchMedia('(max-width: 720px), (max-height: 500px)');
  const small = ref(query.matches);
  const update = () => (small.value = query.matches);
  query.addEventListener('change', update);
  onUnmounted(() => query.removeEventListener('change', update));
  return small;
}
