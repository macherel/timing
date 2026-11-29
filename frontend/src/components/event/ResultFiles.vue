<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { EventFile } from '../../types';
import FileTable from './FileTable.vue';

/** Results of the data tab of the settings page of an event: its results file and their UDA export, to download. */
const props = defineProps<{
  competition: string;
  event: string;
  files: EventFile[];
}>();

const { t } = useI18n();
const resultFiles = computed(() => props.files.filter((file) => file.kind === 'results' || file.kind === 'uda'));
const label = (file: EventFile) => t(file.kind === 'uda' ? 'files.udaLabel' : 'files.resultsLabel');
const filePath = (name: string) =>
  `/api/competitions/${encodeURIComponent(props.competition)}/${encodeURIComponent(props.event)}/files/${encodeURIComponent(name)}`;
</script>

<template>
  <section class="result-files">
    <FileTable :files="resultFiles" :path="filePath" :empty="$t('files.noResult')" :label="label" />
  </section>
</template>
