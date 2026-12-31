<script setup lang="ts">
/**
 * Shows the page in full screen, where only what the public should see is left (see style.css): this button goes too, and
 * Escape goes back. Not there in a browser that has no full screen for a page (e.g. on an iPhone).
 */
const available = document.fullscreenEnabled;

async function enter(event: MouseEvent): Promise<void> {
  // Not left with the focus: the space bar times the runs on the race page
  (event.currentTarget as HTMLElement).blur();
  // Refused by the browser: the page stays as it is
  await document.documentElement.requestFullscreen().catch(() => {});
}
</script>

<template>
  <button v-if="available" type="button" class="fullscreen-button" :title="$t('nav.fullscreenHint')" :aria-label="$t('nav.fullscreen')" data-testid="fullscreen-button" @click="enter">
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  </button>
</template>

<style scoped>
/* Discreet, as the switch of the pages beside it */
.fullscreen-button {
  display: inline-flex;
  margin: 0;
  padding: 6px;
  border: none;
  background: transparent;
  color: var(--text-muted);
  opacity: 0.7;
}
.fullscreen-button:hover,
.fullscreen-button:focus-visible {
  opacity: 1;
}
/* A phone: large enough for a finger */
@media (max-width: 720px) {
  .fullscreen-button {
    align-items: center;
    justify-content: center;
    min-width: 40px;
    min-height: 40px;
  }
}
</style>
