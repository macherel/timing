<script setup lang="ts">
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';
import type { Finals, ParticipantsResponse } from '../../types';
import { locale } from '../../i18n';
import { finalsPdf, finalsPdfName } from '../../race/finalsPdf';
import { currentTheme, customTheme, printAccent } from '../../theme';

/** Downloads the bracket of finals as a PDF (see finalsPdf.ts), titled by the display name of the event, else its name. */
const props = defineProps<{ competition: string; event: string; finals: Finals }>();

const { t } = useI18n();
const exporting = ref(false);
const error = ref<string | null>(null);

async function download(): Promise<void> {
  exporting.value = true;
  error.value = null;
  try {
    const response = await fetch(`/api/competitions/${encodeURIComponent(props.competition)}/${encodeURIComponent(props.event)}/participants`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { settings }: ParticipantsResponse = await response.json();
    const doc = await finalsPdf(props.finals, {
      title: settings.displayName || props.event,
      competition: props.competition,
      measure: settings.measure,
      precision: settings.precision,
      locale: locale.value,
      t,
      // The default PDF with the default theme
      accent: customTheme.value ? printAccent(currentTheme.value) : undefined,
    });
    doc.save(finalsPdfName(props.competition, props.event));
  } catch (e) {
    error.value = t('finals.exportError', { error: e instanceof Error ? e.message : String(e) });
  } finally {
    exporting.value = false;
  }
}
</script>

<template>
  <button type="button" class="secondary" :disabled="exporting || finals.problem !== null" data-testid="finals-pdf" @click="download">
    {{ $t('finals.export') }}
  </button>
  <p v-if="error" class="alert error">{{ error }}</p>
</template>
