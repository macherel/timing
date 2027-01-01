<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router';
import type { TabState } from '../composables/useAutoSave';

/**
 * Tabs of a page, each a link to its URL (switching tabs replaces the history entry, so Back leaves the page). The
 * panels are the page's: each has the id panel-<key> and aria-labelledby tab-<key>, and sits right below, in a .card
 * whose top left corner joins the current tab. A tab whose changes are saved by themselves has a dot that tells whether
 * they are: orange (not yet), red (something to correct), or not seen; it always takes its place, so the tabs do not move.
 */
defineProps<{
  tabs: { key: string; label: string; to: RouteLocationRaw; state?: TabState | null }[];
  current: string;
  label: string;
}>();
</script>

<template>
  <nav class="tabs" role="tablist" :aria-label="label">
    <RouterLink
      v-for="tab in tabs"
      :id="`tab-${tab.key}`"
      :key="tab.key"
      :to="tab.to"
      replace
      role="tab"
      class="tab"
      :class="{ current: current === tab.key }"
      :aria-selected="current === tab.key"
      :aria-controls="`panel-${tab.key}`"
      :data-state="tab.state"
    >
      {{ tab.label }}
      <span v-if="tab.state" class="state" :class="tab.state" role="img" :aria-label="$t(`autoSave.${tab.state}`)" :title="$t(`autoSave.${tab.state}`)"></span>
      <span v-else class="state"></span>
    </RouterLink>
  </nav>
</template>

<style scoped>
/* A line of links, the current one joined to the card of its panel below */
.tabs {
  display: flex;
  gap: 4px;
  margin-bottom: -1px;
  overflow-x: auto;
}
.tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 8px 16px;
  border: 1px solid transparent;
  border-bottom: none;
  border-radius: 8px 8px 0 0;
  color: var(--text-muted);
  text-decoration: none;
  white-space: nowrap;
}
.tab:hover,
.tab:focus-visible {
  color: var(--text-h);
  outline: none;
}
.tab.current {
  color: var(--text-h);
  font-weight: 600;
  background: var(--surface);
  border-color: var(--border);
}
/* Whether the changes of a tab are saved */
.state {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.state.unsaved {
  background: var(--warn);
}
.state.wrong {
  background: var(--error);
}
</style>
