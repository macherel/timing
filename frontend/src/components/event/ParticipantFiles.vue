<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import type { EventFile } from '../../types';
import FileTable from './FileTable.vue';

/**
 * Participants of the data tab of the settings page of an event: its participant CSV files, to download or replace, with the
 * number of participants and the problems found in the files. An event without one gets its file here, saved as
 * <competition>-<event>-competitors.csv; one with files only has them replaced (the backend refuses another). A file is chosen with a
 * button, or dropped here. New participants reset the
 * results (the backend saves them first): asked for confirmation when the event has results.
 */
const props = defineProps<{
  competition: string;
  event: string;
  files: EventFile[];
  count: number | null;
  problems: string[];
}>();
const emit = defineEmits<{ changed: [] }>();

// Same limit and name as the backend
const MAX_BYTES = 5 * 1024 * 1024;
const competitorsFile = computed(() => `${props.competition}-${props.event}-competitors.csv`);

const { t } = useI18n();
const participantFiles = computed(() => props.files.filter((file) => file.kind === 'participants'));
const hasResults = computed(() => props.files.some((file) => file.kind === 'results'));
const busy = ref(false);
const message = ref<string | null>(null);
const error = ref<string | null>(null);
const addInput = ref<HTMLInputElement | null>(null);
const replaceInput = ref<HTMLInputElement | null>(null);
// The file that "Replace" writes over
const replacing = ref('');

const filePath = (name: string) =>
  `/api/competitions/${encodeURIComponent(props.competition)}/${encodeURIComponent(props.event)}/files/${encodeURIComponent(name)}`;

/** Sends a file; the message says what was done, or the error why not. */
async function upload(file: File, name: string): Promise<void> {
  if (file.size > MAX_BYTES) {
    error.value = t('files.tooLarge', { name: file.name });
    return;
  }
  const response = await fetch(filePath(name), { method: 'PUT', headers: { 'Content-Type': 'text/csv' }, body: file });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.problems?.join(' ') ?? `HTTP ${response.status}`);
  message.value = t(body.created ? 'files.added' : 'files.replaced', { name: body.name });
}

async function send(file: File, name: string): Promise<void> {
  if (hasResults.value && !confirm(t('files.confirmReset'))) return;
  message.value = null;
  error.value = null;
  busy.value = true;
  try {
    await upload(file, name);
  } catch (e) {
    error.value = t('files.uploadError', { error: e instanceof Error ? e.message : String(e) });
  } finally {
    busy.value = false;
    emit('changed');
  }
}

// The first participant file, whatever its name
function onAdd(event: Event): void {
  const input = event.target as HTMLInputElement;
  const [file] = input.files ?? [];
  input.value = '';
  if (file) send(file, competitorsFile.value);
}

function startReplace(name: string): void {
  replacing.value = name;
  replaceInput.value?.click();
}

function onReplace(event: Event): void {
  const input = event.target as HTMLInputElement;
  const [file] = input.files ?? [];
  input.value = '';
  if (file) send(file, replacing.value);
}
// Dropping a CSV file of the computer: the file it would be saved as is shown while it is dragged over
const over = ref(false);
const dropTarget = ref<string | null>(null);

const carriesFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files') ?? false;

/** The file that one dropped here is saved as: the only one, the one of the row, or null when there are several to choose from. */
function targetOf(event: DragEvent): string | null {
  const files = participantFiles.value;
  if (files.length === 0) return competitorsFile.value;
  if (files.length === 1) return files[0].name;
  return (event.target as Element).closest<HTMLElement>('[data-file]')?.dataset.file ?? null;
}

function onDragOver(event: DragEvent): void {
  if (busy.value || !carriesFiles(event)) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  over.value = true;
  dropTarget.value = targetOf(event);
}

function onDragLeave(event: DragEvent): void {
  if ((event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) return;
  over.value = false;
  dropTarget.value = null;
}

function onDrop(event: DragEvent): void {
  over.value = false;
  dropTarget.value = null;
  if (busy.value || !carriesFiles(event)) return;
  event.preventDefault();
  const dropped = [...(event.dataTransfer?.files ?? [])];
  if (dropped.length === 0) return;
  message.value = null;
  error.value = null;
  const [file] = dropped;
  const target = targetOf(event);
  if (dropped.length > 1) error.value = t('files.dropOne');
  else if (!/\.csv$/i.test(file.name)) error.value = t('files.dropNotCsv', { name: file.name });
  else if (target === null) error.value = t('files.dropOnRow');
  else send(file, target);
}

// A file dropped beside: the browser would open it in place of the page, and lose the unsaved settings
function ignoreFile(event: DragEvent): void {
  if (event.defaultPrevented || !carriesFiles(event)) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'none';
}
onMounted(() => {
  window.addEventListener('dragover', ignoreFile);
  window.addEventListener('drop', ignoreFile);
});
onUnmounted(() => {
  window.removeEventListener('dragover', ignoreFile);
  window.removeEventListener('drop', ignoreFile);
});
</script>

<template>
  <section
    class="participant-files"
    :class="{ over }"
    data-testid="participant-files"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop"
  >
    <p class="muted">
      {{ $t('files.participantsHint') }}
      <template v-if="count !== null"> {{ $t('files.count', { n: count }, count) }}</template>
    </p>

    <FileTable :files="participantFiles" :path="filePath" :empty="$t('files.noParticipantFile', { name: competitorsFile })" :highlighted="dropTarget">
      <template #actions="{ file }">
        <button type="button" class="secondary small" :disabled="busy" @click="startReplace(file.name)">
          {{ $t('files.replace') }}
        </button>
      </template>
    </FileTable>

    <div v-if="participantFiles.length === 0" class="add">
      <button type="button" :disabled="busy" @click="addInput?.click()">{{ $t('files.add') }}</button>
      <input ref="addInput" type="file" accept=".csv,text/csv" hidden data-testid="add-participant-file" @change="onAdd" />
    </div>
    <input ref="replaceInput" type="file" accept=".csv,text/csv" hidden data-testid="replace-participant-file" @change="onReplace" />

    <p class="muted drop-hint">{{ $t(participantFiles.length === 0 ? 'files.dropFirst' : participantFiles.length === 1 ? 'files.dropReplace' : 'files.dropOnRow') }}</p>

    <p v-if="message" class="alert hint" role="status">{{ message }}</p>
    <p v-if="error" class="alert error" role="alert">{{ error }}</p>

    <details v-if="problems.length > 0" class="alert warn">
      <summary>{{ $t('race.problems', { event }, problems.length) }}</summary>
      <ul>
        <li v-for="problem in problems" :key="problem">{{ problem }}</li>
      </ul>
    </details>
  </section>
</template>

<style scoped>
.participant-files {
  padding: 12px;
  border: 1px dashed var(--border);
  border-radius: 8px;
}
.participant-files.over {
  border-style: solid;
  border-color: var(--accent);
}
.participant-files > :first-child {
  margin-top: 0;
}
.participant-files > :last-child {
  margin-bottom: 0;
}
.drop-hint {
  margin: 12px 0 0;
  font-size: 0.85em;
}
.add {
  margin-top: 12px;
}
.add button {
  margin: 0;
}
button.small {
  margin: 0;
  padding: 2px 10px;
  font-size: 0.9em;
}
details ul {
  margin: 8px 0 0;
  padding-left: 24px;
}
</style>
