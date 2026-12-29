<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRaceSocket } from '../../composables/useRaceSocket';
import { eventRulesUrl, typeRulesUrl, useRules, useRulesAt } from '../../composables/useRules';
import RulesView from '../race/RulesView.vue';
import MarkdownEditor from './MarkdownEditor.vue';

/**
 * The rules of an event, which its race page shows, or of an event type (`eventType`), copied to the events that take its
 * settings: a text written in Markdown (see MarkdownEditor.vue), saved with
 * its button; or a PDF, saved as soon as it is chosen. Saving one kind replaces the other. Followed when they change on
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
const saved = computed(() => (rules.value?.kind === 'markdown' ? rules.value.text : ''));
const changed = computed(() => text.value !== saved.value);
const busy = ref(false);
const error = ref<string | null>(null);
const status = ref<string | null>(null);
const pdfInput = ref<HTMLInputElement | null>(null);

// The rules as saved: their kind, and their text unless it is being changed
watch(
  rules,
  (current, before) => {
    if (current) kind.value = current.kind;
    const textBefore = before?.kind === 'markdown' ? before.text : '';
    if (!changed.value || text.value === textBefore) text.value = current?.kind === 'markdown' ? current.text : '';
  },
  { immediate: true },
);

async function send(init: RequestInit, path = ''): Promise<boolean> {
  busy.value = true;
  error.value = null;
  status.value = null;
  try {
    const response = await fetch(`${base.value}${path}`, init);
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new Error(body?.problems?.join(' ') ?? `HTTP ${response.status}`);
    }
    // No message says that those of a type changed
    if (!onRulesMessage) await loadRules();
    return true;
  } catch (e) {
    error.value = t('rules.error', { error: e instanceof Error ? e.message : String(e) });
    return false;
  } finally {
    busy.value = false;
  }
}

async function saveText(): Promise<void> {
  if (await send({ method: 'PUT', headers: { 'Content-Type': 'text/markdown; charset=utf-8' }, body: text.value }, '/markdown')) {
    status.value = t(text.value.trim() ? 'rules.saved' : 'rules.removed');
  }
}

async function choosePdf(input: HTMLInputElement): Promise<void> {
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (await send({ method: 'PUT', headers: { 'Content-Type': 'application/pdf' }, body: file }, '/pdf')) status.value = t('rules.saved');
}

async function remove(): Promise<void> {
  if (!confirm(t(props.eventType === undefined ? 'rules.removeConfirm' : 'rules.removeConfirmType'))) return;
  if (await send({ method: 'DELETE' })) {
    text.value = '';
    status.value = t('rules.removed');
  }
}

const kilobytes = (size: number) => Math.max(1, Math.round(size / 1024));
</script>

<template>
  <div class="rules-settings" data-testid="rules-settings">
    <p class="muted small">{{ $t(eventType === undefined ? 'rules.hint' : 'rules.hintType') }}</p>
    <fieldset class="choice">
      <legend>{{ $t('rules.kind') }}</legend>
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
      <MarkdownEditor v-model="text" :label="$t('rules.text')" :placeholder="$t('rules.placeholder')" />
      <div class="actions">
        <button type="button" :disabled="busy || !changed" data-testid="rules-save" @click="saveText">{{ $t('rules.save') }}</button>
        <button type="button" class="secondary" :disabled="busy || !changed" @click="text = saved">{{ $t('common.cancel') }}</button>
        <button v-if="rules" type="button" class="secondary danger" :disabled="busy" data-testid="rules-remove" @click="remove">{{ $t('rules.remove') }}</button>
      </div>
    </template>

    <template v-else>
      <p v-if="rules?.kind === 'markdown'" class="alert hint small">{{ $t('rules.replacesText') }}</p>
      <p v-if="rules?.kind === 'pdf'" data-testid="rules-pdf-file">
        {{ $t('rules.pdfFile', { size: kilobytes(rules.size) }) }}
        <a :href="rules.url" target="_blank" rel="noopener">{{ $t('rules.open') }}</a>
      </p>
      <div class="actions">
        <button type="button" :disabled="busy" @click="pdfInput?.click()">{{ $t(rules?.kind === 'pdf' ? 'rules.replacePdf' : 'rules.choosePdf') }}</button>
        <input ref="pdfInput" type="file" accept="application/pdf,.pdf" hidden data-testid="rules-pdf-input" @change="choosePdf($event.target as HTMLInputElement)" />
        <button v-if="rules" type="button" class="secondary danger" :disabled="busy" data-testid="rules-remove" @click="remove">{{ $t('rules.remove') }}</button>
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
  gap: 8px;
  margin-top: 12px;
}
.pdf-preview {
  margin-top: 12px;
  height: 70vh;
}
</style>
