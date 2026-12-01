import { spawn, type ChildProcess } from 'child_process';
import fs from 'fs';
import path from 'path';
import { createLogger, errorMessage } from './logger.js';
import { openBrowser } from './openBrowser.js';
import { shutdown } from './shutdown.js';
import { userSettingsDir } from './workDir.js';

const log = createLogger('Window');

// A browser that ends this soon after being started handed the window over to one already running with the same
// profile (exit code 0), or could not start (another code): the app keeps running
const HANDOVER_MS = 5000;

let window: ChildProcess | null = null;

/**
 * The browser that shows the app in its own window ("app mode": no address bar nor tabs): TIMING_BROWSER (a path,
 * or "default" for the default browser), else Microsoft Edge (always there on Windows), Google Chrome or Chromium.
 * Null: none, the default browser is used.
 */
function appBrowser(): string | null {
    const chosen = process.env.TIMING_BROWSER;
    if (chosen) return chosen === 'default' ? null : chosen;
    if (process.platform === 'win32') {
        const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter((root): root is string => !!root);
        const programs = ['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe', 'Chromium\\Application\\chrome.exe'];
        for (const program of programs) {
            for (const root of roots) {
                const file = path.join(root, program);
                if (fs.existsSync(file)) return file;
            }
        }
        return null;
    }
    if (process.platform === 'darwin') {
        const apps = ['Microsoft Edge.app/Contents/MacOS/Microsoft Edge', 'Google Chrome.app/Contents/MacOS/Google Chrome', 'Chromium.app/Contents/MacOS/Chromium'];
        return apps.map((app) => path.join('/Applications', app)).find((file) => fs.existsSync(file)) ?? null;
    }
    const names = ['microsoft-edge', 'microsoft-edge-stable', 'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'];
    const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
    for (const name of names) {
        for (const dir of dirs) {
            const file = path.join(dir, name);
            try {
                fs.accessSync(file, fs.constants.X_OK);
                return file;
            } catch {
                // Not there
            }
        }
    }
    return null;
}

/**
 * Shows the app in its own window: a Chromium-based browser in app mode, with a profile of its own (kept in the
 * settings of the user, so the window keeps its size and the pages their choices across updates). The app owns this
 * browser: closing the window stops the app, and stopping the app closes the window (closeAppWindow; on Windows, the
 * system also ends it when the app ends, even on a crash). Without such a browser, the default browser opens.
 */
export function openAppWindow(url: string): void {
    const browser = appBrowser();
    if (!browser) {
        log.info('No Edge, Chrome or Chromium found: the app opens in the default browser.');
        openBrowser(url);
        return;
    }
    const profile = path.join(userSettingsDir(), 'browser');
    const startedAt = Date.now();
    let child: ChildProcess;
    try {
        child = spawn(
            browser,
            [
                `--app=${url}`,
                `--user-data-dir=${profile}`,
                '--no-first-run',
                '--no-default-browser-check',
                // Ended with the app: no "restore pages" bubble at the next start
                '--hide-crash-restore-bubble',
                '--disable-session-crashed-bubble',
                '--window-size=1280,860',
            ],
            { stdio: 'ignore' },
        );
    } catch (error) {
        log.warn(`${browser} cannot be started (${errorMessage(error)}): the app opens in the default browser.`);
        openBrowser(url);
        return;
    }
    window = child;
    log.info(`App window opened with ${browser}.`);
    child.on('error', (error) => {
        log.warn(`${browser} cannot be started (${errorMessage(error)}): the app opens in the default browser.`);
        window = null;
        openBrowser(url);
    });
    child.on('exit', (code) => {
        if (window !== child) return;
        window = null;
        if (Date.now() - startedAt < HANDOVER_MS) {
            // Exit code 0: an app window of this profile is already open, it shows the app
            if (code !== 0) {
                log.warn(`${browser} ended at once (code ${code}): the app opens in the default browser.`);
                openBrowser(url);
            }
            return;
        }
        shutdown('The app window was closed');
    });
}

/** Closes the app window, if the app opened one (see openAppWindow). */
export function closeAppWindow(): void {
    const child = window;
    window = null;
    if (child && child.exitCode === null) child.kill();
}
