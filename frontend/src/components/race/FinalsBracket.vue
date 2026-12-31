<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { BracketSeeds, Duel, DuelSide, EventSettings, Finals, FinalsRound, Measure } from '../../types';
import { formatValue } from '../../format';
import { clockKey, roundLabel, unrankedBibs } from '../../race/finals';
import UnrankedMark from './UnrankedMark.vue';
import { genericPortrait } from '../../race/genericPortrait';

/**
 * The bracket of finals: a column per round, the current one highlighted, the small final below the final; the three
 * duels of a round robin. Then the places, once one is known (always for a round robin, with what they are made from).
 */
const props = defineProps<{
  finals: Finals;
  measure: Measure;
  precision: EventSettings['precision'];
  // Only the duels of the current round, without the places
  currentOnly?: boolean;
  // Without the places (the results page has them in its table)
  withoutPlaces?: boolean;
  // For the spectators (the live page): no ✅ for a finalist qualified without a run (the winner is highlighted), and a
  // dash where there will be no value (a run failed, nobody facing a finalist, exempt or not)
  spectators?: boolean;
  // A click on a finalist selects them
  selectable?: boolean;
  // The finalists to highlight, by bib, in their duel with an opponent on another line
  highlighted?: Map<string, DuelSide>;
  // The clock of the finalists running, by clockKey of their duel
  clocks?: Map<string, string>;
  // The places of the finalists in the qualification beside them: in none of the rounds, the first one (the default,
  // every duel of a round robin), or all
  seeds?: BracketSeeds;
  // When given: the portrait of each finalist next to their name (by bib, else a generic one)
  portraits?: Map<string, string>;
  // The generic portrait of a finalist without one (else in the default style)
  generic?: (bib: string) => string;
  // Buttons on the finalists of the duels of the current round: to disqualify one who has a run left without a run
  // (absent at their start), to qualify one without a run, and to cancel such a qualification
  absentable?: boolean;
}>();
defineEmits<{ select: [bib: string, duel: string]; absent: [bib: string, duel: string]; qualify: [bib: string, duel: string]; unqualify: [bib: string, duel: string] }>();

const { t } = useI18n();

interface ShownRound {
  round: FinalsRound;
  index: number;
}
// The rounds of each column
const columns = computed<ShownRound[][]>(() => {
  const shown = props.finals.rounds.map((round, index) => ({ round, index }));
  if (props.currentOnly && !props.finals.roundRobin) return [shown.filter(({ index }) => index === props.finals.current)];
  const small = shown.filter(({ round }) => round.kind === 'smallFinal');
  return shown
    .filter(({ round }) => round.kind !== 'smallFinal')
    .map((item) => (item.round.kind === 'knockout' && item.round.of === 2 ? [item, ...small] : [item]));
});
// The duels of the first round: the height the bracket takes for the spectators depends on it
const firstDuels = computed(() => (props.finals.roundRobin ? 1 : (props.finals.rounds[0]?.duels.length ?? 1)));
const showPlaces = computed(
  () => !props.currentOnly && !props.withoutPlaces && (props.finals.roundRobin || props.finals.ranking.some(({ rank }) => rank !== null)),
);
function isHighlighted(duel: Duel, side: DuelSide): boolean {
  const opponent = !duel.decided && side.bib !== null ? props.highlighted?.get(side.bib) : undefined;
  return opponent !== undefined && duel.sides.some((other) => other.bib === opponent.bib);
}
// The duels of a round robin are run in any order: those not decided yet are all current
const isCurrent = ({ round, index }: ShownRound) => (props.finals.roundRobin ? round.duels.some((duel) => !duel.decided) : index === props.finals.current);
const ranked = computed(() => props.finals.ranking.filter(({ rank }) => props.finals.roundRobin || rank !== null));

const showValue = (value: number) => formatValue(value, props.measure, props.precision);
const unranked = computed(() => unrankedBibs(props.finals));
const NO_VALUE = '–';
const resultText = (side: DuelSide) => side.results.map(({ value }) => (value !== null ? showValue(value) : props.spectators ? NO_VALUE : t('common.status.dq'))).join(' / ');
/** Whether the duels of a round show the places of their finalists in the qualification. */
const showsSeeds = (index: number) => (props.seeds ?? 'first') === 'all' || ((props.seeds ?? 'first') === 'first' && (index === 0 || props.finals.roundRobin));
// A dash facing an exempt finalist, as for nobody on the live page
const nobody = (side: DuelSide) =>
  side.kind === 'empty' || (side.kind === 'none' && props.spectators) ? NO_VALUE : t(side.kind === 'none' ? 'finals.nobody' : 'finals.pending');
</script>

<template>
  <div class="finals-bracket" :class="{ spectators }" :style="spectators ? { '--first-duels': firstDuels, '--columns': columns.length } : undefined">
    <div class="rounds" :class="{ 'current-only': currentOnly }" data-testid="bracket">
      <div v-for="(column, position) in columns" :key="position" class="column">
        <section v-for="{ round, index } in column" :key="index" class="round" :class="{ current: isCurrent({ round, index }), small: round.kind === 'smallFinal' }">
          <h4 v-if="!currentOnly">{{ roundLabel(round, index, t) }}</h4>
          <div class="duels">
            <div v-for="duel in round.duels" :key="duel.id" class="duel" :class="{ decided: duel.decided }" :data-testid="`duel-${duel.id}`">
              <div
                v-for="(side, n) in duel.sides"
                :key="n"
                class="side"
                :title="isHighlighted(duel, side) ? $t('finals.opponentOf', { bib: highlighted!.get(side.bib!)!.bib, name: highlighted!.get(side.bib!)!.name }) : undefined"
                :class="{ highlighted: isHighlighted(duel, side), winner: duel.decided && side.bib !== null && duel.winner === side.bib, loser: duel.decided && side.bib !== null && duel.winner !== side.bib }"
              >
                <template v-if="side.bib !== null">
                  <!-- Their place in the qualification -->
                  <span v-if="showsSeeds(index)" class="seed" aria-hidden="true">{{ side.seed }}</span>
                  <img v-if="portraits" class="avatar" :class="{ generic: !portraits.has(side.bib) }" :src="portraits.get(side.bib) ?? (generic ?? genericPortrait)(side.bib)" alt="" />
                  <component :is="selectable ? 'button' : 'span'" :type="selectable ? 'button' : undefined" class="who" @click="selectable && $emit('select', side.bib, duel.id)">
                    <span class="bib">{{ side.bib }}</span> {{ side.name }} <UnrankedMark v-if="unranked.has(side.bib)" />
                  </component>
                  <button
                    v-if="absentable && side.canRun && !duel.decided"
                    type="button"
                    class="absent"
                    :title="$t('run.absentOf', { bib: side.bib, name: side.name })"
                    :aria-label="$t('run.absentOf', { bib: side.bib, name: side.name })"
                    data-testid="bracket-absent"
                    @click="$emit('absent', side.bib, duel.id)"
                  >
                    <span aria-hidden="true">🚫</span>
                  </button>
                  <button
                    v-if="absentable && !duel.decided && duel.sides.some((other) => other.canRun)"
                    type="button"
                    class="qualify"
                    :title="$t('run.qualifyOf', { bib: side.bib, name: side.name })"
                    :aria-label="$t('run.qualifyOf', { bib: side.bib, name: side.name })"
                    data-testid="bracket-qualify"
                    @click="$emit('qualify', side.bib, duel.id)"
                  >
                    <span aria-hidden="true">✅</span>
                  </button>
                  <span v-if="side.qualified && !spectators" class="result qualified" :title="$t('finals.qualified')" data-testid="qualified">
                    <span role="img" :aria-label="$t('finals.qualified')">✅</span>
                    <button
                      v-if="absentable"
                      type="button"
                      class="unqualify"
                      :title="$t('finals.cancelQualified', { bib: side.bib, name: side.name })"
                      :aria-label="$t('finals.cancelQualified', { bib: side.bib, name: side.name })"
                      data-testid="bracket-unqualify"
                      @click="$emit('unqualify', side.bib, duel.id)"
                    >×</button>
                  </span>
                  <span v-else-if="!duel.decided && clocks?.has(clockKey(duel.id, side.bib))" class="result mono clock">{{ clocks.get(clockKey(duel.id, side.bib)) }}</span>
                  <span v-else-if="side.results.length > 0" class="result mono">{{ resultText(side) }}</span>
                  <span v-else-if="side.forfeit && duel.winner !== side.bib" class="result muted">{{ $t('finals.forfeit') }}</span>
                </template>
                <span v-else class="muted">{{ nobody(side) }}</span>
              </div>
              <p v-if="duel.tieBreak" class="tie">{{ $t('finals.tieBreak') }}</p>
            </div>
          </div>
        </section>
      </div>
    </div>
    <section v-if="showPlaces" class="places" data-testid="finals-places">
      <h4>{{ $t('finals.ranking') }}</h4>
      <table>
        <thead v-if="finals.roundRobin">
          <tr>
            <th>#</th>
            <th>{{ $t('live.name') }}</th>
            <th class="number">{{ $t('finals.wins') }}</th>
            <th class="number">{{ $t('finals.valid') }}</th>
            <th class="number">{{ $t('finals.average') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="entry in ranked" :key="entry.bib">
            <td class="rank">{{ entry.rank ?? '–' }}</td>
            <td class="name"><span class="bib">{{ entry.bib }}</span> {{ entry.name }} <UnrankedMark v-if="entry.unranked" /></td>
            <template v-if="finals.roundRobin">
              <td class="number">{{ entry.wins }}</td>
              <td class="number">{{ entry.valid }}</td>
              <td class="number mono">{{ entry.average == null ? '—' : showValue(Math.round(entry.average)) }}</td>
            </template>
          </tr>
        </tbody>
      </table>
    </section>
  </div>
</template>

<style scoped>
/*
 * For the spectators (the live page): larger with the screen, on the space given. --first-duels, the number of duels of
 * the first round, lets the page give it no more than some room around each, so that those of the next rounds stay
 * close to them
 */
.spectators {
  display: flex;
  flex-direction: column;
  /*
   * As large as the names fit in their column (about 15 characters per width of a column), and the duels of the first
   * round in the height the page leaves it (--bracket-room; a little less than 6em each)
   */
  font-size: clamp(0.95rem, min((100vw - 80px) / var(--columns) / 15, var(--bracket-room, 90vh - 230px) / (var(--first-duels) * 5.8 + 3)), 2.4rem);
}
.spectators .rounds {
  flex: 1;
  gap: clamp(20px, 2.5vw, 56px);
}
/* Narrow: the columns get narrower, their names on several lines, rather than scrolling sideways */
.spectators .rounds {
  overflow-x: visible;
}
.spectators .column {
  min-width: 0;
}
/* Very narrow (a phone): the rounds one under the other */
.spectators {
  container-type: inline-size;
}
@container (max-width: 640px) {
  .spectators .rounds {
    flex-direction: column;
  }
  .spectators .round,
  .spectators .duels {
    flex: none;
  }
}
.spectators .duels {
  gap: 0.6em;
}
.spectators .side {
  padding: 0.25em 0.7em;
}
.spectators .avatar {
  width: 1.9em;
  height: 1.9em;
}
.spectators h4 {
  font-size: 0.7em;
}
.rounds {
  display: flex;
  gap: 20px;
  overflow-x: auto;
  padding: 4px 0 12px;
}
.column {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  min-width: 210px;
}
.round {
  display: flex;
  flex: 1;
  flex-direction: column;
}
.round.small {
  flex: 0 0 auto;
  margin-top: 16px;
}
h4 {
  margin: 0 0 8px;
  color: var(--text-muted);
}
.round.current h4 {
  color: var(--accent);
}
/* Each duel between the two whose winners meet in it */
.duels {
  display: flex;
  flex: 1;
  flex-direction: column;
  justify-content: space-around;
  gap: 10px;
}
.current-only .duels {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
}
.duel {
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  overflow: hidden;
}
.round.current .duel:not(.decided) {
  border-color: var(--accent);
}
.side {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-height: 1.5em;
  padding: 5px 10px;
}
.side + .side {
  border-top: 1px solid var(--border);
}
/* The opponent of the finalist chosen, in the main colour; the winner in that of the highlights of the theme */
.side.highlighted {
  background: var(--accent-bg);
  box-shadow: inset 4px 0 0 var(--accent);
}
.side.highlighted .who {
  font-weight: 700;
}
.side.winner {
  background: var(--highlight-bg);
  box-shadow: inset 4px 0 0 var(--highlight);
}
.side.winner .who {
  font-weight: 700;
}
.side.loser .who,
.side.loser .result {
  color: var(--text-muted);
}
.side:has(.avatar) {
  align-items: center;
}
/* Disqualifies a finalist absent at their start, or qualifies one without a run: an icon, the text in its title */
.absent,
.qualify {
  display: grid;
  flex: none;
  place-items: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 50%;
  background: transparent;
  font-size: 0.8em;
  line-height: 1;
  cursor: pointer;
}
.absent:hover {
  border-color: var(--error);
  background: var(--error-bg);
}
.qualify:hover {
  border-color: var(--ok);
  background: var(--accent-bg);
}
.qualified {
  display: inline-flex;
  align-items: center;
  color: var(--ok);
  font-weight: 600;
}
.unqualify {
  display: inline-grid;
  place-items: center;
  width: 18px;
  height: 18px;
  margin-left: 4px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
}
.unqualify:hover {
  color: var(--error);
  border-color: var(--error);
}
/* The portrait, its face in the round */
.avatar {
  flex: none;
  width: 30px;
  height: 30px;
  border: 1px solid var(--border);
  border-radius: 50%;
  object-fit: cover;
  object-position: 50% 30%;
}
.seed {
  min-width: 1.4em;
  font-size: 0.75em;
  color: var(--text-muted);
  text-align: right;
}
.who {
  flex: 1;
  min-width: 0;
  color: var(--text-h);
  overflow-wrap: anywhere;
}
button.who {
  margin: 0;
  padding: 0;
  border: none;
  background: none;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
button.who:hover {
  text-decoration: underline;
}
.bib {
  color: var(--accent);
  font-weight: 600;
}
.result {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.result.clock {
  color: var(--ok);
  font-weight: 700;
}
.tie {
  margin: 0;
  padding: 3px 10px;
  font-size: 0.8em;
  color: var(--warn);
  background: var(--warn-bg);
}
.places {
  margin-top: 12px;
}
.places table {
  max-width: 640px;
}
.places .rank {
  width: 2.5em;
  font-weight: 700;
}
.number {
  text-align: right;
}
/* A phone: the rounds one under the other, on every page */
@media (max-width: 720px) {
  .rounds {
    flex-direction: column;
    overflow-x: visible;
  }
  .round,
  .duels {
    flex: none;
  }
}
</style>
