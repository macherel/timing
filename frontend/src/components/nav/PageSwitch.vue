<script setup lang="ts">
import { computed } from 'vue';
import type { RouteLocationRaw } from 'vue-router';
import { RouterLink, useRoute } from 'vue-router';
import { remoteViewer } from '../../adminLock';
import { LIST_TARGETS, listTarget, pageLock, type ListTarget } from '../../selection';

/**
 * Discreet race / live / results toggle of the navigation bar, as three small icons (a stopwatch, a broadcast, a podium), named by their
 * tooltip. On a race page, goes to the other page on the same competition and
 * event; on the home page, chooses which of them a click in the list of the competitions opens. While a run is in
 * progress, the race page cannot be left: the other page is shown disabled. Another computer has no race page.
 */
const pages = computed(() => LIST_TARGETS.filter((page) => page !== 'race' || !remoteViewer.value));

const route = useRoute();
const onList = () => route.path === '/';

const linkTo = (page: ListTarget): RouteLocationRaw =>
  onList()
    ? { path: '/', query: { ...route.query, open: page === 'race' ? undefined : page } }
    : { name: page, params: route.params };
const isCurrent = (page: string) => (onList() ? listTarget(route) : route.name) === page;
</script>

<template>
  <nav class="page-switch" :aria-label="$t('nav.pageSwitch')">
    <component
      :is="pageLock && !isCurrent(page) ? 'span' : RouterLink"
      v-for="page in pages"
      :key="page"
      v-bind="pageLock && !isCurrent(page) ? { 'aria-disabled': 'true' } : { to: linkTo(page), replace: onList() }"
      class="option"
      :class="{ current: isCurrent(page), disabled: pageLock && !isCurrent(page) }"
      :aria-current="isCurrent(page) ? 'true' : undefined"
      :title="pageLock && !isCurrent(page) ? pageLock : $t(`pages.${page}`)"
      :aria-label="$t(`pages.${page}`)"
    >
      <svg v-if="page === 'race'" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
        <circle cx="12" cy="13.5" r="7.5" fill="none" stroke="currentColor" stroke-width="2" />
        <path d="M12 13.5V9.5M10 3h4M18.5 6.5l1.5-1.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
      </svg>
      <svg v-else-if="page === 'results'" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
        <path d="M3 20h18M9 20V9h6v11M3 20v-6h6M15 20v-8h6v8" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" />
      </svg>
      <svg v-else viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
        <circle cx="12" cy="12" r="2.2" fill="currentColor" />
        <path d="M8 8a5.7 5.7 0 0 0 0 8M16 8a5.7 5.7 0 0 1 0 8M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
      </svg>
      <!-- On a phone only, where there are no tooltips -->
      <span class="label" aria-hidden="true">{{ $t(`pages.${page}`) }}</span>
    </component>
  </nav>
</template>

<style scoped>
/* A small pill, the current page's icon in a lighter knob */
.page-switch {
  display: inline-flex;
  padding: 2px;
  border-radius: 999px;
  background: var(--code-bg);
}
.option {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 20px;
  border-radius: 999px;
  color: var(--text-muted);
  opacity: 0.7;
}
.option:hover,
.option:focus-visible {
  opacity: 1;
  outline: none;
}
.option.disabled {
  opacity: 0.35;
  cursor: not-allowed;
}
.option.current {
  color: var(--text-h);
  background: var(--bg);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.15);
  opacity: 1;
}
.label {
  display: none;
}
/* A phone: large tabs with their names */
@media (max-width: 720px) {
  .page-switch {
    display: flex;
    padding: 3px;
    border-radius: 10px;
  }
  .option {
    flex: 1;
    gap: 8px;
    width: auto;
    height: 38px;
    border-radius: 8px;
    font-weight: 600;
    text-decoration: none;
    opacity: 1;
  }
  .option svg {
    width: 18px;
    height: 18px;
  }
  .label {
    display: inline;
  }
}
</style>
