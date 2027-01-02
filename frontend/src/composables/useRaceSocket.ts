import { onMounted, onUnmounted, ref } from 'vue';
import { appUrl } from '../basePath';
import type { RaceUpdateMessage, ServerMessage } from '../types';
import { appStopped, onAppStopped } from '../shutdown';

const RECONNECT_DELAY_MS = 2000;
const EVENTS_KEPT = 100;

function getWebSocketUrl(): string {
  // In dev mode the backend runs separately, on port 3001 of the computer that serves the page (also when it is
  // opened from another computer of the network, see npm run dev:lan)
  if (import.meta.env.DEV) {
    return `ws://${window.location.hostname}:3001${appUrl('/')}`;
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}${appUrl('/')}`;
}

/**
 * Connects to the backend WebSocket, reconnects when it drops, and keeps the latest race events (newest first).
 * `onMessage` receives every message; `onConnect` runs on each (re)connection, to reload state missed meanwhile.
 */
export function useRaceSocket(options: { onMessage?: (message: ServerMessage) => void; onConnect?: () => void } = {}) {
  const connected = ref(false);
  const events = ref<RaceUpdateMessage[]>([]);
  let socket: WebSocket | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  function connect(): void {
    socket = new WebSocket(getWebSocketUrl());
    socket.onopen = () => {
      connected.value = true;
      options.onConnect?.();
    };
    socket.onclose = () => {
      connected.value = false;
      if (!stopped && !appStopped.value) reconnectTimer = setTimeout(connect, RECONNECT_DELAY_MS);
    };
    socket.onmessage = (event) => {
      const message: ServerMessage = JSON.parse(event.data);
      // Another working directory: its competitions, lines and settings replace everything the page shows
      if (message.type === 'WORK_DIR_CHANGED') {
        window.location.reload();
        return;
      }
      // The app was closed from a page: it stops right after
      if (message.type === 'SHUTDOWN') {
        onAppStopped();
        return;
      }
      if (message.type === 'RACE_UPDATE') {
        events.value = [message, ...events.value].slice(0, EVENTS_KEPT);
      }
      options.onMessage?.(message);
    };
  }

  onMounted(connect);
  onUnmounted(() => {
    stopped = true;
    clearTimeout(reconnectTimer);
    socket?.close();
  });

  /** Sends a message to the backend, when connected (e.g. the competition and event shown, see onConnect). */
  function send(message: unknown): void {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  }

  return { connected, events, clear: () => (events.value = []), send };
}
