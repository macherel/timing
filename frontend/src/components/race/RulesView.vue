<script setup lang="ts">
import { computed } from 'vue';
import { appUrl } from '../../basePath';
import { markdownToHtml } from '../../race/markdown';
import type { Rules } from '../../types';

/** The rules of an event: their text in Markdown, as HTML (see markdown.ts), or their PDF, in the viewer of the browser. */
const props = defineProps<{ rules: Rules }>();
const html = computed(() => (props.rules.kind === 'markdown' ? markdownToHtml(props.rules.text) : ''));
</script>

<template>
  <!-- eslint-disable-next-line vue/no-v-html -- made safe by markdownToHtml -->
  <div v-if="rules.kind === 'markdown'" class="rules-text" data-testid="rules-text" v-html="html"></div>
  <iframe v-else class="rules-pdf" :src="appUrl(rules.url)" :title="$t('rules.title')" data-testid="rules-pdf"></iframe>
</template>

<style scoped>
.rules-text {
  line-height: 1.55;
  overflow-wrap: anywhere;
}
.rules-text :deep(h1),
.rules-text :deep(h2),
.rules-text :deep(h3) {
  margin: 1em 0 0.4em;
  line-height: 1.25;
}
.rules-text :deep(h1:first-child),
.rules-text :deep(h2:first-child),
.rules-text :deep(h3:first-child) {
  margin-top: 0;
}
.rules-text :deep(table) {
  border-collapse: collapse;
  margin: 0.6em 0;
}
.rules-text :deep(th),
.rules-text :deep(td) {
  padding: 4px 10px;
  border: 1px solid var(--border);
  text-align: left;
}
.rules-text :deep(blockquote) {
  margin: 0.6em 0;
  padding: 2px 12px;
  border-left: 3px solid var(--accent);
  color: var(--text-muted);
}
.rules-text :deep(code) {
  font-family: var(--mono, monospace);
  font-size: 0.92em;
}
.rules-text :deep(img) {
  max-width: 100%;
}
.rules-pdf {
  display: block;
  width: 100%;
  height: 100%;
  min-height: 60vh;
  border: none;
  border-radius: 6px;
  background: #fff;
}
</style>
