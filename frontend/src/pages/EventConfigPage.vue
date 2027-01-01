<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute } from 'vue-router';
import { errorText, eventPath, getJson } from '../api';
import type { Backup, EventFile, EditableParticipants, ParticipantsResponse } from '../types';
import { useRaceSocket } from '../composables/useRaceSocket';
import HelpMark from '../components/HelpMark.vue';
import EventSettingsForm, { type SettingsSection } from '../components/event/EventSettingsForm.vue';
import ParticipantFiles from '../components/event/ParticipantFiles.vue';
import ParticipantEditor from '../components/event/ParticipantEditor.vue';
import FinalsExport from '../components/race/FinalsExport.vue';
import ResultFiles from '../components/event/ResultFiles.vue';
import BackupFiles from '../components/event/BackupFiles.vue';
import type { TabState } from '../composables/useAutoSave';
import { collectTabStates, worstState } from '../composables/useTabStates';
import PageTabs from '../components/PageTabs.vue';
import SponsorEditor from '../components/SponsorEditor.vue';
import ThemeEditor from '../components/ThemeEditor.vue';
import RulesSettings from '../components/event/RulesSettings.vue';
import { useFinals } from '../composables/useFinals';
import { event, eventExists, competitionName, competitionsLoaded, loadCompetitions } from '../selection';

/**
 * The settings page of an event (/<competition>/<event>/config), hidden while the administration is locked, in
 * six tabs, each with its URL. The first two, and a part of the data tab, are the sections of one form:
 * - settings (…/config): the basic settings, what triggers the runs, attempts and best time, and its lock: period and access;
 * - advanced (…/config/advanced): precision and rounding of the times, last runs shown;
 *   Saved a moment after each change. The gear beside the title goes back to the page of the event it came from;
 *   leaving with a change that cannot be saved (wrong, or refused) asks first. Switching tabs keeps it;
 * - sponsors (…/config/sponsors): the sponsor images of its competition and of itself, each change saved at once;
 * - theme (…/config/theme): the theme of its competition, each change saved at once;
 * - rules (…/config/rules): its rules, which the race page shows, saved a moment after each change;
 * - data (…/config/data): its participant files, to download, replace or add, and its participants, to change by hand (folded at first); its results file and their UDA export,
 *   to download; the templates of this export, with a preview (folded at first, not for finals); and the backups of its results made when its participants changed, to download.
 */
const TABS = ['settings', 'advanced', 'data', 'rules', 'sponsors', 'theme'] as const;
type Tab = (typeof TABS)[number];
// The tabs of the settings form, and its section on each
const SECTIONS: Partial<Record<Tab, SettingsSection>> = { settings: 'basic', advanced: 'advanced', data: 'export' };

const { t } = useI18n();
const route = useRoute();
const tab = computed<Tab>(() => TABS.find((name) => name !== 'settings' && name === route.params.tab) ?? 'settings');
const section = computed(() => SECTIONS[tab.value] ?? null);
// The participants of finals come from another event: no participant file
const { finals, onFinalsMessage } = useFinals();
const tabs = computed(() =>
  TABS.map((name) => ({
    key: name,
    label: t(`eventConfig.tabs.${name}`),
    to: tabRoute(name),
    state: stateOf(name),
  })),
);

function tabRoute(name: Tab) {
  return { name: 'eventConfig', params: { competition: competitionName.value, event: event.value, ...(name === 'settings' ? {} : { tab: name }) } };
}

const form = ref<InstanceType<typeof EventSettingsForm> | null>(null);
const rules = ref<InstanceType<typeof RulesSettings> | null>(null);
// The editors of the other tabs are only there while shown
const shownState = collectTabStates();
/** Whether the changes of a tab are saved, for its dot. */
function stateOf(name: Tab): TabState | null {
  const section = SECTIONS[name];
  const shown = name === tab.value ? shownState.value : 'saved';
  if (!section) return shown;
  const state = form.value?.sectionState(section);
  return state ? worstState([state, shown]) : null;
}

const mayLeave = async () => [await (form.value?.save() ?? true), await (rules.value?.save() ?? true)].every(Boolean) || confirm(t('config.confirmLeave'));
onBeforeRouteLeave(mayLeave);
// Another event chosen in the title menu too, not another tab
onBeforeRouteUpdate((to, from) => (to.params.competition === from.params.competition && to.params.event === from.params.event) || mayLeave());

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
  const pathOf = (...parts: string[]) => eventPath(competitionName.value, event.value, ...parts);
  try {
    const [list, participants, editableList] = await Promise.all([
      getJson<{ files: EventFile[]; backups: Backup[] }>(pathOf('files')),
      getJson<ParticipantsResponse>(pathOf('participants')),
      getJson<EditableParticipants>(pathOf('participants', 'editable')),
    ]);
    if (request !== filesRequest) return;
    editable.value = editableList;
    files.value = list.files;
    backups.value = list.backups;
    count.value = participants.participants.length;
    problems.value = participants.problems;
    filesError.value = null;
  } catch (e) {
    if (request === filesRequest) filesError.value = t('files.loadError', { error: errorText(e) });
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
    form.value?.onMessage(message);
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
        <template v-if="tab === 'data'">
          <p v-if="filesError" class="alert error">{{ filesError }}</p>
          <section v-if="!finals" aria-labelledby="data-participants">
            <h3 id="data-participants">{{ $t('files.sections.participants') }} <HelpMark :text="$t('files.participantsHint')" /></h3>
            <ParticipantFiles :competition="competitionName" :event="event" :files="files" :count="count" :problems="problems" @changed="loadFiles" />
          </section>
          <section v-if="!finals" aria-labelledby="data-participant-list">
            <!-- Folded at first: the list can be long -->
            <details class="participant-list">
              <summary>
                <h3 id="data-participant-list">{{ $t('participantEditor.title') }}</h3>
                <HelpMark :text="$t('participantEditor.hint')" />
              </summary>
              <ParticipantEditor :competition="competitionName" :event="event" :list="editable" @changed="loadFiles" />
            </details>
          </section>
          <section aria-labelledby="data-results">
            <h3 id="data-results">{{ $t('files.sections.results') }} <HelpMark v-if="finals" :text="$t('finals.exportHint')" /></h3>
            <!-- The export of finals is their bracket, not the UDA export -->
            <div v-if="finals" class="finals-export">
              <FinalsExport :competition="competitionName" :event="event" :finals="finals" />
            </div>
            <ResultFiles :competition="competitionName" :event="event" :files="finals ? files.filter((file) => file.kind !== 'uda') : files" />
          </section>
        </template>
        <!-- No UDA export for finals: theirs is the PDF above -->
        <EventSettingsForm
          v-show="tab !== 'data' || !finals"
          :class="{ 'in-data': tab === 'data' }"
          ref="form"
          :key="`${competitionName}\n${event}`"
          :competition="competitionName"
          :event="event"
          :section="section ?? 'basic'"
        />
        <template v-if="tab === 'data'">
          <section aria-labelledby="data-backups">
            <h3 id="data-backups">{{ $t('files.sections.backups') }} <HelpMark :text="$t('files.backupsHint')" /></h3>
            <BackupFiles :competition="competitionName" :event="event" :backups="backups" />
          </section>
        </template>
      </section>
      <section v-if="tab === 'sponsors'" id="panel-sponsors" role="tabpanel" aria-labelledby="tab-sponsors" class="card">
        <section aria-labelledby="sponsors-competition">
          <h3 id="sponsors-competition">{{ $t('sponsors.folders.competition', { name: competitionName }) }} <HelpMark :text="[$t('sponsors.hint'), $t('sponsors.dragHint'), $t('sponsors.inheritedHint')]" /></h3>
          <SponsorEditor scope="competition" :competition="competitionName" />
        </section>
        <section aria-labelledby="sponsors-event">
          <h3 id="sponsors-event">{{ $t('sponsors.folders.event', { name: event }) }} <HelpMark :text="[$t('sponsors.hint'), $t('sponsors.dragHint'), $t('sponsors.inheritedHint')]" /></h3>
          <SponsorEditor scope="event" :competition="competitionName" :event="event" />
        </section>
        <i18n-t keypath="sponsors.allElsewhere" tag="p" class="muted small">
          <template #link>
            <RouterLink :to="{ name: 'config', params: { tab: 'sponsors' } }">{{ $t('pages.config') }} › {{ $t('config.tabs.sponsors') }}</RouterLink>
          </template>
        </i18n-t>
      </section>
      <section v-else-if="tab === 'rules'" id="panel-rules" role="tabpanel" aria-labelledby="tab-rules" class="card">
        <RulesSettings ref="rules" :key="`${competitionName}\n${event}`" :competition="competitionName" :event="event" />
      </section>
      <section v-else-if="tab === 'theme'" id="panel-theme" role="tabpanel" aria-labelledby="tab-theme" class="card">
        <ThemeEditor :competition="competitionName" :event="event" />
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
  /* Wide enough for its tabs on one line */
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
.card section + section,
.in-data,
.in-data + section {
  margin-top: 24px;
}
</style>
