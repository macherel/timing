import { ref, watch, type Ref } from 'vue';
import { eventPath, getJson } from '../api';
import { appUrl } from '../basePath';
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
      const body = await getJson<PortraitsResponse>(eventPath(competition.value, event.value, 'portraits'));
      if (current === request) portraits.value = new Map(body.portraits.map(({ bib, url }) => [bib, appUrl(url)]));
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
