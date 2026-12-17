import { ref, watch, type Ref } from 'vue';
import type { PortraitsResponse, ServerMessage } from '../types';

/**
 * The portraits of the participants of an event, as the URL of each one by bib, loaded again by onPortraitsMessage when
 * they change (from a page or by the sync). Empty for no event.
 */
export function usePortraits(competition: Ref<string | null>, event: Ref<string | null>) {
  const portraits = ref(new Map<string, string>());
  let request = 0;

  async function loadPortraits(): Promise<void> {
    const current = ++request;
    if (!competition.value || !event.value) {
      portraits.value = new Map();
      return;
    }
    try {
      const response = await fetch(`/api/competitions/${encodeURIComponent(competition.value)}/${encodeURIComponent(event.value)}/portraits`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body: PortraitsResponse = await response.json();
      if (current === request) portraits.value = new Map(body.portraits.map(({ bib, url }) => [bib, url]));
    } catch {
      // Without portraits, the generic ones are shown
      if (current === request) portraits.value = new Map();
    }
  }

  function onPortraitsMessage(message: ServerMessage): void {
    if (message.type === 'PORTRAITS_UPDATE' && message.competition === competition.value && message.event === event.value) loadPortraits();
  }

  watch([competition, event], loadPortraits, { immediate: true });
  return { portraits, loadPortraits, onPortraitsMessage };
}
