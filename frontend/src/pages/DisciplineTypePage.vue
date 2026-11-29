<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router';
import DisciplineSettingsForm, { type SettingsSection } from '../components/discipline/DisciplineSettingsForm.vue';
import PageTabs from '../components/PageTabs.vue';

/**
 * The settings of a type of discipline (/types/edit/<type>, or /types/new for a new one), in the tabs of the settings
 * of a discipline but the lock and data ones: the period and access belong to each event. Saving or cancelling goes
 * back to the list of the types; leaving another way with unsaved changes asks first.
 */
const TABS = ['settings', 'advanced', 'export'] as const;
type Tab = (typeof TABS)[number];
const SECTIONS: Record<Tab, SettingsSection> = { settings: 'basic', advanced: 'advanced', export: 'export' };

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
// The type, null for a new one
const typeName = computed(() => (typeof route.params.type === 'string' ? route.params.type : null));
const tab = computed<Tab>(() => TABS.find((name) => name !== 'settings' && name === route.params.tab) ?? 'settings');
const tabs = computed(() => TABS.map((name) => ({ key: name, label: t(`disciplineConfig.tabs.${name}`), to: tabRoute(name) })));

function tabRoute(name: Tab) {
  const tabParam = name === 'settings' ? {} : { tab: name };
  return typeName.value === null
    ? { name: 'newDisciplineType', params: tabParam }
    : { name: 'disciplineType', params: { type: typeName.value, ...tabParam } };
}

function showSection(wanted: SettingsSection): void {
  const name = TABS.find((candidate) => SECTIONS[candidate] === wanted);
  if (name) router.replace(tabRoute(name));
}

const form = ref<InstanceType<typeof DisciplineSettingsForm> | null>(null);
let discarding = false;
onBeforeRouteLeave(() => discarding || !form.value?.dirty || confirm(t('config.confirmLeave')));

function onDone(): void {
  discarding = true;
  router.push({ name: 'disciplineTypes' });
}

function onBeforeUnload(event: BeforeUnloadEvent): void {
  if (form.value?.dirty) event.preventDefault();
}
onMounted(() => window.addEventListener('beforeunload', onBeforeUnload));
onUnmounted(() => window.removeEventListener('beforeunload', onBeforeUnload));
</script>

<template>
  <main class="page settings-page">
    <h2>{{ typeName === null ? $t('disciplineTypes.newTitle') : $t('disciplineTypes.title', { type: typeName }) }}</h2>
    <PageTabs :tabs="tabs" :current="tab" :label="$t('disciplineConfig.tabsLabel')" />
    <section :id="`panel-${tab}`" role="tabpanel" :aria-labelledby="`tab-${tab}`" class="card">
      <DisciplineSettingsForm
        ref="form"
        :key="typeName ?? ''"
        for-type
        :type-name="typeName"
        :section="SECTIONS[tab]"
        @done="onDone"
        @show-section="showSection"
      />
    </section>
  </main>
</template>

<style scoped>
.settings-page {
  max-width: 760px;
}
.card {
  border-top-left-radius: 0;
}
</style>
