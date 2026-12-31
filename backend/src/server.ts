/**
 * Entry point. The app starts in one of two modes, chosen for good when it starts:
 *
 * - by default, the timing app (timingServer.ts);
 * - with --mirror, the public mirror on the internet of the live and results pages (mirror/server.ts). Nothing of the
 *   timing app is loaded: no devices, administration, sync nor competition folders.
 */
if (process.argv.includes('--mirror')) {
    const { startMirror } = await import('./mirror/server.js');
    await startMirror();
} else {
    await import('./timingServer.js');
}

export {};
