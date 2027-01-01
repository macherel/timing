<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import NavMenu from './components/nav/NavMenu.vue';
import EventSwitcher from './components/nav/EventSwitcher.vue';
import FullscreenButton from './components/nav/FullscreenButton.vue';
import LockButton from './components/nav/LockButton.vue';
import MirrorBanner from './components/nav/MirrorBanner.vue';
import PageSwitch from './components/nav/PageSwitch.vue';
import LanguageSwitch from './components/nav/LanguageSwitch.vue';
import SourceLink from './components/nav/SourceLink.vue';
import SponsorStrip from './components/SponsorStrip.vue';
import { lockChecked, remoteViewer } from './adminLock';
import { competitionName, currentCompetition, event, eventExists, loadCompetitions, switchesPage, usesSelection } from './selection';
import { applyTheme, currentTheme, customTheme, fetchTheme } from './theme';
import { useSmallScreen } from './composables/useSmallScreen';
import { useRaceSocket } from './composables/useRaceSocket';
import { DEFAULT_ZONES, type EventSettings, type Placement, type ServerMessage, type Sponsor, type ZonesSettings } from './types';
import { appStopped } from './shutdown';
import { onMirrorUpdate, onPageConnection } from './mirrorLink';
import { observeStickyHeight } from './stickyHeight';

const route = useRoute();

// The title bar stays at the top of the window while a page scrolls; its height, as --nav-height on the document, lets
// a page keep its own sticky parts (e.g. the search of the results page) just below it
const nav = ref<HTMLElement | null>(null);
const navHeight = observeStickyHeight((height) => document.documentElement.style.setProperty('--nav-height', `${height}px`));
watch(nav, (element, previous) => navHeight.follow(element, previous));
onUnmounted(navHeight.stop);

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

// The sponsor images of the event, on its public pages (live and results), by placement
const showsSponsors = computed(() => (route.name === 'live' || route.name === 'results') && eventExists.value);
const sponsors = ref<Sponsor[]>([]);
// The settings of each zone: the size of its images (their height in a row, their width in a column), their scrolling
const sponsorZones = ref<ZonesSettings>(DEFAULT_ZONES);
let sponsorsRequest = 0;
async function loadSponsors(): Promise<void> {
  const request = ++sponsorsRequest;
  if (!showsSponsors.value) {
    sponsors.value = [];
    return;
  }
  try {
    const response = await fetch(`/api/competitions/${encodeURIComponent(competitionName.value)}/${encodeURIComponent(event.value)}/sponsors`);
    const body: { sponsors?: Sponsor[]; zones?: ZonesSettings } = response.ok ? await response.json() : {};
    if (request !== sponsorsRequest) return;
    sponsors.value = body.sponsors ?? [];
    sponsorZones.value = body.zones ?? DEFAULT_ZONES;
  } catch {
    if (request === sponsorsRequest) sponsors.value = [];
  }
}
watch([competitionName, event, showsSponsors], loadSponsors, { immediate: true });
// On a phone, there is no room beside the page nor the title: every sponsor is in the band at the bottom, a small one
const small = useSmallScreen();
const SMALL_SPONSOR_SIZE = 28;
const placed = (placement: Placement) =>
  computed(() => (small.value ? (placement === 'bottom' ? sponsors.value : []) : sponsors.value.filter((sponsor) => sponsor.placement === placement)));
const [bottom, left, right, topLeft, topRight] = (['bottom', 'left', 'right', 'top-left', 'top-right'] as const).map(placed);
const zoneSize = (placement: Placement) => (small.value ? Math.min(sponsorZones.value[placement].size, SMALL_SPONSOR_SIZE) : sponsorZones.value[placement].size);
const sizeOf = (placement: Placement) => ({ '--sponsor-size': `${zoneSize(placement)}px` });
// The scrolling of a zone
const scrollOf = (placement: Placement) => ({ speed: sponsorZones.value[placement].speed, scroll: sponsorZones.value[placement].direction });
// The band at the bottom and the columns leave a margin of 16 px around their images (6 px on a phone)
const layoutStyle = computed(() => ({
  '--bottom-sponsors-height': bottom.value.length > 0 ? `${zoneSize('bottom') + (small.value ? 12 : 32)}px` : '0px',
  '--left-sponsors-width': `${sponsorZones.value.left.size + 32}px`,
  '--right-sponsors-width': `${sponsorZones.value.right.size + 32}px`,
}));

// The theme of the page: that of the competition on the pages of its events (race, results, live, settings), its own
// or the general one; the general one elsewhere
const themedCompetition = computed(() => (usesSelection(route) && currentCompetition.value ? competitionName.value : null));
let themeRequest = 0;
async function loadTheme(): Promise<void> {
  const request = ++themeRequest;
  try {
    const theme = await fetchTheme(themedCompetition.value);
    if (request === themeRequest) applyTheme(theme);
  } catch {
    // Kept as it is: the theme shown before, or the default one
  }
}
watch(themedCompetition, loadTheme, { immediate: true });

// On another computer, only the open competitions are shown: they open and close with time, or when their settings change
const COMPETITIONS_REFRESH_MS = 30_000;
const competitionsTimer = setInterval(() => {
  if (remoteViewer.value && !appStopped.value) loadCompetitions();
}, COMPETITIONS_REFRESH_MS);
onUnmounted(() => clearInterval(competitionsTimer));

// Every page hears that the app is closed (SHUTDOWN) or uses another working directory, even without a socket of its
// own; and the settings of the event changed (its display name)
const { connected } = useRaceSocket({
  onMessage: (message: ServerMessage) => {
    if (message.type === 'SETTINGS_UPDATE' && message.competition === competitionName.value && message.event === event.value) {
      displayName.value = message.settings.displayName ?? '';
    } else if (message.type === 'SPONSORS_UPDATE') {
      loadSponsors();
    } else if (message.type === 'THEME_UPDATE' && (message.competition === null || message.competition === themedCompetition.value)) {
      loadTheme();
    } else if (message.type === 'COMPETITIONS_UPDATE') {
      loadCompetitions();
    } else if (message.type === 'MIRROR_UPDATE') {
      onMirrorUpdate(message);
    }
  },
  onConnect: () => {
    if (remoteViewer.value) loadCompetitions();
    loadDisplayName();
    loadSponsors();
    loadTheme();
  },
});
watch(connected, onPageConnection);
</script>

<template>
  <!-- In full screen (see style.css), only the title: no menu nor buttons, and no bar at all without a title -->
  <!-- The sponsors of the event, on its public pages: in the title bar on the left and the right of the title, in
       columns on the left and the right of the page, and in a band at the bottom -->
  <nav ref="nav" class="nav" :class="{ 'hide-in-fullscreen': !usesSelection(route), themed: customTheme, 'colored-bar': currentTheme.titleBar || currentTheme.titleBarText }">
    <div class="nav-start">
      <!-- Another computer has a single thing to choose, the event, with the title -->
      <NavMenu v-if="lockChecked && !remoteViewer" class="hide-in-fullscreen" />
      <SponsorStrip v-if="topLeft.length > 0" class="top-sponsors" :style="sizeOf('top-left')" v-bind="scrollOf('top-left')" :sponsors="topLeft" direction="row" data-testid="sponsors-top-left" />
    </div>
    <EventSwitcher v-if="usesSelection(route)" class="competition-title" :display-name="displayName" />
    <div class="nav-end">
      <SponsorStrip v-if="topRight.length > 0" class="top-sponsors" :style="sizeOf('top-right')" v-bind="scrollOf('top-right')" :sponsors="topRight" direction="row" data-testid="sponsors-top-right" />
      <div class="tools hide-in-fullscreen">
        <PageSwitch v-if="switchesPage(route)" class="page-tool" />
        <FullscreenButton v-if="route.name === 'race' || route.name === 'live' || route.name === 'results'" />
        <SourceLink v-if="lockChecked && remoteViewer" />
        <LanguageSwitch />
        <LockButton />
      </div>
    </div>
    <MirrorBanner />
  </nav>
  <div class="layout" :class="{ 'with-bottom-sponsors': bottom.length > 0 }" :style="layoutStyle">
    <SponsorStrip v-if="left.length > 0" class="side-sponsors left" :style="sizeOf('left')" v-bind="scrollOf('left')" :sponsors="left" direction="column" data-testid="sponsors-left" />
    <RouterView />
    <SponsorStrip v-if="right.length > 0" class="side-sponsors right" :style="sizeOf('right')" v-bind="scrollOf('right')" :sponsors="right" direction="column" data-testid="sponsors-right" />
  </div>
  <SponsorStrip
    v-if="bottom.length > 0"
    class="bottom-sponsors"
    :style="{ ...sizeOf('bottom'), height: layoutStyle['--bottom-sponsors-height'] }"
    v-bind="scrollOf('bottom')"
    :sponsors="bottom"
    direction="row"
    data-testid="sponsors-bottom"
  />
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
/* Another theme than the default one: a band of its two colours under the title bar */
.nav.themed {
  border-bottom: 4px solid transparent;
  border-image: linear-gradient(90deg, var(--primary), var(--secondary)) 1;
}
/* A title bar of the colour of the theme: its text, its buttons and its switches in white or black, whichever is
   readable on it; its menus and panels as the page */
.nav.colored-bar {
  --text: var(--bar-text);
  --text-h: var(--bar-text);
  --text-muted: var(--bar-muted);
  --bg: var(--bar);
  --surface: var(--bar);
  --border: var(--bar-tint);
  --code-bg: var(--bar-tint);
  --accent: var(--bar-text);
  --accent-bg: var(--bar-tint);
  background: var(--bar);
  color: var(--text);
}
.nav.colored-bar :deep(:is([role='menu'], [role='dialog'])) {
  --text: var(--page-text);
  --text-h: var(--page-text-h);
  --text-muted: var(--page-text-muted);
  --bg: var(--page-bg);
  --surface: var(--page-surface);
  --border: var(--page-border);
  --code-bg: var(--page-code-bg);
  --accent: var(--page-accent);
  --accent-bg: var(--page-accent-bg);
  color: var(--text);
}
/* At the left: the menu, then the sponsors on the left of the title */
.nav-start {
  grid-column: 1;
  grid-row: 1;
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
/* At the right: the sponsors on the right of the title, then the discreet race / results / live switch, the
   languages, and the padlock of the administration lock */
.nav-end {
  grid-column: 3;
  grid-row: 1;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  min-width: 0;
}
.tools {
  display: flex;
  flex: none;
  align-items: center;
  gap: 12px;
}
/* In the title bar, the sponsors take the room left beside the title */
.top-sponsors {
  --sponsor-gap: 24px;
  flex: 1;
}
/* The page between the sponsors on its left and its right, below the title bar and above the band at the bottom */
.layout {
  display: flex;
  align-items: flex-start;
}
.layout.with-bottom-sponsors {
  padding-bottom: var(--bottom-sponsors-height);
}
.layout > :deep(main) {
  flex: 1;
  min-width: 0;
}
.side-sponsors {
  --sponsor-gap: 32px;
  position: sticky;
  top: var(--nav-height, 0px);
  flex: none;
  width: var(--left-sponsors-width);
  height: calc(100vh - var(--nav-height, 0px) - var(--bottom-sponsors-height));
}
.side-sponsors.right {
  width: var(--right-sponsors-width);
}
.bottom-sponsors {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 15;
  border-top: 1px solid var(--border);
  background: var(--surface);
}
/* Narrow screens (a phone): the menu, the title and the small buttons on a line, then the pages as large tabs */
@media (max-width: 720px) {
  .nav {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 4px;
    padding: 6px 12px 8px;
  }
  .nav-end,
  .tools {
    display: contents;
  }
  .nav-start:empty {
    display: none;
  }
  .competition-title {
    order: 1;
    flex: 1;
    min-width: 0;
  }
  .tools > * {
    order: 2;
  }
  .tools > .page-tool {
    order: 3;
    flex: 1 0 100%;
    box-sizing: border-box;
  }
}
</style>
