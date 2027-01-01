<script setup lang="ts">
import { computed, onMounted, ref, toRef, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { errorText, eventPath, getJson, postJson, putFile, remove } from '../../api';
import { usePortraits } from '../../composables/usePortraits';
import { useRaceSocket } from '../../composables/useRaceSocket';
import { useUnsavedParts } from '../../composables/useUnsavedParts';
import { genericPortrait } from '../../race/genericPortrait';
import { portraitImage } from '../../race/portrait';
import { BRACKET_SEEDS, DEFAULT_SETTINGS, MAX_ANIMATION_SECONDS, MIN_ANIMATION_SECONDS, passesFinalsFilter, PORTRAIT_STYLES } from '../../types';
import HelpMark from '../HelpMark.vue';
import ParticipantFilter from './ParticipantFilter.vue';
import { ANIMATION_SETTINGS, filterOf, type SettingsForm } from '../../event/settingsForm';
import type { CompetitionsResponse, Finals, FinalsResponse, StandingsResponse } from '../../types';

/**
 * The settings of finals: the event of the competition whose ranking gives the finalists, how many, those set aside,
 * the small final, and whether a finalist waits for their opponent to start (not for a distance, which has no start);
 * on the live page, whether duels and their winners are announced on the whole screen, and whether the portraits are
 * shown in the bracket and on the lines. The finalists are shown as they would be with these settings; once the finals started, they are those
 * kept since their first run, who can only forfeit, until the finals are started over (at once, not with the form). For
 * a type of event (no competition): no participants, the event that gives them is written by its name, looked for in the
 * competition of the events that take the type.
 * Each finalist can have a portrait, saved at once (not with the form), shown by the live page; without one, a generic one
 * is shown, in the style chosen, different for each bib and each competition.
 */
const props = defineProps<{ competition: string | null; event: string | null }>();
// All the settings being edited, those of finals among them
const form = defineModel<SettingsForm>({ required: true });

const { t } = useI18n();
const part = useUnsavedParts();
const events = ref<string[]>([]);
const sourcesId = useId();
const current = ref<Finals | null>(null);
const ranking = ref<{ bib: string; name: string; category: string; columns: Record<string, string> }[]>([]);
// The columns the filters suggest: those of the participant files of the source, ranked or not yet, none for a type
const columns = ref<string[]>([]);
const loaded = ref(false);
const error = ref<string | null>(null);
const restarting = ref(false);
const started = computed(() => current.value?.started ?? false);
// The generic portrait of a bib in the style chosen
const generic = (bib: string) => genericPortrait(bib, props.competition ?? '', form.value.portraitStyle);
// Some generic portraits in the style chosen, to see it: those that do not fit the width are hidden
const PREVIEW_BIBS = Array.from({ length: 24 }, (_, index) => String(index + 1));
const pathOf = (event: string, ...parts: string[]) => eventPath(props.competition ?? '', event, ...parts);

onMounted(async () => {
  if (props.competition === null) {
    // The names of the events of every competition, suggested
    const known = await getJson<CompetitionsResponse>('/api/competitions').catch(() => null);
    events.value = [...new Set(known?.competitions.flatMap((competition) => competition.events))].sort((a, b) => a.localeCompare(b));
    return;
  }
  if (props.event === null) return;
  try {
    const [{ competitions }, { finals }] = await Promise.all([
      getJson<CompetitionsResponse>('/api/competitions'),
      getJson<FinalsResponse>(pathOf(props.event, 'finals')),
    ]);
    events.value = (competitions.find(({ name }) => name === props.competition)?.events ?? []).filter((name) => name !== props.event);
    current.value = finals;
  } catch (e) {
    error.value = t('finals.settings.loadError', { error: errorText(e) });
  }
});

// The participants ranked in the source, in the order the server takes them
let request = 0;
watch(
  () => form.value.finalsSource,
  async (event) => {
    const asked = ++request;
    ranking.value = [];
    columns.value = [];
    loaded.value = false;
    if (props.competition === null || !event) return;
    try {
      const { lines } = await getJson<StandingsResponse>(pathOf(event, 'standings'));
      if (asked !== request) return;
      columns.value = [...new Set(lines.flatMap((line) => Object.keys(line.columns)))];
      ranking.value = lines
        .filter(({ vars }) => typeof vars.rank === 'number')
        .sort((a, b) => Number(a.vars.rank) - Number(b.vars.rank) || Number(a.bib) - Number(b.bib))
        .map(({ bib, vars, columns }) => ({ bib, name: String(vars.name), category: String(vars.category ?? ''), columns }));
      loaded.value = true;
      error.value = null;
    } catch (e) {
      if (asked === request) error.value = t('finals.settings.loadError', { error: errorText(e) });
    }
  },
  { immediate: true },
);

// The finalists, with those set aside before the last of them
// The filter applied: none while its column or value is empty
const activeFilter = computed(() => filterOf(form.value.finalsFilter));
// The participants of the ranking of the source who pass it
const eligible = computed(() => ranking.value.filter((participant) => passesFinalsFilter(activeFilter.value, participant)));
const activeRankedFilter = computed(() => filterOf(form.value.rankedFilter));
// Whether a finalist has a place of their own: from the ranking of the source, else (no longer in it) by their category
function isRanked(bib: string): boolean {
  const participant = ranking.value.find((other) => other.bib === bib);
  if (participant) return passesFinalsFilter(activeRankedFilter.value, participant);
  const finalist = current.value?.finalists.find((other) => other.bib === bib);
  return passesFinalsFilter(activeRankedFilter.value, { category: finalist?.category ?? '', columns: {} });
}

const rows = computed<{ bib: string; name: string; seed: number | null }[]>(() => {
  if (started.value) return current.value!.finalists;
  const count = Number(form.value.finalists) || 0;
  const shown: { bib: string; name: string; seed: number | null }[] = [];
  let seed = 0;
  for (const participant of eligible.value) {
    if (seed >= count) break;
    shown.push({ ...participant, seed: form.value.finalsExcluded.includes(participant.bib) ? null : ++seed });
  }
  return shown;
});

function setAside(bib: string, aside: boolean): void {
  form.value.finalsExcluded = aside ? [...form.value.finalsExcluded, bib] : form.value.finalsExcluded.filter((other) => other !== bib);
}

const { portraits, loadPortraits, onPortraitsMessage } = usePortraits(toRef(props, 'competition'), toRef(props, 'event'));
useRaceSocket({ onMessage: onPortraitsMessage });
const portraitBusy = ref<string | null>(null);
const portraitPath = (bib: string) => pathOf(props.event ?? '', 'portraits', bib);

/** Sends the photo chosen for a finalist, made smaller, or removes their portrait (no file). */
async function setPortrait(bib: string, file: File | null): Promise<void> {
  portraitBusy.value = bib;
  try {
    if (file) await putFile(portraitPath(bib), await portraitImage(file), 'image/jpeg');
    else await remove(portraitPath(bib));
    await loadPortraits();
    error.value = null;
  } catch (e) {
    error.value = t('finals.settings.portraitError', { error: errorText(e) });
  } finally {
    portraitBusy.value = null;
  }
}

function choosePortrait(bib: string, input: HTMLInputElement): void {
  const file = input.files?.[0] ?? null;
  input.value = '';
  if (file) setPortrait(bib, file);
}

async function restart(): Promise<void> {
  if (props.event === null || !confirm(t('finals.settings.restartConfirm'))) return;
  restarting.value = true;
  try {
    current.value = (await postJson<FinalsResponse>(pathOf(props.event, 'finals', 'restart'))).finals;
    error.value = null;
  } catch (e) {
    error.value = t('finals.settings.restartError', { error: errorText(e) });
  } finally {
    restarting.value = false;
  }
}
</script>

<template>
  <div class="finals-settings" data-testid="finals-settings">
    <label v-if="competition !== null" class="field" v-bind="part('finalsSource')">
      {{ $t('finals.settings.source') }}
      <select v-model="form.finalsSource" required :disabled="started" data-testid="finals-source">
        <option value="">{{ $t('finals.settings.choose') }}</option>
        <!-- The one saved stays shown when it no longer exists -->
        <option v-if="form.finalsSource && !events.includes(form.finalsSource)" :value="form.finalsSource">{{ form.finalsSource }}</option>
        <option v-for="name in events" :key="name" :value="name">{{ name }}</option>
      </select>
    </label>
    <template v-else>
      <label class="field" v-bind="part('finalsSource')">
        <span>{{ $t('finals.settings.source') }} <HelpMark :text="$t('finals.settings.sourceNameHint')" /></span>
        <input v-model="form.finalsSource" type="text" class="source-name" :list="sourcesId" autocomplete="off" data-testid="finals-source-name" />
        <datalist :id="sourcesId">
          <option v-for="name in events" :key="name" :value="name" />
        </datalist>
      </label>
    </template>
    <label class="field" v-bind="part('finalists')">
      <span>{{ $t('finals.settings.count') }} <HelpMark :text="$t('finals.settings.countHint')" /></span>
      <input v-model="form.finalists" type="number" min="2" max="64" step="1" required class="count" :disabled="started" data-testid="finalists-input" />
    </label>
    <ParticipantFilter v-model="form.finalsFilter" v-bind="part('finalsFilter')" :legend="$t('finals.settings.filter')" :help="$t('finals.settings.filterHint')" :columns="columns" :disabled="started" test-id="filter" />
    <p v-if="activeFilter && loaded && !started" class="muted small">{{ $t('finals.settings.filterCount', { count: eligible.length, total: ranking.length }) }}</p>
    <ParticipantFilter v-model="form.rankedFilter" v-bind="part('rankedFilter')" :legend="$t('finals.settings.rankedFilter')" :help="$t('finals.settings.rankedFilterHint')" :columns="columns" test-id="ranked-filter" />
    <p v-if="activeRankedFilter && rows.length > 0" class="muted small">
      {{ $t('finals.settings.rankedFilterCount', { count: rows.filter((row) => isRanked(row.bib)).length, total: rows.length }) }}
    </p>
    <label class="check" v-bind="part('smallFinal')">
      <input v-model="form.smallFinal" type="checkbox" data-testid="small-final" />
      {{ $t('finals.settings.smallFinal') }}
    </label>
    <template v-if="form.measure === 'time'">
      <label class="check" v-bind="part('waitForOpponent')">
        <input v-model="form.waitForOpponent" type="checkbox" data-testid="wait-for-opponent" />
        {{ $t('finals.settings.waitForOpponent') }}
        <HelpMark :text="$t('finals.settings.waitForOpponentHint')" />
      </label>
    </template>
    <label class="check" v-bind="part('announcements')">
      <input v-model="form.announcements" type="checkbox" data-testid="announcements" />
      {{ $t('finals.settings.announcements') }}
      <HelpMark :text="$t('finals.settings.announcementsHint')" />
    </label>
    <fieldset v-if="form.announcements" class="durations" data-testid="animation-seconds">
      <legend>{{ $t('finals.settings.seconds.label') }} <HelpMark :text="$t('finals.settings.seconds.hint', { min: MIN_ANIMATION_SECONDS, max: MAX_ANIMATION_SECONDS })" /></legend>
      <label v-for="name in ANIMATION_SETTINGS" :key="name" v-bind="part(name)">
        {{ $t(`finals.settings.seconds.${name.replace('Seconds', '')}`) }}
        <span>
          <input
            v-model="form[name]"
            type="number"
            :min="MIN_ANIMATION_SECONDS"
            :max="MAX_ANIMATION_SECONDS"
            step="any"
            :placeholder="String(DEFAULT_SETTINGS[name])"
            :data-testid="`${name.replace('Seconds', '')}-seconds`"
          />
          s
        </span>
      </label>
    </fieldset>
    <label class="check" v-bind="part('livePortraits')">
      <input v-model="form.livePortraits" type="checkbox" data-testid="live-portraits" />
      {{ $t('finals.settings.livePortraits') }}
    </label>
    <label class="field" v-bind="part('portraitStyle')">
      <span>{{ $t('finals.settings.portraitStyle') }} <HelpMark :text="$t('finals.settings.portraitStyleHint')" /></span>
      <select v-model="form.portraitStyle" data-testid="portrait-style">
        <option v-for="style in PORTRAIT_STYLES" :key="style" :value="style">{{ $t(`finals.settings.portraitStyles.${style}`) }}</option>
      </select>
    </label>
    <div class="style-preview" aria-hidden="true" data-testid="portrait-style-preview">
      <img v-for="bib in PREVIEW_BIBS" :key="bib" :src="generic(bib)" alt="" />
    </div>
    <p v-if="error" class="alert error">{{ error }}</p>
    <template v-if="started || (competition !== null && loaded)">
      <h6>
        {{ $t('finals.settings.list') }}
        <HelpMark v-if="rows.length > 0 && !(started && event === null)" :text="[...(started ? [] : [$t('finals.settings.listHint')]), ...(event !== null ? [$t('finals.settings.portraitsHint')] : [])]" />
      </h6>
      <p v-if="rows.length === 0" class="muted small">{{ $t('finals.settings.none') }}</p>
      <template v-else>
        <p v-if="started" class="muted small">{{ $t('finals.settings.startedHint') }}</p>
        <ol class="list" v-bind="part('finalsExcluded')" data-testid="finalists">
          <li v-for="row in rows" :key="row.bib" :class="{ aside: form.finalsExcluded.includes(row.bib) }">
            <span class="seed">{{ row.seed ?? '–' }}</span>
            <span v-if="event !== null" class="portrait" :class="{ busy: portraitBusy === row.bib }">
              <label class="photo" :title="$t(portraits.has(row.bib) ? 'finals.settings.changePortrait' : 'finals.settings.addPortrait')" data-testid="portrait">
                <img :src="portraits.get(row.bib) ?? generic(row.bib)" alt="" :class="{ generic: !portraits.has(row.bib) }" />
                <input type="file" accept="image/*" :aria-label="`${$t(portraits.has(row.bib) ? 'finals.settings.changePortrait' : 'finals.settings.addPortrait')} · ${row.bib} ${row.name}`" @change="choosePortrait(row.bib, $event.target as HTMLInputElement)" />
              </label>
              <button
                v-if="portraits.has(row.bib)"
                type="button"
                class="remove"
                :title="$t('finals.settings.removePortrait')"
                :aria-label="`${$t('finals.settings.removePortrait')} · ${row.bib} ${row.name}`"
                @click="setPortrait(row.bib, null)"
              >×</button>
            </span>
            <span class="name">
              <span class="mono">{{ row.bib }}</span> {{ row.name }}
              <span v-if="activeRankedFilter && !isRanked(row.bib)" class="unranked" data-testid="unranked">{{ $t('finals.unranked') }}</span>
            </span>
            <label>
              <input type="checkbox" :checked="form.finalsExcluded.includes(row.bib)" @change="setAside(row.bib, ($event.target as HTMLInputElement).checked)" />
              {{ $t(started ? 'finals.forfeit' : 'finals.settings.setAside') }}
            </label>
          </li>
        </ol>
      </template>
    </template>
    <!-- After the list of the finalists, their places in it -->
    <label class="field" v-bind="part('bracketSeeds')">
      <span>{{ $t('finals.settings.bracketSeeds') }} <HelpMark :text="$t('finals.settings.bracketSeedsHint')" /></span>
      <select v-model="form.bracketSeeds" data-testid="bracket-seeds">
        <option v-for="choice in BRACKET_SEEDS" :key="choice" :value="choice">{{ $t(`finals.settings.bracketSeedsChoices.${choice}`) }}</option>
      </select>
    </label>
    <button v-if="started" type="button" class="danger" :disabled="restarting" data-testid="finals-restart" @click="restart">
      {{ $t('finals.settings.restart') }}
    </button>
  </div>
</template>

<style scoped>
.finals-settings > .field:not(:first-child) {
  margin-top: 12px;
}
.durations {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 20px;
  margin: 8px 0 0;
  padding: 0;
  border: none;
}
.durations legend {
  padding: 0;
}
.durations legend,
.durations label {
  font-size: 0.85em;
  color: var(--text-muted);
}
.durations label span {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 4px;
}
.durations input {
  width: 5em;
  padding: 5px 8px;
  font: inherit;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg);
  color: var(--text-h);
}
.finals-settings .source-name {
  width: 16em;
  max-width: 100%;
}
.style-preview {
  display: flex;
  flex-wrap: nowrap;
  gap: 6px;
  margin: 6px 0 2px;
  max-width: 100%;
  overflow: hidden;
}
.style-preview img {
  flex: none;
  width: 48px;
  height: 64px;
  border-radius: 6px;
  border: 1px solid var(--border);
}
.finals-settings {
  margin: 12px 0;
  padding-left: 14px;
  border-left: 3px solid var(--border);
}
.count,
.source-name {
  font: inherit;
  width: 8em;
  padding: 5px 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg);
  color: var(--text-h);
}
.count:disabled {
  opacity: 0.5;
}
.unranked {
  margin-left: 6px;
  font-size: 0.8em;
  color: var(--text-muted);
}
.small {
  font-size: 0.85em;
  margin-top: 6px;
}
.check {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
}
h6 {
  margin: 16px 0 0;
  font-size: 0.85em;
  font-weight: 600;
  color: var(--text-muted);
}
.list {
  max-width: 34em;
  max-height: 22em;
  margin: 6px 0 12px;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}
.list li {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 4px 0;
  border-bottom: 1px solid var(--border);
}
.portrait {
  position: relative;
  flex: none;
}
.portrait.busy {
  opacity: 0.5;
}
.photo {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  overflow: hidden;
  border: 1px dashed var(--border);
  border-radius: 50%;
  background: var(--surface);
  color: var(--text-muted);
  font-size: 0.75em;
  font-weight: 700;
  cursor: pointer;
}
.photo:hover,
.photo:focus-within {
  border-color: var(--accent);
  color: var(--accent);
}
.photo img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.photo:has(img:not(.generic)) {
  border-style: solid;
}
.photo input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
}
.remove {
  position: absolute;
  top: -5px;
  right: -7px;
  display: grid;
  place-items: center;
  width: 17px;
  height: 17px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 50%;
  background: var(--bg);
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
}
.remove:hover {
  color: var(--error);
  border-color: var(--error);
}
.seed {
  min-width: 2em;
  font-weight: 700;
  text-align: right;
}
.name {
  flex: 1;
  color: var(--text-h);
}
.aside .name {
  color: var(--text-muted);
  text-decoration: line-through;
}
</style>
