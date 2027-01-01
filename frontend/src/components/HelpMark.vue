<script setup lang="ts">
import { nextTick, onUnmounted, ref, useId } from 'vue';

/**
 * A "?" beside what it explains (a field, a title): its text shows while the mark is pointed at, or has the focus (the
 * keyboard, a touch). The text is given, one or several paragraphs, or in the slot.
 * The text is out of the label or the title that holds the mark, which keeps its own name.
 */
defineProps<{ text?: string | string[] }>();

const MARGIN = 8;
const id = useId();
const mark = ref<HTMLElement | null>(null);
const bubble = ref<HTMLElement | null>(null);
const open = ref(false);
const place = ref({ left: '0px', top: '0px' });

async function show(): Promise<void> {
  if (open.value) return;
  open.value = true;
  // Gone with the page under it, or with Esc
  window.addEventListener('scroll', hide, true);
  window.addEventListener('keydown', onKey);
  await nextTick();
  if (!mark.value || !bubble.value) return;
  // Under the mark, or above it when there is no room; always within the window
  const at = mark.value.getBoundingClientRect();
  const { width, height } = bubble.value.getBoundingClientRect();
  const left = Math.max(MARGIN, Math.min(at.left, document.documentElement.clientWidth - width - MARGIN));
  const below = at.bottom + 6;
  const top = below + height + MARGIN <= window.innerHeight ? below : Math.max(MARGIN, at.top - height - 6);
  place.value = { left: `${left}px`, top: `${top}px` };
}

function hide(): void {
  open.value = false;
  window.removeEventListener('scroll', hide, true);
  window.removeEventListener('keydown', onKey);
}

function onKey(event: KeyboardEvent): void {
  if (event.key === 'Escape') hide();
}
onUnmounted(hide);
</script>

<template>
  <!-- A click on it does not tick the box nor unfold the group whose label holds it -->
  <span
    ref="mark"
    class="help-mark"
    role="img"
    tabindex="0"
    :aria-label="$t('common.help')"
    :aria-describedby="open ? id : undefined"
    data-testid="help-mark"
    @mouseenter="show"
    @mouseleave="hide"
    @focus="show"
    @blur="hide"
    @click.prevent="show"
  ></span>
  <Teleport v-if="open" to="body">
    <div :id="id" ref="bubble" class="help-bubble" role="tooltip" :style="place">
      <slot>
        <p v-for="paragraph in [text ?? []].flat()" :key="paragraph">{{ paragraph }}</p>
      </slot>
    </div>
  </Teleport>
</template>

<style scoped>
.help-mark {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border: 1px solid var(--border);
  border-radius: 50%;
  background: var(--bg);
  color: var(--text-muted);
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
  vertical-align: middle;
  cursor: help;
}
/* After a title or a box: no space is left between two elements */
.help-mark:not(:first-child) {
  margin-left: 4px;
}
.help-mark::before {
  content: '?';
}
.help-mark:hover,
.help-mark:focus-visible {
  border-color: var(--accent);
  color: var(--accent);
}
.help-bubble {
  position: fixed;
  z-index: 100;
  width: max-content;
  max-width: min(380px, calc(100vw - 16px));
  padding: 8px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg);
  color: var(--text);
  font-size: 0.85rem;
  line-height: 1.4;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.15);
  pointer-events: none;
}
.help-bubble p {
  margin: 0;
}
.help-bubble p + p {
  margin-top: 8px;
}
</style>
