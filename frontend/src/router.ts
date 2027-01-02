import { createRouter, createWebHistory, type RouteLocationNormalized } from 'vue-router';
import { installSelection } from './selection';
import { BASE_PATH } from './basePath';
import { adminLocked, checkLock, remoteViewer } from './adminLock';
import { locale, t } from './i18n';
import { watch } from 'vue';

// Each page is loaded when it is first opened: its own file, the main one only has what all the pages share
const ConfigPage = () => import('./pages/ConfigPage.vue');
const DiagnosticsPage = () => import('./pages/DiagnosticsPage.vue');
const RacePage = () => import('./pages/RacePage.vue');
const LivePage = () => import('./pages/LivePage.vue');
const ResultsPage = () => import('./pages/ResultsPage.vue');
const ChoicePage = () => import('./pages/ChoicePage.vue');
const EventConfigPage = () => import('./pages/EventConfigPage.vue');
const EventTypesPage = () => import('./pages/EventTypesPage.vue');
const EventTypePage = () => import('./pages/EventTypePage.vue');

declare module 'vue-router' {
  interface RouteMeta {
    // Key of the page name in the texts (pages.<page>), shown in the menu and the browser tab
    page?: 'choice' | 'race' | 'live' | 'results' | 'eventConfig' | 'eventTypes' | 'eventType' | 'diagnostics' | 'config';
    // Menu group: race pages are about the competitions, administration pages about the computer
    section?: 'race' | 'admin';
    // Whether the page works on the selected competition and event (/<competition>/<event>/…)
    selection?: boolean;
    // Whether the page is hidden while the administration is locked, though not an administration page
    adminOnly?: boolean;
    // Whether the page is reached from another one (its menu item is that one's), not from the menu
    child?: boolean;
  }
}

export const router = createRouter({
  // The backend serves index.html for every non-API path, so plain URLs work after a reload
  history: createWebHistory(BASE_PATH),
  routes: [
    // The order of the routes is the order of the menu
    // The home page: the competitions and their events, to open the race page (or the live page, ?open=live, or the results page, ?open=results) on one
    { path: '/', name: 'choice', component: ChoicePage, meta: { page: 'choice', section: 'race' } },
    // The pages of an event
    { path: '/:competition/:event/race', name: 'race', component: RacePage, meta: { page: 'race', section: 'race', selection: true } },
    { path: '/:competition/:event/live', name: 'live', component: LivePage, meta: { page: 'live', section: 'race', selection: true } },
    { path: '/:competition/:event/results', name: 'results', component: ResultsPage, meta: { page: 'results', section: 'race', selection: true } },
    {
      // Its tabs: …/config (settings), …/config/advanced, …/config/data, …/config/rules, …/config/sponsors, …/config/theme
      path: '/:competition/:event/config/:tab(advanced|lock|export|data|rules|sponsors|theme)?',
      name: 'eventConfig',
      component: EventConfigPage,
      meta: { page: 'eventConfig', section: 'race', selection: true, adminOnly: true },
    },
    { path: '/:competition/:event', redirect: (to) => ({ name: 'race', params: to.params }) },
    // The types of event, and the settings of one (a new one: /event-types/new), in tabs: …, …/advanced, …/export, …/rules
    { path: '/event-types', name: 'eventTypes', component: EventTypesPage, meta: { page: 'eventTypes', section: 'admin' } },
    {
      path: '/event-types/new/:tab(advanced|export|rules)?',
      name: 'newEventType',
      component: EventTypePage,
      meta: { page: 'eventType', section: 'admin', child: true },
    },
    {
      path: '/event-types/edit/:type/:tab(advanced|export|rules)?',
      name: 'eventType',
      component: EventTypePage,
      meta: { page: 'eventType', section: 'admin', child: true },
    },
    // Its tabs: /config (lines), /config/devices, /config/network, /config/access, /config/folder, /config/sponsors
    { path: '/config/:tab(devices|network|access|folder|sponsors|theme)?', name: 'config', component: ConfigPage, meta: { page: 'config', section: 'admin' } },
    { path: '/diagnostics', name: 'diagnostics', component: DiagnosticsPage, meta: { page: 'diagnostics', section: 'admin' } },
    { path: '/:unknown(.*)*', redirect: '/' },
  ],
});

installSelection(router);

/**
 * Where a page leads while the administration is locked: its event's race page (its live page on another computer, which
 * has no race page), or the home page. Null: open.
 */
function lockedOut(to: RouteLocationNormalized) {
  if (!adminLocked.value) return null;
  if (remoteViewer.value && (to.meta.adminOnly || to.name === 'race')) return { name: 'live', params: to.params };
  if (to.meta.adminOnly) return { name: 'race', params: to.params };
  return to.meta.section === 'admin' ? { path: '/' } : null;
}

router.beforeEach(async (to) => {
  await checkLock();
  return lockedOut(to) ?? true;
});

// Locking from a page of the administration leaves it
watch(adminLocked, () => {
  const target = lockedOut(router.currentRoute.value);
  if (target) router.push(target);
});

// The browser tab shows the page name, in the current language
watch(
  [router.currentRoute, locale],
  ([route]) => (document.title = route.meta.page ? `${t(`pages.${route.meta.page}`)} · Timing` : 'Timing'),
  { immediate: true },
);
