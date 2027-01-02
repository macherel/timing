<script setup lang="ts">
import { ref, toRef, watch } from 'vue';
import { appUrl } from '../../basePath';
import { useRaceSocket } from '../../composables/useRaceSocket';
import { useRules } from '../../composables/useRules';
import RulesView from './RulesView.vue';

/**
 * A button that shows the rules of an event in a dialog, when it has some (see RulesSettings). Followed when they change.
 * `disabled` closes the dialog and disables the button.
 */
const props = defineProps<{ competition: string | null; event: string | null; disabled?: boolean }>();
const { rules, onRulesMessage } = useRules(toRef(props, 'competition'), toRef(props, 'event'));
useRaceSocket({ onMessage: onRulesMessage });

const dialog = ref<HTMLDialogElement | null>(null);
watch(
  () => props.disabled,
  (disabled) => {
    if (disabled) dialog.value?.close();
  },
);
// A click on the backdrop (outside the content of the dialog) closes it
const onDialogClick = (event: MouseEvent) => {
  if (event.target === dialog.value) dialog.value?.close();
};
</script>

<template>
  <template v-if="rules">
    <button type="button" class="secondary rules-button" :disabled="disabled" data-testid="rules-button" @click="dialog?.showModal()">
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
        <path d="M6 3h9l4 4v14H6z M14 3v5h5 M9 12h7 M9 16h7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" />
      </svg>
      {{ $t('rules.title') }}
    </button>
    <dialog ref="dialog" class="rules-dialog" :class="rules.kind" :aria-label="$t('rules.title')" data-testid="rules-dialog" @click="onDialogClick">
      <header>
        <h3>{{ $t('rules.title') }}</h3>
        <a v-if="rules.kind === 'pdf'" :href="appUrl(rules.url)" target="_blank" rel="noopener" class="small">{{ $t('rules.open') }}</a>
        <button type="button" class="close" :aria-label="$t('common.close')" :title="$t('common.close')" @click="dialog?.close()">✕</button>
      </header>
      <RulesView :rules="rules" class="body" />
    </dialog>
  </template>
</template>

<style scoped>
.rules-button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
}
.rules-dialog {
  width: min(860px, calc(100vw - 32px));
  max-height: calc(100dvh - 48px);
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--bg);
  color: var(--text);
}
.rules-dialog[open] {
  display: flex;
  flex-direction: column;
}
.rules-dialog.pdf {
  width: min(1100px, calc(100vw - 32px));
  height: calc(100dvh - 48px);
}
.rules-dialog::backdrop {
  background: rgba(0, 0, 0, 0.4);
}
header {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px 8px 20px;
  border-bottom: 1px solid var(--border);
}
header h3 {
  margin: 0;
  flex: 1;
}
.close {
  margin: 0;
  padding: 2px 8px;
  border: none;
  background: transparent;
  color: var(--text-muted);
}
.close:hover {
  color: var(--text-h);
}
.body {
  flex: 1;
  overflow: auto;
  padding: 16px 20px 20px;
}
</style>
