<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import type { DirectoryListing, WorkDirStatus } from '../../types';

/**
 * The working directory (config.yaml and the competition folders), and the choice of another one: a folder browser
 * on the server's disks, or a path typed. The choice applies at once and is kept at the next starts and after an
 * update of the app. Once changed, the page reloads: everything it shows belongs to the new directory.
 */
const props = defineProps<{
  // Whether the form of the config page has unsaved changes, lost with the change of directory
  dirty: boolean;
}>();

const { t } = useI18n();

const status = ref<WorkDirStatus | null>(null);
const listing = ref<DirectoryListing | null>(null);
// The directory typed or browsed to, the one used on "Use this folder"
const target = ref('');
const error = ref<string | null>(null);
const busy = ref(false);

const isCurrent = computed(() => status.value !== null && listing.value?.path === status.value.workDir && target.value.trim() === listing.value.path);
const forced = computed(() => status.value?.source === 'argument' || status.value?.source === 'environment');

const problemOf = async (response: Response) => {
  const body = await response.json().catch(() => ({}));
  return { code: body.code as string | undefined, text: body.problems?.[0] ?? `HTTP ${response.status}` };
};

async function loadStatus(): Promise<void> {
  const response = await fetch('/api/work-dir');
  if (!response.ok) throw new Error((await problemOf(response)).text);
  status.value = await response.json();
}

/** Shows the subdirectories of a directory (the working directory by default). */
async function browse(dir?: string): Promise<void> {
  error.value = null;
  const query = dir === undefined ? '' : `?path=${encodeURIComponent(dir)}`;
  const response = await fetch(`/api/work-dir/browse${query}`);
  if (!response.ok) {
    const problem = await problemOf(response);
    // A folder typed that does not exist yet: created on demand, then shown
    if (problem.code === 'notFound' && dir !== undefined && confirm(t('config.workDir.confirmCreateFolder', { dir }))) {
      const [parent, name] = splitPath(dir);
      const created = name ? await createFolder(parent, name) : null;
      if (created) await browse(created);
      return;
    }
    error.value = problem.text;
    return;
  }
  listing.value = await response.json();
  target.value = listing.value!.path;
}

/** The parent and the name of a path ("C:\\timing" gives "C:\\" and "timing", "/srv" gives "/" and "srv"). */
function splitPath(dir: string): [string, string] {
  const trimmed = dir.trim().replace(/(?<=.)[\\/]+$/, '');
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  if (cut < 0) return ['', trimmed];
  const parent = trimmed.slice(0, cut + 1);
  // The root keeps its separator ("/", "C:\\"), another folder loses it
  return [/^([\\/]|[A-Za-z]:[\\/])$/.test(parent) ? parent : parent.slice(0, -1), trimmed.slice(cut + 1)];
}

/** Creates the folder `name` in `parent`: its path, or null with the error shown. */
async function createFolder(parent: string, name: string): Promise<string | null> {
  error.value = null;
  try {
    const response = await fetch('/api/work-dir/directories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parent, name }),
    });
    if (response.ok) return (await response.json()).path;
    error.value = t('config.workDir.notCreated', { error: (await problemOf(response)).text });
  } catch (e) {
    error.value = t('config.workDir.notCreated', { error: e instanceof Error ? e.message : String(e) });
  }
  return null;
}

/** Asks for a name, creates the folder in the one shown, and opens it. */
async function newFolder(): Promise<void> {
  if (!listing.value) return;
  const name = prompt(t('config.workDir.newFolderName', { dir: listing.value.path }));
  if (!name?.trim()) return;
  const created = await createFolder(listing.value.path, name.trim());
  if (created) await browse(created);
}

const join = (dir: string, name: string) => `${dir}${/[\\/]$/.test(dir) ? '' : dir.includes('\\') ? '\\' : '/'}${name}`;

async function use(create = false): Promise<void> {
  const dir = target.value.trim();
  if (!dir) return;
  if (!create && !confirm(t('config.workDir.confirmUse', { dir }) + (props.dirty ? `\n\n${t('config.workDir.unsavedLost')}` : ''))) return;
  busy.value = true;
  error.value = null;
  try {
    const response = await fetch('/api/work-dir', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: dir, create }),
    });
    if (response.ok) {
      // Everything the page shows belongs to the new directory (the other pages reload on WORK_DIR_CHANGED)
      window.location.reload();
      return;
    }
    const problem = await problemOf(response);
    if (problem.code === 'notFound' && !create) {
      if (confirm(t('config.workDir.confirmCreate', { dir }))) await use(true);
    } else if (problem.code === 'runActive') {
      error.value = t('config.workDir.runActive');
    } else {
      error.value = t('config.workDir.notChanged', { error: problem.text });
    }
  } catch (e) {
    error.value = t('config.workDir.notChanged', { error: e instanceof Error ? e.message : String(e) });
  } finally {
    busy.value = false;
  }
}

onMounted(async () => {
  try {
    await loadStatus();
    await browse();
  } catch (e) {
    error.value = t('config.workDir.loadError', { error: e instanceof Error ? e.message : String(e) });
  }
});
</script>

<template>
  <section>
    <h2>{{ $t('config.workDir.current') }}</h2>
    <template v-if="status">
      <p>
        <span class="mono" data-testid="work-dir">{{ status.workDir }}</span>
        ·
        <span v-if="status.hasConfig" class="ok-text">{{ $t('config.workDir.hasConfig') }}</span>
        <span v-else class="muted">{{ $t('config.workDir.noConfig') }}</span>
      </p>
      <p class="muted small">{{ $t('config.workDir.hint') }}</p>
      <p v-if="forced" class="alert warn">
        {{ $t(status.source === 'argument' ? 'config.workDir.forcedArgument' : 'config.workDir.forcedEnvironment') }}
      </p>
      <p v-if="status.savedNotFound" class="alert warn">{{ $t('config.workDir.savedNotFound', { dir: status.savedNotFound }) }}</p>
    </template>
  </section>

  <section>
    <h2>{{ $t('config.workDir.choose') }}</h2>
    <form class="row" @submit.prevent="browse(target)">
      <label class="field grow">
        <span>{{ $t('config.workDir.folder') }}</span>
        <input v-model="target" type="text" class="mono" spellcheck="false" data-testid="work-dir-input" />
      </label>
      <button type="submit" class="secondary">{{ $t('config.workDir.open') }}</button>
    </form>

    <div v-if="listing" class="browser">
      <div class="roots">
        <button v-for="root in listing.roots" :key="root" type="button" class="secondary inline" @click="browse(root)">{{ root }}</button>
        <button type="button" class="secondary inline" :disabled="listing.parent === null" @click="browse(listing.parent ?? undefined)">
          {{ $t('config.workDir.parent') }}
        </button>
        <button type="button" class="secondary inline" @click="newFolder">{{ $t('config.workDir.newFolder') }}</button>
      </div>
      <p class="small">
        <span class="mono">{{ listing.path }}</span>
        ·
        <span v-if="listing.hasConfig" class="ok-text">{{ $t('config.workDir.hasConfig') }}</span>
        <span v-else class="muted">{{ $t('config.workDir.noConfig') }}</span>
      </p>
      <ul v-if="listing.directories.length > 0" class="directories" data-testid="work-dir-directories">
        <li v-for="name in listing.directories" :key="name">
          <button type="button" class="link" @click="browse(join(listing.path, name))">📁 {{ name }}</button>
        </li>
      </ul>
      <p v-else class="muted small">{{ $t('config.workDir.noSubfolder') }}</p>
    </div>

    <p v-if="error" class="alert error">{{ error }}</p>

    <div class="row">
      <button type="button" :disabled="busy || !target.trim() || isCurrent" @click="use()">{{ $t('config.workDir.use') }}</button>
      <span class="muted small">{{ $t('config.workDir.useHint') }}</span>
    </div>
  </section>
</template>

<style scoped>
h2 {
  margin-top: 0;
}
section + section {
  margin-top: 24px;
}
.row {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 16px;
  align-items: flex-end;
  margin-top: 12px;
}
.small {
  font-size: 0.85em;
}
.ok-text {
  color: var(--ok);
}
button.inline {
  padding: 2px 10px;
}
.grow {
  flex: 1;
  min-width: 0;
}
.grow input {
  width: 100%;
}
.browser {
  margin: 12px 0;
}
.roots {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.directories {
  list-style: none;
  margin: 0;
  padding: 0;
  max-height: 260px;
  overflow-y: auto;
  border: 1px solid var(--border);
  border-radius: 6px;
}
.directories li + li {
  border-top: 1px solid var(--border);
}
.link {
  display: block;
  width: 100%;
  text-align: left;
  background: none;
  border: none;
  color: inherit;
  padding: 6px 10px;
  cursor: pointer;
}
.link:hover {
  background: var(--accent-bg);
}
</style>
