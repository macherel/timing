<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router';
import EventSettingsForm, { type SettingsSection } from '../components/event/EventSettingsForm.vue';
import PageTabs from '../components/PageTabs.vue';
import RulesSettings from '../components/event/RulesSettings.vue';

/**
 * The settings of a type of event (/types/edit/<type>, or /types/new for a new one), in the tabs of the settings
 * of an event that a type keeps: the period and access belong to each competition. Its rules, on their own tab, are saved at once, once the type exists.
 * Saving or cancelling the settings goes
 * back to the list of the types; leaving another way with unsaved changes asks first.
 */
const TABS = ['settings', 'advanced', 'export', 'rules'] as const;
type Tab = (typeof TABS)[number];
const SECTIONS: Partial<Record<Tab, SettingsSection>> = { settings: 'basic', advanced: 'advanced', export: 'export' };

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
// The type, null for a new one
const typeName = computed(() => (typeof route.params.type === 'string' ? route.params.type : null));
const tab = computed<Tab>(() => TABS.find((name) => name !== 'settings' && name === route.params.tab) ?? 'settings');
const section = computed(() => SECTIONS[tab.value] ?? null);
const tabs = computed(() => TABS.map((name) => ({ key: name, label: t(`eventConfig.tabs.${name}`), to: tabRoute(name) })));

function tabRoute(name: Tab) {
  const tabParam = name === 'settings' ? {} : { tab: name };
  return typeName.value === null
    ? { name: 'newEventType', params: tabParam }
    : { name: 'eventType', params: { type: typeName.value, ...tabParam } };
}

function showSection(wanted: SettingsSection): void {
  const name = TABS.find((candidate) => SECTIONS[candidate] === wanted);
  if (name) router.replace(tabRoute(name));
}

const form = ref<InstanceType<typeof EventSettingsForm> | null>(null);
let discarding = false;
onBeforeRouteLeave(() => discarding || !form.value?.dirty || confirm(t('config.confirmLeave')));

function onDone(): void {
  discarding = true;
  router.push({ name: 'eventTypes' });
}

function onBeforeUnload(event: BeforeUnloadEvent): void {
  if (form.value?.dirty) event.preventDefault();
}
onMounted(() => window.addEventListener('beforeunload', onBeforeUnload));
onUnmounted(() => window.removeEventListener('beforeunload', onBeforeUnload));
</script>

<template>
  <main class="page settings-page">
    <h2>{{ typeName === null ? $t('eventTypes.newTitle') : $t('eventTypes.title', { type: typeName }) }}</h2>
    <PageTabs :tabs="tabs" :current="tab" :label="$t('eventConfig.tabsLabel')" />
    <!-- Kept while the rules are shown, so its changes are not lost -->
    <section v-show="section" :id="`panel-${section ? tab : 'settings'}`" role="tabpanel" :aria-labelledby="`tab-${tab}`" class="card">
      <EventSettingsForm
        ref="form"
        :key="typeName ?? ''"
        for-type
        :type-name="typeName"
        :section="section ?? 'basic'"
        @done="onDone"
        @show-section="showSection"
      />
    </section>
    <section v-if="tab === 'rules'" id="panel-rules" role="tabpanel" aria-labelledby="tab-rules" class="card">
      <RulesSettings v-if="typeName !== null" :key="typeName" :event-type="typeName" />
      <p v-else class="muted" data-testid="rules-new-type">{{ $t('rules.newType') }}</p>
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
