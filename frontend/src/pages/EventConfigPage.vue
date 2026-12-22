<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router';
import type { Backup, EventFile, EditableParticipants, ParticipantsResponse } from '../types';
import { useRaceSocket } from '../composables/useRaceSocket';
import EventSettingsForm, { type SettingsSection } from '../components/event/EventSettingsForm.vue';
import ParticipantFiles from '../components/event/ParticipantFiles.vue';
import ParticipantEditor from '../components/event/ParticipantEditor.vue';
import FinalsExport from '../components/race/FinalsExport.vue';
import ResultFiles from '../components/event/ResultFiles.vue';
import BackupFiles from '../components/event/BackupFiles.vue';
import PageTabs from '../components/PageTabs.vue';
import SponsorEditor from '../components/SponsorEditor.vue';
import ThemeEditor from '../components/ThemeEditor.vue';
import RulesSettings from '../components/event/RulesSettings.vue';
import { useFinals } from '../composables/useFinals';
import { event, eventExists, competitionName, competitionsLoaded, leaveSettings, loadCompetitions } from '../selection';

/**
 * The settings page of an event (/<competition>/<event>/config), hidden while the administration is locked, in
 * eight tabs, each with its URL. The first four are the sections of one form, saved together:
 * - settings (…/config): the basic settings, what triggers the runs, attempts and best time;
 * - advanced (…/config/advanced): precision and rounding of the times, last runs shown;
 * - lock (…/config/lock): period and access;
 * - export (…/config/export): the templates of the UDA export, with a preview.
 *   Saving or cancelling goes back to the page of the event it came from, as the gear beside the title does;
 *   leaving another way with unsaved changes asks first. Switching tabs keeps them;
 * - sponsors (…/config/sponsors): the sponsor images of its competition and of itself, each change saved at once;
 * - theme (…/config/theme): the theme of its competition, each change saved at once;
 * - rules (…/config/rules): its rules, which the race page shows, saved at once;
 * - data (…/config/data): its participant files, to download, replace or add, and its participants, to change by hand (folded at first); its results file and their UDA export,
 *   to download; and the backups of its results made when its participants changed, to download.
 */
const TABS = ['settings', 'advanced', 'lock', 'export', 'data', 'rules', 'sponsors', 'theme'] as const;
type Tab = (typeof TABS)[number];
// The tabs of the settings form, and its section on each
const SECTIONS: Partial<Record<Tab, SettingsSection>> = { settings: 'basic', advanced: 'advanced', lock: 'lock', export: 'export' };

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const tab = computed<Tab>(() => TABS.find((name) => name !== 'settings' && name === route.params.tab) ?? 'settings');
const section = computed(() => SECTIONS[tab.value] ?? null);
// The participants of finals come from another event: no participant file
const { finals, onFinalsMessage } = useFinals();
const tabs = computed(() =>
  // No UDA export for finals: theirs is the PDF of the data tab
  TABS.filter((name) => name !== 'export' || tab.value === 'export' || !finals.value).map((name) => ({
    key: name,
    label: t(`eventConfig.tabs.${name}`),
    to: tabRoute(name),
  })),
);

function tabRoute(name: Tab) {
  return { name: 'eventConfig', params: { competition: competitionName.value, event: event.value, ...(name === 'settings' ? {} : { tab: name }) } };
}

/** Shows the tab of a section of the settings form, e.g. the one of an invalid field. */
function showSection(wanted: SettingsSection): void {
  const name = TABS.find((candidate) => SECTIONS[candidate] === wanted);
  if (name) router.replace(tabRoute(name));
}

const form = ref<InstanceType<typeof EventSettingsForm> | null>(null);
// Cancel leaves without asking: the changes are dropped on purpose
let discarding = false;

const mayLeave = () => discarding || !form.value?.dirty || confirm(t('config.confirmLeave'));
onBeforeRouteLeave(mayLeave);
// Another event chosen in the title menu asks too, not another tab
onBeforeRouteUpdate((to, from) => (to.params.competition === from.params.competition && to.params.event === from.params.event) || mayLeave());

function onDone(): void {
  discarding = true;
  leaveSettings();
}

function onBeforeUnload(event: BeforeUnloadEvent): void {
  if (form.value?.dirty) event.preventDefault();
}
onMounted(() => window.addEventListener('beforeunload', onBeforeUnload));
onUnmounted(() => window.removeEventListener('beforeunload', onBeforeUnload));

// The files of the event, with its participants count and the problems found in their files
const files = ref<EventFile[]>([]);
const backups = ref<Backup[]>([]);
const count = ref<number | null>(null);
const problems = ref<string[]>([]);
const editable = ref<EditableParticipants | null>(null);
const filesError = ref<string | null>(null);
let filesRequest = 0;

async function loadFiles(): Promise<void> {
  const request = ++filesRequest;
  const base = `/api/competitions/${encodeURIComponent(competitionName.value)}/${encodeURIComponent(event.value)}`;
  try {
    const responses = await Promise.all([fetch(`${base}/files`), fetch(`${base}/participants`), fetch(`${base}/participants/editable`)]);
    const failed = responses.find((response) => !response.ok);
    if (failed) throw new Error(`HTTP ${failed.status}`);
    const [filesResponse, participantsResponse, editableResponse] = responses;
    const list: { files: EventFile[]; backups: Backup[] } = await filesResponse.json();
    const participants: ParticipantsResponse = await participantsResponse.json();
    const editableList: EditableParticipants = await editableResponse.json();
    if (request !== filesRequest) return;
    editable.value = editableList;
    files.value = list.files;
    backups.value = list.backups;
    count.value = participants.participants.length;
    problems.value = participants.problems;
    filesError.value = null;
  } catch (e) {
    if (request === filesRequest) filesError.value = t('files.loadError', { error: e instanceof Error ? e.message : String(e) });
  }
}

watch(
  [competitionName, event, eventExists],
  () => {
    if (eventExists.value) loadFiles();
  },
  { immediate: true },
);

// New results, or files copied by the sync or uploaded from another page
useRaceSocket({
  onMessage: (message) => {
    onFinalsMessage(message);
    const here = 'competition' in message && message.competition === competitionName.value && 'event' in message && message.event === event.value;
    if (here && (message.type === 'SYNC_UPDATE' || message.type === 'RUN_RESULT' || message.type === 'RESULT_UPDATE')) loadFiles();
  },
});

if (!competitionsLoaded.value) loadCompetitions();
</script>

<template>
  <main class="page settings-page">
    <h2>{{ $t('switcher.settingsOf', { competition: competitionName, event }) }}</h2>
    <div v-if="competitionsLoaded && !eventExists" class="alert hint choose">
      <span>{{ $t('race.chooseCompetitionAndEvent') }}</span>
      <RouterLink to="/" class="button">{{ $t('common.choose') }}</RouterLink>
    </div>
    <template v-else-if="eventExists">
      <PageTabs :tabs="tabs" :current="tab" :label="$t('eventConfig.tabsLabel')" />

      <!-- Kept while another tab is shown, so its changes are not lost -->
      <section v-show="section" :id="`panel-${tab}`" role="tabpanel" :aria-labelledby="`tab-${tab}`" class="card">
        <EventSettingsForm
          ref="form"
          :key="`${competitionName}\n${event}`"
          :competition="competitionName"
          :event="event"
          :section="section ?? 'basic'"
          @done="onDone"
          @show-section="showSection"
        />
      </section>
      <section v-if="tab === 'sponsors'" id="panel-sponsors" role="tabpanel" aria-labelledby="tab-sponsors" class="card">
        <p class="muted small">{{ $t('sponsors.hint') }}</p>
        <section aria-labelledby="sponsors-competition">
          <h3 id="sponsors-competition">{{ $t('sponsors.folders.competition', { name: competitionName }) }}</h3>
          <SponsorEditor scope="competition" :competition="competitionName" />
        </section>
        <section aria-labelledby="sponsors-event">
          <h3 id="sponsors-event">{{ $t('sponsors.folders.event', { name: event }) }}</h3>
          <SponsorEditor scope="event" :competition="competitionName" :event="event" />
        </section>
        <i18n-t keypath="sponsors.allElsewhere" tag="p" class="muted small">
          <template #link>
            <RouterLink :to="{ name: 'config', params: { tab: 'sponsors' } }">{{ $t('pages.config') }} › {{ $t('config.tabs.sponsors') }}</RouterLink>
          </template>
        </i18n-t>
      </section>
      <section v-else-if="tab === 'rules'" id="panel-rules" role="tabpanel" aria-labelledby="tab-rules" class="card">
        <RulesSettings :key="`${competitionName}\n${event}`" :competition="competitionName" :event="event" />
      </section>
      <section v-else-if="tab === 'theme'" id="panel-theme" role="tabpanel" aria-labelledby="tab-theme" class="card">
        <ThemeEditor :competition="competitionName" :event="event" />
      </section>
      <section v-else-if="!section" :id="`panel-${tab}`" role="tabpanel" :aria-labelledby="`tab-${tab}`" class="card">
        <p v-if="filesError" class="alert error">{{ filesError }}</p>
        <section v-if="!finals" aria-labelledby="data-participants">
          <h3 id="data-participants">{{ $t('files.sections.participants') }}</h3>
          <ParticipantFiles :competition="competitionName" :event="event" :files="files" :count="count" :problems="problems" @changed="loadFiles" />
        </section>
        <section v-if="!finals" aria-labelledby="data-participant-list">
          <!-- Folded at first: the list can be long -->
          <details class="participant-list">
            <summary>
              <h3 id="data-participant-list">{{ $t('participantEditor.title') }}</h3>
            </summary>
            <ParticipantEditor :competition="competitionName" :event="event" :list="editable" @changed="loadFiles" />
          </details>
        </section>
        <section aria-labelledby="data-results">
          <h3 id="data-results">{{ $t('files.sections.results') }}</h3>
          <!-- The export of finals is their bracket, not the UDA export -->
          <div v-if="finals" class="finals-export">
            <FinalsExport :competition="competitionName" :event="event" :finals="finals" />
            <p class="muted small">{{ $t('finals.exportHint') }}</p>
          </div>
          <ResultFiles :competition="competitionName" :event="event" :files="finals ? files.filter((file) => file.kind !== 'uda') : files" />
        </section>
        <section aria-labelledby="data-backups">
          <h3 id="data-backups">{{ $t('files.sections.backups') }}</h3>
          <BackupFiles :competition="competitionName" :event="event" :backups="backups" />
        </section>
      </section>
    </template>
  </main>
</template>

<style scoped>
.finals-export {
  margin-bottom: 12px;
}
.participant-list summary {
  cursor: pointer;
}
.participant-list summary h3 {
  display: inline;
}
.settings-page {
  /* Wide enough for its eight tabs on one line */
  max-width: 960px;
}
.choose {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.card {
  border-top-left-radius: 0;
}
.card section + section {
  margin-top: 24px;
}
</style>
