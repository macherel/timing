<script setup lang="ts">
import { computed, toRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { useMirror } from '../../composables/useMirror';
import { useUnsavedParts } from '../../composables/useUnsavedParts';
import { competitions, competitionsLoaded, loadCompetitions } from '../../selection';
import HelpMark from '../HelpMark.vue';

/**
 * The public mirror this computer publishes on (see publishService.ts in the backend): its settings, kept in config.yaml
 * with the others of the page, then the state of the connection and the competitions published.
 */
const enabled = defineModel<boolean>('enabled', { required: true });
const url = defineModel<string>('url', { required: true });
const secret = defineModel<string>('secret', { required: true });
// active: whether the tab is shown
const props = defineProps<{ active: boolean }>();
const { t, locale } = useI18n();
const part = useUnsavedParts();

const { mirror } = useMirror(toRef(props, 'active'));
if (!competitionsLoaded.value) loadCompetitions();
const published = computed(() => competitions.value.filter((competition) => competition.published).map(({ name }) => name));

// The problems whose cause is worth reading, in English
const DETAILED = ['unreachable', 'refused', 'files'];
const state = computed(() => {
  const status = mirror.value;
  if (!status?.enabled) return null;
  if (status.problem) return { kind: 'error', text: `${t(`mirror.problems.${status.problem}`)}${status.detail && DETAILED.includes(status.problem) ? ` (${status.detail})` : ''}` };
  if (!status.connected) return { kind: 'hint', text: t('mirror.connecting') };
  return status.upToDate ? { kind: 'ok', text: t('mirror.upToDate') } : { kind: 'hint', text: t('mirror.sending') };
});
const publishedAt = computed(() =>
  mirror.value?.publishedAt ? new Date(mirror.value.publishedAt).toLocaleString(locale.value, { dateStyle: 'short', timeStyle: 'medium' }) : null,
);
</script>

<template>
  <section data-testid="mirror-panel">
    <h2>{{ $t('mirror.title') }} <HelpMark :text="$t('mirror.what')" /></h2>
    <label class="switch" v-bind="part('useMirror')">
      <input v-model="enabled" type="checkbox" data-testid="mirror-enabled" />
      {{ $t('mirror.enable') }}
    </label>
    <div v-if="enabled" class="row">
      <label class="field" v-bind="part('mirrorUrl')">
        <span>{{ $t('mirror.url') }}</span>
        <input v-model="url" type="text" inputmode="url" class="url" autocapitalize="off" spellcheck="false" placeholder="https://" data-testid="mirror-url" />
      </label>
      <label class="field" v-bind="part('mirrorKey')">
        <span>{{ $t('mirror.key') }} <HelpMark :text="$t('mirror.keyHint')" /></span>
        <input v-model="secret" type="text" class="key" autocomplete="off" autocapitalize="off" spellcheck="false" data-testid="mirror-key" />
      </label>
    </div>
    <p v-else-if="mirror?.enabled" class="alert warn small" data-testid="mirror-left">{{ $t('mirror.left') }}</p>
  </section>

  <section v-if="state" data-testid="mirror-state">
    <h2>{{ $t('mirror.state') }}</h2>
    <p :class="state.kind === 'ok' ? 'ok-text' : ['alert', 'small', state.kind]" data-testid="mirror-status">{{ state.text }}</p>
    <p v-if="state.kind === 'error'" class="muted small">{{ $t('mirror.timingGoesOn') }}</p>
    <p v-if="publishedAt" class="muted small">{{ $t('mirror.lastSent', { time: publishedAt }) }}</p>
    <p>
      <a :href="mirror!.url!" target="_blank" rel="noopener" class="mono">{{ mirror!.url }}</a>
    </p>
    <p v-if="published.length > 0" data-testid="mirror-published">{{ $t('mirror.published', { competitions: published.join(', ') }) }}</p>
    <p v-else data-testid="mirror-published">{{ $t('mirror.nonePublished') }}</p>
    <p class="muted small">{{ $t('mirror.choose') }} <RouterLink to="/">{{ $t('mirror.list') }}</RouterLink></p>
  </section>
</template>

<style scoped>
.row {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 16px;
  align-items: flex-end;
  margin-top: 12px;
}
.url,
.key {
  width: min(340px, 80vw);
}
.small {
  font-size: 0.85em;
}
.ok-text {
  color: var(--ok);
}
section + section {
  margin-top: 24px;
}
section p {
  margin: 8px 0;
}
</style>
