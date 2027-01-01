<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { canTrigger, keyLabel } from '../../race/keys';

/** The key that starts and finishes the runs of an event timed by hand, as its KeyboardEvent.code: pressed to choose it. */
const code = defineModel<string>({ required: true });

const { t } = useI18n();
// What the key typed when it was chosen here: its name on this keyboard. Not that of a key that comes from elsewhere
const typed = ref<{ code: string; key: string } | null>(null);
const name = computed(() => keyLabel(code.value, t, typed.value?.code === code.value ? typed.value.key : undefined));
// Waiting for the press of the new key
const choosingKey = ref(false);
// Keys pressed while choosing and not released yet: their release is taken too
const heldKeys = new Set<string>();
const KEY_EVENTS = ['keydown', 'keypress', 'keyup'] as const;

function chooseKey(): void {
  choosingKey.value = true;
  heldKeys.clear();
  for (const type of KEY_EVENTS) window.addEventListener(type, onKeyWhileChoosing, true);
  window.addEventListener('blur', onWindowBlur);
  clearTimeout(contextMenuTimer);
  window.addEventListener('contextmenu', preventContextMenu, true);
}

// The menu key opens the context menu with its own event, after its release on Windows: it is refused while choosing,
// and a moment after
let contextMenuTimer: ReturnType<typeof setTimeout> | undefined;
const CONTEXT_MENU_DELAY_MS = 500;

function preventContextMenu(event: Event): void {
  event.preventDefault();
}

function stopChoosingKey(): void {
  choosingKey.value = false;
  if (heldKeys.size === 0) stopListening();
}

function stopListening(): void {
  for (const type of KEY_EVENTS) window.removeEventListener(type, onKeyWhileChoosing, true);
  window.removeEventListener('blur', onWindowBlur);
  clearTimeout(contextMenuTimer);
  contextMenuTimer = setTimeout(() => window.removeEventListener('contextmenu', preventContextMenu, true), CONTEXT_MENU_DELAY_MS);
}

// The window gets no release of the keys held when it loses the focus (e.g. Alt+Tab): they are not waited for any more,
// so the keyboard works again once the key is chosen
function onWindowBlur(): void {
  heldKeys.clear();
  if (!choosingKey.value) stopListening();
}

// Any key can be chosen, Tab, Esc, Shift, Ctrl and Alt too, but the Windows key (see canTrigger): only the Cancel button
// stops the choice. The press and the
// release are taken before the page and the browser see them, so the key does nothing else: Enter would save the form,
// the space bar click the button, Tab move the focus, Esc close a menu, Alt open the menu of the browser, the menu key
// open the context menu
function onKeyWhileChoosing(event: KeyboardEvent): void {
  event.preventDefault();
  event.stopPropagation();
  if (event.type === 'keyup') {
    heldKeys.delete(event.code);
    if (!choosingKey.value && heldKeys.size === 0) stopListening();
    return;
  }
  if (event.type !== 'keydown') return;
  heldKeys.add(event.code);
  if (!choosingKey.value || !canTrigger(event.code)) return;
  typed.value = { code: event.code, key: event.key };
  code.value = event.code;
  stopChoosingKey();
}
onUnmounted(() => {
  choosingKey.value = false;
  stopListening();
  clearTimeout(contextMenuTimer);
  window.removeEventListener('contextmenu', preventContextMenu, true);
});
</script>

<template>
  <div class="trigger-key">
    <span class="key-label">{{ $t('settings.triggerKey.label') }}</span>
    <div class="key-row">
      <kbd data-testid="trigger-key">{{ name }}</kbd>
      <button v-if="!choosingKey" type="button" class="secondary" @click="chooseKey">{{ $t('settings.triggerKey.change') }}</button>
      <template v-else>
        <span class="choosing" role="status">{{ $t('settings.triggerKey.press') }}</span>
        <button type="button" class="secondary" @click="stopChoosingKey">{{ $t('common.cancel') }}</button>
      </template>
    </div>
    <p class="muted small">{{ $t('settings.triggerKey.hint') }}</p>
  </div>
</template>

<style scoped>
.trigger-key {
  margin-top: 12px;
}
.key-label {
  font-size: 0.85em;
  color: var(--text-muted);
}
.key-row {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 4px;
}
.key-row kbd {
  font-family: inherit;
  font-weight: 600;
  min-width: 3em;
  text-align: center;
  padding: 3px 12px;
  border: 1px solid var(--border);
  border-bottom-width: 3px;
  border-radius: 6px;
  background: var(--surface);
  color: var(--text-h);
}
.choosing {
  color: var(--accent);
  font-weight: 600;
}
.small {
  font-size: 0.85em;
  margin-top: 6px;
}
</style>
