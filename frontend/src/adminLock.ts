import { computed, ref } from 'vue';
import { ApiError, getJson, postJson, putJson } from './api';

/**
 * The administration lock (adminPassword in config.yaml): while it is locked, the menu hides the administration pages,
 * the competition switcher hides the event settings, and the administration URLs lead to the race page.
 *
 * Unlocking gives a token from the server, remembered by this browser. The server says whether it still unlocks:
 * changing the password or restarting the app locks every browser again.
 *
 * Opened from another computer of the network, the app only has the live and results pages: the server refuses the rest,
 * and the administration is locked there without a way to unlock it.
 */

const STORAGE_KEY = 'timing.adminToken';

// Whether config.yaml has a password, and whether this browser typed it. Unknown until the first check
const isProtected = ref(false);
const unlocked = ref(true);
const remote = ref(false);
// Whether the server was asked, so the menu does not show for an instant on another computer
const checked = ref(false);
export const lockChecked = computed(() => checked.value);

/** Whether the page is opened from another computer than the one the app runs on. */
export const remoteViewer = computed(() => remote.value);
/** Whether the administration can be locked and unlocked with the password. */
export const lockProtected = computed(() => isProtected.value && !remote.value);
export const adminLocked = computed(() => remote.value || (isProtected.value && !unlocked.value));

function storedToken(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function storeToken(token: string | null): void {
  try {
    if (token === null) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, token);
  } catch {
    // Private mode or storage blocked: unlocked until the page is reloaded
  }
}

let memoryToken: string | null = null;

/** Asks the server whether a password is set and whether this browser is unlocked. Keeps the state on failure. */
export async function checkLock(): Promise<void> {
  const token = memoryToken ?? storedToken();
  try {
    const query = token ? `?token=${encodeURIComponent(token)}` : '';
    const state = await getJson<{ protected: boolean; unlocked: boolean; remote: boolean }>(`/api/admin/lock${query}`);
    isProtected.value = state.protected;
    unlocked.value = state.unlocked;
    remote.value = state.remote;
  } catch {
    // Server unreachable: keep the current state
  } finally {
    checked.value = true;
  }
}

/** A change that the server only makes while the administration is unlocked (PUT). Throws why when it is refused. */
export async function putAsAdmin(url: string, body: unknown): Promise<void> {
  const token = memoryToken ?? storedToken();
  try {
    await putJson(url, body, token ? { 'X-Admin-Token': token } : {});
  } catch (e) {
    // Locked since this page was opened (e.g. the app restarted): the page follows
    if (e instanceof ApiError && e.status === 403) await checkLock();
    throw e;
  }
}

/** Sends the password typed. False when it is wrong. */
export async function unlockAdmin(password: string): Promise<boolean> {
  let token: string;
  try {
    ({ token } = await postJson<{ token: string }>('/api/admin/unlock', { password }));
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return false;
    throw e;
  }
  memoryToken = token;
  storeToken(token);
  isProtected.value = true;
  unlocked.value = true;
  return true;
}

export function lockAdmin(): void {
  memoryToken = null;
  storeToken(null);
  unlocked.value = false;
}
