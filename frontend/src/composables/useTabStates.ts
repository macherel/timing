import { computed, inject, onUnmounted, provide, shallowReactive, type ComputedRef, type InjectionKey } from 'vue';
import type { TabState } from './useAutoSave';

/** The state of the changes of the editors of a tab, told to its page for the dot of the tab (see PageTabs.vue). */
const KEY: InjectionKey<Set<() => TabState>> = Symbol('tabStates');

/** The worst of some states. */
export const worstState = (states: TabState[]): TabState => (states.includes('wrong') ? 'wrong' : states.includes('unsaved') ? 'unsaved' : 'saved');

/** For a page: the state of the editors shown, those of the current tab. */
export function collectTabStates(): ComputedRef<TabState> {
  const states = shallowReactive(new Set<() => TabState>());
  provide(KEY, states);
  return computed(() => worstState([...states].map((state) => state())));
}

/** For an editor only there while its tab is shown. */
export function reportTabState(state: () => TabState): void {
  const states = inject(KEY, null);
  states?.add(state);
  onUnmounted(() => states?.delete(state));
}
