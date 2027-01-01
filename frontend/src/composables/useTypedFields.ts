import { computed, onBeforeUnmount, shallowReactive } from 'vue';
import { afterClick } from './afterClick';
import { SAVE_DELAY_MS, type TabState } from './useAutoSave';

/** What is typed in a field and not saved: why, once it was found wrong. */
interface Draft {
  text: string;
  problem: string | null;
}

/**
 * Text fields saved one by one, when they are left or a moment after the last change. What is typed stays in its field,
 * highlighted, until it is saved, or corrected. `save` saves the text of a field and gives null, or what is wrong with it;
 * one save at a time.
 */
export function useTypedFields(save: (field: string, text: string) => Promise<string | null>) {
  const drafts = shallowReactive(new Map<string, Draft>());
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  let queue: Promise<void> = Promise.resolve();

  function discard(field: string): void {
    clearTimeout(timers.get(field));
    timers.delete(field);
    drafts.delete(field);
  }

  async function saveDraft(field: string): Promise<void> {
    const draft = drafts.get(field);
    if (!draft || draft.problem !== null) return;
    const problem = await save(field, draft.text);
    // Under its new name when the save moved it; typed again meanwhile: saved in its turn
    const name = [...drafts].find(([, other]) => other === draft)?.[0];
    if (name === undefined) return;
    if (problem === null) discard(name);
    else drafts.set(name, { ...draft, problem });
  }

  function commit(field: string): void {
    clearTimeout(timers.get(field));
    timers.delete(field);
    queue = queue.then(() => saveDraft(field));
  }
  const schedule = (field: string) => timers.set(field, setTimeout(() => afterClick(() => commit(field)), SAVE_DELAY_MS));

  /** A field is being typed in; `saved`: its text as it is saved. */
  function type(field: string, text: string, saved: string): void {
    discard(field);
    if (text === saved) return;
    drafts.set(field, { text, problem: null });
    schedule(field);
  }

  /** What a field is about has another name. */
  function move(from: string, to: string): void {
    const draft = drafts.get(from);
    if (!draft || from === to) return;
    const waiting = timers.has(from);
    discard(from);
    drafts.set(to, draft);
    if (waiting) schedule(to);
  }

  onBeforeUnmount(() => [...timers.keys()].forEach(commit));

  return {
    type,
    /** A field is left: saved at once. */
    leave: (field: string) => afterClick(() => commit(field)),
    move,
    discard,
    /** The text to show in a field. */
    textOf: (field: string, saved: string) => drafts.get(field)?.text ?? saved,
    /** The highlight of a field: orange while not saved, red when wrong. */
    highlight: (field: string) => ({ unsaved: drafts.has(field), refused: (drafts.get(field)?.problem ?? null) !== null }),
    problems: computed(() => [...new Set([...drafts.values()].flatMap(({ problem }) => problem ?? []))]),
    state: computed<TabState>(() => ([...drafts.values()].some(({ problem }) => problem !== null) ? 'wrong' : drafts.size > 0 ? 'unsaved' : 'saved')),
  };
}
