<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { errorText } from '../../api';
import { locale } from '../../i18n';
import type { WysiwygEditor } from '../../race/milkdown';
import RulesView from '../race/RulesView.vue';

/**
 * An editor of a text in Markdown, in two modes the user switches between (the last one chosen is kept on this
 * browser): WYSIWYG (see milkdown.ts), the text formatted as it will be shown; or the text itself, with a toolbar that
 * writes the Markdown and a preview beside it. Switching from the text to WYSIWYG may write the same Markdown another way
 * (e.g. _ for *): what it shows does not change.
 */
const text = defineModel<string>({ required: true });
defineProps<{ label: string; placeholder?: string }>();

type Mode = 'wysiwyg' | 'text';
const STORAGE_KEY = 'timing.markdownMode';
const savedMode = (): Mode => {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'text' ? 'text' : 'wysiwyg';
  } catch {
    return 'wysiwyg';
  }
};

const { t } = useI18n();
const mode = ref<Mode>(savedMode());
const area = ref<HTMLTextAreaElement | null>(null);
const host = ref<HTMLElement | null>(null);
const loading = ref(false);
const error = ref<string | null>(null);
let wysiwyg: WysiwygEditor | null = null;
// Whether the user did something in the WYSIWYG editor since it was given its text: the editor may write the same Markdown
// another way, which is not a change to save
let touched = false;
// The text the WYSIWYG editor has, to tell its changes from those made outside it
let shown = '';

function setMode(next: Mode): void {
  mode.value = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Not kept: blocked storage
  }
}

async function openWysiwyg(): Promise<void> {
  await nextTick();
  if (!host.value || wysiwyg) return;
  loading.value = true;
  error.value = null;
  try {
    const { createWysiwygEditor } = await import('../../race/milkdown');
    if (mode.value !== 'wysiwyg' || !host.value) return;
    shown = text.value;
    wysiwyg = await createWysiwygEditor(host.value, text.value, locale.value, t('markdownEditor.wysiwyg'), (markdown) => {
      if (touched) take(markdown);
    });
    // Changed while it was being made
    if (text.value !== shown) give(text.value);
  } catch (e) {
    error.value = t('markdownEditor.error', { error: errorText(e) });
    setMode('text');
  } finally {
    loading.value = false;
  }
}

/** Gives a text to the WYSIWYG editor. */
function give(markdown: string): void {
  touched = false;
  shown = markdown;
  wysiwyg?.setMarkdown(markdown);
}

/** Takes the text of the WYSIWYG editor, changed by the user. */
function take(markdown: string): void {
  shown = markdown;
  text.value = markdown;
}

/** Takes now what the user just typed, which the WYSIWYG editor tells a little later. */
function commit(): void {
  if (wysiwyg && touched) take(wysiwyg.markdown());
}
defineExpose({ commit });

async function closeWysiwyg(): Promise<void> {
  commit();
  const editor = wysiwyg;
  wysiwyg = null;
  await editor?.destroy();
}

watch(
  mode,
  (current) => {
    if (current === 'wysiwyg') openWysiwyg();
    else closeWysiwyg();
  },
  { immediate: true },
);
// A text changed outside the WYSIWYG editor (e.g. on another computer)
watch(text, (current) => {
  if (wysiwyg && current !== shown) give(current);
});
onBeforeUnmount(closeWysiwyg);

/** Puts Markdown around the text selected, or at the start of its lines, then selects it again. */
async function format(action: (typeof TOOLS)[number]): Promise<void> {
  const element = area.value;
  if (!element) return;
  const { selectionStart: start, selectionEnd: end, value } = element;
  const selected = value.slice(start, end);
  if (action === 'title' || action === 'list' || action === 'numbered') {
    // At the start of each line of the selection
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    const lines = value.slice(lineStart, end).split('\n');
    const prefixed = lines.map((line, index) => (action === 'title' ? '## ' : action === 'list' ? '- ' : `${index + 1}. `) + line.replace(/^(#+ |- |\d+\. )/, ''));
    element.setRangeText(prefixed.join('\n'), lineStart, end, 'select');
  } else {
    const replacement =
      action === 'bold' || action === 'italic'
        ? `${action === 'bold' ? '**' : '*'}${selected || t(`markdownEditor.toolbar.${action}`)}${action === 'bold' ? '**' : '*'}`
        : action === 'link'
          ? `[${selected || t('markdownEditor.toolbar.link')}](https://)`
          : `${start > 0 && value[start - 1] !== '\n' ? '\n\n' : ''}| A | B |\n| --- | --- |\n| 1 | 2 |\n`;
    element.setRangeText(replacement, start, end, 'select');
  }
  text.value = element.value;
  await nextTick();
  element.focus();
}
const TOOLS = ['title', 'bold', 'italic', 'list', 'numbered', 'link', 'table'] as const;
</script>

<template>
  <div class="markdown-editor">
    <div class="modes segmented" role="radiogroup" :aria-label="$t('markdownEditor.mode')">
      <label v-for="option in ['wysiwyg', 'text'] as const" :key="option" :class="{ checked: mode === option }">
        <input type="radio" :checked="mode === option" name="markdown-mode" :data-testid="`markdown-mode-${option}`" @change="setMode(option)" />
        {{ $t(`markdownEditor.modes.${option}`) }}
      </label>
    </div>
    <p v-if="error" class="alert error small">{{ error }}</p>

    <template v-if="mode === 'wysiwyg'">
      <p v-if="loading" class="muted small">{{ $t('markdownEditor.loading') }}</p>
      <div
        ref="host"
        class="wysiwyg"
        data-testid="markdown-wysiwyg"
        @keydown.capture="touched = true"
        @beforeinput.capture="touched = true"
        @pointerdown.capture="touched = true"
        @paste.capture="touched = true"
        @drop.capture="touched = true"
      ></div>
    </template>
    <template v-else>
      <div class="toolbar" role="toolbar" :aria-label="$t('markdownEditor.toolbar.label')">
        <button v-for="tool in TOOLS" :key="tool" type="button" class="secondary tool" :data-testid="`markdown-tool-${tool}`" @click="format(tool)">
          {{ $t(`markdownEditor.toolbar.${tool}`) }}
        </button>
        <a class="small help" href="https://www.markdownguide.org/basic-syntax/" target="_blank" rel="noopener noreferrer">{{ $t('markdownEditor.syntax') }}</a>
      </div>
      <div class="editor">
        <textarea ref="area" v-model="text" :aria-label="label" :placeholder="placeholder" spellcheck="true" data-testid="markdown-text"></textarea>
        <section class="preview" :aria-label="$t('markdownEditor.preview')">
          <h4 class="muted small">{{ $t('markdownEditor.preview') }}</h4>
          <RulesView :rules="{ kind: 'markdown', text }" data-testid="markdown-preview" />
        </section>
      </div>
    </template>
  </div>
</template>

<style scoped>
.modes {
  margin-bottom: 8px;
}
.segmented {
  display: inline-flex;
  border: 1px solid var(--border);
  border-radius: 6px;
  overflow: hidden;
}
.segmented label {
  padding: 4px 12px;
  cursor: pointer;
  color: var(--text);
  border-left: 1px solid var(--border);
  font-size: 0.9em;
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
.tool {
  padding: 3px 10px;
  font-size: 0.9em;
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
/* The WYSIWYG editor, in the colours and fonts of the theme of the app */
.wysiwyg {
  min-height: 460px;
  border: 1px solid var(--border);
  border-radius: 6px;
  overflow: hidden;
}
.wysiwyg :deep(.milkdown) {
  --crepe-color-background: var(--bg);
  --crepe-color-on-background: var(--text-h);
  --crepe-color-surface: var(--surface);
  --crepe-color-surface-low: var(--code-bg);
  --crepe-color-on-surface: var(--text);
  --crepe-color-on-surface-variant: var(--text-muted);
  --crepe-color-outline: var(--text-muted);
  --crepe-color-primary: var(--accent);
  --crepe-color-secondary: var(--accent-bg);
  --crepe-color-on-secondary: var(--accent);
  --crepe-color-inverse: var(--text-h);
  --crepe-color-on-inverse: var(--bg);
  --crepe-color-inline-code: var(--accent);
  --crepe-color-error: var(--error);
  --crepe-color-hover: var(--accent-bg);
  --crepe-color-selected: var(--accent-bg);
  --crepe-color-inline-area: var(--code-bg);
  --crepe-base-font-size: 15px;
  --crepe-font-title: var(--sans);
  --crepe-font-default: var(--sans);
  --crepe-font-code: var(--mono);
  --crepe-shadow-1: 0 1px 3px 1px rgba(0, 0, 0, 0.12), 0 1px 2px rgba(0, 0, 0, 0.2);
  --crepe-shadow-2: 0 2px 6px 2px rgba(0, 0, 0, 0.12), 0 1px 2px rgba(0, 0, 0, 0.2);
  min-height: 460px;
  background: var(--bg);
  color: var(--text);
}
.wysiwyg :deep(.milkdown .ProseMirror) {
  min-height: 400px;
  padding: 16px 48px;
}
</style>
