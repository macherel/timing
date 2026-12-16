<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { CompetitionsResponse, Finals, FinalsResponse, Measure, StandingsResponse } from '../../types';

/**
 * The settings of finals: the event of the competition whose ranking gives the finalists, how many, those set aside,
 * the small final, and whether a finalist waits for their opponent to start (not for a distance, which has no start). The finalists are shown as they would be with these settings; once the finals started, they are those
 * kept since their first run, who can only forfeit, until the finals are started over (at once, not with the form). For
 * a type of event (no competition): no event nor participants.
 */
const props = defineProps<{ competition: string | null; event: string | null; measure: Measure }>();
const source = defineModel<string>('source', { required: true });
const finalists = defineModel<string | number>('finalists', { required: true });
const excluded = defineModel<string[]>('excluded', { required: true });
const smallFinal = defineModel<boolean>('smallFinal', { required: true });
const waitForOpponent = defineModel<boolean>('waitForOpponent', { required: true });

const { t } = useI18n();
const events = ref<string[]>([]);
const current = ref<Finals | null>(null);
const ranking = ref<{ bib: string; name: string }[]>([]);
const loaded = ref(false);
const error = ref<string | null>(null);
const restarting = ref(false);
const started = computed(() => current.value?.started ?? false);
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const pathOf = (event: string) => `/api/competitions/${encodeURIComponent(props.competition ?? '')}/${encodeURIComponent(event)}`;

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.problems?.join(' ') ?? `HTTP ${response.status}`);
  return body;
}

onMounted(async () => {
  if (props.competition === null || props.event === null) return;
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
    loaded.value = false;
    if (props.competition === null || !event) return;
    try {
      const { lines } = await getJson<StandingsResponse>(`${pathOf(event)}/standings`);
      if (asked !== request) return;
      ranking.value = lines
        .filter(({ vars }) => typeof vars.rank === 'number')
        .sort((a, b) => Number(a.vars.rank) - Number(b.vars.rank) || Number(a.bib) - Number(b.bib))
        .map(({ bib, vars }) => ({ bib, name: String(vars.name) }));
      loaded.value = true;
      error.value = null;
    } catch (e) {
      if (asked === request) error.value = t('finals.settings.loadError', { error: errorText(e) });
    }
  },
  { immediate: true },
);

// The finalists, with those set aside before the last of them
const rows = computed<{ bib: string; name: string; seed: number | null }[]>(() => {
  if (started.value) return current.value!.finalists;
  const count = Number(finalists.value) || 0;
  const shown: { bib: string; name: string; seed: number | null }[] = [];
  let seed = 0;
  for (const participant of ranking.value) {
    if (seed >= count) break;
    shown.push({ ...participant, seed: excluded.value.includes(participant.bib) ? null : ++seed });
  }
  return shown;
});

function setAside(bib: string, aside: boolean): void {
  excluded.value = aside ? [...excluded.value, bib] : excluded.value.filter((other) => other !== bib);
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
    <label class="field">
      {{ $t('finals.settings.count') }}
      <input v-model="finalists" type="number" min="2" max="64" step="1" required class="count" :disabled="started" data-testid="finalists-input" />
    </label>
    <p class="muted small">{{ $t('finals.settings.countHint') }}</p>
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
    <p v-if="error" class="alert error">{{ error }}</p>
    <template v-if="started || (competition !== null && loaded)">
      <h6>{{ $t('finals.settings.list') }}</h6>
      <p v-if="rows.length === 0" class="muted small">{{ $t('finals.settings.none') }}</p>
      <template v-else>
        <p class="muted small">{{ $t(started ? 'finals.settings.startedHint' : 'finals.settings.listHint') }}</p>
        <ol class="list" data-testid="finalists">
          <li v-for="row in rows" :key="row.bib" :class="{ aside: excluded.includes(row.bib) }">
            <span class="seed">{{ row.seed ?? '–' }}</span>
            <span class="name"><span class="mono">{{ row.bib }}</span> {{ row.name }}</span>
            <label>
              <input type="checkbox" :checked="excluded.includes(row.bib)" @change="setAside(row.bib, ($event.target as HTMLInputElement).checked)" />
              {{ $t(started ? 'finals.forfeit' : 'finals.settings.setAside') }}
            </label>
          </li>
        </ol>
      </template>
    </template>
    <button v-if="started" type="button" class="secondary" :disabled="restarting" data-testid="finals-restart" @click="restart">
      {{ $t('finals.settings.restart') }}
    </button>
  </div>
</template>

<style scoped>
.finals-settings {
  margin: 12px 0;
  padding-left: 14px;
  border-left: 3px solid var(--border);
}
.count {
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
  align-items: baseline;
  gap: 10px;
  padding: 4px 0;
  border-bottom: 1px solid var(--border);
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
