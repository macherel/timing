<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import NavMenu from './components/nav/NavMenu.vue';
import EventSwitcher from './components/nav/EventSwitcher.vue';
import LockButton from './components/nav/LockButton.vue';
import PageSwitch from './components/nav/PageSwitch.vue';
import LanguageSwitch from './components/nav/LanguageSwitch.vue';
import { competitionName, event, eventExists, switchesPage, usesSelection } from './selection';
import { useRaceSocket } from './composables/useRaceSocket';
import type { EventSettings, ServerMessage } from './types';
import { appStopped } from './shutdown';

const route = useRoute();

// The title bar stays at the top of the window while a page scrolls; its height, as --nav-height on the document, lets
// a page keep its own sticky parts (e.g. the search of the results page) just below it
const nav = ref<HTMLElement | null>(null);
const navObserver = new ResizeObserver(([entry]) =>
  document.documentElement.style.setProperty('--nav-height', `${(entry.target as HTMLElement).offsetHeight}px`),
);
watch(nav, (element, previous) => {
  if (previous) navObserver.unobserve(previous);
  if (element) navObserver.observe(element);
});
onUnmounted(() => navObserver.disconnect());

// The display name of the event chosen: the title of its pages instead of the competition and event, when set
const displayName = ref('');
let displayNameRequest = 0;
async function loadDisplayName(): Promise<void> {
  const request = ++displayNameRequest;
  if (!eventExists.value) {
    displayName.value = '';
    return;
  }
  try {
    const response = await fetch(`/api/competitions/${encodeURIComponent(competitionName.value)}/${encodeURIComponent(event.value)}/settings`);
    const body: { settings?: EventSettings } | null = response.ok ? await response.json() : null;
    if (request === displayNameRequest) displayName.value = body?.settings?.displayName ?? '';
  } catch {
    if (request === displayNameRequest) displayName.value = '';
  }
}
watch([competitionName, event, eventExists], loadDisplayName, { immediate: true });

// Every page hears that the app is closed (SHUTDOWN) or uses another working directory, even without a socket of its
// own; and the settings of the event changed (its display name)
useRaceSocket({
  onMessage: (message: ServerMessage) => {
    if (message.type === 'SETTINGS_UPDATE' && message.competition === competitionName.value && message.event === event.value) {
      displayName.value = message.settings.displayName ?? '';
    }
  },
  onConnect: loadDisplayName,
});
</script>

<template>
  <!-- In full screen (see style.css), only the title: no menu nor buttons, and no bar at all without a title -->
  <nav ref="nav" class="nav" :class="{ 'hide-in-fullscreen': !usesSelection(route) }">
    <NavMenu class="hide-in-fullscreen" />
    <EventSwitcher v-if="usesSelection(route)" class="competition-title" :display-name="displayName" />
    <div class="tools hide-in-fullscreen">
      <PageSwitch v-if="switchesPage(route)" />
      <LanguageSwitch />
      <LockButton />
    </div>
  </nav>
  <RouterView />
  <div v-if="appStopped" class="stopped" role="alertdialog" aria-modal="true" aria-labelledby="stopped-title">
    <div class="card">
      <h1 id="stopped-title">{{ $t('quit.stoppedTitle') }}</h1>
      <p>{{ $t('quit.stopped') }}</p>
    </div>
  </div>
</template>

<style scoped>
/* Over the whole page once the app is stopped: nothing can be done any more */
.stopped {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: var(--bg);
}
.stopped .card {
  max-width: 480px;
  text-align: center;
}
.stopped h1 {
  margin-top: 0;
}
/* Page menu on the left; on race pages, the competition and event in the middle as the title */
.nav {
  position: sticky;
  top: 0;
  z-index: 20;
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 8px 12px;
  padding: 6px 16px;
  border-bottom: 1px solid var(--border);
  background: var(--surface);
}
.competition-title {
  grid-column: 2;
}
/* At the right: the discreet race / live switch, the languages, and the padlock of the administration lock */
.tools {
  grid-column: 3;
  grid-row: 1;
  justify-self: end;
  display: flex;
  align-items: center;
  gap: 12px;
}
/* Narrow screens: the title on its own line, under the menu */
@media (max-width: 720px) {
  .nav {
    grid-template-columns: 1fr;
    justify-items: start;
  }
  .competition-title {
    grid-column: 1;
    justify-self: center;
  }
  .tools {
    grid-column: 1;
  }
}
</style>
