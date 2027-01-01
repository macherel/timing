<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { ApiError, errorText, getJson, putJson } from '../api';
import type { ConfigFileResponse, Gate, HidInterface, RecentReport } from '../types';
import { changedParts, useAutoSave, type Parts, type TabState } from '../composables/useAutoSave';
import { collectTabStates } from '../composables/useTabStates';
import { useHardwareStatus } from '../composables/useHardwareStatus';
import { provideUnsavedParts } from '../composables/useUnsavedParts';
import { configParts, refusedUnits, unitsOf, withSavedUnits, wrongParts } from '../config/partialConfig';
import {
  emptyForm,
  emptyDevice,
  emptyLine,
  deviceInterfaces,
  findPressedButton,
  GATES,
  gateStatus,
  groupProblems,
  hex,
  parseHex,
  reportKey,
  toConfig,
  toForm,
  type ConfigForm,
  type DeviceForm,
  type GateStatus,
  type LineForm,
} from '../config/configForm';
import HelpMark from '../components/HelpMark.vue';
import DeviceEditor from '../components/config/DeviceEditor.vue';
import LineEditor from '../components/config/LineEditor.vue';
import WorkDirPanel from '../components/config/WorkDirPanel.vue';
import HttpsPanel from '../components/config/HttpsPanel.vue';
import MirrorPanel from '../components/config/MirrorPanel.vue';
import SponsorEditor from '../components/SponsorEditor.vue';
import ThemeEditor from '../components/ThemeEditor.vue';
import ToastMessage from '../components/ToastMessage.vue';
import PageTabs from '../components/PageTabs.vue';
import { checkLock, unlockAdmin } from '../adminLock';

// How often the page looks whether config.yaml was changed outside it (by hand, or from another page)
const FOLLOW_MS = 2000;
// How long the detection of a button waits for a press
const DETECT_TIMEOUT_MS = 20_000;

const { t } = useI18n();

const path = ref('');
const form = ref<ConfigForm>(emptyForm());
// Modification time of the file the page loaded, sent back on save to detect concurrent changes
const modifiedAt = ref<number | null>(null);
const fileExists = ref(false);
// Set when config.yaml exists but cannot be shown in the form
const invalidFile = ref<{ content: string; problems: string[] } | null>(null);
const loaded = ref(false);
// Whether the administration password is shown as text
const showPassword = ref(false);
const loadError = ref<string | null>(null);

const problems = ref<string[]>([]);
const message = ref<{ kind: 'error' | 'warn'; text: string } | null>(null);
// The gate waiting for a button press (see startDetection)
const detection = ref<{
  lineKey: number;
  gate: Gate;
  deviceKey: number;
  // Reports already received when the detection started
  known: Set<string> | null;
  startedAt: number;
  message: { kind: 'hint' | 'error'; text: string } | null;
} | null>(null);

// Connected devices for the dropdowns, refreshed as the backend rescans (devices plugged or unplugged). While a button
// is detected, its device is opened even if no saved line uses it yet, to read its reports
const detectedModel = computed(() => {
  const deviceKey = detection.value?.deviceKey;
  const device = form.value.devices.find((d) => d.key === deviceKey);
  if (!device) return null;
  const vendorId = parseHex(device.vendorId);
  const productId = parseHex(device.productId);
  if (vendorId === undefined || productId === undefined || Number.isNaN(vendorId) || Number.isNaN(productId)) return null;
  return `${hex(vendorId, 4)}:${hex(productId, 4)}`;
});
const { status: hardwareStatus } = useHardwareStatus(() => (detectedModel.value ? [detectedModel.value] : []));
// One entry per connected device model, replaced only when the list changes: the status is polled every second,
// and re-rendering the editors that often closes the open dropdowns (Windows)
const connectedModels = shallowRef<HidInterface[]>([]);
watch(hardwareStatus, (current) => {
  const models = new Map<string, HidInterface>();
  for (const item of current?.interfaces ?? []) models.set(`${item.vendorId}:${item.productId}`, item);
  const sorted = [...models.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, model]) => model);
  const describe = (list: HidInterface[]) =>
    JSON.stringify(list.map((m) => [m.vendorId, m.productId, m.manufacturer, m.product]));
  if (describe(sorted) !== describe(connectedModels.value)) connectedModels.value = sorted;
});

// The form of config.yaml as it is saved
let savedForm = emptyForm();
const copyOf = (edited: ConfigForm): ConfigForm => JSON.parse(JSON.stringify(edited));
const { state: saveState, dirty: isDirty, saved: savedParts, unsaved, stateOf, wrong, setWrong, flush, fieldLeft, markSaved } = useAutoSave(() => configParts(form.value), save);
/** Whether a part is to be highlighted: of a new line or device, all of it rather than each of its fields. */
function isUnsaved(name: string): boolean {
  const item = name.split('.').slice(0, 2).join('.');
  return unsaved.value.has(name) && (item === name || !unsaved.value.has(item));
}
const part = provideUnsavedParts(isUnsaved, (name) => wrong.value.has(name));
/** Whether the line and the device of a gate are not saved as they are shown: the app does not listen to it yet. */
function isGateUnsaved(line: LineForm, gate: Gate): boolean {
  const places = [`lines.${line.key}.${gate}.`, `lines.${line.key}.enabled`, `devices.${line[gate].deviceKey}.`];
  return [...unsaved.value].some((name) => places.some((place) => name.startsWith(place)));
}
// Back to what is saved: nothing wrong any more
watch(isDirty, (changed) => {
  if (changed) return;
  problems.value = [];
  if (message.value?.kind === 'error') message.value = null;
});
// The problems of the form are those the server found on the last save: not shown while it is being changed
const checking = computed(() => saveState.value === 'pending' || saveState.value === 'saving');

// Whether the devices of each line can record its crossings right now, by line key. Replaced only when it changes,
// for the same reason as connectedModels
type LineStatus = Record<Gate, GateStatus>;
const lineStatuses = shallowRef(new Map<number, LineStatus>());
watch(
  [hardwareStatus, form, unsaved],
  () => {
    const next = new Map<number, LineStatus>(
      form.value.lines.map((line) => [
        line.key,
        {
          start: gateStatus(line, 'start', form.value.devices, hardwareStatus.value, isGateUnsaved(line, 'start')),
          finish: gateStatus(line, 'finish', form.value.devices, hardwareStatus.value, isGateUnsaved(line, 'finish')),
        },
      ]),
    );
    if (JSON.stringify([...next]) !== JSON.stringify([...lineStatuses.value])) lineStatuses.value = next;
  },
  { deep: true, immediate: true },
);
const enabledLines = computed(() => form.value.lines.filter((line) => line.enabled));
const readyLines = computed(
  () => enabledLines.value.filter((line) => GATES.every((gate) => lineStatuses.value.get(line.key)?.[gate].state === 'ready')).length,
);
const hardwareChecked = computed(() => hardwareStatus.value !== null);
const groupedProblems = computed(() => groupProblems(problems.value));
async function load(): Promise<void> {
  try {
    show(await getJson<ConfigFileResponse>('/api/config'));
  } catch (e) {
    loadError.value = errorText(e);
  }
}

/** Shows config.yaml as it is on the disk. */
function show(file: ConfigFileResponse): void {
  stopDetection();
  path.value = file.path;
  modifiedAt.value = file.modifiedAt;
  fileExists.value = file.modifiedAt !== null;
  invalidFile.value = file.config === null && file.content ? { content: file.content, problems: file.problems } : null;
  form.value = file.config ? toForm(file.config) : emptyForm();
  savedForm = copyOf(form.value);
  markSaved();
  problems.value = [];
  loaded.value = true;
  loadError.value = null;
}

/** Follows config.yaml when it is changed outside this page, unless the form has changes not saved yet. */
async function follow(): Promise<void> {
  if (document.visibilityState !== 'visible' || isDirty.value) return;
  const before = modifiedAt.value;
  const file = await getJson<ConfigFileResponse>('/api/config').catch(() => null);
  // Not an answer from before a change made, or saved, meanwhile
  if (!file || isDirty.value || modifiedAt.value !== before) return;
  if (!loaded.value || file.modifiedAt !== before) show(file);
}
const followTimer = setInterval(follow, FOLLOW_MS);

/** The file on disk is invalid: edit it in the form from scratch, which replaces it. */
function startOver(): void {
  if (!confirm(t('config.confirmStartOver'))) return;
  invalidFile.value = null;
  // Nothing of the form is in the file
  savedForm = emptyForm();
  markSaved({});
}

/** Saves the changes that can be: what the server finds wrong is sent as it is saved, and why is shown. */
async function save(): Promise<Parts | 'retry'> {
  const typed = copyOf(form.value);
  const before = savedParts.value!;
  const changed = unitsOf(changedParts(configParts(typed), before));
  const refused = new Set<string>();
  // The problems of the form as it is: those found next come from what was left out
  let found: string[] | null = null;
  setWrong([], {});
  for (;;) {
    const kept = withSavedUnits(typed, savedForm, refused);
    const parts = configParts(kept);
    if (changedParts(parts, before).size === 0) {
      problems.value = found ?? [];
      return before;
    }
    const config = toConfig(kept);
    try {
      ({ modifiedAt: modifiedAt.value } = await putJson<{ modifiedAt: number }>('/api/config', { config, modifiedAt: modifiedAt.value }));
    } catch (e) {
      if (!(e instanceof ApiError)) {
        message.value = { kind: 'error', text: t('config.notSaved', { error: errorText(e) }) };
        return 'retry';
      }
      if (e.status === 409) {
        await load();
        message.value = { kind: 'warn', text: t('config.conflict') };
        return savedParts.value!;
      }
      const left = new Set([...changed].filter((unit) => !refused.has(unit)));
      if (e.status !== 422 || left.size === 0) {
        message.value = { kind: 'error', text: t('config.notSaved', { error: errorText(e) }) };
        problems.value = found ?? [];
        return before;
      }
      if (!found) {
        found = e.problems;
        setWrong(wrongParts(found, typed), configParts(typed));
      }
      for (const unit of refusedUnits(e.problems, kept, left)) refused.add(unit);
      continue;
    }
    const passwordChanged = kept.adminPassword !== savedForm.adminPassword;
    savedForm = kept;
    fileExists.value = true;
    problems.value = found ?? [];
    message.value = null;
    if (passwordChanged) {
      // The browser that sets the password stays unlocked; the others are locked
      await (config.adminPassword === undefined ? checkLock() : unlockAdmin(config.adminPassword)).catch(() => checkLock());
    }
    return parts;
  }
}

function addDevice(): void {
  form.value.devices.push(emptyDevice(t('config.defaultDeviceName', { n: form.value.devices.length + 1 })));
}

/** A new line, on the only device when there is one. */
function addLine(): void {
  const { lines, devices } = form.value;
  lines.push(emptyLine(t('config.defaultLineName', { n: lines.length + 1 }), devices.length === 1 ? devices[0].key : null));
}

function removeLine(index: number): void {
  const name = form.value.lines[index].name || `#${index + 1}`;
  if (!confirm(t('config.confirmRemoveLine', { name }))) return;
  if (detection.value?.lineKey === form.value.lines[index].key) stopDetection();
  form.value.lines.splice(index, 1);
}

function moveLine(index: number, delta: number): void {
  const [line] = form.value.lines.splice(index, 1);
  form.value.lines.splice(index + delta, 0, line);
}

/** Names of the lines that use a device, to show on the device. */
function linesUsing(device: DeviceForm): string[] {
  return form.value.lines
    .filter((line) => GATES.some((gate) => line[gate].deviceKey === device.key))
    .map((line, i) => line.name.trim() || `#${i + 1}`);
}

// ---------------------------------------------------------------------------
// Detection of a button: waits for a press on the device of a gate, and fills the gate's pattern with it
// ---------------------------------------------------------------------------


/**
 * The recent reports of the connected interfaces of a device, oldest first, and why they cannot be read.
 * When the app listens to one of them for the device's rule, only that one counts: the others (e.g. the keyboard
 * interface of a receiver, that Windows does not let the app read) are not the ones its lines use.
 */
function deviceReports(device: DeviceForm): { reports: { path: string; report: RecentReport }[]; failure: string | null; found: boolean } {
  const status = hardwareStatus.value;
  const all = deviceInterfaces(device, status);
  const ruled = all.filter((item) => status?.devices.some((d) => d.path === item.path));
  const interfaces = ruled.length > 0 ? ruled : all;
  const reports: { path: string; report: RecentReport }[] = [];
  let failure: string | null = null;
  for (const item of interfaces) {
    const state = status?.devices.find((d) => d.path === item.path) ?? item.monitor;
    if (state?.state === 'failing') failure = [state.error, state.hint].filter(Boolean).join(' ');
    for (const report of state?.recentReports ?? []) reports.push({ path: item.path, report });
  }
  return { reports, failure: reports.length === 0 ? failure : null, found: interfaces.length > 0 };
}

function startDetection(lineKey: number, gate: Gate): void {
  const line = form.value.lines.find((l) => l.key === lineKey);
  const deviceKey = line?.[gate].deviceKey;
  if (deviceKey == null) return;
  detection.value = { lineKey, gate, deviceKey, known: null, startedAt: Date.now(), message: { kind: 'hint', text: t('line.detectPress') } };
  checkDetection();
}

function stopDetection(): void {
  detection.value = null;
}

function checkDetection(): void {
  const current = detection.value;
  if (!current) return;
  const line = form.value.lines.find((l) => l.key === current.lineKey);
  const device = form.value.devices.find((d) => d.key === current.deviceKey);
  if (!line || !device || line[current.gate].deviceKey !== current.deviceKey) {
    stopDetection();
    return;
  }
  const { reports, failure, found } = deviceReports(device);
  // The reports already there were received before the click
  if (!current.known) {
    current.known = new Set(reports.map(({ path, report }) => reportKey(path, report)));
  }
  const button = findPressedButton(reports, current.known);
  if (button) {
    const gate = line[current.gate];
    gate.reportId = button.reportId === null ? '' : String(button.reportId);
    gate.byteIndex = String(button.byteIndex);
    gate.mask = hex(button.mask, 2);
    gate.value = hex(button.mask, 2);
    stopDetection();
  } else if (Date.now() - current.startedAt > DETECT_TIMEOUT_MS) {
    current.message = { kind: 'error', text: t('line.detectTimeout') };
  } else if (!found && hardwareStatus.value) {
    current.message = { kind: 'error', text: t('line.detectNotConnected') };
  } else if (failure) {
    current.message = { kind: 'error', text: t('line.detectCannotRead', { error: failure }) };
  } else {
    current.message = { kind: 'hint', text: t('line.detectPress') };
  }
}
watch(hardwareStatus, checkDetection);

const route = useRoute();
const router = useRouter();

// Tabs, each with its URL: /config (lines), /config/devices, /config/network, /config/access, /config/folder,
// /config/sponsors, /config/theme. The form stays whole across them: a save writes every tab, but what is wrong. The folder tab is not
// part of the form: the working directory holds config.yaml, so another one is chosen there even when config.yaml is
// invalid. Nor are the sponsors tab (the sponsor images of every competition) and the theme tab (the general theme),
// each change saved at once
const TABS = ['lines', 'devices', 'network', 'access', 'folder', 'sponsors', 'theme'] as const;
// The tabs that are not part of the form: their changes are saved at once
const OWN_TABS: readonly Tab[] = ['folder', 'sponsors', 'theme'];
type Tab = (typeof TABS)[number];
const tab = computed<Tab>(() => (TABS.find((name) => name !== 'lines' && name === route.params.tab) ?? 'lines'));
/** The tab that shows a part of the form (see partialConfig.ts). */
function tabOf(name: string): Tab {
  if (/^lines\b/.test(name)) return 'lines';
  if (/^devices\b/.test(name) || /discovery/i.test(name)) return 'devices';
  return name === 'adminPassword' ? 'access' : 'network';
}
// The editors of the tabs that are not part of the form are only there while shown
const shownState = collectTabStates();
/** Whether the changes of a tab are saved, for its dot: none when config.yaml cannot be read. */
function tabState(name: Tab): TabState | null {
  if (OWN_TABS.includes(name)) return name === tab.value ? shownState.value : 'saved';
  if (invalidFile.value) return null;
  return stateOf((part) => tabOf(part) === name);
}
const tabs = computed(() =>
  TABS.map((name) => ({
    key: name,
    label: t(`config.tabs.${name}`),
    to: { name: 'config', params: name === 'lines' ? {} : { tab: name } },
    state: tabState(name),
  })),
);

/**
 * "Add to configuration" on the Diagnostics page opens /config/devices?add=<vid>:<pid>&name=<product>:
 * adds a device with those IDs, for the user to complete.
 */
function addDeviceFromLink(): void {
  const [vendorId, productId] = String(route.query.add ?? '').split(':');
  if (!vendorId || !productId) return;

  const device = emptyDevice(String(route.query.name || t('config.defaultDeviceName', { n: form.value.devices.length + 1 })));
  device.vendorId = vendorId;
  device.productId = productId;
  form.value.devices.push(device);
  // Done once: a page reload must not add it again
  router.replace({ query: {} });
}

function removeDevice(index: number): void {
  const device = form.value.devices[index];
  const name = device.name || `#${index + 1}`;
  const usedBy = linesUsing(device);
  const question = usedBy.length > 0 ? t('config.confirmRemoveUsed', { name, lines: usedBy.join(', ') }) : t('config.confirmRemove', { name });
  if (!confirm(question)) return;
  if (detection.value?.deviceKey === device.key) stopDetection();
  form.value.devices.splice(index, 1);
}

function moveDevice(index: number, delta: number): void {
  const [device] = form.value.devices.splice(index, 1);
  form.value.devices.splice(index + delta, 0, device);
}

onBeforeRouteLeave(async () => (await flush()) || confirm(t('config.confirmLeave')));
onMounted(async () => {
  await load();
  if (loaded.value && !invalidFile.value) addDeviceFromLink();
});
onUnmounted(() => clearInterval(followTimer));
</script>

<template>
  <main class="page">
    <p v-if="loadError" class="alert error">{{ $t('config.loadError', { error: loadError }) }}</p>

    <template v-if="loaded">
      <p class="muted">
        <span class="mono">{{ path }}</span>
        <HelpMark v-if="!invalidFile" :text="$t('config.rewriteNote')" />
        <span v-if="!fileExists"> · {{ $t('config.fileMissing') }}</span>
        <span v-if="problems.length > 0 && !checking" class="error-text"> · {{ $t('config.problems', problems.length) }}</span>
        <span v-if="!invalidFile && enabledLines.length > 0 && hardwareChecked">
          ·
          <span :class="readyLines === enabledLines.length ? 'ok-text' : 'error-text'" data-testid="lines-ready">
            {{ $t('config.linesReady', { ready: readyLines, total: enabledLines.length }) }}
          </span>
        </span>
      </p>

      <Teleport to="body">
        <Transition name="toast">
          <ToastMessage v-if="message" :kind="message.kind" @close="message = null">
            {{ message.text }}
          </ToastMessage>
        </Transition>
      </Teleport>

      <template v-if="!invalidFile && !OWN_TABS.includes(tab)">
        <ul v-if="groupedProblems.general.length > 0 && !checking" class="alert error problems">
          <li v-for="problem in groupedProblems.general" :key="problem">{{ problem }}</li>
        </ul>
      </template>

      <PageTabs :tabs="tabs" :current="tab" :label="$t('config.tabsLabel')" />

      <section v-if="invalidFile && !OWN_TABS.includes(tab)">
        <div class="alert error">
          <p>{{ $t('config.invalidFile') }}</p>
          <ul>
            <li v-for="problem in invalidFile.problems" :key="problem">{{ problem }}</li>
          </ul>
          <p>{{ $t('config.invalidFileFix') }}</p>
          <button type="button" class="secondary inline" @click="startOver">{{ $t('config.startOver') }}</button>
        </div>
        <pre class="raw">{{ invalidFile.content }}</pre>
      </section>

      <template v-if="!invalidFile">
        <!-- Every panel stays in the page: what is not saved yet is on any of them. A field left is saved at once -->
        <div @change="fieldLeft">
        <section v-show="tab === 'lines'" id="panel-lines" role="tabpanel" aria-labelledby="tab-lines" class="card panel">
          <section>
            <div class="help-corner"><HelpMark :text="$t('config.linesHint')" /></div>
            <p v-if="form.lines.length === 0" class="muted">{{ $t('config.noLine') }}</p>
            <LineEditor
              v-for="(line, index) in form.lines"
              :key="line.key"
              v-model="form.lines[index]"
              :index="index"
              :count="form.lines.length"
              :problems="checking ? [] : (groupedProblems.byLine.get(index) ?? [])"
              :devices="form.devices"
              :status="lineStatuses.get(line.key) ?? null"
              :detecting="detection?.lineKey === line.key ? detection.gate : null"
              :detect-message="detection?.lineKey === line.key ? detection.message : null"
              @remove="removeLine(index)"
              @move="moveLine(index, $event)"
              @detect="startDetection(line.key, $event)"
              @stop-detect="stopDetection"
            />
            <button type="button" class="secondary" @click="addLine">{{ $t('config.addLine') }}</button>
          </section>
        </section>
        <section v-show="tab === 'devices'" id="panel-devices" role="tabpanel" aria-labelledby="tab-devices" class="card panel">
          <section>
            <h2>{{ $t('config.devices') }} <HelpMark :text="$t('config.devicesHint')" /></h2>
            <p v-if="form.devices.length === 0" class="muted">{{ $t('config.noDevice') }}</p>
            <DeviceEditor
              v-for="(device, index) in form.devices"
              :key="device.key"
              v-model="form.devices[index]"
              :index="index"
              :count="form.devices.length"
              :problems="checking ? [] : (groupedProblems.byDevice.get(index) ?? [])"
              :connected-models="connectedModels"
              :used-by="linesUsing(device)"
              @remove="removeDevice(index)"
              @move="moveDevice(index, $event)"
            />
            <button type="button" class="secondary" @click="addDevice">{{ $t('config.addDevice') }}</button>
          </section>
          <section>
            <h2>{{ $t('config.discovery.title') }} <HelpMark :text="$t('config.discovery.hint')" /></h2>
            <label class="switch" v-bind="part('useDiscoveryFilter')">
              <input v-model="form.useDiscoveryFilter" type="checkbox" />
              {{ $t('config.discovery.enable') }}
            </label>
            <div v-if="form.useDiscoveryFilter" class="row">
              <label class="field" v-bind="part('discoveryUsagePage')">
                <span>{{ $t('hid.usagePage') }}</span>
                <input v-model="form.discoveryUsagePage" type="text" inputmode="numeric" class="short" />
              </label>
              <label class="field" v-bind="part('discoveryUsage')">
                <span>{{ $t('hid.usage') }}</span>
                <input v-model="form.discoveryUsage" type="text" inputmode="numeric" class="short" />
              </label>
            </div>
          </section>
        </section>
        <section v-show="tab === 'network'" id="panel-network" role="tabpanel" aria-labelledby="tab-network" class="card panel">
          <section>
            <h2>{{ $t('config.port.title') }}</h2>
            <div class="row">
              <label class="field" v-bind="part('port')">
                <span>{{ $t('config.port.label') }} <HelpMark :text="$t('config.port.hint')" /></span>
                <input v-model="form.port" type="text" inputmode="numeric" class="short" placeholder="3001" />
              </label>
            </div>
          </section>
          <HttpsPanel v-model:use-https="form.useHttps" v-model:port="form.httpsPort" :http-port="form.port" />
          <section>
            <h2>{{ $t('config.sync.title') }} <HelpMark :text="$t('config.sync.hint')" /></h2>
            <label class="switch" v-bind="part('useSync')">
              <input v-model="form.useSync" type="checkbox" />
              {{ $t('config.sync.enable') }}
            </label>
            <div v-if="form.useSync" class="row">
              <label class="field" v-bind="part('syncKey')">
                <span>{{ $t('config.sync.key') }}</span>
                <input v-model="form.syncKey" type="text" :placeholder="$t('config.sync.keyPlaceholder')" />
              </label>
              <label class="field" v-bind="part('syncName')">
                <span>{{ $t('config.sync.name') }}</span>
                <input v-model="form.syncName" type="text" :placeholder="$t('config.sync.namePlaceholder')" />
              </label>
            </div>
          </section>
          <MirrorPanel v-model:enabled="form.useMirror" v-model:url="form.mirrorUrl" v-model:secret="form.mirrorKey" :active="tab === 'network'" />
        </section>
        <section v-show="tab === 'access'" id="panel-access" role="tabpanel" aria-labelledby="tab-access" class="card panel">
          <section>
            <div class="row">
              <label class="field" v-bind="part('adminPassword')">
                <span>{{ $t('config.password.label') }} <HelpMark :text="$t('config.password.hint')" /></span>
                <span class="password">
                  <input
                    v-model="form.adminPassword"
                    :type="showPassword ? 'text' : 'password'"
                    autocomplete="new-password"
                    data-testid="admin-password"
                  />
                  <button type="button" class="secondary inline" :aria-pressed="showPassword" @click="showPassword = !showPassword">
                    {{ showPassword ? $t('config.password.hide') : $t('config.password.show') }}
                  </button>
                </span>
              </label>
            </div>
          </section>
        </section>
        </div>
      </template>
      <section v-if="tab === 'folder'" id="panel-folder" role="tabpanel" aria-labelledby="tab-folder" class="card panel">
        <WorkDirPanel :dirty="isDirty" />
      </section>
      <section v-if="tab === 'sponsors'" id="panel-sponsors" role="tabpanel" aria-labelledby="tab-sponsors" class="card panel">
        <h3>{{ $t('sponsors.folders.all') }} <HelpMark :text="[$t('sponsors.hint'), $t('sponsors.dragHint')]" /></h3>
        <SponsorEditor scope="all" />
      </section>
      <section v-if="tab === 'theme'" id="panel-theme" role="tabpanel" aria-labelledby="tab-theme" class="card panel">
        <ThemeEditor :competition="null" />
      </section>
    </template>

  </main>
</template>

<style scoped>
/* The panel of the current tab, joined to it */
.panel {
  border-top-left-radius: 0;
}
.panel > section + section {
  margin-top: 24px;
}
.panel h2 {
  margin-top: 0;
}
.row {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 16px;
  align-items: flex-end;
  margin-top: 12px;
}
.password {
  display: flex;
  gap: 6px;
  align-items: center;
}
.small {
  font-size: 0.85em;
}
.ok-text {
  color: var(--ok);
}
.error-text {
  color: var(--error);
}
.problems {
  padding-left: 32px;
}
.raw {
  font-family: var(--mono);
  font-size: 0.85em;
  padding: 12px;
  background: var(--code-bg);
  border-radius: 6px;
  overflow-x: auto;
}
button.inline {
  padding: 2px 10px;
}
/* The toast is teleported to <body>, so its transition classes are not scoped */
:global(.toast-enter-active),
:global(.toast-leave-active) {
  transition:
    opacity 0.2s,
    transform 0.2s;
}
:global(.toast-enter-from),
:global(.toast-leave-to) {
  opacity: 0;
  transform: translateY(8px);
}
</style>
