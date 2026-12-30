<script setup lang="ts">
import { computed } from 'vue';
import type { Finals } from '../../types';
import { ANIMATION_SECONDS } from '../../race/announcements';
import { podiumSteps } from '../../race/finals';

/**
 * The podium of finals that are over, for the spectators (the live page): the first in the middle, higher, the second on
 * the left and the third on the right, each with their portrait. The finalists without a place of their own are
 * under the name of the one whose place they share, smaller.
 * Animated (finals just over): the third comes first, then the second, then the first, with confetti. Without movement when
 * the system asks for less of it.
 */
const props = defineProps<{
  finals: Finals;
  // The portraits by bib, none shown when missing
  portraits?: Map<string, string>;
  // The generic portrait of a finalist without one
  generic: (bib: string) => string;
  animated?: boolean;
  // How long the animation lasts, confetti included: all of it is faster or slower
  seconds: number;
}>();

const steps = computed(() => podiumSteps(props.finals));
// The most names under the one of a step: the height is shared with them
const extraNames = computed(() => Math.max(0, ...steps.value.map(({ unranked }) => unranked.length)));

// Always the same, spread over the width, falling at different speeds once the first is there
const COLORS = ['#f5c542', 'var(--primary)', 'var(--secondary)', '#22c55e'];
// The times below are those of the usual animation
const pace = computed(() => props.seconds / ANIMATION_SECONDS.podium);
const confetti = computed(() => Array.from({ length: 70 }, (_, n) => ({
  left: `${(n * 37) % 100}%`,
  background: COLORS[n % COLORS.length],
  animationDelay: `${(2.6 + ((n * 13) % 20) / 10) * pace.value}s`,
  animationDuration: `${(3 + ((n * 7) % 10) / 4) * pace.value}s`,
  width: `${6 + (n % 4) * 2}px`,
  height: `${10 + (n % 3) * 4}px`,
  '--drift': `${((n * 29) % 120) - 60}px`,
  '--spin': `${360 + ((n * 53) % 720)}deg`,
})));
</script>

<template>
  <section v-if="steps.length > 0" class="podium" :style="{ '--extra-names': extraNames, '--pace': pace }" :class="{ animated }" :aria-label="$t('finals.podium')" data-testid="finals-podium">
    <ol>
      <li v-for="{ rank, holder, unranked } in steps" :key="holder?.bib ?? `place-${rank}`" :class="`place-${rank}`">
        <template v-if="holder">
          <img v-if="portraits" class="portrait" :src="portraits.get(holder.bib) ?? generic(holder.bib)" alt="" />
          <div class="who"><span class="bib">{{ holder.bib }}</span> {{ holder.name }}</div>
        </template>
        <div v-for="{ bib, name } in unranked" :key="bib" class="who shared" data-testid="podium-unranked"><span class="bib">{{ bib }}</span> {{ name }}</div>
        <div class="step">{{ rank }}</div>
      </li>
    </ol>
    <div v-if="animated" class="confetti" aria-hidden="true">
      <span v-for="(style, n) in confetti" :key="n" class="confetto" :style="style" />
    </div>
  </section>
</template>

<style scoped>
.podium {
  /* The height the page gives it (--podium-room): all its sizes follow it, smaller on a narrow screen (a phone) */
  font-size: min(calc(var(--podium-room) / (13 + 1.5 * var(--extra-names))), 3.2vw);
}
ol {
  display: flex;
  align-items: flex-end;
  justify-content: center;
  gap: 0.4em;
  min-height: calc(13em + 1.5em * var(--extra-names));
  margin: 0;
  padding: 0;
  list-style: none;
}
li {
  display: flex;
  flex: 0 1 14em;
  flex-direction: column;
  align-items: center;
  min-width: 0;
}
/* Read from the first to the third, shown with the first in the middle */
.place-1 {
  order: 2;
  --medal: rgb(214, 158, 18);
  --step: 4.6em;
  --delay: 2s;
}
.place-2 {
  order: 1;
  --medal: rgb(140, 146, 158);
  --step: 3.2em;
  --delay: 1s;
}
.place-3 {
  order: 3;
  --medal: rgb(176, 108, 58);
  --step: 2.2em;
  --delay: 0s;
}
.portrait {
  width: 5em;
  height: 5em;
  box-sizing: border-box;
  border: 0.2em solid var(--medal);
  border-radius: 50%;
  object-fit: cover;
  object-position: 50% 30%;
}
.who {
  max-width: 100%;
  margin: 0.3em 0;
  color: var(--text-h);
  font-size: max(1.2em, 0.9rem);
  font-weight: 700;
  line-height: 1.3;
  text-align: center;
  /* A long name on several lines */
  overflow-wrap: anywhere;
}
.who.shared {
  margin: 0 0 0.3em;
  color: var(--text-muted);
  font-size: max(0.9em, 0.8rem);
  font-weight: 400;
}
.bib {
  color: var(--accent);
}
.step {
  display: grid;
  place-items: center;
  width: 100%;
  height: var(--step);
  border-radius: 0.3em 0.3em 0 0;
  background: var(--medal);
  color: #fff;
  font-weight: 700;
}
.animated .step {
  transform-origin: bottom;
  animation: step-up calc(0.6s * var(--pace)) calc(var(--delay) * var(--pace)) ease-out both;
}
.animated .portrait,
.animated .who {
  animation: drop-in calc(0.6s * var(--pace)) calc((var(--delay) + 0.4s) * var(--pace)) cubic-bezier(0.34, 1.56, 0.64, 1) both;
}
/* Over the whole page, which stays usable */
.confetti {
  position: fixed;
  inset: 0;
  z-index: 900;
  overflow: hidden;
  pointer-events: none;
}
.confetto {
  position: absolute;
  top: -30px;
  border-radius: 2px;
  animation: fall 4s linear both;
}
@keyframes step-up {
  from {
    transform: scaleY(0);
  }
}
@keyframes drop-in {
  from {
    opacity: 0;
    transform: translateY(-2em) scale(0.6);
  }
}
@keyframes fall {
  to {
    transform: translate(var(--drift), 112vh) rotate(var(--spin));
  }
}
@media (prefers-reduced-motion: reduce) {
  .animated * {
    animation: none !important;
  }
  .confetti {
    display: none;
  }
}
</style>
