import express from 'express';
import { createServer } from 'http';

import apiRouter from './routes/api.js';
import { setupFrontendMiddleware } from './middlewares/frontend.js';
import { setupWebSocketServer } from './websocket/wsServer.js';
import { initHardwareService, stopHardwareService } from './services/hardwareService.js';
import { initSyncService, stopSyncService } from './services/syncService.js';
import { createLogger } from './utils/logger.js';
import { argValue, checkWorkDir } from './utils/workDir.js';
import { closeAppWindow, openAppWindow } from './utils/appWindow.js';
import { onShutdown, shutdown } from './utils/shutdown.js';
import { jsonBody, restrictNetworkAccess } from './utils/networkAccess.js';
import { writesDone } from './services/runService.js';
import { isPort, readConfiguredHttpsPort, readConfiguredPort } from './services/hardware/deviceConfig.js';
import { startHttpsServer } from './services/httpsService.js';

const log = createLogger('Server');
const DEFAULT_PORT = 3001;
const PORT = choosePort();
const HTTPS_PORT = chooseHttpsPort();
// --open: show the app in its own window (or the default browser) once the server listens (used by the packaged
// launchers)
const OPEN_BROWSER = process.argv.includes('--open');
// Open WebSocket connections keep server.close() waiting, so shutdown is forced after this delay
const SHUTDOWN_TIMEOUT_MS = 2000;
// How long the app window may take to close itself at shutdown, before it is closed
const APP_WINDOW_CLOSE_DELAY_MS = 500;

checkWorkDir();

/**
 * The HTTP port, chosen in this order: the --port <n> argument, the PORT environment variable, port in
 * config.yaml, then 3001.
 */
function choosePort(): number {
    const sources: [string, string | undefined][] = [
        ['--port', argValue('--port')],
        ['PORT', process.env.PORT],
    ];
    for (const [source, value] of sources) {
        if (value === undefined || value === '') continue;
        const port = Number(value);
        if (isPort(port)) return port;
        log.error(`${source} "${value}" is not a whole number from 1 to 65535, ignored.`);
    }
    return readConfiguredPort() ?? DEFAULT_PORT;
}

/**
 * The HTTPS port (see httpsService.ts), chosen in this order: the --https-port <n> argument, the HTTPS_PORT environment
 * variable, httpsPort in config.yaml, then the HTTP port + 1. "off" or false (in config.yaml): no HTTPS.
 */
function chooseHttpsPort(): number | null {
    const sources: [string, string | undefined][] = [
        ['--https-port', argValue('--https-port')],
        ['HTTPS_PORT', process.env.HTTPS_PORT],
    ];
    for (const [source, value] of sources) {
        if (value === undefined || value === '') continue;
        if (value === 'off' || value === 'false') return null;
        const port = Number(value);
        if (isPort(port) && port !== PORT) return port;
        log.error(`${source} "${value}" is not a whole number from 1 to 65535 other than the HTTP port, nor off: ignored.`);
    }
    const configured = readConfiguredHttpsPort();
    if (configured === false) return null;
    if (configured !== undefined && configured !== PORT) return configured;
    return PORT < 65535 ? PORT + 1 : null;
}

const app = express();
// The other computers only read the live and results pages
app.use('/api', restrictNetworkAccess);
app.use(jsonBody());
app.use('/api', apiRouter);
setupFrontendMiddleware(app);

// HTTP and WebSocket share the same port, and so do HTTPS and secure WebSocket
const server = createServer(app);
const ws = setupWebSocketServer();
ws.attach(server);

server.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') {
        log.error(`Port ${PORT} is already used, maybe by another copy of the app. Choose another one with port in config.yaml, --port or PORT.`);
    } else {
        log.error(`Cannot listen on port ${PORT}: ${error.message}`);
    }
    process.exit(1);
});

server.listen(PORT, () => {
    log.info(`🚀 Backend listening on http://localhost:${PORT}`);
    initHardwareService();
    initSyncService(PORT);
    if (OPEN_BROWSER) openAppWindow(`http://localhost:${PORT}`);
    if (HTTPS_PORT !== null) secureServer = startHttpsServer(app, HTTPS_PORT, (listening) => ws.attach(listening));
});
let secureServer: ReturnType<typeof startHttpsServer> = null;

// Release the HID devices and watchers on shutdown, once the results being written are written
onShutdown(async () => {
    // The pages were told (SHUTDOWN): they get a moment to close themselves, then the app window is closed
    setTimeout(closeAppWindow, APP_WINDOW_CLOSE_DELAY_MS).unref();
    const exit = () => {
        closeAppWindow();
        process.exit(0);
    };
    stopHardwareService();
    stopSyncService();
    await writesDone();
    secureServer?.close();
    server.close(exit);
    setTimeout(exit, SHUTDOWN_TIMEOUT_MS).unref();
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => shutdown(`Received ${signal}`));
}
