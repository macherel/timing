<script setup lang="ts">
import { SOURCE_URL } from '../../sourceCode';

/** The source code of the app, in the title bar of the other computers, which do not have the menu (see NavMenu). */
</script>

<template>
  <a :href="SOURCE_URL" target="_blank" rel="noopener" class="source-link" :title="$t('nav.sourceCodeHint')" :aria-label="$t('nav.sourceCode')" data-testid="source-link">
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path d="M5 4L1.5 8L5 12M11 4L14.5 8L11 12M9.2 2.5L6.8 13.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  </a>
</template>

<style scoped>
/* Discreet, as the other buttons of the bar */
.source-link {
  display: inline-flex;
  padding: 6px;
  color: var(--text-muted);
  opacity: 0.7;
}
.source-link:hover,
.source-link:focus-visible {
  opacity: 1;
}
/* A phone: large enough for a finger */
@media (max-width: 720px) {
  .source-link {
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    min-width: 40px;
    min-height: 40px;
  }
}
</style>
