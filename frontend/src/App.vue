<script setup lang="ts">
import { useRoute } from 'vue-router';
import NavMenu from './components/nav/NavMenu.vue';
import EventSwitcher from './components/nav/EventSwitcher.vue';
import LockButton from './components/nav/LockButton.vue';
import PageSwitch from './components/nav/PageSwitch.vue';
import { switchesPage, usesSelection } from './selection';
import { useRaceSocket } from './composables/useRaceSocket';
import { appStopped } from './shutdown';

// Every page hears that the app is closed (SHUTDOWN) or uses another working directory, even without a socket of its own
useRaceSocket();

const route = useRoute();
</script>

<template>
  <nav class="nav">
    <NavMenu />
    <EventSwitcher v-if="usesSelection(route)" class="competition-title" />
    <div class="tools">
      <PageSwitch v-if="switchesPage(route)" />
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
/* At the right: the discreet race / live switch, and the padlock of the administration lock */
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
