import { ref } from 'vue';
import { t } from './i18n';

/** Set once the app is closed (from this page or another one): the page says so, as it can do nothing more. */
export const appStopped = ref(false);

/**
 * The app stops: the window closes when the browser allows it (only a window opened by a script can be closed),
 * otherwise the page says the app is stopped and the window can be closed.
 */
export function onAppStopped(): void {
  appStopped.value = true;
  window.close();
}

/**
 * Closes the app, after a confirmation (a second one while a participant is ready or running: their run is lost).
 * Returns an error message, or null.
 */
export async function quitApp(): Promise<string | null> {
  if (!confirm(t('quit.confirm'))) return null;
  try {
    let response = await fetch('/api/shutdown', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    if (response.status === 409) {
      if (!confirm(t('quit.confirmRunActive'))) return null;
      response = await fetch('/api/shutdown', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force: true }),
      });
    }
    if (!response.ok) return t('quit.error', { error: `HTTP ${response.status}` });
    onAppStopped();
    return null;
  } catch (e) {
    return t('quit.error', { error: e instanceof Error ? e.message : String(e) });
  }
}
