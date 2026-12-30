<script setup lang="ts">
import { computed, onMounted, ref, toRef, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { usePortraits } from '../../composables/usePortraits';
import { useRaceSocket } from '../../composables/useRaceSocket';
import { genericPortrait, PORTRAIT_STYLES, type PortraitStyle } from '../../race/genericPortrait';
import { portraitImage } from '../../race/portrait';
import { BRACKET_SEEDS, passesFinalsFilter, type BracketSeeds, type FinalsFilter } from '../../types';
import ParticipantFilter from './ParticipantFilter.vue';
import { ANIMATION_SECONDS, MAX_ANIMATION_SECONDS, MIN_ANIMATION_SECONDS, type AnimationSeconds } from '../../race/announcements';
import type { CompetitionsResponse, Finals, FinalsResponse, Measure, StandingsResponse } from '../../types';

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
const props = defineProps<{ competition: string | null; event: string | null; measure: Measure }>();
const source = defineModel<string>('source', { required: true });
const finalists = defineModel<string | number>('finalists', { required: true });
const excluded = defineModel<string[]>('excluded', { required: true });
// The filter of the participants of the source, none while its column or value is empty
const filter = defineModel<FinalsFilter>('filter', { required: true });
// The finalists who have a place of their own in the ranking of the finals, all while its column or value is empty
const rankedFilter = defineModel<FinalsFilter>('rankedFilter', { required: true });
const smallFinal = defineModel<boolean>('smallFinal', { required: true });
const waitForOpponent = defineModel<boolean>('waitForOpponent', { required: true });
// On the live page: the portraits in the bracket and on the lines, the announcements on the whole screen
const livePortraits = defineModel<boolean>('livePortraits', { required: true });
// The places of the finalists in the qualification in the brackets: in none of their rounds, the first one, or all
const bracketSeeds = defineModel<BracketSeeds>('bracketSeeds', { required: true });
// The style of the generic portraits
const portraitStyle = defineModel<PortraitStyle>('portraitStyle', { required: true });
const announcements = defineModel<boolean>('announcements', { required: true });
// How long they last and the animation of the podium, in seconds as typed
const seconds = defineModel<Record<keyof AnimationSeconds, string | number>>('seconds', { required: true });

const { t } = useI18n();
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
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
// The generic portrait of a bib in the style chosen
const generic = (bib: string) => genericPortrait(bib, props.competition ?? '', portraitStyle.value);
// Some generic portraits in the style chosen, to see it: those that do not fit the width are hidden
const PREVIEW_BIBS = Array.from({ length: 24 }, (_, index) => String(index + 1));
const pathOf = (event: string) => `/api/competitions/${encodeURIComponent(props.competition ?? '')}/${encodeURIComponent(event)}`;

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.problems?.join(' ') ?? `HTTP ${response.status}`);
  return body;
}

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
      getJson<FinalsResponse>(`${pathOf(props.event)}/finals`),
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
  source,
  async (event) => {
    const asked = ++request;
    ranking.value = [];
    columns.value = [];
    loaded.value = false;
    if (props.competition === null || !event) return;
    try {
      const { lines } = await getJson<StandingsResponse>(`${pathOf(event)}/standings`);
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
const activeFilter = computed<FinalsFilter | null>(() => (filter.value.column && filter.value.value.trim() ? filter.value : null));
// The participants of the ranking of the source who pass it
const eligible = computed(() => ranking.value.filter((participant) => passesFinalsFilter(activeFilter.value, participant)));
const activeRankedFilter = computed<FinalsFilter | null>(() => (rankedFilter.value.column && rankedFilter.value.value.trim() ? rankedFilter.value : null));
// Whether a finalist has a place of their own: from the ranking of the source, else (no longer in it) by their category
function isRanked(bib: string): boolean {
  const participant = ranking.value.find((other) => other.bib === bib);
  if (participant) return passesFinalsFilter(activeRankedFilter.value, participant);
  const finalist = current.value?.finalists.find((other) => other.bib === bib);
  return passesFinalsFilter(activeRankedFilter.value, { category: finalist?.category ?? '', columns: {} });
}

const rows = computed<{ bib: string; name: string; seed: number | null }[]>(() => {
  if (started.value) return current.value!.finalists;
  const count = Number(finalists.value) || 0;
  const shown: { bib: string; name: string; seed: number | null }[] = [];
  let seed = 0;
  for (const participant of eligible.value) {
    if (seed >= count) break;
    shown.push({ ...participant, seed: excluded.value.includes(participant.bib) ? null : ++seed });
  }
  return shown;
});

function setAside(bib: string, aside: boolean): void {
  excluded.value = aside ? [...excluded.value, bib] : excluded.value.filter((other) => other !== bib);
}

const { portraits, loadPortraits, onPortraitsMessage } = usePortraits(toRef(props, 'competition'), toRef(props, 'event'));
useRaceSocket({ onMessage: onPortraitsMessage });
const portraitBusy = ref<string | null>(null);
const portraitPath = (bib: string) => `${pathOf(props.event ?? '')}/portraits/${encodeURIComponent(bib)}`;

/** Sends the photo chosen for a finalist, made smaller, or removes their portrait (no file). */
async function setPortrait(bib: string, file: File | null): Promise<void> {
  portraitBusy.value = bib;
  try {
    const response = file
      ? await fetch(portraitPath(bib), { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: await portraitImage(file) })
      : await fetch(portraitPath(bib), { method: 'DELETE' });
    if (!response.ok) throw new Error((await response.json().catch(() => null))?.problems?.join(' ') ?? `HTTP ${response.status}`);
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
    current.value = (await getJson<FinalsResponse>(`${pathOf(props.event)}/finals/restart`, { method: 'POST' })).finals;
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
    <label v-if="competition !== null" class="field">
      {{ $t('finals.settings.source') }}
      <select v-model="source" required :disabled="started" data-testid="finals-source">
        <option value="">{{ $t('finals.settings.choose') }}</option>
        <!-- The one saved stays shown when it no longer exists -->
        <option v-if="source && !events.includes(source)" :value="source">{{ source }}</option>
        <option v-for="name in events" :key="name" :value="name">{{ name }}</option>
      </select>
    </label>
    <template v-else>
      <label class="field">
        {{ $t('finals.settings.source') }}
        <input v-model="source" type="text" class="source-name" :list="sourcesId" autocomplete="off" data-testid="finals-source-name" />
        <datalist :id="sourcesId">
          <option v-for="name in events" :key="name" :value="name" />
        </datalist>
      </label>
      <p class="muted small">{{ $t('finals.settings.sourceNameHint') }}</p>
    </template>
    <label class="field">
      {{ $t('finals.settings.count') }}
      <input v-model="finalists" type="number" min="2" max="64" step="1" required class="count" :disabled="started" data-testid="finalists-input" />
    </label>
    <p class="muted small">{{ $t('finals.settings.countHint') }}</p>
    <ParticipantFilter v-model="filter" :legend="$t('finals.settings.filter')" :columns="columns" :disabled="started" test-id="filter" />
    <p class="muted small">
      {{ $t('finals.settings.filterHint') }}
      <template v-if="activeFilter && loaded && !started"> {{ $t('finals.settings.filterCount', { count: eligible.length, total: ranking.length }) }}</template>
    </p>
    <ParticipantFilter v-model="rankedFilter" :legend="$t('finals.settings.rankedFilter')" :columns="columns" test-id="ranked-filter" />
    <p class="muted small">
      {{ $t('finals.settings.rankedFilterHint') }}
      <template v-if="activeRankedFilter && rows.length > 0">
        {{ $t('finals.settings.rankedFilterCount', { count: rows.filter((row) => isRanked(row.bib)).length, total: rows.length }) }}
      </template>
    </p>
    <label class="check">
      <input v-model="smallFinal" type="checkbox" data-testid="small-final" />
      {{ $t('finals.settings.smallFinal') }}
    </label>
    <template v-if="measure === 'time'">
      <label class="check">
        <input v-model="waitForOpponent" type="checkbox" data-testid="wait-for-opponent" />
        {{ $t('finals.settings.waitForOpponent') }}
      </label>
      <p class="muted small">{{ $t('finals.settings.waitForOpponentHint') }}</p>
    </template>
    <label class="check">
      <input v-model="announcements" type="checkbox" data-testid="announcements" />
      {{ $t('finals.settings.announcements') }}
    </label>
    <p class="muted small">{{ $t('finals.settings.announcementsHint') }}</p>
    <fieldset v-if="announcements" class="durations" data-testid="animation-seconds">
      <legend>{{ $t('finals.settings.seconds.label') }}</legend>
      <label v-for="(usual, kind) in ANIMATION_SECONDS" :key="kind">
        {{ $t(`finals.settings.seconds.${kind}`) }}
        <span>
          <input
            :value="seconds[kind]"
            type="number"
            :min="MIN_ANIMATION_SECONDS"
            :max="MAX_ANIMATION_SECONDS"
            step="any"
            :placeholder="String(usual)"
            :data-testid="`${kind}-seconds`"
            @input="seconds = { ...seconds, [kind]: ($event.target as HTMLInputElement).value }"
          />
          s
        </span>
      </label>
    </fieldset>
    <p v-if="announcements" class="muted small">{{ $t('finals.settings.seconds.hint', { min: MIN_ANIMATION_SECONDS, max: MAX_ANIMATION_SECONDS }) }}</p>
    <label class="check">
      <input v-model="livePortraits" type="checkbox" data-testid="live-portraits" />
      {{ $t('finals.settings.livePortraits') }}
    </label>
    <label class="field">
      {{ $t('finals.settings.portraitStyle') }}
      <select v-model="portraitStyle" data-testid="portrait-style">
        <option v-for="style in PORTRAIT_STYLES" :key="style" :value="style">{{ $t(`finals.settings.portraitStyles.${style}`) }}</option>
      </select>
    </label>
    <div class="style-preview" aria-hidden="true" data-testid="portrait-style-preview">
      <img v-for="bib in PREVIEW_BIBS" :key="bib" :src="generic(bib)" alt="" />
    </div>
    <p class="muted small">{{ $t('finals.settings.portraitStyleHint') }}</p>
    <p v-if="error" class="alert error">{{ error }}</p>
    <template v-if="started || (competition !== null && loaded)">
      <h6>{{ $t('finals.settings.list') }}</h6>
      <p v-if="rows.length === 0" class="muted small">{{ $t('finals.settings.none') }}</p>
      <template v-else>
        <p class="muted small">{{ $t(started ? 'finals.settings.startedHint' : 'finals.settings.listHint') }}</p>
        <p v-if="event !== null" class="muted small">{{ $t('finals.settings.portraitsHint') }}</p>
        <ol class="list" data-testid="finalists">
          <li v-for="row in rows" :key="row.bib" :class="{ aside: excluded.includes(row.bib) }">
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
              <input type="checkbox" :checked="excluded.includes(row.bib)" @change="setAside(row.bib, ($event.target as HTMLInputElement).checked)" />
              {{ $t(started ? 'finals.forfeit' : 'finals.settings.setAside') }}
            </label>
          </li>
        </ol>
      </template>
    </template>
    <!-- After the list of the finalists, their places in it -->
    <label class="field">
      {{ $t('finals.settings.bracketSeeds') }}
      <select v-model="bracketSeeds" data-testid="bracket-seeds">
        <option v-for="choice in BRACKET_SEEDS" :key="choice" :value="choice">{{ $t(`finals.settings.bracketSeedsChoices.${choice}`) }}</option>
      </select>
    </label>
    <p class="muted small">{{ $t('finals.settings.bracketSeedsHint') }}</p>
    <button v-if="started" type="button" class="danger" :disabled="restarting" data-testid="finals-restart" @click="restart">
      {{ $t('finals.settings.restart') }}
    </button>
  </div>
</template>

<style scoped>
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
