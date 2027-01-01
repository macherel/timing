<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router';
import EventSettingsForm, { type SettingsSection } from '../components/event/EventSettingsForm.vue';
import type { TabState } from '../composables/useAutoSave';
import { collectTabStates } from '../composables/useTabStates';
import PageTabs from '../components/PageTabs.vue';
import RulesSettings from '../components/event/RulesSettings.vue';

/**
 * The settings of a type of event (/types/edit/<type>, or /types/new for a new one), in the tabs of the settings
 * of an event that a type keeps: the period and access belong to each competition. A new type is added once it has a name,
 * then each change is saved a moment later, as its rules, on their own tab. Leaving with a change that cannot be saved asks
 * first.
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
const tabs = computed(() => TABS.map((name) => ({ key: name, label: t(`eventConfig.tabs.${name}`), to: tabRoute(name), state: stateOf(name) })));

function tabRoute(name: Tab) {
  const tabParam = name === 'settings' ? {} : { tab: name };
  return typeName.value === null
    ? { name: 'newEventType', params: tabParam }
    : { name: 'eventType', params: { type: typeName.value, ...tabParam } };
}

const form = ref<InstanceType<typeof EventSettingsForm> | null>(null);
const rules = ref<InstanceType<typeof RulesSettings> | null>(null);
// The editors of the other tabs are only there while shown
const shownState = collectTabStates();
/** Whether the changes of a tab are saved, for its dot: none for a new type not added yet. */
function stateOf(name: Tab): TabState | null {
  const section = SECTIONS[name];
  if (section) return form.value?.sectionState(section) ?? null;
  if (typeName.value === null) return null;
  return name === tab.value ? shownState.value : 'saved';
}
// A new type just added is on the same page, at its own address
let named: string | null = null;
onBeforeRouteLeave(
  async (to) =>
    (named !== null && to.params.type === named) ||
    [await (form.value?.save() ?? true), await (rules.value?.save() ?? true)].every(Boolean) ||
    confirm(t('config.confirmLeave')),
);

/** The type was added, or its name changed: the page goes on at its address. */
function onNamed(name: string): void {
  named = name;
  router.replace({ name: 'eventType', params: { ...route.params, type: name } });
}
</script>

<template>
  <main class="page settings-page">
    <p><RouterLink :to="{ name: 'eventTypes' }">← {{ $t('pages.eventTypes') }}</RouterLink></p>
    <h2>{{ typeName === null ? $t('eventTypes.newTitle') : $t('eventTypes.title', { type: typeName }) }}</h2>
    <PageTabs :tabs="tabs" :current="tab" :label="$t('eventConfig.tabsLabel')" />
    <!-- Kept while the rules are shown, so its changes are not lost -->
    <section v-show="section" :id="`panel-${section ? tab : 'settings'}`" role="tabpanel" :aria-labelledby="`tab-${tab}`" class="card">
      <EventSettingsForm
        ref="form"
        for-type
        :type-name="typeName"
        :section="section ?? 'basic'"
        @named="onNamed"
      />
    </section>
    <section v-if="tab === 'rules'" id="panel-rules" role="tabpanel" aria-labelledby="tab-rules" class="card">
      <RulesSettings v-if="typeName !== null" ref="rules" :key="typeName" :event-type="typeName" />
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
