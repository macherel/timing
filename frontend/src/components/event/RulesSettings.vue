<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ApiError, errorText, putFile, remove } from '../../api';
import { appUrl } from '../../basePath';
import { useAutoSave, type Parts } from '../../composables/useAutoSave';
import { useRaceSocket } from '../../composables/useRaceSocket';
import { reportTabState } from '../../composables/useTabStates';
import { eventRulesUrl, typeRulesUrl, useRules, useRulesAt } from '../../composables/useRules';
import HelpMark from '../HelpMark.vue';
import RulesView from '../race/RulesView.vue';
import MarkdownEditor from './MarkdownEditor.vue';

/**
 * The rules of an event, which its race page shows, or of an event type (`eventType`), copied to the events that take its
 * settings: a text written in Markdown (see MarkdownEditor.vue), saved when
 * it is left, or a moment after each change; or a PDF, saved as soon as it is chosen. Saving one kind replaces the other, a PDF once confirmed. Followed when they change on
 * another page or computer, unless the text is being changed here.
 */
const props = defineProps<{ competition?: string; event?: string; eventType?: string }>();

const { t } = useI18n();
const base = computed(() => (props.eventType !== undefined ? typeRulesUrl(props.eventType) : eventRulesUrl(props.competition!, props.event!)));
const { rules, loaded, loadRules, onRulesMessage } =
  props.eventType !== undefined
    ? { ...useRulesAt(base), onRulesMessage: null }
    : useRules(computed(() => props.competition ?? null), computed(() => props.event ?? null));
if (onRulesMessage) useRaceSocket({ onMessage: onRulesMessage });

const kind = ref<'markdown' | 'pdf'>('markdown');
const text = ref('');
const editor = ref<InstanceType<typeof MarkdownEditor> | null>(null);
const busy = ref(false);
const error = ref<string | null>(null);
const status = ref<string | null>(null);
const pdfInput = ref<HTMLInputElement | null>(null);

// Before the last save of useAutoSave: the WYSIWYG editor gives its text a little after each change
onBeforeUnmount(() => editor.value?.commit());
const { dirty, flush, fieldLeft, markSaved } = useAutoSave(() => ({ text: text.value }), saveText);

// Back to what is saved: nothing wrong any more
watch(dirty, (changed) => changed || (error.value = null));

/** Shows a text that is the one saved. */
function showSaved(markdown: string): void {
  markSaved({ text: markdown });
  text.value = markdown;
}

// The rules as saved: their kind, and their text unless it is being changed
watch(
  rules,
  (current) => {
    if (current) kind.value = current.kind;
    const markdown = current?.kind === 'markdown' ? current.text : '';
    if (!dirty.value) showSaved(markdown);
  },
  { immediate: true },
);

/** Before leaving the page: whether everything is saved. */
function save(): Promise<boolean> {
  editor.value?.commit();
  return flush();
}
reportTabState(() => (error.value ? 'wrong' : dirty.value || busy.value ? 'unsaved' : 'saved'));
defineExpose({ save });

async function send(change: () => Promise<unknown>): Promise<boolean> {
  busy.value = true;
  error.value = null;
  status.value = null;
  try {
    await change();
    // No message says that those of a type changed
    if (!onRulesMessage) await loadRules();
    return true;
  } catch (e) {
    error.value = t('rules.error', { error: errorText(e) });
    return false;
  } finally {
    busy.value = false;
  }
}

async function saveText(): Promise<Parts | 'retry'> {
  const sent = text.value;
  const before = { text: rules.value?.kind === 'markdown' ? rules.value.text : '' };
  if (rules.value?.kind === 'pdf' && !confirm(t('rules.replacePdfConfirm'))) {
    showSaved('');
    kind.value = 'pdf';
    return before;
  }
  try {
    await putFile(`${base.value}/markdown`, sent, 'text/markdown; charset=utf-8');
    error.value = null;
    status.value = null;
    // No message says that those of a type changed
    if (!onRulesMessage) loadRules();
    return { text: sent };
  } catch (e) {
    error.value = t('rules.error', { error: errorText(e) });
    return e instanceof ApiError ? before : 'retry';
  }
}

/** The editor is left, not for one of its own buttons. */
function onFocusOut({ currentTarget, relatedTarget }: FocusEvent): void {
  if (!(relatedTarget instanceof Node && (currentTarget as HTMLElement).contains(relatedTarget))) {
    editor.value?.commit();
    fieldLeft();
  }
}

async function choosePdf(input: HTMLInputElement): Promise<void> {
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (await send(() => putFile(`${base.value}/pdf`, file, 'application/pdf'))) showSaved('');
}

async function removeRules(): Promise<void> {
  if (!confirm(t(props.eventType === undefined ? 'rules.removeConfirm' : 'rules.removeConfirmType'))) return;
  if (await send(() => remove(base.value))) {
    showSaved('');
    status.value = t('rules.removed');
  }
}

const kilobytes = (size: number) => Math.max(1, Math.round(size / 1024));
</script>

<template>
  <div class="rules-settings" data-testid="rules-settings">
    <fieldset class="choice">
      <legend>{{ $t('rules.kind') }} <HelpMark :text="$t(eventType === undefined ? 'rules.hint' : 'rules.hintType')" /></legend>
      <div class="segmented" role="radiogroup">
        <label v-for="option in ['markdown', 'pdf'] as const" :key="option" :class="{ checked: kind === option }">
          <input v-model="kind" type="radio" name="rules-kind" :value="option" :data-testid="`rules-kind-${option}`" />
          {{ $t(`rules.kinds.${option}`) }}
        </label>
      </div>
    </fieldset>

    <p v-if="loaded && !rules" class="muted" data-testid="rules-none">{{ $t(eventType === undefined ? 'rules.none' : 'rules.noneType') }}</p>

    <template v-if="kind === 'markdown'">
      <p v-if="rules?.kind === 'pdf'" class="alert hint small">{{ $t('rules.replacesPdf') }}</p>
      <MarkdownEditor ref="editor" v-model="text" :label="$t('rules.text')" :placeholder="$t('rules.placeholder')" :class="{ unsaved: dirty, refused: dirty && error !== null }" @focusout="onFocusOut" />
      <div v-if="rules" class="actions">
        <button type="button" class="secondary danger" :disabled="busy" data-testid="rules-remove" @click="removeRules">{{ $t('rules.remove') }}</button>
      </div>
    </template>

    <template v-else>
      <p v-if="rules?.kind === 'markdown'" class="alert hint small">{{ $t('rules.replacesText') }}</p>
      <p v-if="rules?.kind === 'pdf'" data-testid="rules-pdf-file">
        {{ $t('rules.pdfFile', { size: kilobytes(rules.size) }) }}
        <a :href="appUrl(rules.url)" target="_blank" rel="noopener">{{ $t('rules.open') }}</a>
      </p>
      <div class="actions">
        <button type="button" :disabled="busy" @click="pdfInput?.click()">{{ $t(rules?.kind === 'pdf' ? 'rules.replacePdf' : 'rules.choosePdf') }}</button>
        <input ref="pdfInput" type="file" accept="application/pdf,.pdf" hidden data-testid="rules-pdf-input" @change="choosePdf($event.target as HTMLInputElement)" />
        <button v-if="rules" type="button" class="secondary danger" :disabled="busy" data-testid="rules-remove" @click="removeRules">{{ $t('rules.remove') }}</button>
      </div>
      <RulesView v-if="rules?.kind === 'pdf'" :rules="rules" class="pdf-preview" />
    </template>

    <p v-if="status" class="alert hint small" role="status" data-testid="rules-status">{{ status }}</p>
    <p v-if="error" class="alert error">{{ error }}</p>
  </div>
</template>

<style scoped>
.choice {
  margin: 12px 0;
  padding: 0;
  border: none;
}
.choice legend {
  font-size: 0.85em;
  color: var(--text-muted);
  margin-bottom: 4px;
}
.segmented {
  display: inline-flex;
  border: 1px solid var(--border);
  border-radius: 6px;
  overflow: hidden;
}
.segmented label {
  padding: 5px 14px;
  cursor: pointer;
  color: var(--text);
  border-left: 1px solid var(--border);
}
.segmented label:first-child {
  border-left: none;
}
.segmented label.checked {
  background: var(--accent-bg);
  color: var(--accent);
  font-weight: 600;
}
.segmented input {
  position: absolute;
  opacity: 0;
  pointer-events: none;
}
.segmented label:has(input:focus-visible) {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
}
.pdf-preview {
  margin-top: 12px;
  height: 70vh;
}
</style>
