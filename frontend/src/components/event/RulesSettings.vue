<script setup lang="ts">
import { computed, nextTick, ref, toRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRaceSocket } from '../../composables/useRaceSocket';
import { useRules } from '../../composables/useRules';
import RulesView from '../race/RulesView.vue';

/**
 * The rules of an event, which its race page shows: a text written in Markdown, with a toolbar and a preview, saved with
 * its button; or a PDF, saved as soon as it is chosen. Saving one kind replaces the other. Followed when they change on
 * another page or computer, unless the text is being changed here.
 */
const props = defineProps<{ competition: string; event: string }>();

const { t } = useI18n();
const { rules, loaded, onRulesMessage } = useRules(toRef(props, 'competition'), toRef(props, 'event'));
useRaceSocket({ onMessage: onRulesMessage });

const kind = ref<'markdown' | 'pdf'>('markdown');
const text = ref('');
const saved = computed(() => (rules.value?.kind === 'markdown' ? rules.value.text : ''));
const changed = computed(() => text.value !== saved.value);
const busy = ref(false);
const error = ref<string | null>(null);
const status = ref<string | null>(null);
const editor = ref<HTMLTextAreaElement | null>(null);
const pdfInput = ref<HTMLInputElement | null>(null);
const base = computed(() => `/api/competitions/${encodeURIComponent(props.competition)}/${encodeURIComponent(props.event)}/rules`);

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
  if (!confirm(t('rules.removeConfirm'))) return;
  if (await send({ method: 'DELETE' })) {
    text.value = '';
    status.value = t('rules.removed');
  }
}

/** Puts Markdown around the text selected, or at the start of its lines, then selects it again. */
async function format(action: 'title' | 'bold' | 'italic' | 'list' | 'numbered' | 'link' | 'table'): Promise<void> {
  const area = editor.value;
  if (!area) return;
  const { selectionStart: start, selectionEnd: end, value } = area;
  const selected = value.slice(start, end);
  let replacement: string;
  if (action === 'bold' || action === 'italic') {
    const mark = action === 'bold' ? '**' : '*';
    replacement = `${mark}${selected || t(`rules.toolbar.${action}`)}${mark}`;
  } else if (action === 'link') {
    replacement = `[${selected || t('rules.toolbar.link')}](https://)`;
  } else if (action === 'table') {
    replacement = `${start > 0 && value[start - 1] !== '\n' ? '\n\n' : ''}| A | B |\n| --- | --- |\n| 1 | 2 |\n`;
  } else {
    // At the start of each line of the selection
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    const lines = value.slice(lineStart, end).split('\n');
    const prefixed = lines.map((line, index) => (action === 'title' ? '## ' : action === 'list' ? '- ' : `${index + 1}. `) + line.replace(/^(#+ |- |\d+\. )/, ''));
    area.setRangeText(prefixed.join('\n'), lineStart, end, 'select');
    text.value = area.value;
    area.focus();
    return;
  }
  area.setRangeText(replacement, start, end, 'select');
  text.value = area.value;
  await nextTick();
  area.focus();
}

const TOOLS = ['title', 'bold', 'italic', 'list', 'numbered', 'link', 'table'] as const;
const kilobytes = (size: number) => Math.max(1, Math.round(size / 1024));
</script>

<template>
  <div class="rules-settings" data-testid="rules-settings">
    <p class="muted small">{{ $t('rules.hint') }}</p>
    <fieldset class="choice">
      <legend>{{ $t('rules.kind') }}</legend>
      <div class="segmented" role="radiogroup">
        <label v-for="option in ['markdown', 'pdf'] as const" :key="option" :class="{ checked: kind === option }">
          <input v-model="kind" type="radio" name="rules-kind" :value="option" :data-testid="`rules-kind-${option}`" />
          {{ $t(`rules.kinds.${option}`) }}
        </label>
      </div>
    </fieldset>

    <p v-if="loaded && !rules" class="muted" data-testid="rules-none">{{ $t('rules.none') }}</p>

    <template v-if="kind === 'markdown'">
      <p v-if="rules?.kind === 'pdf'" class="alert hint small">{{ $t('rules.replacesPdf') }}</p>
      <div class="toolbar" role="toolbar" :aria-label="$t('rules.toolbar.label')">
        <button v-for="tool in TOOLS" :key="tool" type="button" class="secondary tool" :data-testid="`rules-tool-${tool}`" @click="format(tool)">
          {{ $t(`rules.toolbar.${tool}`) }}
        </button>
        <a class="small help" href="https://www.markdownguide.org/basic-syntax/" target="_blank" rel="noopener noreferrer">{{ $t('rules.syntax') }}</a>
      </div>
      <div class="editor">
        <textarea ref="editor" v-model="text" :aria-label="$t('rules.text')" :placeholder="$t('rules.placeholder')" spellcheck="true" data-testid="rules-editor"></textarea>
        <section class="preview" :aria-label="$t('rules.preview')">
          <h4 class="muted small">{{ $t('rules.preview') }}</h4>
          <RulesView :rules="{ kind: 'markdown', text }" data-testid="rules-preview" />
        </section>
      </div>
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
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-bottom: 8px;
}
.toolbar .help {
  margin-left: auto;
}
.editor {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
@media (max-width: 760px) {
  .editor {
    grid-template-columns: 1fr;
  }
}
.editor textarea {
  min-height: 420px;
  resize: vertical;
  padding: 10px;
  font-family: var(--mono);
  font-size: 0.9em;
  line-height: 1.5;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg);
  color: var(--text-h);
}
.preview {
  min-height: 420px;
  max-height: 70vh;
  overflow: auto;
  padding: 10px 14px;
  border: 1px dashed var(--border);
  border-radius: 6px;
}
.preview h4 {
  margin: 0 0 8px;
  font-weight: normal;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}
.tool {
  padding: 3px 10px;
  font-size: 0.9em;
}
.pdf-preview {
  margin-top: 12px;
  height: 70vh;
}
</style>
