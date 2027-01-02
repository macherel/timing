<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { apiPath, errorText, getJson, patchJson, putFile, remove } from '../api';
import { appUrl } from '../basePath';
import { PLACEMENTS, SCROLL_DIRECTIONS, SPONSOR_SIZE_LIMITS, SPONSOR_SPEED_LIMITS, type Placement, type ScrollDirection, type SponsorFolderContent, type SponsorImage } from '../types';
import { reportTabState, worstState } from '../composables/useTabStates';
import { useTypedFields } from '../composables/useTypedFields';
import { useRaceSocket } from '../composables/useRaceSocket';

/**
 * The images of a sponsors folder (of the working directory, a competition or an event), in their zones laid out as
 * on the pages: the two zones of the title bar at the top, the columns on the left and the right, the band at the
 * bottom. The images of the wider folders are shown with them, greyed: they are changed in their own folder. A cross
 * on an image deletes it. An image is dragged from one zone to another to move it, and images of the computer are dropped on a zone to
 * add them there. The centre edits the image chosen (its name, its zone, its deletion) and its zone (the size of its
 * images, adding images to it). Each change is saved at once, and synced to the other computers. The zones follow the
 * changes made elsewhere (another page, the sync).
 */
const props = defineProps<{ scope: 'all' | 'competition' | 'event'; competition?: string; event?: string }>();

// Same limit and kinds as the backend
const MAX_BYTES = 5 * 1024 * 1024;
const ACCEPT = '.png,.jpg,.jpeg,.gif,.svg,.webp,.avif';
// The drag data of an image of this editor: its file name, and the editor (an image does not go to another folder)
const DRAG_TYPE = 'application/x-sponsor-image';
const editorId = Math.random().toString(36).slice(2);
// The zones in a row (their images side by side, sized by their height), the others in a column (sized by their width)
const ROWS: readonly Placement[] = ['bottom', 'top-left', 'top-right'];

const { t } = useI18n();
const content = ref<SponsorFolderContent | null>(null);
const busy = ref(false);
const message = ref<string | null>(null);
const error = ref<string | null>(null);
const addInput = ref<HTMLInputElement | null>(null);
// The image chosen, and the zone edited in the centre: the one of the image, or a zone chosen without an image
const selectedFile = ref<string | null>(null);
const selectedZone = ref<Placement>('bottom');
// The zone an image or a file is dragged over
const dropZone = ref<Placement | null>(null);

const images = computed(() => content.value?.images ?? []);
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
/** The images of a zone, as the pages show them: those of the folder and of the wider folders, sorted by name. */
function imagesOf(zone: Placement): { key: string; image: SponsorImage; from: 'all' | 'competition' | null }[] {
  const own = images.value.map((image) => ({ key: image.file, image, from: null }));
  const inherited = (content.value?.inheritedImages ?? []).map(({ scope, ...image }) => ({ key: `${scope}/${image.file}`, image, from: scope }));
  return [...inherited, ...own].filter(({ image }) => image.placement === zone).sort((a, b) => byName(a.image.file, b.image.file));
}
const folderLabel = (scope: 'all' | 'competition') =>
  scope === 'all' ? t('sponsors.folders.all') : t('sponsors.folders.competition', { name: props.competition ?? '' });
const selected = computed(() => images.value.find((image) => image.file === selectedFile.value) ?? null);
const zone = computed<Placement>(() => selected.value?.placement ?? selectedZone.value);
// The settings of the zone set in this folder, and those it inherits (shown greyed when not set)
const own = computed(() => content.value?.zones[zone.value] ?? {});
const inherited = computed(() => content.value?.inheritedZones[zone.value] ?? null);
const limitsOf = (name: 'size' | 'speed') => (name === 'size' ? SPONSOR_SIZE_LIMITS[zone.value] : SPONSOR_SPEED_LIMITS);
const isRow = computed(() => ROWS.includes(zone.value));
const directionLabel = (direction: ScrollDirection) => t(`sponsors.directions.${isRow.value ? 'row' : 'column'}.${direction}`);

const folderPath = computed(() =>
  apiPath('sponsors', props.scope, ...(props.scope === 'all' ? [] : [props.competition ?? '']), ...(props.scope === 'event' ? [props.event ?? ''] : [])),
);
const imagePath = (file: string) => `${folderPath.value}/${encodeURIComponent(file)}`;
const baseName = (file: string) => file.replace(/\.[^.]+$/, '');
const extension = (file: string) => file.slice(baseName(file).length);
const zoneLabel = (placement: Placement) => t(`sponsors.placements.${placement}`);

// The image just renamed: still the one chosen under its new name, once the folder is read again
let renamed: { from: string; to: string } | null = null;
async function load(): Promise<void> {
  try {
    content.value = await getJson(folderPath.value);
    if (renamed) {
      const { from, to } = renamed;
      renamed = null;
      if (selectedFile.value === from) selectedFile.value = to;
      fields.move(`name/${from}`, `name/${to}`);
    }
  } catch (e) {
    error.value = t('sponsors.loadError', { error: errorText(e) });
  }
}
watch(
  folderPath,
  () => {
    selectedFile.value = null;
    load();
  },
  { immediate: true },
);
useRaceSocket({
  onMessage: (msg) => {
    if (msg.type === 'SPONSORS_UPDATE' && !busy.value) load();
  },
});

/**
 * Runs a change: the message says what was done, when it is not seen at once, or the error why not; the folder is read again. Returns its answer, null
 * when it was refused.
 */
async function change<T>(action: () => Promise<T>, done: string | null = null): Promise<{ answer: T } | null> {
  message.value = null;
  error.value = null;
  busy.value = true;
  try {
    const answer = await action();
    message.value = done;
    return { answer };
  } catch (e) {
    error.value = t('sponsors.changeError', { error: errorText(e) });
    return null;
  } finally {
    busy.value = false;
    await load();
  }
}

function selectImage(image: SponsorImage): void {
  selectedFile.value = image.file;
  selectedZone.value = image.placement;
}

function selectZone(placement: Placement): void {
  selectedFile.value = null;
  selectedZone.value = placement;
}

/** Sends images of the computer to a zone, one after the other (an image of the same name is replaced). */
async function upload(files: File[], placement: Placement): Promise<void> {
  for (const file of files) {
    if (file.size > MAX_BYTES) {
      error.value = t('sponsors.tooLarge', { name: file.name });
      continue;
    }
    const done = await change(
      () => putFile(`${imagePath(file.name)}?placement=${placement}`, file, file.type || 'application/octet-stream'),
      t('sponsors.added', { name: file.name, zone: zoneLabel(placement) }),
    );
    if (!done) break;
    selectedFile.value = file.name;
    selectedZone.value = placement;
  }
}

function onAdd(event: Event): void {
  const input = event.target as HTMLInputElement;
  const files = [...(input.files ?? [])];
  input.value = '';
  upload(files, zone.value);
}

const patch = (file: string, body: { name?: string; placement?: Placement }) => patchJson<{ file: string }>(imagePath(file), body);

function move(file: string, placement: Placement): void {
  const image = images.value.find((candidate) => candidate.file === file);
  if (!image || image.placement === placement) return;
  selectedFile.value = file;
  selectedZone.value = placement;
  change(() => patch(file, { placement }));
}

// Dragging: an image of this editor, or files of the computer
function onDragStart(image: SponsorImage, event: DragEvent): void {
  if (!event.dataTransfer) return;
  event.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ editor: editorId, file: image.file }));
  event.dataTransfer.effectAllowed = 'move';
  selectImage(image);
}

const carriesFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files') ?? false;
const carriesImage = (event: DragEvent) => event.dataTransfer?.types.includes(DRAG_TYPE) ?? false;

function onDragOver(placement: Placement, event: DragEvent): void {
  if (busy.value || !(carriesFiles(event) || carriesImage(event))) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = carriesFiles(event) ? 'copy' : 'move';
  dropZone.value = placement;
}

function onDragLeave(placement: Placement, event: DragEvent): void {
  const target = event.currentTarget as HTMLElement;
  if (dropZone.value === placement && !target.contains(event.relatedTarget as Node | null)) dropZone.value = null;
}

function onDrop(placement: Placement, event: DragEvent): void {
  dropZone.value = null;
  if (busy.value || !event.dataTransfer) return;
  event.preventDefault();
  if (carriesFiles(event)) {
    upload([...event.dataTransfer.files], placement);
    return;
  }
  try {
    const dragged = JSON.parse(event.dataTransfer.getData(DRAG_TYPE));
    if (dragged?.editor === editorId && typeof dragged.file === 'string') move(dragged.file, placement);
  } catch {
    // Not an image of this editor
  }
}

function onPlacement(event: Event): void {
  if (!selected.value) return;
  move(selected.value.file, (event.target as HTMLSelectElement).value as Placement);
}

async function onDelete(image: SponsorImage): Promise<void> {
  if (!confirm(t('sponsors.confirmDelete', { name: image.file }))) return;
  if (await change(() => remove(imagePath(image.file)), t('sponsors.deleted', { name: image.file }))) {
    fields.discard(`name/${image.file}`);
    if (selectedFile.value === image.file) selectedFile.value = null;
    selectedZone.value = image.placement;
  }
}

/** Saves settings of a zone (null: the inherited one again). */
const saveZone = (placement: Placement, changes: { size?: number | null; speed?: number | null; direction?: ScrollDirection | null }) =>
  change(() => patchJson(folderPath.value, { zones: { [placement]: changes } }));

// The fields typed in: name/<file>, size/<zone> and speed/<zone>
const fields = useTypedFields(async (field, text) => {
  const [kind, target] = [field.slice(0, field.indexOf('/')), field.slice(field.indexOf('/') + 1)];
  return kind === 'name' ? rename(target, text.trim()) : saveNumber(kind as 'size' | 'speed', target as Placement, text.trim());
});
// Said with what is wrong in the fields, while it is typed in one
const takeError = () => {
  const problem = error.value;
  error.value = null;
  return problem ?? '';
};

async function rename(file: string, name: string): Promise<string | null> {
  // Deleted meanwhile
  if (!images.value.some((image) => image.file === file) || name === baseName(file)) return null;
  if (name === '') return t('sponsors.nameMissing');
  const done = await change(async () => {
    renamed = { from: file, to: (await patch(file, { name })).file };
  });
  return done ? null : takeError();
}

/** A size or a speed typed: a whole number in its limits, or nothing for the inherited one. */
async function saveNumber(name: 'size' | 'speed', placement: Placement, text: string): Promise<string | null> {
  const value = text === '' ? null : Number(text);
  const { min, max } = name === 'size' ? SPONSOR_SIZE_LIMITS[placement] : SPONSOR_SPEED_LIMITS;
  if (value !== null && !(Number.isInteger(value) && value >= min && value <= max)) return t('sponsors.valueInvalid', { min, max });
  return (await saveZone(placement, { [name]: value })) ? null : takeError();
}

/** What to bind on a field; `saved`: its text as it is saved. */
const typedField = (field: string, saved: string) => ({
  value: fields.textOf(field, saved),
  onInput: (event: Event) => fields.type(field, (event.target as HTMLInputElement).value, saved),
  onChange: () => fields.leave(field),
});
// For the tab of the editor: each change is saved at once
reportTabState(() => worstState([error.value ? 'wrong' : busy.value ? 'unsaved' : 'saved', fields.state.value]));

function onDirection(event: Event): void {
  const value = (event.target as HTMLSelectElement).value;
  saveZone(zone.value, { direction: value === '' ? null : (value as ScrollDirection) });
}
</script>

<template>
  <div class="sponsor-editor" :data-testid="`sponsor-editor-${scope}`">
    <div class="board">
      <section
        v-for="placement in PLACEMENTS"
        :key="placement"
        class="zone"
        :class="[placement, ROWS.includes(placement) ? 'row' : 'column', { current: zone === placement, over: dropZone === placement }]"
        :aria-label="zoneLabel(placement)"
        :data-testid="`sponsor-zone-${scope}-${placement}`"
        @click="selectZone(placement)"
        @dragover="onDragOver(placement, $event)"
        @dragleave="onDragLeave(placement, $event)"
        @drop="onDrop(placement, $event)"
      >
        <h4>{{ zoneLabel(placement) }}</h4>
        <ul v-if="imagesOf(placement).length > 0" class="images">
          <template v-for="{ key, image, from } in imagesOf(placement)" :key="key">
            <!-- Of a wider folder: shown, not changed -->
            <li v-if="from" class="inherited" :title="$t('sponsors.inheritedFrom', { name: image.file, folder: folderLabel(from) })">
              <span class="tile"><img :src="appUrl(image.url)" :alt="baseName(image.file)" draggable="false" /></span>
            </li>
            <li v-else draggable="true" @dragstart="onDragStart(image, $event)">
              <!-- Not a <button>: Firefox drags nothing from inside one -->
              <div
                role="button"
                tabindex="0"
                class="tile"
                :class="{ selected: selectedFile === image.file }"
                :aria-pressed="selectedFile === image.file"
                :title="image.file"
                @click.stop="selectImage(image)"
                @keydown.enter.space.prevent.stop="selectImage(image)"
              >
                <img :src="appUrl(image.url)" :alt="baseName(image.file)" draggable="false" />
              </div>
              <button
                type="button"
                class="remove"
                :disabled="busy"
                :aria-label="$t('sponsors.deleteImage', { name: image.file })"
                :title="$t('sponsors.deleteImage', { name: image.file })"
                @click.stop="onDelete(image)"
              >
                ×
              </button>
            </li>
          </template>
        </ul>
        <p v-else class="muted small empty">{{ $t('sponsors.dropHere') }}</p>
      </section>

      <!-- The image chosen and its zone -->
      <section class="centre" :aria-label="$t('sponsors.editing')">
        <template v-if="selected">
          <img class="preview" :src="appUrl(selected.url)" :alt="baseName(selected.file)" />
          <label class="field" :class="fields.highlight(`name/${selected.file}`)">
            <span>{{ $t('sponsors.name') }}</span>
            <span class="name">
              <input
                v-bind="typedField(`name/${selected.file}`, baseName(selected.file))"
                type="text"
                :aria-label="$t('sponsors.nameOf', { name: selected.file })"
                @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
              />
              <span class="muted mono">{{ extension(selected.file) }}</span>
            </span>
          </label>
          <label class="field">
            <span>{{ $t('sponsors.placement') }}</span>
            <select :value="selected.placement" :disabled="busy" :aria-label="$t('sponsors.placementOf', { name: selected.file })" @change="onPlacement">
              <option v-for="placement in PLACEMENTS" :key="placement" :value="placement">{{ zoneLabel(placement) }}</option>
            </select>
          </label>
          <p class="actions">
            <button type="button" class="secondary" :disabled="busy" @click="onDelete(selected)">{{ $t('sponsors.delete') }}</button>
          </p>
        </template>
        <p v-else class="muted small">{{ $t('sponsors.chooseImage') }}</p>

        <div class="zone-settings">
          <h4>{{ $t('sponsors.zone', { zone: zoneLabel(zone) }) }}</h4>
          <label v-for="name in ['size', 'speed'] as const" :key="name" class="field" :class="fields.highlight(`${name}/${zone}`)">
            <span>{{ $t(name === 'speed' ? 'sponsors.speed' : isRow ? 'sponsors.height' : 'sponsors.width', limitsOf(name)) }}</span>
            <span class="number">
              <input
                :key="zone"
                v-bind="typedField(`${name}/${zone}`, String(own[name] ?? ''))"
                type="number"
                :min="limitsOf(name).min"
                :max="limitsOf(name).max"
                step="1"
                :placeholder="inherited ? String(inherited[name]) : ''"
                :aria-label="$t(name === 'size' ? 'sponsors.sizeOf' : 'sponsors.speedOf', { zone: zoneLabel(zone) })"
                @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
              />
              <span class="muted">{{ name === 'size' ? 'px' : 'px/s' }}</span>
            </span>
          </label>
          <label class="field">
            <span>{{ $t('sponsors.direction') }}</span>
            <select :value="own.direction ?? ''" :disabled="busy" :aria-label="$t('sponsors.directionOf', { zone: zoneLabel(zone) })" @change="onDirection">
              <option value="">{{ $t(scope === 'all' ? 'sponsors.byDefault' : 'sponsors.inherited', { value: inherited ? directionLabel(inherited.direction) : '' }) }}</option>
              <option v-for="direction in SCROLL_DIRECTIONS" :key="direction" :value="direction">{{ directionLabel(direction) }}</option>
            </select>
          </label>
          <p class="muted small">{{ $t(scope === 'all' ? 'sponsors.emptyDefault' : 'sponsors.emptyInherited') }}</p>
          <p class="actions">
            <button type="button" class="secondary" :disabled="busy" @click="addInput?.click()">{{ $t('sponsors.add') }}</button>
            <input ref="addInput" type="file" :accept="ACCEPT" multiple hidden :data-testid="`sponsor-add-${scope}`" @change="onAdd" />
          </p>
        </div>
      </section>
    </div>
    <p v-if="message" class="alert hint" role="status">{{ message }}</p>
    <div v-if="error || fields.problems.value.length > 0" class="alert error" role="alert">
      <div v-for="problem in [error, ...fields.problems.value].filter(Boolean)" :key="problem!">{{ problem }}</div>
    </div>
  </div>
</template>

<style scoped>
/* The zones as on the pages: the title bar at the top, the columns on the sides, the band at the bottom */
.board {
  display: grid;
  grid-template-columns: minmax(120px, 1fr) minmax(0, 1fr) minmax(0, 1fr) minmax(120px, 1fr);
  grid-template-areas:
    'top-left top-left top-right top-right'
    'left centre centre right'
    'bottom bottom bottom bottom';
  gap: 8px;
}
.zone.top-left {
  grid-area: top-left;
}
.zone.top-right {
  grid-area: top-right;
}
.zone.left {
  grid-area: left;
}
.zone.right {
  grid-area: right;
}
.zone.bottom {
  grid-area: bottom;
}
.centre {
  grid-area: centre;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
}
.zone {
  min-width: 0;
  padding: 6px 8px 8px;
  border: 1px dashed var(--border);
  border-radius: 8px;
  cursor: pointer;
}
.zone.current {
  border-style: solid;
  border-color: var(--accent);
}
.zone.over {
  border-style: solid;
  border-color: var(--accent);
  background: var(--accent-bg);
}
.zone h4,
.zone-settings h4 {
  margin: 0 0 6px;
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--text-muted);
}
.zone-settings h4 {
  font-size: 0.9rem;
  color: inherit;
}
.images {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.column .images {
  flex-direction: column;
  align-items: stretch;
}
.tile {
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0;
  padding: 4px;
  border: 2px solid transparent;
  border-radius: 6px;
  background: var(--surface);
  cursor: grab;
}
.images li {
  position: relative;
}
.inherited .tile {
  cursor: default;
  opacity: 0.45;
  filter: grayscale(1);
}
/* The cross that deletes an image, on its corner */
.remove {
  position: absolute;
  top: -6px;
  right: -6px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  margin: 0;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 50%;
  background: var(--bg);
  color: var(--text-muted);
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
}
.remove:hover,
.remove:focus-visible {
  border-color: var(--error);
  color: var(--error);
}
.tile:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.tile.selected {
  border-color: var(--accent);
}
/* A box of a fixed size, the image fitted in: an SVG image without a size of its own (only a viewBox) gets no
   width from a percentage in Firefox */
.tile img {
  display: block;
  object-fit: contain;
  pointer-events: none;
}
.row .tile img {
  width: 96px;
  height: 32px;
}
.column .tile img {
  width: 120px;
  max-width: 100%;
  height: 64px;
}
.empty {
  margin: 0;
}
.preview {
  display: block;
  width: 240px;
  max-width: 100%;
  height: 64px;
  margin: 0 auto 12px;
  object-fit: contain;
}
.field {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  margin-bottom: 8px;
  text-align: left;
}
.name,
.number {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
}
.name input {
  width: 10em;
}
.number input {
  width: 6em;
}
select {
  max-width: 100%;
}
.actions {
  margin: 8px 0 0;
  text-align: right;
}
.actions button {
  margin: 0;
}
.zone-settings {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
}
.zone-settings p.small {
  margin: 0;
}
/* Narrow screens: the centre first, then the zones one under the other */
@media (max-width: 640px) {
  .board {
    grid-template-columns: 1fr;
    grid-template-areas: 'centre' 'top-left' 'top-right' 'left' 'right' 'bottom';
  }
}
</style>
