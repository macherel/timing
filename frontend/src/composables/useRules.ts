import { ref, watch, type Ref } from 'vue';
import type { Rules, RulesResponse, ServerMessage } from '../types';

/**
 * The rules of an event, loaded again by onRulesMessage when they change (from a page, or copied by the sync). null for
 * none, or no event.
 */
export function useRules(competition: Ref<string | null>, event: Ref<string | null>) {
  const rules = ref<Rules | null>(null);
  const loaded = ref(false);
  let request = 0;

  async function loadRules(): Promise<void> {
    const current = ++request;
    if (!competition.value || !event.value) {
      rules.value = null;
      loaded.value = true;
      return;
    }
    try {
      const response = await fetch(`/api/competitions/${encodeURIComponent(competition.value)}/${encodeURIComponent(event.value)}/rules`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body: RulesResponse = await response.json();
      if (current === request) rules.value = body.rules;
    } catch {
      if (current === request) rules.value = null;
    } finally {
      if (current === request) loaded.value = true;
    }
  }

  function onRulesMessage(message: ServerMessage): void {
    const here = 'competition' in message && message.competition === competition.value && 'event' in message && message.event === event.value;
    if (here && (message.type === 'RULES_UPDATE' || message.type === 'SYNC_UPDATE')) loadRules();
  }

  watch([competition, event], loadRules, { immediate: true });
  return { rules, loaded, loadRules, onRulesMessage };
}
