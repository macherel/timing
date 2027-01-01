import { computed, onBeforeUnmount, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { afterClick } from './afterClick';

/** saved: nothing to save; pending: about to be saved; failed: a part is not saved, until the next change. */
export type SaveState = 'saved' | 'pending' | 'saving' | 'failed';
/** Of the parts of a tab: all saved, one not saved (yet), or one wrong. */
export type TabState = 'saved' | 'unsaved' | 'wrong';
/** What is edited, in parts saved or refused apart: the value of each as a text, to compare it with the one saved. */
export type Parts = Record<string, string>;

// How long after the last change it is saved, when its field is not left before
export const SAVE_DELAY_MS = 1000;
// How long after a save without an answer of the server it is tried again
const RETRY_MS = 3000;

/** The names of the parts that are not the same in both, those only in one of them included. */
export const changedParts = (a: Parts, b: Parts): Set<string> => new Set([...Object.keys(a), ...Object.keys(b)].filter((name) => a[name] !== b[name]));

/**
 * Saves what the user edits by itself, a moment after each change, or as soon as a field is left (fieldLeft, on the
 * change event).
 * `current` is what is edited; `save` saves what can be, and gives the parts as they are saved from then on: those wrong or
 * refused stay as they were, and it shows why ('retry': the server did not answer, tried again a little later). Only one
 * save at a time, the last one with the last changes. Nothing is saved until markSaved is called, once loaded.
 */
export function useAutoSave(current: () => Parts, save: () => Promise<Parts | 'retry'>, delayMs = SAVE_DELAY_MS) {
  const saved = shallowRef<Parts | null>(null);
  const saving = ref(false);
  const failed = ref(false);
  const parts = computed(current);
  const text = computed(() => JSON.stringify(parts.value));
  /** The parts whose change is not saved (yet, or because it cannot be). */
  const unsaved = computed(() => (saved.value ? changedParts(parts.value, saved.value) : new Set<string>()));
  const dirty = computed(() => unsaved.value.size > 0);
  const state = computed<SaveState>(() => (saving.value ? 'saving' : !dirty.value ? 'saved' : failed.value ? 'failed' : 'pending'));
  // The parts found wrong by the last save, with their value then: no longer wrong once changed, until the next save
  const found = shallowRef<Parts>({});
  const wrong = computed(() => new Set(dirty.value ? Object.keys(found.value).filter((name) => found.value[name] === parts.value[name]) : []));
  /** Tells which parts of what was `sent` are wrong, from `save`. */
  function setWrong(names: Iterable<string>, sent: Parts): void {
    found.value = Object.fromEntries([...names].map((name) => [name, sent[name]]));
  }
  /** The state of some of the parts, e.g. those of a tab. */
  function stateOf(belongs: (name: string) => boolean): TabState {
    const has = (names: Set<string>) => [...names].some(belongs);
    return has(wrong.value) ? 'wrong' : has(unsaved.value) ? 'unsaved' : 'saved';
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | null = null;
  // The component is gone: no more try
  let left = false;

  async function run(): Promise<void> {
    saving.value = true;
    try {
      while (dirty.value) {
        const sent = text.value;
        const result = await save();
        if (result !== 'retry') saved.value = result;
        // Changed meanwhile: tried again, as it is now
        if (dirty.value && text.value === sent) {
          failed.value = true;
          if (result === 'retry' && !left) timer = setTimeout(flush, RETRY_MS);
          return;
        }
      }
    } finally {
      saving.value = false;
    }
  }

  /** Saves the changes now, e.g. before leaving the page. Whether everything is saved. */
  async function flush(): Promise<boolean> {
    clearTimeout(timer);
    if (dirty.value) await (running ??= run().finally(() => (running = null)));
    return !dirty.value;
  }

  const flushAfterClick = () => afterClick(flush);
  /** A field was left, or a choice made: its change is saved at once. */
  const fieldLeft = flushAfterClick;

  function schedule(): void {
    clearTimeout(timer);
    failed.value = false;
    if (dirty.value) timer = setTimeout(flushAfterClick, delayMs);
  }

  /** What is saved is this, by default what is edited: once loaded, or changed elsewhere. */
  function markSaved(value = current()): void {
    saved.value = value;
    // What was refused still is
    if (!failed.value) schedule();
  }

  watch(text, schedule);

  // The page closed or reloaded before the save: the browser asks first
  function onBeforeUnload(event: BeforeUnloadEvent): void {
    if (!dirty.value) return;
    flush();
    event.preventDefault();
  }
  onMounted(() => window.addEventListener('beforeunload', onBeforeUnload));
  onBeforeUnmount(() => {
    left = true;
    flush();
  });
  onUnmounted(() => {
    clearTimeout(timer);
    window.removeEventListener('beforeunload', onBeforeUnload);
  });

  return { state, dirty, saved, unsaved, wrong, setWrong, stateOf, flush, fieldLeft, markSaved };
}
