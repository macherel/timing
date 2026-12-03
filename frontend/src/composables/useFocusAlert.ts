import { computed, onMounted, onUnmounted, ref, watch } from 'vue';

/** How the race page alerts that it lost the focus during a run (focusFlash and focusSound of the event settings). */
export interface FocusAlertSettings {
  flash: boolean;
  sound: boolean;
}

// How often the focus is checked besides its events (a window put over the browser does not always send one)
const CHECK_EVERY_MS = 500;
// How often the page beeps, and the title of its tab changes, while it alerts
const BEEP_EVERY_MS = 1000;
const TITLE_EVERY_MS = 700;
const BEEP_HZ = 880;
const BEEP_S = 0.25;

/**
 * Alerts that the page lost the focus while `active` (a participant ready or running): the trigger key and the screen
 * are no longer followed. The page shows `alerting` (and flashes when `flashing`), the title of its tab alternates with
 * `title()` when flashing, and it beeps every second with the sound on, until it is focused again.
 *
 * Browsers only play sound once the page was clicked or typed in: the sound is made ready on the first of them.
 */
export function useFocusAlert(active: () => boolean, settings: () => FocusAlertSettings, title: () => string) {
  const focused = ref(true);
  const check = () => (focused.value = document.visibilityState === 'visible' && document.hasFocus());

  const alerting = computed(() => active() && !focused.value);
  const flashing = computed(() => alerting.value && settings().flash);
  const beeping = computed(() => alerting.value && settings().sound);

  let audio: AudioContext | null = null;
  function readyAudio(): void {
    if (typeof AudioContext === 'undefined') return;
    audio ??= new AudioContext();
    if (audio.state === 'suspended') audio.resume().catch(() => {});
  }
  function beep(): void {
    if (!audio || audio.state !== 'running') return;
    const start = audio.currentTime;
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.type = 'square';
    oscillator.frequency.value = BEEP_HZ;
    gain.gain.setValueAtTime(0.15, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + BEEP_S);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start(start);
    oscillator.stop(start + BEEP_S);
  }

  let beepTimer: ReturnType<typeof setInterval> | undefined;
  watch(beeping, (on) => {
    clearInterval(beepTimer);
    if (!on) return;
    beep();
    beepTimer = setInterval(beep, BEEP_EVERY_MS);
  });

  // The title of the tab alternates with the alert, then comes back (the page is not left meanwhile)
  let titleTimer: ReturnType<typeof setInterval> | undefined;
  let pageTitle = '';
  function restoreTitle(): void {
    if (document.title === title()) document.title = pageTitle;
  }
  watch(flashing, (on) => {
    clearInterval(titleTimer);
    restoreTitle();
    if (!on) return;
    const toggle = () => {
      if (document.title === title()) document.title = pageTitle;
      else {
        pageTitle = document.title;
        document.title = title();
      }
    };
    toggle();
    titleTimer = setInterval(toggle, TITLE_EVERY_MS);
  });

  let checkTimer: ReturnType<typeof setInterval> | undefined;
  onMounted(() => {
    check();
    window.addEventListener('focus', check);
    window.addEventListener('blur', check);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('pointerdown', readyAudio, true);
    window.addEventListener('keydown', readyAudio, true);
    checkTimer = setInterval(check, CHECK_EVERY_MS);
  });
  onUnmounted(() => {
    window.removeEventListener('focus', check);
    window.removeEventListener('blur', check);
    document.removeEventListener('visibilitychange', check);
    window.removeEventListener('pointerdown', readyAudio, true);
    window.removeEventListener('keydown', readyAudio, true);
    clearInterval(checkTimer);
    clearInterval(beepTimer);
    clearInterval(titleTimer);
    restoreTitle();
    audio?.close().catch(() => {});
  });

  return { alerting, flashing };
}
