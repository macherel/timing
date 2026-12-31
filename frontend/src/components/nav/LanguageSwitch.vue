<script setup lang="ts">
import { computed, ref } from 'vue';
import { usePopover } from '../../composables/usePopover';
import LanguageFlag from './LanguageFlag.vue';
import { LOCALES, locale, setLocale, type Locale } from '../../i18n';

/**
 * The language in the navigation bar: a button with the flag of the current one, which opens the list of the languages
 * (flag and name). Choosing one changes the language of the pages.
 */
const root = ref<HTMLElement | null>(null);
const button = ref<HTMLButtonElement | null>(null);
const { open, toggle, close } = usePopover(root, button);
const current = computed(() => LOCALES.find((option) => option.code === locale.value) ?? LOCALES[0]);

function choose(code: Locale): void {
  setLocale(code);
  close();
  button.value?.focus();
}
</script>

<template>
  <div ref="root" class="language-switch">
    <button
      ref="button"
      type="button"
      class="current"
      aria-haspopup="menu"
      :aria-expanded="open"
      :title="$t('nav.languageCurrent', { language: current.name })"
      :aria-label="$t('nav.languageCurrent', { language: current.name })"
      @click="toggle"
    >
      <LanguageFlag :code="current.code" />
    </button>
    <div v-if="open" class="list" role="menu" :aria-label="$t('nav.language')">
      <button
        v-for="option in LOCALES"
        :key="option.code"
        type="button"
        role="menuitemradio"
        class="option"
        :class="{ chosen: locale === option.code }"
        :aria-checked="locale === option.code"
        :lang="option.code"
        @click="choose(option.code)"
      >
        <LanguageFlag :code="option.code" />
        {{ option.name }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.language-switch {
  position: relative;
  display: inline-flex;
}
/* The flag of the current language, discreet as the other buttons of the bar */
.current {
  display: inline-flex;
  align-items: center;
  margin: 0;
  padding: 4px 5px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  cursor: pointer;
}
.current :deep(.flag) {
  height: 14px;
  width: auto;
}
.current:hover,
.current:focus-visible,
.current[aria-expanded='true'] {
  background: var(--accent-bg);
  outline: none;
}
/* The languages, under the button, aligned on its right */
.list {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 20;
  display: flex;
  flex-direction: column;
  min-width: 150px;
  padding: 4px;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 8px;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.15);
}
.option {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0;
  padding: 6px 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.option :deep(.flag) {
  height: 14px;
  width: auto;
}
.option:hover,
.option:focus-visible {
  background: var(--accent-bg);
  outline: none;
}
.option.chosen {
  font-weight: 600;
  color: var(--text-h);
}
/* A phone: large enough for a finger */
@media (max-width: 720px) {
  .current {
    align-items: center;
    justify-content: center;
    min-width: 40px;
    min-height: 40px;
  }
}
</style>
