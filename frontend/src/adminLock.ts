import { computed, ref } from 'vue';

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
    const response = await fetch(`/api/admin/lock${token ? `?token=${encodeURIComponent(token)}` : ''}`);
    if (!response.ok) return;
    const state: { protected: boolean; unlocked: boolean; remote: boolean } = await response.json();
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
  const response = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...(token ? { 'X-Admin-Token': token } : {}) },
    body: JSON.stringify(body),
  });
  if (response.ok) return;
  // Locked since this page was opened (e.g. the app restarted): the page follows
  if (response.status === 403) await checkLock();
  const answer = await response.json().catch(() => null);
  throw new Error(answer?.problems?.join(' ') ?? `HTTP ${response.status}`);
}

/** Sends the password typed. False when it is wrong. */
export async function unlockAdmin(password: string): Promise<boolean> {
  const response = await fetch('/api/admin/unlock', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  if (response.status === 401) return false;
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const { token } = await response.json();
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
