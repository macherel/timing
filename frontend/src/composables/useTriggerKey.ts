import { computed, onMounted, onUnmounted, type Ref } from 'vue';
import { t } from '../i18n';
import { isModifierKey, keyLabel } from '../race/keys';

/**
 * The manual line of an event timed by hand is started and finished with the trigger key of the event (the space bar by
 * default), while a participant is ready or running on it.
 */
export function useTriggerKey({
  keyboardLine,
  triggerKey,
  runActive,
  press,
}: {
  // The line timed with the key, null for a page that has none (gates, or a distance, which is typed)
  keyboardLine: Ref<string | null>;
  // The key, by its place on the keyboard (KeyboardEvent.code)
  triggerKey: Ref<string>;
  // Whether a participant is ready or running on the line
  runActive: Ref<boolean>;
  // Sends a press at once: the backend timestamps it on arrival, and makes it the start or the finish
  press: (line: string) => void;
}) {
  // Its name to show
  const triggerKeyLabel = computed(() => (keyboardLine.value ? keyLabel(triggerKey.value, t) : null));
  // Whether the last press of the key was taken for the run: its release is then taken too
  let keyTaken = false;
  // When it was last taken: the menu key opens the context menu with its own event, after its release on Windows
  let keyTakenAt = 0;
  const CONTEXT_MENU_DELAY_MS = 500;

  const isTriggerKey = (event: KeyboardEvent) => event.code === triggerKey.value;

  /** Whether typing in this element is expected (a text field), so the press is left to it. */
  function isTextField(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    if (target.isContentEditable || target instanceof HTMLTextAreaElement) return true;
    return target instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'reset'].includes(target.type);
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (!keyboardLine.value || !isTriggerKey(event) || !runActive.value || isTextField(event.target)) return;
    // Neither clicks a focused button nor scrolls the page
    event.preventDefault();
    keyTaken = true;
    keyTakenAt = Date.now();
    if (event.repeat) return;
    // A shortcut (Ctrl + the key…) is not a press, unless the key is a modifier itself
    if (!isModifierKey(event.code) && (event.ctrlKey || event.altKey || event.metaKey)) return;
    press(keyboardLine.value);
  }

  // A focused button is clicked when the space bar is released, Alt shows the menu of the browser: not when the press was
  // taken for the run
  function onKeyUp(event: KeyboardEvent): void {
    if (!isTriggerKey(event) || !keyTaken) return;
    keyTaken = false;
    keyTakenAt = Date.now();
    event.preventDefault();
  }

  // The context menu opened by the menu key, when it is the trigger key and its press was just taken for the run
  function onContextMenu(event: MouseEvent): void {
    if (triggerKey.value === 'ContextMenu' && (keyTaken || Date.now() - keyTakenAt < CONTEXT_MENU_DELAY_MS)) event.preventDefault();
  }

  onMounted(() => {
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('contextmenu', onContextMenu, true);
  });
  onUnmounted(() => {
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('keyup', onKeyUp, true);
    window.removeEventListener('contextmenu', onContextMenu, true);
  });

  return { triggerKeyLabel };
}
