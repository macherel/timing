<script setup lang="ts">
import { useUnsavedParts } from '../../composables/useUnsavedParts';
import { computed, onMounted, ref } from 'vue';
import { errorText, getJson } from '../../api';
import { appUrl } from '../../basePath';
import type { HttpsStatus } from '../../types';
import HelpMark from '../HelpMark.vue';

/**
 * HTTPS for the other computers of the network (see httpsService.ts in the backend): its setting, kept in config.yaml
 * with the others of the page, then the addresses to open on those computers and the certificate to install on them
 * once. Browsers keep the screen on (and allow other features) only in a secure context: localhost, or HTTPS.
 */
const useHttps = defineModel<boolean>('useHttps', { required: true });
const port = defineModel<string>('port', { required: true });
const props = defineProps<{ httpPort: string }>();

const status = ref<HttpsStatus | null>(null);
const error = ref<string | null>(null);
const defaultPort = computed(() => (Number(props.httpPort.trim()) || 3001) + 1);
// This page opened from another computer without HTTPS: what it misses
const insecureHere = !window.isSecureContext;

onMounted(async () => {
  try {
    status.value = await getJson('/api/https');
  } catch (e) {
    error.value = errorText(e);
  }
});
const part = useUnsavedParts();
</script>

<template>
  <section data-testid="https-panel">
    <h2>{{ $t('config.https.title') }} <HelpMark :text="[$t('config.https.limited'), $t('config.https.why')]" /></h2>
    <label class="switch" v-bind="part('useHttps')">
      <input v-model="useHttps" type="checkbox" data-testid="https-enabled" />
      {{ $t('config.https.enable') }}
    </label>
    <div v-if="useHttps" class="row">
      <label class="field" v-bind="part('httpsPort')">
        <span>{{ $t('config.https.port') }} <HelpMark :text="$t('config.https.portHint', { port: defaultPort })" /></span>
        <input v-model="port" type="text" inputmode="numeric" class="short" :placeholder="String(defaultPort)" data-testid="https-port" />
      </label>
    </div>

    <p v-if="insecureHere" class="alert warn small" data-testid="https-insecure-here">{{ $t('config.https.insecureHere') }}</p>
    <p v-if="error" class="alert error small">{{ $t('config.https.error', { error }) }}</p>
    <p v-else-if="status?.problem" class="alert error small" data-testid="https-problem">{{ status.problem }}</p>
    <p v-else-if="status && status.port === null" class="muted small" data-testid="https-off">{{ $t('config.https.off') }}</p>
    <div v-else-if="status" class="status" data-testid="https-status">
      <p>{{ $t('config.https.open') }}</p>
      <ul class="urls">
        <li v-for="url in status.urls" :key="url">
          <a :href="url" target="_blank" rel="noopener" class="mono">{{ url }}</a>
        </li>
      </ul>
      <p>{{ $t('config.https.install') }}</p>
      <p>
        <a class="button" :href="appUrl('/api/https/ca.crt')" download="timing-ca.crt" data-testid="https-ca">{{ $t('config.https.download') }}</a>
      </p>
      <p class="muted small">
        {{ $t('config.https.fingerprint') }}
        <code class="fingerprint" data-testid="https-fingerprint">{{ status.caFingerprint }}</code>
      </p>
      <details>
        <summary>{{ $t('config.https.howTo') }}</summary>
        <ul class="steps small">
          <li><strong>Windows</strong> — {{ $t('config.https.steps.windows') }}</li>
          <li><strong>Chrome, Edge (Linux, macOS)</strong> — {{ $t('config.https.steps.chrome') }}</li>
          <li><strong>Firefox</strong> — {{ $t('config.https.steps.firefox') }}</li>
          <li>{{ $t('config.https.steps.restart') }}</li>
        </ul>
      </details>
    </div>
  </section>
</template>

<style scoped>
.status p {
  margin: 8px 0;
}
.urls {
  margin: 4px 0 12px;
  padding-left: 20px;
}
.urls li {
  margin: 2px 0;
}
.fingerprint {
  word-break: break-all;
  font-size: 0.85em;
}
a.button {
  display: inline-block;
  padding: 6px 14px;
  border-radius: 6px;
  background: var(--primary);
  color: var(--on-primary);
  text-decoration: none;
  font-weight: 600;
}
details summary {
  cursor: pointer;
  color: var(--accent);
}
.steps {
  margin: 8px 0 0;
  padding-left: 20px;
  line-height: 1.5;
}
.steps li + li {
  margin-top: 6px;
}
</style>
