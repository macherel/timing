<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import { usePopover } from '../../composables/usePopover';
import { adminLocked, remoteViewer } from '../../adminLock';
import {
  event,
  eventRoute,
  leaveSettings,
  eventExists,
  competitionName,
  competitions,
  competitionsLoaded,
  loadCompetitions,
  select,
  selectionLock,
  switcherOpen,
} from '../../selection';

/**
 * Title of the pages of an event ("CFM26 · 100m ▾", or the display name of the event when set): opens a panel to
 * change the competition and event and read the folders again. Beside it, a gear opens the settings page of the event
 * (unless the administration is locked). In full screen (see style.css), the title alone, as text: no arrow nor gear,
 * and it opens nothing.
 */
const props = withDefaults(defineProps<{ displayName?: string }>(), { displayName: '' });
const root = ref<HTMLElement | null>(null);
const button = ref<HTMLButtonElement | null>(null);
const competitionSelect = ref<HTMLSelectElement | null>(null);
const { toggle, close } = usePopover(root, button, switcherOpen);
const { t } = useI18n();
const route = useRoute();
// On the settings page, the gear closes it (asking first when changes are not saved). Called before the link follows the
// click (capture), which it then leaves alone: it would open the settings again meanwhile, one more entry in the history,
// and staying on the page when the answer is no would not find its way back
const onSettings = computed(() => route.name === 'eventConfig');
function onGear(event: MouseEvent): void {
  if (!onSettings.value) return;
  event.preventDefault();
  leaveSettings();
}
// The competition chosen in the panel: the page changes once its event is chosen too
const pendingCompetition = ref('');
const pending = computed(() => competitions.value.find((competition) => competition.name === pendingCompetition.value));

const label = computed(() => {
  if (!competitionName.value) return t('switcher.chooseCompetition');
  if (!event.value) return t('switcher.chooseEventOf', { competition: competitionName.value });
  return props.displayName || `${competitionName.value} · ${event.value}`;
});
const incomplete = computed(() => !competitionName.value || !event.value);

// Fresh lists each time it opens (folders may have been added), and the focus on the first choice to make
watch(switcherOpen, async (isOpen) => {
  if (!isOpen) return;
  pendingCompetition.value = competitionName.value;
  loadCompetitions();
  await nextTick();
  if (!selectionLock.value) competitionSelect.value?.focus();
});
function onCompetition(name: string): void {
  pendingCompetition.value = name;
  const competition = competitions.value.find((e) => e.name === name);
  if (competition?.events.length === 1) onEvent(competition.events[0]);
}

function onEvent(name: string): void {
  select(pendingCompetition.value, name);
  close();
}

</script>

<template>
  <div ref="root" class="switcher">
    <button
      ref="button"
      type="button"
      class="switch-button inert-in-fullscreen"
      :class="{ incomplete }"
      aria-haspopup="dialog"
      :aria-expanded="switcherOpen"
      :title="$t('switcher.buttonTitle')"
      @click="toggle"
    >
      {{ label }}
      <span class="caret hide-in-fullscreen" aria-hidden="true">▾</span>
    </button>
    <RouterLink
      v-if="eventExists && !adminLocked"
      :to="eventRoute('eventConfig', competitionName, event)"
      class="settings-link hide-in-fullscreen"
      :class="{ current: onSettings }"
      :aria-current="onSettings ? 'page' : undefined"
      :title="onSettings ? $t('switcher.closeSettings') : $t('switcher.settingsTitle')"
      :aria-label="$t('pages.eventConfig')"
      @click.capture="onGear"
    >
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
        <circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="2" />
        <path
          d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linejoin="round"
        />
      </svg>
    </RouterLink>

    <div v-if="switcherOpen" class="panel hide-in-fullscreen" role="dialog" :aria-label="$t('switcher.panelLabel')">
      <p v-if="competitionsLoaded && competitions.length === 0" class="muted">{{ $t(remoteViewer ? 'choice.noneOpen' : 'switcher.noCompetition') }}</p>
      <template v-else>
        <p v-if="selectionLock" class="lock muted">{{ selectionLock }}</p>
        <div class="choices">
          <label class="field">
            {{ $t('switcher.competition') }}
            <select
              ref="competitionSelect"
              :value="pendingCompetition"
              :disabled="selectionLock !== null"
              @change="onCompetition(($event.target as HTMLSelectElement).value)"
            >
              <option value="" disabled>{{ $t('switcher.chooseCompetition') }}</option>
              <option v-for="competition in competitions" :key="competition.name" :value="competition.name">{{ competition.name }}</option>
            </select>
          </label>
          <label class="field">
            {{ $t('switcher.event') }}
            <select
              :value="pendingCompetition === competitionName ? event : ''"
              :disabled="selectionLock !== null || !pending || pending.events.length === 0"
              @change="onEvent(($event.target as HTMLSelectElement).value)"
            >
              <option value="" disabled>
                {{ pending && pending.events.length === 0 ? $t('switcher.noEvent') : $t('switcher.chooseEvent') }}
              </option>
              <option v-for="name in pending?.events ?? []" :key="name" :value="name">{{ name }}</option>
            </select>
          </label>
        </div>
      </template>

    </div>
  </div>
</template>

<style scoped>
.switcher {
  position: relative;
  display: flex;
  align-items: center;
  gap: 2px;
}
/* The gear of the event settings, discreet beside the title */
.settings-link {
  display: inline-flex;
  padding: 6px;
  border-radius: 6px;
  color: var(--text-muted);
}
.settings-link:hover,
.settings-link:focus-visible,
.settings-link.current {
  color: var(--accent);
  background: var(--accent-bg);
  outline: none;
}
/* The title of the race pages, centred in the navigation bar: "CFM26 · 100m ▾" */
.switch-button {
  display: inline-flex;
  align-items: baseline;
  gap: 8px;
  margin: 0;
  padding: 4px 10px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-h);
  font-size: 1.8em;
  font-weight: 700;
  line-height: 1.2;
}
/* In full screen, the title alone, centred */
.switch-button {
  text-align: center;
}
.switch-button:hover,
.switch-button[aria-expanded='true'] {
  background: var(--accent-bg);
}
.switch-button.incomplete {
  color: var(--accent);
  border: 1px dashed var(--accent);
}
.caret {
  font-size: 0.5em;
  color: var(--text-muted);
}
.panel {
  position: absolute;
  top: calc(100% + 4px);
  left: 50%;
  transform: translateX(-50%);
  z-index: 20;
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 300px;
  max-width: calc(100vw - 32px);
  padding: 14px;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 8px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.15);
}
.choices {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.panel select {
  width: 100%;
}
.panel p {
  margin: 0;
}
.lock {
  font-size: 0.85em;
}
/* A phone: the title at the left, smaller, and its panel on the whole width */
@media (max-width: 720px) {
  .switch-button {
    min-width: 0;
    min-height: 40px;
    align-items: center;
    padding: 4px 6px;
    font-size: 1.25em;
    text-align: left;
    overflow-wrap: anywhere;
  }
  .caret {
    font-size: 0.8em;
  }
  .panel {
    position: fixed;
    top: calc(var(--nav-height, 56px) + 4px);
    left: 12px;
    right: 12px;
    width: auto;
    max-width: none;
    transform: none;
  }
  .panel select {
    min-height: 44px;
  }
}
/* A phone on its side: the title beside the buttons */
@media (max-height: 500px) {
  .switch-button {
    font-size: 1.25em;
  }
}
</style>
