<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue';
import { appUrl } from '../basePath';
import type { ScrollDirection, Sponsor } from '../types';

/**
 * Sponsor images in a row (the band at the bottom, or the title bar) or a column (on the left or the right of the
 * page): centred when they fit, else scrolling continuously at the speed given (in pixels per second; 0: they do not
 * scroll, those that do not fit are cut), forward (from right to left, or from bottom to top) or backward. The size of
 * the images is the --sponsor-size of the strip: their height in a row, their width in a column.
 */

const props = withDefaults(defineProps<{ sponsors: Sponsor[]; direction: 'row' | 'column'; speed?: number; scroll?: ScrollDirection }>(), {
  speed: 40,
  scroll: 'forward',
});

const viewport = ref<HTMLElement | null>(null);
const set = ref<HTMLElement | null>(null);
// Whether the images do not fit, so they scroll; and the length of one set of them
const overflowing = ref(false);
const scrolling = computed(() => overflowing.value && props.speed > 0);
const setLength = ref(0);
const duration = computed(() => `${Math.max(setLength.value / Math.max(props.speed, 1), 1)}s`);

/** Measures one set of images against the strip: they scroll only when they do not fit. */
function measure(): void {
  if (!viewport.value || !set.value) return;
  const row = props.direction === 'row';
  setLength.value = row ? set.value.scrollWidth : set.value.scrollHeight;
  overflowing.value = setLength.value > (row ? viewport.value.clientWidth : viewport.value.clientHeight);
}

// Measured again when the strip or the images change size (an image takes its size once loaded)
const observer = new ResizeObserver(measure);
watch([viewport, set], ([element, images], previous) => {
  for (const old of previous ?? []) if (old) observer.unobserve(old);
  if (element) observer.observe(element);
  if (images) observer.observe(images);
});
watch(
  () => props.sponsors,
  async () => {
    await nextTick();
    measure();
  },
);
onUnmounted(() => observer.disconnect());
</script>

<template>
  <aside ref="viewport" class="sponsor-strip" :class="[direction, { scrolling, overflowing }]" :aria-label="$t('sponsors.label')">
    <div class="track" :style="{ animationDuration: duration, animationDirection: scroll === 'backward' ? 'reverse' : 'normal' }">
      <div ref="set" class="set">
        <img v-for="sponsor in sponsors" :key="sponsor.url" :src="appUrl(sponsor.url)" :alt="sponsor.name" @load="measure" />
      </div>
      <!-- A second copy follows the first one, so the scrolling never shows a gap -->
      <div v-if="scrolling" class="set" aria-hidden="true">
        <img v-for="sponsor in sponsors" :key="sponsor.url" :src="appUrl(sponsor.url)" alt="" />
      </div>
    </div>
  </aside>
</template>

<style scoped>
.sponsor-strip {
  --sponsor-gap: 40px;
  display: flex;
  justify-content: center;
  align-items: center;
  overflow: hidden;
  min-width: 0;
  min-height: 0;
}
.sponsor-strip.column {
  flex-direction: column;
}
/* Scrolling, or cut when they do not scroll, the images start at the edge */
.sponsor-strip.overflowing {
  justify-content: flex-start;
}
.track,
.set {
  display: flex;
  flex: none;
  align-items: center;
}
.column .track,
.column .set {
  flex-direction: column;
}
.set {
  gap: var(--sponsor-gap);
}
/* Half a gap at both ends of a set: two sets in a row keep a whole gap between them */
.row .set {
  padding: 0 calc(var(--sponsor-gap) / 2);
}
.column .set {
  padding: calc(var(--sponsor-gap) / 2) 0;
}
/* One set of images scrolls by, then the second takes its place: the same picture, so the loop is seamless. The
   duration is set on the track, from the length of a set */
.row.scrolling .track {
  animation-name: sponsors-scroll-x;
}
.column.scrolling .track {
  animation-name: sponsors-scroll-y;
}
.scrolling .track {
  animation-timing-function: linear;
  animation-iteration-count: infinite;
}
@keyframes sponsors-scroll-x {
  to {
    transform: translateX(-50%);
  }
}
@keyframes sponsors-scroll-y {
  to {
    transform: translateY(-50%);
  }
}
.row img {
  display: block;
  height: var(--sponsor-size, 64px);
  max-width: calc(var(--sponsor-size, 64px) * 4);
  object-fit: contain;
}
.column img {
  display: block;
  width: var(--sponsor-size, 120px);
  max-height: var(--sponsor-size, 120px);
  object-fit: contain;
}
</style>
