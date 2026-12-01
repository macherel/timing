/**
 * Main script of timing.exe, the launcher of the Windows package: a Node single executable application (see
 * buildWindowsLauncher in package.mjs) with the app icon, which runs the app files beside it.
 *
 *   timing.exe [options]               Starts the timing server and opens it in its own window
 *   timing.exe --console [options]     The same, in this console window, which shows the logs (Ctrl+C stops it)
 *   timing.exe diagnose [options]      Lists HID devices and helps to write triggers (run by diagnose.cmd)
 *
 * Without --console, the server runs without a console window: timing.exe is a console program (diagnose needs one),
 * so it starts itself again, hidden, and ends at once. The logs then go to %APPDATA%\cfm-timing\logs\timing.log
 * (the previous start in timing.previous.log), and an error that stops the server is shown in a message box. The app
 * window is closed with the server (see appWindow.ts), and closing it stops the server.
 *
 * Working directory: data beside the executable, unless TIMING_WORK_DIR, --work-dir or the folder chosen on the
 * Configuration page (saved in the settings of the user, so it survives an update) says otherwise.
 */
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const vm = require('node:vm');

const DATA_DIR = 'data';
const packageDir = path.dirname(process.execPath);
process.env.TIMING_DEFAULT_WORK_DIR = path.join(packageDir, DATA_DIR);

// Set in the hidden copy of timing.exe, with the path of its log file
const HIDDEN_LOG = process.env.TIMING_HIDDEN_LOG;

// argv is [timing.exe, timing.exe, ...arguments]: the scripts read their options from argv.slice(2)
const isDiagnose = process.argv[2] === 'diagnose';
const inConsole = process.argv.includes('--console');
if (!isDiagnose && !inConsole && !HIDDEN_LOG) {
    startHidden();
} else {
    if (isDiagnose) {
        process.argv.splice(2, 1);
    } else {
        process.argv = process.argv.filter((arg) => arg !== '--console');
        process.argv.splice(2, 0, '--open');
        process.on('exit', (code) => {
            if (code === 0) return;
            if (HIDDEN_LOG) showError(HIDDEN_LOG);
            // Double-clicked, the window would close before the error can be read
            else if (process.stdin.isTTY) spawnSync('cmd.exe', ['/d', '/c', 'pause'], { stdio: 'inherit' });
        });
    }
    const script = path.join(packageDir, 'app', 'backend', 'dist', ...(isDiagnose ? ['tools', 'diagnose.js'] : ['server.js']));
    importModule(pathToFileURL(script).href).catch((error) => {
        console.error(error);
        process.exitCode = 1;
    });
}

/**
 * Starts timing.exe again without a console window, its logs written to a file, and ends: the console window that
 * Windows opened for this one closes at once.
 */
function startHidden() {
    const settingsDir = process.env.TIMING_SETTINGS_FILE
        ? path.dirname(process.env.TIMING_SETTINGS_FILE)
        : path.join(process.env.APPDATA || path.join(require('node:os').homedir(), 'AppData', 'Roaming'), 'cfm-timing');
    const logDir = path.join(settingsDir, 'logs');
    const logPath = path.join(logDir, 'timing.log');
    let output = 'ignore';
    try {
        fs.mkdirSync(logDir, { recursive: true });
        if (fs.existsSync(logPath)) fs.renameSync(logPath, path.join(logDir, 'timing.previous.log'));
        output = fs.openSync(logPath, 'a');
    } catch {
        // No log: the app runs all the same
    }
    const child = spawn(process.execPath, process.argv.slice(2), {
        detached: true,
        windowsHide: true,
        stdio: ['ignore', output, output],
        env: { ...process.env, TIMING_HIDDEN_LOG: logPath },
    });
    child.unref();
}

/** Shows in a message box that the server stopped on an error, with the last lines of its log. */
function showError(logPath) {
    let lines = '';
    try {
        lines = fs.readFileSync(logPath, 'utf8').trim().split(/\r?\n/).slice(-6).join('\n');
    } catch {
        // No log to show
    }
    const text = `Timing stopped on an error.\n\n${lines}\n\nLog: ${logPath}`;
    const quoted = `'${text.replace(/'/g, "''")}'`;
    spawnSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show(${quoted}, 'Timing', 'OK', 'Error') | Out-Null`],
        { windowsHide: true },
    );
}

/**
 * In a single executable application, import() only loads built-in modules and require() cannot load the app (an
 * ES module with top-level await): a script compiled with the default loader can import files.
 */
function importModule(url) {
    // Its experimental warning would be the first line in the window
    const emitWarning = process.emitWarning;
    process.emitWarning = () => {};
    try {
        return new vm.Script(`import(${JSON.stringify(url)})`, {
            importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER,
        }).runInThisContext();
    } finally {
        process.emitWarning = emitWarning;
    }
}
