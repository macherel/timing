import type { IncomingMessage, Server as HTTPServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { messagesForOthers } from '../services/openCompetitions.js';
import type { ClientMessage, ServerMessage, Viewing } from '../shared/messages.js';
import { stripBasePath } from '../utils/basePath.js';
import { notifyActivityChange } from '../utils/localChanges.js';
import { createLogger } from '../utils/logger.js';
import { isLocalRequest, isSameOrigin } from '../utils/networkAccess.js';
import { objectOf } from '../utils/unknown.js';

const log = createLogger('WebSocket');

let wss: WebSocketServer | null = null;

// The competition, event, line and selected participant each connected race page shows
const views = new Map<WebSocket, Viewing>();
// The pages of the other computers of the network, which only hear about the open competitions
const others = new Set<WebSocket>();
// Their messages, prepared one after the other to keep their order
let othersQueue: Promise<void> = Promise.resolve();

/** What the race pages connected now show, without duplicates. */
export function getViewing(): Viewing[] {
    const key = (view: Viewing) => `${view.competition}\n${view.event}\n${view.line ?? ''}\n${view.participant?.bib ?? ''}`;
    const unique = new Map([...views.values()].map((view) => [key(view), view]));
    return [...unique.values()];
}

const isParticipant = (value: unknown): value is { bib: string; name: string; alone?: unknown } =>
    typeof objectOf(value).bib === 'string' && typeof objectOf(value).name === 'string';

function onClientMessage(ws: WebSocket, data: unknown): void {
    let message: ClientMessage;
    try {
        message = JSON.parse(String(data));
    } catch {
        return;
    }
    if (message?.type !== 'VIEWING') return;
    if (typeof message.competition === 'string' && typeof message.event === 'string' && message.competition && message.event) {
        const participant = isParticipant(message.participant)
            ? { bib: message.participant.bib, name: message.participant.name, ...(message.participant.alone === true ? { alone: true } : {}) }
            : null;
        const line = typeof message.line === 'string' && message.line ? message.line : null;
        views.set(ws, { competition: message.competition, event: message.event, line, participant });
    } else {
        views.delete(ws);
    }
    notifyActivityChange();
}

/**
 * Starts the WebSocket server on the existing HTTP server (same port), below the base path of the app.
 */
export function setupWebSocketServer(basePath = ''): { attach: (httpServer: HTTPServer) => void } {
    // One server for the connections of every HTTP server (HTTP and HTTPS), which give it their upgrades
    wss = new WebSocketServer({ noServer: true });
    const server = wss;

    server.on('connection', (ws: WebSocket, request: IncomingMessage) => {
        log.info('Frontend client connected');
        // The live and results pages of the other computers only listen
        if (isLocalRequest(request)) ws.on('message', (data) => onClientMessage(ws, data));
        else others.add(ws);
        ws.on('close', () => {
            log.info('Frontend client disconnected');
            others.delete(ws);
            if (views.delete(ws)) notifyActivityChange();
        });
        ws.on('error', (error) => log.error('Client error:', error));
    });

    log.info('WebSocket server ready');
    return {
        attach: (httpServer) =>
            httpServer.on('upgrade', (request, socket, head) => {
                // A page of another website: browsers let it connect, unlike its HTTP requests
                if (!isSameOrigin(request)) {
                    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
                    return;
                }
                if (!stripBasePath(basePath, request)) {
                    socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
                    return;
                }
                server.handleUpgrade(request, socket, head, (ws) => server.emit('connection', ws, request));
            }),
    };
}

// Hears every message to the pages (the publication on the public mirror, see publishService.ts)
let broadcastListener: ((message: ServerMessage) => void) | null = null;
export function onBroadcast(listener: ((message: ServerMessage) => void) | null): void {
    broadcastListener = listener;
}

/**
 * Sends a message to all connected frontend clients.
 */
export function broadcastToUI(message: ServerMessage): void {
    broadcastListener?.(message);
    if (!wss) {
        log.warn('Attempted to broadcast before server initialization.');
        return;
    }

    const payload = JSON.stringify(message);
    wss.clients.forEach((client) => {
        if (client.readyState === WebSocket.OPEN && !others.has(client)) {
            client.send(payload);
        }
    });
    if (others.size === 0) return;
    othersQueue = othersQueue
        // As it was when it was sent, whatever changed meanwhile
        .then(() => messagesForOthers(JSON.parse(payload)))
        .then((messages) => {
            for (const client of others) {
                if (client.readyState !== WebSocket.OPEN) continue;
                for (const shown of messages) client.send(JSON.stringify(shown));
            }
        })
        .catch((error) => log.error('Cannot send a message to the other computers:', error));
}
