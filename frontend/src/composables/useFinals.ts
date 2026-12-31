import { ref, watch } from 'vue';
import type { Finals, FinalsResponse, ServerMessage } from '../types';
import { competitionName, event, eventExists } from '../selection';
import { t } from '../i18n';
import { readPageData } from '../pageData';

/**
 * The finals of the selected event (null: it is won by its ranking), loaded again by onFinalsMessage when a result, the
 * settings or the files of an event of the competition change: the finalists come from the ranking of another one.
 */
export function useFinals() {
  const finals = ref<Finals | null>(null);
  const error = ref<string | null>(null);
  let request = 0;

  async function loadFinals(): Promise<void> {
    const current = ++request;
    if (!eventExists.value) {
      finals.value = null;
      return;
    }
    try {
      const { ok, status, body } = await readPageData<FinalsResponse>(`/api/competitions/${encodeURIComponent(competitionName.value)}/${encodeURIComponent(event.value)}/finals`);
      if (!ok) throw new Error(`HTTP ${status}`);
      if (current !== request) return;
      finals.value = body.finals;
      error.value = null;
    } catch (e) {
      if (current === request) error.value = t('finals.loadError', { error: e instanceof Error ? e.message : String(e) });
    }
  }

  function onFinalsMessage(message: ServerMessage): void {
    if (
      (message.type === 'RUN_RESULT' || message.type === 'RESULT_UPDATE' || message.type === 'SETTINGS_UPDATE' || message.type === 'SYNC_UPDATE') &&
      message.competition === competitionName.value
    ) {
      loadFinals();
    }
  }

  watch(
    [competitionName, event, eventExists],
    () => {
      // Not those of the event shown before, while these load
      finals.value = null;
      loadFinals();
    },
    { immediate: true },
  );
  return { finals, error, loadFinals, onFinalsMessage };
}
