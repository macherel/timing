import { computed, ref } from 'vue';
import type { RouteLocationNamedRaw, RouteLocationNormalized, Router } from 'vue-router';
import type { CompetitionSummary, CompetitionsResponse } from './types';
import { t } from './i18n';

/**
 * The competition and event the race pages work on, shared by the competition switcher of the navigation bar and the pages.
 *
 * They are the start of the URL of the pages of an event (/<competition>/<event>/race, …/live, …/config), so a
 * reload or a bookmark keeps them. The home page (/) lists the competitions to choose from (ChoicePage). The last choice is
 * remembered in the browser, to open its competition in that list.
 */

const STORAGE_KEY = 'timing.selection';

export const competitions = ref<CompetitionSummary[]>([]);
export const workDir = ref('');
export const competitionsLoaded = ref(false);
export const competitionsError = ref<string | null>(null);

// Why the competition and event cannot be changed now (a run is in progress), or null. Set by the race page
export const selectionLock = ref<string | null>(null);
// Why the race page cannot be left for another page now (a run is in progress), or null. Set by the race page
export const pageLock = ref<string | null>(null);
// Whether the competition switcher of the navigation bar is open, so a page can open it (e.g. "Choose the competition")
export const switcherOpen = ref(false);
// Incremented by "Reload lists" in the competition switcher: race pages read their files again
export const reloadRequests = ref(0);

let router: Router;
const query = ref<{ competition: string; event: string }>({ competition: '', event: '' });

export const competitionName = computed(() => query.value.competition);
export const event = computed(() => query.value.event);
export const currentCompetition = computed(() => competitions.value.find((competition) => competition.name === competitionName.value));
export const eventExists = computed(() => currentCompetition.value?.events.includes(event.value) ?? false);

/**
 * The line the race page times on, chosen on the page. Not remembered when the app is opened again (or reloaded), so
 * the operator always says which line they time on. Empty: none chosen, the race page asks for one.
 */
export const selectedLine = ref('');

export function selectLine(line: string): void {
  selectedLine.value = line;
}

/** The pages of an event, by route name. */
export type EventPage = 'race' | 'live' | 'results' | 'eventConfig';

/** The URL of a page of an event. */
export const eventRoute = (page: EventPage, competition: string, eventName: string): RouteLocationNamedRaw => ({
  name: page,
  params: { competition, event: eventName },
});

/** Whether a page works on the selected competition and event (the pages of an event, not the administration). */
export const usesSelection = (route: RouteLocationNormalized) => route.meta.selection === true;

/** Whether the page is the list of the competitions (the home page), or a race page: the race / live switch is shown. */
export const switchesPage = (route: RouteLocationNormalized) => route.path === '/' || usesSelection(route);

/** The pages of an event that the list of the competitions can open, and the race / live / results switch shows. */
export const LIST_TARGETS = ['race', 'results', 'live'] as const;
export type ListTarget = (typeof LIST_TARGETS)[number];

/**
 * The page that a click in the list of the competitions opens: the live page with ?open=live, the results page with
 * ?open=results, else the race page.
 */
export const listTarget = (route: RouteLocationNormalized): ListTarget =>
  route.query.open === 'live' || route.query.open === 'results' ? route.query.open : 'race';

function remembered(): { competition: string; event: string } | null {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    return typeof saved?.competition === 'string' && typeof saved?.event === 'string' ? saved : null;
  } catch {
    return null;
  }
}

/** The last competition and event chosen, in this page or before the app was opened again, or null. */
export function lastSelection(): { competition: string; event: string } | null {
  return remembered();
}

function remember(selection: { competition: string; event: string }): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(selection));
  } catch {
    // Private window or blocked storage: the choice is only kept in the URL
  }
}

/** Shows the current page of an event (race, live or settings) on another competition and event. */
export function select(competition: string, eventName: string): void {
  const current = router.currentRoute.value;
  const page: EventPage = usesSelection(current) ? (current.name as EventPage) : 'race';
  router.replace(eventRoute(page, competition, eventName));
}

/**
 * Leaves the settings page of the event: back to the page of the event it was opened from, or else its race
 * page. The settings page asks first when it has unsaved changes.
 */
export function leaveSettings(): void {
  const race = router.resolve(eventRoute('race', competitionName.value, event.value)).href;
  const prefix = race.slice(0, race.lastIndexOf('/') + 1);
  const previous = router.options.history.state.back;
  if (typeof previous === 'string' && previous.startsWith(prefix)) router.back();
  else router.push(race);
}

/** Reads the competitions of the working directory. */
export async function loadCompetitions(): Promise<void> {
  try {
    const response = await fetch('/api/competitions');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const body: CompetitionsResponse = await response.json();
    workDir.value = body.workDir;
    competitions.value = body.competitions;
    competitionsError.value = null;
  } catch (e) {
    competitionsError.value = t('switcher.loadError', { error: e instanceof Error ? e.message : String(e) });
  }
  competitionsLoaded.value = true;
}

/** Connects the selection to the router: follows the URL of the pages of an event, and remembers each choice. */
export function installSelection(appRouter: Router): void {
  router = appRouter;

  router.afterEach((to) => {
    if (!usesSelection(to)) return;
    const text = (value: unknown) => (typeof value === 'string' ? value : '');
    query.value = { competition: text(to.params.competition), event: text(to.params.event) };
    remember(query.value);
  });
}
