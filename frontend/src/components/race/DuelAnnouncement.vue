<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import type { DuelSide } from '../../types';
import UnrankedMark from './UnrankedMark.vue';
import { VERSUS_MS, WINNER_MS, type Announcement } from '../../race/announcements';

/**
 * An announcement of the live page of finals, on the whole screen, for the spectators: the two finalists of a duel about
 * to be run face to face (their portraits slide in from each side, then "VS"), or the winner of a duel, with confetti.
 * A finalist without portrait has a generic one; none at all without portraits (livePortraits off). It goes away by itself, or at once with a click or Escape. Without movement when the system asks for less of it.
 */
const props = defineProps<{
  announcement: Announcement;
  // The name of the duel, e.g. "Semifinal 1"
  label: string;
  // The portrait of each finalist that has one, by bib; undefined: no portrait shown, not even a generic one
  portraits?: Map<string, string>;
  // The generic portrait of a finalist without one
  generic: (bib: string) => string;
  // The finalists without a place of their own in the ranking, marked
  unranked: ReadonlySet<string>;
  // The result of a finalist in the duel, e.g. "10.58", or "" for none
  result: (side: DuelSide) => string;
}>();
const emit = defineEmits<{ done: [] }>();

// The portrait of a finalist, or a generic one
const photo = (bib: string) => props.portraits?.get(bib) ?? props.generic(bib);
const isGeneric = (bib: string) => !props.portraits?.has(bib);

const DURATIONS = { versus: VERSUS_MS, winner: WINNER_MS };
// How long it takes to fade out, before it is done
const LEAVE_MS = 600;

const leaving = ref(false);
let leaveTimer: ReturnType<typeof setTimeout> | undefined;
let doneTimer: ReturnType<typeof setTimeout> | undefined;

function leave(): void {
  if (leaving.value) return;
  leaving.value = true;
  clearTimeout(leaveTimer);
  doneTimer = setTimeout(() => emit('done'), LEAVE_MS);
}
const onKey = (event: KeyboardEvent) => event.key === 'Escape' && leave();

onMounted(() => {
  leaveTimer = setTimeout(leave, DURATIONS[props.announcement.kind] - LEAVE_MS);
  window.addEventListener('keydown', onKey);
});
onUnmounted(() => {
  clearTimeout(leaveTimer);
  clearTimeout(doneTimer);
  window.removeEventListener('keydown', onKey);
});

// Confetti for a winner: always the same, spread over the width, falling at different speeds, in gold, white and the
// colours of the theme
const CONFETTI_COLORS = ['#f5c542', '#ffffff', 'color-mix(in srgb, var(--primary) 50%, #fff)', 'var(--primary)', 'var(--secondary)', '#22c55e'];
const confetti = computed(() =>
  props.announcement.kind !== 'winner'
    ? []
    : Array.from({ length: 70 }, (_, n) => ({
        left: `${(n * 37) % 100}%`,
        background: CONFETTI_COLORS[n % CONFETTI_COLORS.length],
        animationDelay: `${0.6 + ((n * 13) % 20) / 10}s`,
        animationDuration: `${3 + ((n * 7) % 10) / 4}s`,
        width: `${6 + (n % 4) * 2}px`,
        height: `${10 + (n % 3) * 4}px`,
        '--drift': `${((n * 29) % 120) - 60}px`,
        '--spin': `${360 + ((n * 53) % 720)}deg`,
      })),
);
</script>

<template>
  <div
    class="announcement"
    :class="[announcement.kind, { leaving, 'no-photo': !portraits }]"
    role="dialog"
    aria-modal="true"
    :aria-label="label"
    aria-live="assertive"
    data-testid="announcement"
    @click="leave"
  >
    <template v-if="announcement.kind === 'versus'">
      <div class="half left" aria-hidden="true" />
      <div class="half right" aria-hidden="true" />
      <p class="round">{{ label }}</p>
      <div class="fighters">
        <div v-for="(side, index) in announcement.sides" :key="side.bib!" class="fighter" :class="index === 0 ? 'left' : 'right'">
          <div v-if="portraits" class="photo">
            <img :src="photo(side.bib!)" alt="" :class="{ generic: isGeneric(side.bib!) }" />
          </div>
          <div class="bib">{{ side.bib }}</div>
          <div class="name">{{ side.name }} <UnrankedMark v-if="unranked.has(side.bib!)" /></div>
        </div>
        <div class="vs" aria-hidden="true"><span>VS</span></div>
      </div>
    </template>

    <template v-else>
      <div class="rays" aria-hidden="true" />
      <span v-for="(style, n) in confetti" :key="n" class="confetto" :style="style" aria-hidden="true" />
      <p class="round">{{ label }}</p>
      <p class="title">{{ $t('finals.announce.winner') }}</p>
      <div v-if="portraits" class="photo">
        <img :src="photo(announcement.winner.bib!)" alt="" :class="{ generic: isGeneric(announcement.winner.bib!) }" />
      </div>
      <div class="name"><span class="bib">{{ announcement.winner.bib }}</span> {{ announcement.winner.name }} <UnrankedMark v-if="unranked.has(announcement.winner.bib!)" /></div>
      <p class="score">
        <strong v-if="result(announcement.winner)" class="mono">{{ result(announcement.winner) }}</strong>
        <span class="against">
          {{ announcement.loser.bib }} {{ announcement.loser.name }} <UnrankedMark v-if="unranked.has(announcement.loser.bib!)" /><template v-if="result(announcement.loser)"> · <span class="mono">{{ result(announcement.loser) }}</span></template>
        </span>
      </p>
    </template>
    <button type="button" class="close" :aria-label="$t('finals.announce.dismiss')" @click.stop="leave">×</button>
  </div>
</template>

<style scoped>
.announcement {
  /* The colours of the theme: the first finalist on the left, the second on the right */
  --violet: var(--primary);
  --orange: var(--secondary);
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  color: #fff;
  background: radial-gradient(circle at 50% 45%, color-mix(in srgb, var(--violet) 35%, #0b0613) 0%, #0b0613 75%);
  cursor: pointer;
  animation: fade-in 0.35s ease-out both;
  user-select: none;
}
.announcement.leaving {
  animation: fade-out 0.6s ease-in both;
}
.close {
  position: absolute;
  top: 16px;
  right: 20px;
  border: none;
  background: none;
  color: rgba(255, 255, 255, 0.5);
  font-size: 36px;
  line-height: 1;
  cursor: pointer;
}
.close:hover {
  color: #fff;
}
.round {
  position: relative;
  z-index: 2;
  margin: 0 0 3vh;
  padding: 0.35em 1.2em;
  border: 2px solid rgba(255, 255, 255, 0.35);
  border-radius: 999px;
  font-size: clamp(1rem, 2.6vw, 2.2rem);
  font-weight: 700;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  animation: drop-in 0.6s 0.15s cubic-bezier(0.2, 0.9, 0.3, 1.2) both;
}
.photo {
  display: grid;
  place-items: center;
  overflow: hidden;
  aspect-ratio: 3 / 4;
  border: 4px solid rgba(255, 255, 255, 0.9);
  border-radius: 24px;
  background: linear-gradient(160deg, rgba(255, 255, 255, 0.18), rgba(255, 255, 255, 0.04));
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
}
.photo img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.name {
  font-size: clamp(1.8rem, 4.6vw, 4.6rem);
  font-weight: 800;
  line-height: 1.05;
  text-align: center;
  text-transform: uppercase;
  text-shadow: 0 4px 24px rgba(0, 0, 0, 0.5);
}
.bib {
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}

/* The duel: a coloured half for each finalist, sliding in from their side */
.half {
  position: absolute;
  inset: 0;
}
.half.left {
  background: linear-gradient(120deg, color-mix(in srgb, var(--violet) 65%, #000) 0%, var(--violet) 70%);
  clip-path: polygon(0 0, 56% 0, 44% 100%, 0 100%);
  animation: from-left 0.7s cubic-bezier(0.2, 0.8, 0.2, 1) both;
}
.half.right {
  background: linear-gradient(240deg, color-mix(in srgb, var(--orange) 60%, #000) 0%, var(--orange) 70%);
  clip-path: polygon(56% 0, 100% 0, 100% 100%, 44% 100%);
  animation: from-right 0.7s cubic-bezier(0.2, 0.8, 0.2, 1) both;
}
.fighters {
  position: relative;
  z-index: 1;
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  width: min(92vw, 1500px);
}
.fighter {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1.2vh;
  min-width: 0;
}
.fighter.left {
  color: var(--on-primary);
  grid-column: 1;
  grid-row: 1;
  animation: from-left 0.8s 0.25s cubic-bezier(0.2, 0.8, 0.2, 1) both;
}
.fighter.right {
  color: var(--on-secondary);
  grid-column: 3;
  grid-row: 1;
  animation: from-right 0.8s 0.25s cubic-bezier(0.2, 0.8, 0.2, 1) both;
}
.fighter .photo {
  height: 52vh;
}
.fighter .bib {
  margin-top: 1vh;
  font-size: clamp(1.4rem, 3vw, 2.8rem);
  opacity: 0.85;
}
.fighter .name {
  max-width: 100%;
  overflow-wrap: anywhere;
}
.vs {
  grid-column: 2;
  grid-row: 1;
  display: grid;
  place-items: center;
  width: 17vmin;
  height: 17vmin;
  margin: 0 2vw 12vh;
  border-radius: 50%;
  background: #fff;
  color: #14091f;
  box-shadow:
    0 0 0 10px rgba(255, 255, 255, 0.15),
    0 20px 60px rgba(0, 0, 0, 0.6);
  animation: slam 0.55s 0.9s cubic-bezier(0.3, 1.6, 0.5, 1) both;
}
/* Without portraits: the bibs and names larger, the VS between them */
.no-photo .fighter .bib {
  font-size: clamp(2rem, 5vw, 4.6rem);
}
.no-photo .fighter .name {
  font-size: clamp(2.2rem, 6vw, 6rem);
}
.no-photo .vs {
  margin-bottom: 0;
}
.no-photo.winner .name {
  margin-top: 3vh;
  font-size: clamp(2.4rem, 7vw, 7rem);
}
.vs span {
  font-size: 7.5vmin;
  font-style: italic;
  font-weight: 900;
  letter-spacing: -0.04em;
}
.vs::after {
  content: '';
  position: absolute;
  width: 17vmin;
  height: 17vmin;
  border-radius: 50%;
  border: 3px solid #fff;
  animation: ring 1s 1.3s ease-out both;
}

/* The winner: light rays turning behind them, and confetti */
.winner {
  background: radial-gradient(
    circle at 50% 40%,
    color-mix(in srgb, var(--violet) 90%, #000) 0%,
    color-mix(in srgb, var(--violet) 35%, #0b0613) 45%,
    #0b0613 85%
  );
}
.rays {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 220vmax;
  height: 220vmax;
  margin: -110vmax 0 0 -110vmax;
  background: repeating-conic-gradient(rgba(255, 255, 255, 0.07) 0deg 8deg, transparent 8deg 20deg);
  animation: turn 30s linear infinite, fade-in 1.2s both;
}
.title {
  position: relative;
  margin: 0;
  color: #f5c542;
  font-size: clamp(2rem, 6vw, 6rem);
  font-weight: 900;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  text-shadow: 0 6px 30px rgba(245, 197, 66, 0.45);
  animation: grow-in 0.7s 0.3s cubic-bezier(0.2, 1.4, 0.4, 1) both;
}
.winner .round {
  margin-bottom: 1.5vh;
}
.winner .photo {
  position: relative;
  height: 38vh;
  margin: 2vh 0;
  border-color: #f5c542;
  box-shadow:
    0 0 0 8px rgba(245, 197, 66, 0.25),
    0 0 80px rgba(245, 197, 66, 0.45),
    0 24px 60px rgba(0, 0, 0, 0.55);
  animation: grow-in 0.8s 0.5s cubic-bezier(0.2, 1.2, 0.4, 1) both;
}
.winner .name {
  position: relative;
  animation: rise 0.6s 0.9s ease-out both;
}
.winner .name .bib {
  color: #f5c542;
}
.score {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.6vh;
  margin: 1.5vh 0 0;
  animation: rise 0.6s 1.2s ease-out both;
}
.score strong {
  font-size: clamp(1.6rem, 4vw, 3.6rem);
}
.against {
  font-size: clamp(1rem, 2vw, 1.8rem);
  opacity: 0.7;
}
.confetto {
  position: absolute;
  top: -5vh;
  z-index: 1;
  border-radius: 2px;
  animation-name: fall;
  animation-timing-function: linear;
  animation-iteration-count: infinite;
  animation-fill-mode: both;
}

@keyframes fade-in {
  from {
    opacity: 0;
  }
}
@keyframes fade-out {
  to {
    opacity: 0;
  }
}
@keyframes from-left {
  from {
    transform: translateX(-100%);
  }
}
@keyframes from-right {
  from {
    transform: translateX(100%);
  }
}
@keyframes drop-in {
  from {
    opacity: 0;
    transform: translateY(-60px);
  }
}
@keyframes slam {
  from {
    opacity: 0;
    transform: scale(4) rotate(-20deg);
  }
}
@keyframes ring {
  from {
    opacity: 0.9;
    transform: scale(1);
  }
  to {
    opacity: 0;
    transform: scale(2.6);
  }
}
@keyframes grow-in {
  from {
    opacity: 0;
    transform: scale(0.4);
  }
}
@keyframes rise {
  from {
    opacity: 0;
    transform: translateY(30px);
  }
}
@keyframes turn {
  to {
    transform: rotate(360deg);
  }
}
@keyframes fall {
  from {
    transform: translate(0, 0) rotate(0);
  }
  to {
    transform: translate(var(--drift), 112vh) rotate(var(--spin));
  }
}

@media (prefers-reduced-motion: reduce) {
  .announcement *,
  .announcement *::after {
    animation: none !important;
  }
  .confetto,
  .vs::after {
    display: none;
  }
}
</style>
