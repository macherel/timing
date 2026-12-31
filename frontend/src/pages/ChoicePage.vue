<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useRaceSocket } from '../composables/useRaceSocket';
import NewNameForm from '../components/choice/NewNameForm.vue';
import CompetitionGlobe from '../components/choice/CompetitionGlobe.vue';
import CompetitionLock from '../components/choice/CompetitionLock.vue';
import { useMirror } from '../composables/useMirror';
import { adminLocked, remoteViewer } from '../adminLock';
import { loadEventTypes } from '../eventTypes';
import { eventRoute, competitions, competitionsError, competitionsLoaded, lastSelection, listTarget, loadCompetitions, workDir } from '../selection';

/**
 * The home page: every competition of the working directory, as an accordion of its events. A click opens the race page
 * on it, or the live page (?open=live, set by the race / live switch of the navigation bar). Unless the administration
 * is locked, new competitions and events can be created here, a whole competition locked, or published on the public mirror.
 *
 * Another computer of the network has no list: it leads to an event at once, the others being chosen with the title of
 * its pages. The page only stays while no competition is open.
 */
const route = useRoute();
const router = useRouter();
const { t } = useI18n();

// The race or live page, to open on the event chosen
const target = computed(() => listTarget(route));

// The public mirror of this computer: to publish competitions on it, and to say when they cannot be for now
const { mirror, refresh: refreshMirror } = useMirror(computed(() => !remoteViewer.value));
const mirrorProblem = computed(() => (adminLocked.value ? null : (mirror.value?.problem ?? null)));

// Accordion: one competition open at a time, at first the one in the URL or of the last choice, or the only one
const asked = route.query.competition;
const openCompetition = ref(typeof asked === 'string' && asked ? asked : (lastSelection()?.competition ?? ''));
const isOpen = (competition: string) => openCompetition.value === competition || competitions.value.length === 1;
const toggle = (competition: string) => (openCompetition.value = openCompetition.value === competition ? '' : competition);
const panelId = (index: number) => `competition-panel-${index}`;

function open(competition: string, event: string, replace = false): void {
  const location = eventRoute(target.value, competition, event);
  if (replace) router.replace(location);
  else router.push(location);
}

// Set once a competition or event is created here: the list stays, to go on adding
const creating = ref(false);
// The competition just created: its "+ New event" opens at once
const newCompetition = ref('');

// A single competition and event need no click when the app is opened; coming from another page
// while the administration is unlocked, the list was asked for (to add an event, to lock the competition)
const cameFromApp = typeof router.options.history.state.back === 'string';
watch(
  competitions,
  (list) => {
    if (remoteViewer.value) {
      // The last event shown in this browser, while it is still visible, or the first open one
      const last = lastSelection();
      if (last && list.some(({ name, events }) => name === last.competition && events.includes(last.event))) open(last.competition, last.event, true);
      else if (list[0]?.openEvent) open(list[0].name, list[0].openEvent, true);
      return;
    }
    if (creating.value || (cameFromApp && !adminLocked.value)) return;
    if (list.length === 1 && list[0].events.length === 1) open(list[0].name, list[0].events[0], true);
  },
  { immediate: true },
);

/** Sends a creation to the backend: null once done, or why it was refused. */
async function post(path: string, name: string, type: string | null = null): Promise<string | null> {
  creating.value = true;
  try {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, type }),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) return t('choice.createError', { error: body?.problems?.join(' ') ?? `HTTP ${response.status}` });
    await loadCompetitions();
    return null;
  } catch (e) {
    return t('choice.createError', { error: e instanceof Error ? e.message : String(e) });
  }
}

async function createCompetition(name: string): Promise<string | null> {
  const error = await post('/api/competitions', name);
  if (error === null) {
    const created = competitions.value.find((competition) => competition.name.toLowerCase() === name.toLowerCase())?.name ?? name;
    openCompetition.value = created;
    newCompetition.value = created;
  }
  return error;
}

const createEvent = (competition: string) => (name: string, type: string | null) =>
  post(`/api/competitions/${encodeURIComponent(competition)}/events`, name, type);

// The types of event a new event can take the settings of, loaded while the administration is unlocked
const typeChoices = ref<string[]>([]);
watch(
  adminLocked,
  async (locked) => {
    if (locked) return;
    try {
      typeChoices.value = (await loadEventTypes()).types.map((type) => type.name);
    } catch {
      typeChoices.value = [];
    }
  },
  { immediate: true },
);

// Folders added on another computer appear without a reload
useRaceSocket({
  onMessage: (message) => {
    if (message.type === 'SYNC_UPDATE' || message.type === 'COMPETITIONS_UPDATE') loadCompetitions();
  },
});

loadCompetitions();
</script>

<template>
  <main class="page choice">
    <p v-if="competitionsError" class="alert error">{{ competitionsError }}</p>

    <div v-if="!remoteViewer" class="heading">
      <h2>{{ $t({ race: 'choice.title', live: 'choice.titleLive', results: 'choice.titleResults' }[target]) }}</h2>
    </div>

    <p v-if="mirrorProblem && competitionsLoaded && !remoteViewer" class="alert warn" data-testid="mirror-problem">
      {{ $t(`mirror.problems.${mirrorProblem}`) }} {{ $t('mirror.later') }}
      <RouterLink :to="{ name: 'config', params: { tab: 'network' } }">{{ $t('mirror.see') }}</RouterLink>
    </p>

    <p v-if="!competitionsLoaded" class="muted">{{ $t('common.loading') }}</p>

    <template v-else-if="remoteViewer">
      <p v-if="competitions.length === 0 && !competitionsError" class="alert hint">{{ $t('choice.noneOpen') }}</p>
    </template>

    <div v-else-if="competitions.length === 0 && !competitionsError" class="alert hint">
      <i18n-t keypath="choice.noCompetition" tag="p">
        <template #dir><code>{{ workDir }}</code></template>
      </i18n-t>
      <pre class="tree">CFM26/
  100m/
    femmes.csv     bib;name
    hommes.csv     1;Hugo Guérin</pre>
      <p>{{ $t('choice.noCompetitionThen') }}</p>
    </div>

    <div v-else class="accordion">
      <section v-for="(competition, index) in competitions" :key="competition.name" class="competition" :class="{ open: isOpen(competition.name) }">
        <h3>
          <button
            type="button"
            class="competition-header"
            :aria-expanded="isOpen(competition.name)"
            :aria-controls="panelId(index)"
            @click="toggle(competition.name)"
          >
            <span class="chevron" aria-hidden="true">▸</span>
            <span class="competition-name">{{ competition.name }}</span>
            <span class="muted count">{{ $t('choice.events', competition.events.length) }}</span>
          </button>
        </h3>
        <div class="marks">
          <CompetitionGlobe
            :competition="competition.name"
            :published="competition.published === true"
            :available="mirror?.enabled === true"
            @change="refreshMirror"
          />
          <CompetitionLock :competition="competition.name" :locked="competition.locked === true" />
        </div>
        <div v-show="isOpen(competition.name)" :id="panelId(index)" role="region" :aria-label="competition.name" class="panel">
          <p v-if="competition.events.length === 0" class="muted small">{{ $t('switcher.noEvent') }}</p>
          <div v-else class="events">
            <button
              v-for="event in competition.events"
              :key="event"
              type="button"
              class="event"
              @click="open(competition.name, event)"
            >
              {{ event }}
            </button>
          </div>
          <NewNameForm
            v-if="!adminLocked"
            class="new-event"
            :label="$t('choice.newEvent')"
            :field-label="$t('choice.eventName', { competition: competition.name })"
            :create="createEvent(competition.name)"
            :choices="typeChoices"
            :choice-label="$t('choice.type')"
            :no-choice="$t('choice.noType')"
            :initially-open="newCompetition === competition.name"
          />
        </div>
      </section>
    </div>

    <NewNameForm
      v-if="competitionsLoaded && !adminLocked"
      class="new-competition"
      :label="$t('choice.newCompetition')"
      :field-label="$t('choice.competitionName')"
      :create="createCompetition"
    />
  </main>
</template>

<style scoped>
.heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}
.heading h2 {
  margin: 0;
  flex: 1;
}
/* One fold per competition, its events as large buttons, easy to hit on a touch screen */
.accordion {
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  overflow: hidden;
}
.competition + .competition {
  border-top: 1px solid var(--border);
}
.competition {
  display: grid;
  grid-template-columns: 1fr auto;
}
/* At the end of the row: the globe and the padlock, faded while the competition is neither published nor locked */
.marks {
  display: flex;
}
.marks :deep(.competition-mark) {
  display: inline-flex;
  align-items: center;
  margin: 0;
  padding: 0 14px;
  border: none;
  border-radius: 0;
  background: transparent;
  color: var(--text-muted);
}
.marks :deep(.competition-mark svg) {
  opacity: 0.4;
}
.marks :deep(.competition-mark.on svg),
.marks :deep(button.competition-mark:hover svg),
.marks :deep(button.competition-mark:focus-visible svg) {
  opacity: 1;
}
.marks :deep(button.competition-mark:hover),
.marks :deep(button.competition-mark:focus-visible) {
  background: var(--accent-bg);
  outline: none;
}
.competition h3 {
  margin: 0;
}
.competition-header {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  margin: 0;
  padding: 14px 16px;
  border: none;
  border-radius: 0;
  background: transparent;
  color: var(--text-h);
  font-size: 1.2em;
  font-weight: 600;
  text-align: left;
}
.competition-header:hover,
.competition-header:focus-visible {
  background: var(--accent-bg);
  outline: none;
}
.competition-name {
  flex: 1;
}
.count {
  font-size: 0.75em;
  font-weight: 400;
}
.chevron {
  font-size: 0.8em;
  color: var(--text-muted);
  transition: transform 0.15s;
}
.competition.open .chevron {
  transform: rotate(90deg);
}
.panel {
  grid-column: 1 / -1;
  padding: 4px 16px 16px 40px;
}
.events {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.event {
  margin: 0;
  min-width: 96px;
  padding: 10px 16px;
  font-size: 1.1em;
  font-weight: 600;
  background: var(--bg);
  color: var(--text-h);
  border: 1px solid var(--border);
}
.event:hover,
.event:focus-visible {
  border-color: var(--accent);
  background: var(--accent-bg);
}
.small {
  font-size: 0.85em;
}
/* Administration: the forms to create an event (in its competition) and a competition (below the list) */
.new-event {
  margin-top: 12px;
}
.new-competition {
  margin-top: 12px;
}
.tree {
  font-family: var(--mono);
  font-size: 0.9em;
  margin: 8px 0;
}
</style>
