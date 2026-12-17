<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { Duel, DuelSide, EventSettings, Finals, FinalsRound, Measure } from '../../types';
import { formatValue } from '../../format';
import { clockKey, roundLabel } from '../../race/finals';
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
  // A click on a finalist selects them
  selectable?: boolean;
  // The finalists to highlight, by bib, in their duel with an opponent on another line
  highlighted?: Map<string, DuelSide>;
  // The clock of the finalists running, by clockKey of their duel
  clocks?: Map<string, string>;
  // When given: the portrait of each finalist next to their name (by bib, else a generic one)
  portraits?: Map<string, string>;
}>();
defineEmits<{ select: [bib: string, duel: string] }>();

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
const resultText = (side: DuelSide) => side.results.map(({ value }) => (value === null ? t('common.status.dq') : showValue(value))).join(' / ');
const nobody = (side: DuelSide) => t(side.kind === 'empty' ? 'finals.exempt' : 'finals.pending');
</script>

<template>
  <div class="finals-bracket">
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
                  <span class="seed" aria-hidden="true">{{ side.seed }}</span>
                  <img v-if="portraits" class="avatar" :class="{ generic: !portraits.has(side.bib) }" :src="portraits.get(side.bib) ?? genericPortrait(side.bib)" alt="" />
                  <component :is="selectable ? 'button' : 'span'" :type="selectable ? 'button' : undefined" class="who" @click="selectable && $emit('select', side.bib, duel.id)">
                    <span class="bib">{{ side.bib }}</span> {{ side.name }}
                  </component>
                  <span v-if="!duel.decided && clocks?.has(clockKey(duel.id, side.bib))" class="result mono clock">{{ clocks.get(clockKey(duel.id, side.bib)) }}</span>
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
            <td class="name"><span class="bib">{{ entry.bib }}</span> {{ entry.name }}</td>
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
.side.highlighted {
  background: var(--warn-bg);
  box-shadow: inset 4px 0 0 var(--warn);
}
.side.highlighted .who {
  font-weight: 700;
}
.side.winner {
  background: var(--ok-bg);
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
</style>
