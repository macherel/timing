import fs from 'fs';
import express, { Router, Request, Response, RequestHandler } from 'express';
import { lockState, unlock } from '../services/adminLock.js';
import {
    competitionDir,
    createCompetition,
    CreateError,
    createEvent,
    eventDir,
    listCompetitions,
    listUdaFormats,
    saveCompetitionState,
} from '../services/competitionService.js';
import {
    backupFile,
    eventFile,
    listBackups,
    listEventFiles,
    MAX_UPLOAD_BYTES,
    UploadError,
    writeParticipantFile,
} from '../services/eventFiles.js';
import { loadEventSettings, normalizeEventSettings, saveEventSettings, validateEventSettings } from '../services/eventSettings.js';
import {
    deleteEventType,
    EventTypeError,
    eventTypeRulesDir,
    findEventType,
    loadEventTypes,
    saveEventType,
} from '../services/eventTypes.js';
import { finalsSettingsProblem, loadEventParticipants, loadFinals } from '../services/finals.js';
import {
    configPath,
    parseDevicesConfig,
    readDevicesConfigFile,
    stringifyDevicesConfig,
    validateDevicesConfig,
    writeDevicesConfigFile,
} from '../services/hardware/deviceConfig.js';
import { getHardwareStatus, reloadDevicesConfig } from '../services/hardwareService.js';
import { authorityCertificate, httpsStatus } from '../services/httpsService.js';
import { getLines, isLine, isLineEnabled, isLineReady, SIMULATE_GATES } from '../services/lines.js';
import { isCompetitionOpen, listOpenCompetitions, openInstances } from '../services/openCompetitions.js';
import {
    addParticipant,
    loadEditableParticipants,
    ParticipantEditError,
    type ParticipantInput,
    removeParticipant,
    updateParticipant,
} from '../services/participantEdits.js';
import { deletePortrait, listPortraits, MAX_PORTRAIT_BYTES, PortraitError, portraitPath, savePortrait } from '../services/portraits.js';
import { eventPortraits, eventSponsors, portraitUrl, sponsorImageUrl } from '../services/publicData.js';
import { getPublishStatus } from '../services/publishService.js';
import { handleCrossing } from '../services/raceService.js';
import {
    copyRules,
    deleteRules,
    MAX_RULES_BYTES,
    readRules,
    RulesError,
    rulesPdfPath,
    saveRulesMarkdown,
    saveRulesPdf,
} from '../services/rules.js';
import {
    cancelQualification,
    cancelRun,
    disqualifyAbsent,
    eventStandings,
    forgetMissingResults,
    getLineRuns,
    getRunState,
    isAnyRunActive,
    loadResults,
    prepareRun,
    previewUdaResults,
    qualifyFinalist,
    readResultRows,
    releaseDuelStarts,
    resetResults,
    resetRuns,
    RUN_STATUSES,
    setResultStatus,
    validateRun,
    voidRun,
    writeUdaResults,
} from '../services/runService.js';
import {
    deleteSponsorImage,
    existingSponsorFolder,
    isPlacement,
    listSponsorImages,
    MAX_SPONSOR_BYTES,
    ownZoneSettings,
    placeSponsorImage,
    renameSponsorImage,
    saveSponsorImage,
    setZoneSettings,
    SponsorError,
    sponsorFolder,
    type SponsorFolder,
    sponsorImagePath,
    widerScopes,
    type ZoneChanges,
    zoneSettingProblem,
    zoneSettingsOf,
} from '../services/sponsors.js';
import { SIGNATURE_HEADER } from '../services/syncAuth.js';
import {
    acceptPeerRequest,
    buildManifest,
    getLive,
    getSyncStatus,
    isFolderName,
    onPeerActivity,
    onPeerNotification,
    peerRunOf,
    syncedFilePath,
} from '../services/syncService.js';
import { loadCompetitionTheme, loadGeneralTheme, saveTheme, themeOf, themeProblems } from '../services/theme.js';
import { browseDirectory, changeWorkDir, createDirectory, getWorkDirStatus, WorkDirError } from '../services/workDirService.js';
import { GATES } from '../shared/devicesConfig.js';
import { isManualLine, MANUAL_LINE } from '../shared/manualLines.js';
import type { RunState } from '../shared/messages.js';
import { PLACEMENTS, ZONE_SETTINGS } from '../shared/sponsors.js';
import type { Theme } from '../shared/theme.js';
import { computerName } from '../utils/computerName.js';
import { notifyLocalChange } from '../utils/localChanges.js';
import { createLogger } from '../utils/logger.js';
import { isLocalRequest, rawBody } from '../utils/networkAccess.js';
import { shutdown } from '../utils/shutdown.js';
import { getWorkDir } from '../utils/workDir.js';
import { broadcastToUI } from '../websocket/wsServer.js';

const router = Router();
const log = createLogger('API');

// Every route about a competition: for the other computers of the network, one that is not open does not exist
router.param('competition', async (req: Request, res: Response, next, competition: string) => {
    if (isLocalRequest(req) || (await isCompetitionOpen(competition))) next();
    else res.status(404).json({ problems: ['Unknown competition or event.'] });
});


// Server health check route
router.get('/status', (req: Request, res: Response) => {
    res.json({
        status: 'online',
        uptime: process.uptime(),
        timestamp: Date.now()
    });
});

// The HTTPS server, for the other computers of the network: its port, its addresses, the authority to install on them
router.get('/https', (_req: Request, res: Response) => {
    res.json(httpsStatus());
});

// The certificate of the authority of this computer, to install on the others (404 without HTTPS)
router.get('/https/ca.crt', (_req: Request, res: Response) => {
    const ca = authorityCertificate();
    if (!ca) {
        res.status(404).json({ problems: ['This computer has no HTTPS.'] });
        return;
    }
    res.setHeader('Content-Type', 'application/x-x509-ca-cert');
    res.setHeader('Content-Disposition', 'attachment; filename="timing-ca.crt"');
    res.send(ca);
});

// Device diagnostics: which devices are listening or failing, and why.
// ?monitor=0x046d:0xc548,... also opens these devices (not in the configuration) to show their reports
router.get('/hardware/status', (req: Request, res: Response) => {
    const monitor = typeof req.query.monitor === 'string' ? req.query.monitor.split(',').filter(Boolean) : [];
    res.json(getHardwareStatus(monitor));
});

// Race page: competitions of the working directory, with their events; for the other computers, the open ones only,
// without the directory
router.get('/competitions', async (req: Request, res: Response) => {
    if (isLocalRequest(req)) res.json({ workDir: getWorkDir(), competitions: await listCompetitions() });
    else res.json({ workDir: '', competitions: await listOpenCompetitions() });
});

/** Sends why a competition or event cannot be created, or passes on another error. */
function sendCreateError(res: Response, error: unknown): void {
    if (!(error instanceof CreateError)) throw error;
    res.status(error.status).json({ problems: [error.message] });
}

// Home page (administration): creates a competition, an empty folder
router.post('/competitions', async (req: Request, res: Response) => {
    if (typeof req.body?.name !== 'string') {
        res.status(400).json({ problems: ['name must be a string.'] });
        return;
    }
    try {
        const competition = await createCompetition(req.body.name);
        broadcastToUI({ type: 'COMPETITIONS_UPDATE' });
        res.status(201).json({ competition });
    } catch (error) {
        sendCreateError(res, error);
    }
});

// Home page (administration): creates an event in a competition, a folder with its settings file
router.post('/competitions/:competition/events', async (req: Request, res: Response) => {
    if (typeof req.body?.name !== 'string') {
        res.status(400).json({ problems: ['name must be a string.'] });
        return;
    }
    const competition = String(req.params.competition);
    // The event type whose settings it takes, by name
    const typeName = req.body.type ?? null;
    if (typeName !== null && typeof typeName !== 'string') {
        res.status(400).json({ problems: ['type must be a string or null.'] });
        return;
    }
    const type = typeName === null ? null : await findEventType(typeName);
    if (typeName !== null && !type) {
        res.status(422).json({ problems: ['Unknown event type.'] });
        return;
    }
    try {
        const event = await createEvent(competition, req.body.name, type?.settings);
        // A copy of the rules of the type too
        const [rulesDir, dir] = type ? [await eventTypeRulesDir(type.name), await eventDir(competition, event)] : [null, null];
        if (rulesDir && dir) await copyRules(rulesDir, dir);
        broadcastToUI({ type: 'COMPETITIONS_UPDATE' });
        notifyLocalChange(competition, event);
        res.status(201).json({ competition, event });
    } catch (error) {
        sendCreateError(res, error);
    }
});

// Race page: participants of an event, merged from its CSV files (for finals, the finalists). 404 when the competition or event does not exist
router.get('/competitions/:competition/:event/participants', async (req: Request, res: Response) => {
    const list = await loadEventParticipants(String(req.params.competition), String(req.params.event));
    if (!list) {
        res.status(404).json({ problems: ['Unknown competition or event.'] });
        return;
    }
    res.json(list);
});

// Settings page of an event: its participants as written in their files, to change them by hand
router.get('/competitions/:competition/:event/participants/editable', async (req: Request, res: Response) => {
    const list = await loadEditableParticipants(String(req.params.competition), String(req.params.event));
    if (!list) {
        res.status(404).json({ problems: ['Unknown competition or event.'] });
        return;
    }
    res.json(list);
});

/** The participant of a request body, or null when a field is missing or wrong. */
function participantInput(body: any): ParticipantInput | null {
    const bib = typeof body?.bib === 'number' ? String(body.bib) : body?.bib;
    const fields = body?.fields ?? {};
    const category = body?.category ?? '';
    if (typeof bib !== 'string' || typeof category !== 'string' || typeof fields !== 'object' || Array.isArray(fields)) return null;
    if (!['name', 'firstName', 'lastName'].every((field) => fields[field] === undefined || typeof fields[field] === 'string')) return null;
    return { bib: bib.trim(), fields, category };
}

/**
 * Makes a change to the participants of an event, then sends them back as the editor shows them. The results are
 * kept; the UDA export is written again (it lists the participants), the sync copies the file, and pages get a
 * SYNC_UPDATE message.
 */
async function changeParticipants(req: Request, res: Response, status: 200 | 201, change: () => Promise<void>): Promise<void> {
    const competition = String(req.params.competition);
    const event = String(req.params.event);
    try {
        await change();
    } catch (error) {
        if (!(error instanceof ParticipantEditError)) throw error;
        res.status(error.status).json({ problems: [error.message] });
        return;
    }
    await writeUdaResults(competition, event);
    broadcastToUI({ type: 'SYNC_UPDATE', competition, event });
    notifyLocalChange(competition, event);
    res.status(status).json(await loadEditableParticipants(competition, event));
}

// Settings page of an event: adds a participant by hand, to the file named (else the first one)
router.post('/competitions/:competition/:event/participants', async (req: Request, res: Response) => {
    const input = participantInput(req.body);
    const file = req.body?.file;
    if (!input || (file !== undefined && typeof file !== 'string')) {
        res.status(400).json({ problems: ['bib, fields, category and file must be strings (fields: name, firstName, lastName).'] });
        return;
    }
    await changeParticipants(req, res, 201, () => addParticipant(String(req.params.competition), String(req.params.event), input, file));
});

// Settings page of an event: changes a participant by hand
router.put('/competitions/:competition/:event/participants/:bib', async (req: Request, res: Response) => {
    const input = participantInput(req.body);
    if (!input) {
        res.status(400).json({ problems: ['bib, fields and category must be strings (fields: name, firstName, lastName).'] });
        return;
    }
    await changeParticipants(req, res, 200, () =>
        updateParticipant(String(req.params.competition), String(req.params.event), String(req.params.bib), input),
    );
});

// Settings page of an event: removes a participant by hand
router.delete('/competitions/:competition/:event/participants/:bib', async (req: Request, res: Response) => {
    await changeParticipants(req, res, 200, () => removeParticipant(String(req.params.competition), String(req.params.event), String(req.params.bib)));
});

// Race page: the settings of an event, from its config.yaml, with the problems found in it
router.get('/competitions/:competition/:event/settings', async (req: Request, res: Response) => {
    const dir = await eventDir(String(req.params.competition), String(req.params.event));
    if (!dir) {
        res.status(404).json({ problems: ['Unknown competition or event.'] });
        return;
    }
    res.json(await loadEventSettings(dir));
});

// Race page: saves the settings of an event to its config.yaml, then returns them as read back from the file
router.put('/competitions/:competition/:event/settings', async (req: Request, res: Response) => {
    const competition = String(req.params.competition);
    const event = String(req.params.event);
    const dir = await eventDir(competition, event);
    if (!dir) {
        res.status(404).json({ problems: ['Unknown competition or event.'] });
        return;
    }
    const problems = validateEventSettings(req.body?.settings);
    if (problems.length > 0) {
        res.status(422).json({ problems });
        return;
    }
    const settings = normalizeEventSettings(req.body.settings);
    const finalsProblem = await finalsSettingsProblem(competition, event, dir, settings);
    if (finalsProblem) {
        res.status(409).json({ problems: [finalsProblem] });
        return;
    }
    await saveEventSettings(dir, settings);
    await releaseDuelStarts(competition, event);
    // The best result of each participant and its time may have changed (shortest or longest, precision, rounding)
    await writeUdaResults(competition, event);
    const saved = await loadEventSettings(dir);
    broadcastToUI({ type: 'SETTINGS_UPDATE', competition, event, settings: saved.settings });
    notifyLocalChange(competition, event);
    res.json(saved);
});

// Settings page of an event: the UDA export settings of every event, the last saved first, to copy one
router.get('/uda-formats', async (_req: Request, res: Response) => {
    res.json({ formats: await listUdaFormats() });
});

// Event types page, settings page of an event and home page: the event types, in alphabetical
// order, with the problems found in their file
router.get('/event-types', async (_req: Request, res: Response) => {
    const { types, problems } = await loadEventTypes();
    types.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    res.json({ types, problems });
});

/** Sends why an event type cannot be saved or removed, or passes on another error. */
function sendTypeError(res: Response, error: unknown): void {
    if (!(error instanceof EventTypeError)) throw error;
    res.status(error.status).json({ problems: [error.message] });
}

// Event types page: adds a type
router.post('/event-types', async (req: Request, res: Response) => {
    try {
        res.status(201).json({ type: await saveEventType(null, req.body?.name, req.body?.settings) });
    } catch (error) {
        sendTypeError(res, error);
    }
});

// Event types page: changes a type, its name too
router.put('/event-types/:name', async (req: Request, res: Response) => {
    try {
        res.json({ type: await saveEventType(String(req.params.name), req.body?.name, req.body?.settings) });
    } catch (error) {
        sendTypeError(res, error);
    }
});

// Event types page: removes a type (the events that took its settings keep them)
router.delete('/event-types/:name', async (req: Request, res: Response) => {
    try {
        await deleteEventType(String(req.params.name));
        res.json({});
    } catch (error) {
        sendTypeError(res, error);
    }
});

// Live and results pages of an event: the variables of the templates of the columns of their ranking, by participant
router.get('/competitions/:competition/:event/standings', async (req: Request, res: Response) => {
    const standings = await eventStandings(String(req.params.competition), String(req.params.event), !isLocalRequest(req));
    if (!standings) {
        res.status(404).json({ problems: ['Unknown competition or event.'] });
        return;
    }
    res.json(standings);
});

// Race, live, results and settings pages of an event: its finals, with their duels. null when it is won by its ranking
router.get('/competitions/:competition/:event/finals', async (req: Request, res: Response) => {
    const finals = await loadFinals(String(req.params.competition), String(req.params.event));
    if (finals === undefined) {
        res.status(404).json({ problems: ['Unknown competition or event.'] });
        return;
    }
    res.json({ finals });
});

/** The folder of the event of a request, or null after answering 404. */
async function requestedEventDir(req: Request, res: Response): Promise<string | null> {
    const dir = await eventDir(String(req.params.competition), String(req.params.event));
    if (!dir) res.status(404).json({ problems: ['Unknown competition or event.'] });
    return dir;
}

/** The folder of the rules of the event type of a request, or null after answering 404. */
async function requestedTypeDir(req: Request, res: Response, written = false): Promise<string | null> {
    const dir = await eventTypeRulesDir(String(req.params.name), written);
    if (!dir) res.status(404).json({ problems: ['Unknown event type.'] });
    return dir;
}

/** Answers the rules of a folder: a text in Markdown, or a PDF (`pdfUrl`, which changes with the file). */
async function answerRules(res: Response, dir: string, pdfUrl: string): Promise<void> {
    const rules = await readRules(dir);
    res.json({
        rules: !rules ? null : rules.kind === 'markdown' ? { kind: 'markdown', text: rules.text } : { kind: 'pdf', size: rules.size, url: `${pdfUrl}?v=${rules.mtimeMs}` },
    });
}

/** Answers the PDF of the rules of a folder. */
async function answerRulesPdf(res: Response, dir: string): Promise<void> {
    const file = await rulesPdfPath(dir);
    if (!file) {
        res.status(404).json({ problems: ['The rules are not a PDF.'] });
        return;
    }
    res.set('X-Content-Type-Options', 'nosniff');
    res.type('application/pdf');
    // Those of the event types are in a hidden folder
    res.sendFile(file, { dotfiles: 'allow' });
}

// The rules of an event, shown by the race pages
router.get('/competitions/:competition/:event/rules', async (req: Request, res: Response) => {
    const dir = await requestedEventDir(req, res);
    const { competition, event } = req.params as Record<string, string>;
    if (dir) await answerRules(res, dir, `/api/competitions/${encodeURIComponent(competition)}/${encodeURIComponent(event)}/rules.pdf`);
});

router.get('/competitions/:competition/:event/rules.pdf', async (req: Request, res: Response) => {
    const dir = await requestedEventDir(req, res);
    if (dir) await answerRulesPdf(res, dir);
});

// The rules of an event type, copied to the events that take its settings
router.get('/event-types/:name/rules', async (req: Request, res: Response) => {
    const dir = await requestedTypeDir(req, res);
    if (dir) await answerRules(res, dir, `/api/event-types/${encodeURIComponent(String(req.params.name))}/rules.pdf`);
});

router.get('/event-types/:name/rules.pdf', async (req: Request, res: Response) => {
    const dir = await requestedTypeDir(req, res);
    if (dir) await answerRulesPdf(res, dir);
});

/** After the rules of an event changed here: the pages and the synced computers get them. */
function rulesChanged(req: Request): void {
    const { competition, event } = req.params as Record<string, string>;
    broadcastToUI({ type: 'RULES_UPDATE', competition, event });
    notifyLocalChange(competition, event);
}

/** Changes the rules of the event of a request, or of its event type (`:name`). */
async function sendRules(req: Request, res: Response, save: (dir: string) => Promise<void>): Promise<void> {
    const ofType = req.params.name !== undefined;
    const dir = await (ofType ? requestedTypeDir(req, res, true) : requestedEventDir(req, res));
    if (!dir) return;
    try {
        await save(dir);
        if (!ofType) rulesChanged(req);
        res.status(204).end();
    } catch (error) {
        if (!(error instanceof RulesError)) throw error;
        res.status(error.status).json({ problems: [error.message] });
    }
}

for (const path of ['/competitions/:competition/:event/rules', '/event-types/:name/rules']) {
    // The text as the body (text/markdown), not JSON, whose parser for every request is limited to 100 KB
    router.put(`${path}/markdown`, express.text({ type: () => true, limit: MAX_RULES_BYTES }), (req: Request, res: Response) =>
        sendRules(req, res, (dir) => saveRulesMarkdown(dir, typeof req.body === 'string' ? req.body : ''))
    );

    router.put(`${path}/pdf`, express.raw({ type: () => true, limit: MAX_RULES_BYTES }), (req: Request, res: Response) =>
        sendRules(req, res, (dir) => saveRulesPdf(dir, Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)))
    );

    router.delete(path, (req: Request, res: Response) => sendRules(req, res, deleteRules));
}

// Settings page of an event: it takes a copy of the rules of an event type
router.post('/competitions/:competition/:event/rules/copy', async (req: Request, res: Response) => {
    const from = await eventTypeRulesDir(String(req.body?.type ?? ''));
    if (!from) {
        res.status(404).json({ problems: ['Unknown event type.'] });
        return;
    }
    await sendRules(req, res, async (dir) => void (await copyRules(from, dir)));
});

// Settings page of an event type: it takes a copy of the rules of an event
router.post('/event-types/:name/rules/copy', async (req: Request, res: Response) => {
    const from = await eventDir(String(req.body?.competition ?? ''), String(req.body?.event ?? ''));
    if (!from) {
        res.status(404).json({ problems: ['Unknown competition or event.'] });
        return;
    }
    await sendRules(req, res, async (dir) => void (await copyRules(from, dir)));
});

router.get('/competitions/:competition/:event/portraits', async (req: Request, res: Response) => {
    const dir = await requestedEventDir(req, res);
    if (!dir) return;
    const { competition, event } = req.params as Record<string, string>;
    res.json((await eventPortraits(dir, competition, event)).data);
});

router.get('/competitions/:competition/:event/portraits/:bib', async (req: Request, res: Response) => {
    const dir = await requestedEventDir(req, res);
    if (!dir) return;
    const file = await portraitPath(dir, String(req.params.bib));
    if (!file) {
        res.status(404).json({ problems: [`No portrait for ${req.params.bib}.`] });
        return;
    }
    res.set('X-Content-Type-Options', 'nosniff');
    res.sendFile(file);
});

// Sets the portrait of a bib, as the raw bytes of a JPEG, PNG or WebP image
router.put(
    '/competitions/:competition/:event/portraits/:bib',
    express.raw({ type: () => true, limit: MAX_PORTRAIT_BYTES }),
    async (req: Request, res: Response) => {
        const dir = await requestedEventDir(req, res);
        if (!dir) return;
        const { competition, event, bib } = req.params as Record<string, string>;
        try {
            const { created } = await savePortrait(dir, bib, Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
            broadcastToUI({ type: 'PORTRAITS_UPDATE', competition, event });
            notifyLocalChange(competition, event);
            const found = (await listPortraits(dir)).find((portrait) => portrait.bib === bib)!;
            res.status(created ? 201 : 200).json({ bib, url: portraitUrl(competition, event, bib, found.mtimeMs) });
        } catch (error) {
            sendPortraitError(res, error);
        }
    }
);

router.delete('/competitions/:competition/:event/portraits/:bib', async (req: Request, res: Response) => {
    const dir = await requestedEventDir(req, res);
    if (!dir) return;
    const { competition, event, bib } = req.params as Record<string, string>;
    try {
        await deletePortrait(dir, bib);
        broadcastToUI({ type: 'PORTRAITS_UPDATE', competition, event });
        notifyLocalChange(competition, event);
        res.status(204).end();
    } catch (error) {
        sendPortraitError(res, error);
    }
});

function sendPortraitError(res: Response, error: unknown): void {
    if (error instanceof PortraitError) {
        res.status(error.status).json({ problems: [error.message] });
        return;
    }
    throw error;
}

// Race page: qualifies a finalist in their duel without a run (e.g. their opponent is absent): they win it at once.
// `line`, where it is done from. DELETE cancels it
router.post('/competitions/:competition/:event/finals/duels/:duel/qualified', async (req: Request, res: Response) => {
    const { bib, line } = req.body ?? {};
    if (typeof bib !== 'string' || bib === '') {
        res.status(400).json({ problems: ['bib must be the bib of a finalist of the duel.'] });
        return;
    }
    const problem = await qualifyFinalist(String(req.params.competition), String(req.params.event), String(req.params.duel), bib, typeof line === 'string' ? line : null);
    if (problem) {
        res.status(problem.status).json({ problems: [problem.problem] });
        return;
    }
    res.json({ finals: await loadFinals(String(req.params.competition), String(req.params.event)) });
});
router.delete('/competitions/:competition/:event/finals/duels/:duel/qualified', async (req: Request, res: Response) => {
    const problem = await cancelQualification(String(req.params.competition), String(req.params.event), String(req.params.duel));
    if (problem) {
        res.status(problem.status).json({ problems: [problem.problem] });
        return;
    }
    res.json({ finals: await loadFinals(String(req.params.competition), String(req.params.event)) });
});

// Settings page of finals: starts them over. Their runs are saved in a backup, then dropped, and the finalists follow the
// ranking of their source again. 409 while a participant is ready or running in them
router.post('/competitions/:competition/:event/finals/restart', async (req: Request, res: Response) => {
    const competition = String(req.params.competition);
    const event = String(req.params.event);
    if (!(await loadFinals(competition, event))) {
        res.status(404).json({ problems: ['Unknown competition or event, or not finals.'] });
        return;
    }
    const isHere = ({ run }: { run: RunState }) => run.status !== 'idle' && run.competition === competition && run.event === event;
    if (getLive().some((instance) => instance.lines.some(isHere))) {
        res.status(409).json({ problems: ['A participant is ready or running in these finals.'] });
        return;
    }
    await resetResults(competition, event);
    broadcastToUI({ type: 'SYNC_UPDATE', competition, event });
    notifyLocalChange(competition, event);
    res.json({ finals: await loadFinals(competition, event) });
});

// Settings page of an event: its UDA export with the settings being edited (not saved), and their problems
router.post('/competitions/:competition/:event/uda-preview', async (req: Request, res: Response) => {
    const changes = req.body?.settings ?? {};
    const problems = validateEventSettings(changes);
    if (problems.length > 0) {
        res.json({ text: '', problems });
        return;
    }
    const keys = ['measure', 'attempts', 'best', 'precision', 'rounding', 'udaHeader', 'udaColumns', 'udaSeparator', 'udaSort'] as const;
    const picked = Object.fromEntries(keys.filter((key) => changes[key] !== undefined).map((key) => [key, changes[key]]));
    const preview = await previewUdaResults(String(req.params.competition), String(req.params.event), picked);
    if (!preview) {
        res.status(404).json({ problems: ['Unknown competition or event.'] });
        return;
    }
    res.json(preview);
});

// Settings page of an event: its participant files, the files the app writes, and the backups of its results
router.get('/competitions/:competition/:event/files', async (req: Request, res: Response) => {
    const dir = await eventDir(String(req.params.competition), String(req.params.event));
    if (!dir) {
        res.status(404).json({ problems: ['Unknown competition or event.'] });
        return;
    }
    res.json({ files: await listEventFiles(dir), backups: await listBackups(dir) });
});

// Settings page of an event: downloads a file of one of its backups
router.get('/competitions/:competition/:event/backups/:backup/:file', async (req: Request, res: Response) => {
    const dir = await eventDir(String(req.params.competition), String(req.params.event));
    const file = dir && (await backupFile(dir, String(req.params.backup), String(req.params.file)));
    if (!file) {
        res.status(404).json({ problems: ['Unknown competition, event, backup or file.'] });
        return;
    }
    res.download(file);
});

// Settings page of an event: downloads one of its files
router.get('/competitions/:competition/:event/files/:file', async (req: Request, res: Response) => {
    const dir = await eventDir(String(req.params.competition), String(req.params.event));
    const file = dir && (await eventFile(dir, String(req.params.file)));
    if (!file) {
        res.status(404).json({ problems: ['Unknown competition, event or file.'] });
        return;
    }
    res.download(file);
});

// Settings page of an event: uploads its participant file (the first one, or one replacing a file), as the raw
// bytes of the body
router.put(
    '/competitions/:competition/:event/files/:file',
    express.raw({ type: () => true, limit: MAX_UPLOAD_BYTES }),
    async (req: Request, res: Response) => {
        const competition = String(req.params.competition);
        const event = String(req.params.event);
        const dir = await eventDir(competition, event);
        if (!dir) {
            res.status(404).json({ problems: ['Unknown competition or event.'] });
            return;
        }
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
            res.status(400).json({ problems: ['The file is empty.'] });
            return;
        }
        let written: { name: string; created: boolean };
        try {
            // New participants, new results: the runs timed so far are saved with the participants they were timed
            // for, then dropped
            written = await writeParticipantFile(dir, String(req.params.file), req.body, () => resetResults(competition, event));
        } catch (error) {
            if (!(error instanceof UploadError)) throw error;
            res.status(error.status).json({ problems: [error.message] });
            return;
        }
        // The participants decide which bibs the UDA export lists
        await writeUdaResults(competition, event);
        broadcastToUI({ type: 'SYNC_UPDATE', competition, event });
        notifyLocalChange(competition, event);
        res.status(written.created ? 201 : 200).json(written);
    },
);

// Race page: results of an event (every run, oldest first)
router.get('/competitions/:competition/:event/results', async (req: Request, res: Response) => {
    const results = await loadResults(String(req.params.competition), String(req.params.event));
    if (!results) {
        res.status(404).json({ problems: ['Unknown competition or event.'] });
        return;
    }
    // A results file removed or changed by hand: the last results of the lines follow it
    await forgetMissingResults(String(req.params.competition), String(req.params.event));
    res.json({ results });
});

// Pages of an event: its sponsor images (every competition's, its competition's and its own, sorted by name), each
// with its placement and the URL of its image, and the settings of each zone
router.get('/competitions/:competition/:event/sponsors', async (req: Request, res: Response) => {
    const competition = String(req.params.competition);
    const event = String(req.params.event);
    if (!(await eventDir(competition, event))) {
        res.status(404).json({ problems: ['Unknown competition or event.'] });
        return;
    }
    res.json((await eventSponsors(competition, event)).data);
});

// The general theme (of every page, but those of the events of a competition with its own), and what is wrong in the
// theme.yaml of the working directory
router.get('/theme', async (_req: Request, res: Response) => {
    res.json(await loadGeneralTheme(getWorkDir()));
});

// Changes the general theme ({ primary, secondary, mode }): the open pages follow it, and the other computers get it
router.put('/theme', async (req: Request, res: Response) => {
    const problems = themeProblems(req.body);
    if (problems.length > 0) {
        res.status(400).json({ problems });
        return;
    }
    const theme = await saveTheme(getWorkDir(), themeOf(req.body), true);
    broadcastToUI({ type: 'THEME_UPDATE', competition: null });
    notifyLocalChange('', '');
    res.json({ theme, problems: [] });
});

/** The competition folder of a request, or null after answering 404. */
async function requestedCompetitionDir(req: Request, res: Response): Promise<string | null> {
    const dir = await competitionDir(String(req.params.competition));
    if (!dir) res.status(404).json({ problems: ['Unknown competition.'] });
    return dir;
}

/** Only for a page whose administration is unlocked: it sends the token of the password (X-Admin-Token), when there is one. */
const adminOnly: RequestHandler = (req, res, next) => {
    if (lockState(req.get('X-Admin-Token')).unlocked) next();
    else res.status(403).json({ problems: ['The administration is locked.'], code: 'adminLocked' });
};

// Home page (administration): locks a whole competition ({ locked }), whatever the settings of its
// events, or unlocks it. The pages read the competitions again, and the other computers get it
router.put('/competitions/:competition/lock', adminOnly, async (req: Request, res: Response) => {
    const locked = req.body?.locked;
    if (typeof locked !== 'boolean') {
        res.status(400).json({ problems: ['locked must be true or false.'] });
        return;
    }
    const dir = await requestedCompetitionDir(req, res);
    if (!dir) return;
    await saveCompetitionState(dir, { locked });
    broadcastToUI({ type: 'COMPETITIONS_UPDATE' });
    notifyLocalChange(String(req.params.competition), '');
    res.json({ locked });
});

// Home page (administration): publishes a competition on the public mirror ({ published }), or withdraws it. The other
// computers get it: whichever publishes knows it
router.put('/competitions/:competition/published', adminOnly, async (req: Request, res: Response) => {
    const published = req.body?.published;
    if (typeof published !== 'boolean') {
        res.status(400).json({ problems: ['published must be true or false.'] });
        return;
    }
    const dir = await requestedCompetitionDir(req, res);
    if (!dir) return;
    await saveCompetitionState(dir, { published });
    broadcastToUI({ type: 'COMPETITIONS_UPDATE' });
    notifyLocalChange(String(req.params.competition), '');
    res.json({ published });
});

// Whether this computer publishes on the public mirror of config.yaml, and why not
router.get('/mirror', (_req: Request, res: Response) => {
    res.json(getPublishStatus());
});

// The theme of a competition (on the pages of its events): its own over the general one, whether it has its own, the
// general one, and what is wrong in its theme.yaml
router.get('/competitions/:competition/theme', async (req: Request, res: Response) => {
    const dir = await requestedCompetitionDir(req, res);
    if (dir) res.json(await loadCompetitionTheme(getWorkDir(), dir));
});

// Gives a competition its own theme ({ primary, secondary, mode }), or (DELETE) takes it back to the general one: the
// open pages of its events follow it, and the other computers get it
router.put('/competitions/:competition/theme', async (req: Request, res: Response) => {
    const problems = themeProblems(req.body);
    if (problems.length > 0) {
        res.status(400).json({ problems });
        return;
    }
    await saveCompetitionTheme(req, res, themeOf(req.body));
});
router.delete('/competitions/:competition/theme', async (req: Request, res: Response) => {
    await saveCompetitionTheme(req, res, null);
});

async function saveCompetitionTheme(req: Request, res: Response, theme: Theme | null): Promise<void> {
    const dir = await requestedCompetitionDir(req, res);
    if (!dir) return;
    const competition = String(req.params.competition);
    await saveTheme(dir, theme, false);
    broadcastToUI({ type: 'THEME_UPDATE', competition });
    notifyLocalChange(competition, '');
    res.json(await loadCompetitionTheme(getWorkDir(), dir));
}

// The sponsors folders, to manage their images: of the working directory (/sponsors/all), of a competition
// (/sponsors/competition/<competition>) and of an event (/sponsors/event/<competition>/<event>)
const SPONSOR_FOLDER_PATHS = [
    { scope: 'all', folderPath: '/sponsors/all' },
    { scope: 'competition', folderPath: '/sponsors/competition/:competition' },
    { scope: 'event', folderPath: '/sponsors/event/:competition/:event' },
] as const;

/** The sponsors folder of a request, or null after answering 404 (unknown competition or event). */
async function requestedSponsorFolder(scope: string, req: Request, res: Response): Promise<SponsorFolder | null> {
    const folder = await existingSponsorFolder(scope, String(req.params.competition ?? ''), String(req.params.event ?? ''));
    if (!folder) res.status(404).json({ problems: ['Unknown competition or event.'] });
    return folder;
}

/** After a change of a sponsors folder: the pages show the images again, and the other computers get it. */
function sponsorsChanged(folder: SponsorFolder): void {
    broadcastToUI({ type: 'SPONSORS_UPDATE' });
    notifyLocalChange(folder.competition, folder.event);
}

function sendSponsorError(res: Response, error: unknown): void {
    if (error instanceof SponsorError) {
        res.status(error.status).json({ problems: [error.message] });
        return;
    }
    throw error;
}

for (const { scope, folderPath } of SPONSOR_FOLDER_PATHS) {
    // The images of the folder, sorted by name, with their placement, and those of the wider folders; the settings of
    // the zones set in the folder, and those it inherits from the wider folders (or the default ones)
    router.get(folderPath, async (req: Request, res: Response) => {
        const folder = await requestedSponsorFolder(scope, req, res);
        if (!folder) return;
        const images = (await listSponsorImages(folder.dir)).map(({ file, placement }) => ({ file, placement, url: sponsorImageUrl(folder, file) }));
        // Shown with them, not changed here: the images of the wider folders
        const inheritedImages = [];
        for (const wider of widerScopes(scope)) {
            const widerFolder = sponsorFolder(wider, folder.competition, folder.event);
            for (const { file, placement } of await listSponsorImages(widerFolder.dir)) {
                inheritedImages.push({ scope: wider, file, placement, url: sponsorImageUrl(widerFolder, file) });
            }
        }
        const zones = await ownZoneSettings(folder.dir);
        const inheritedZones = await zoneSettingsOf(widerScopes(scope), folder.competition, folder.event);
        res.json({ images, inheritedImages, zones, inheritedZones });
    });

    // Changes settings of zones of the folder ({ zones: { <zone>: { size?, speed?, direction? } }, a value or null for
    // the inherited one)
    router.patch(folderPath, async (req: Request, res: Response) => {
        const zones = req.body?.zones;
        const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
        const entries = isObject(zones) ? Object.entries(zones) : [];
        const problems = entries.flatMap(([placement, changes]) => {
            if (!isPlacement(placement)) return [`Unknown zone ${placement}.`];
            if (!isObject(changes) || Object.keys(changes).length === 0) return [`The settings of ${placement} are an object.`];
            return Object.entries(changes)
                .map(([name, value]) => (value === null && (ZONE_SETTINGS as readonly string[]).includes(name) ? null : zoneSettingProblem(placement, name, value)))
                .filter((problem) => problem !== null);
        });
        if (entries.length === 0 || problems.length > 0) {
            res.status(400).json({ problems: problems.length > 0 ? problems : [`zones ({ <${PLACEMENTS.join(' | ')}>: { size?, speed?, direction? } }) is required.`] });
            return;
        }
        const folder = await requestedSponsorFolder(scope, req, res);
        if (!folder) return;
        await setZoneSettings(folder.dir, zones as ZoneChanges);
        sponsorsChanged(folder);
        res.json({ zones: await ownZoneSettings(folder.dir) });
    });

    // An image. An SVG file is shown as an image only: it can run nothing, even opened on its own
    router.get(`${folderPath}/:file`, async (req: Request, res: Response) => {
        const folder = await requestedSponsorFolder(scope, req, res);
        if (!folder) return;
        const file = await sponsorImagePath(folder.dir, String(req.params.file));
        if (!file) {
            res.status(404).json({ problems: ['Unknown sponsor image.'] });
            return;
        }
        res.set('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'");
        res.set('X-Content-Type-Options', 'nosniff');
        res.sendFile(file);
    });

    // Adds an image, or replaces the one of the same name, as the raw bytes of the body; at the place given by
    // ?placement= if any
    router.put(`${folderPath}/:file`, express.raw({ type: () => true, limit: MAX_SPONSOR_BYTES }), async (req: Request, res: Response) => {
        const placement = req.query.placement;
        if (placement !== undefined && !isPlacement(placement)) {
            res.status(400).json({ problems: [`placement is one of ${PLACEMENTS.join(', ')}.`] });
            return;
        }
        const folder = await requestedSponsorFolder(scope, req, res);
        if (!folder) return;
        try {
            const content = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
            const { created } = await saveSponsorImage(folder.dir, String(req.params.file), content, placement);
            sponsorsChanged(folder);
            res.status(created ? 201 : 200).json({ file: String(req.params.file), created });
        } catch (error) {
            sendSponsorError(res, error);
        }
    });

    // Renames an image (name, its extension kept when it has none), and/or changes its placement
    router.patch(`${folderPath}/:file`, async (req: Request, res: Response) => {
        const folder = await requestedSponsorFolder(scope, req, res);
        if (!folder) return;
        const { name, placement } = req.body ?? {};
        if ((name !== undefined && typeof name !== 'string') || (placement !== undefined && !isPlacement(placement)) || (name === undefined && placement === undefined)) {
            res.status(400).json({ problems: [`name (string) and/or placement (${PLACEMENTS.join(', ')}) are required.`] });
            return;
        }
        try {
            let file = String(req.params.file);
            if (placement !== undefined) await placeSponsorImage(folder.dir, file, placement);
            if (name !== undefined) file = await renameSponsorImage(folder.dir, file, name);
            sponsorsChanged(folder);
            res.json({ file, url: sponsorImageUrl(folder, file) });
        } catch (error) {
            sendSponsorError(res, error);
        }
    });

    // Deletes an image, on the other computers too
    router.delete(`${folderPath}/:file`, async (req: Request, res: Response) => {
        const folder = await requestedSponsorFolder(scope, req, res);
        if (!folder) return;
        try {
            await deleteSponsorImage(folder.dir, String(req.params.file));
            sponsorsChanged(folder);
            res.status(204).end();
        } catch (error) {
            sendSponsorError(res, error);
        }
    });
}

// Race page: changes the status of a saved run (ok, invalid or dq). `bib` and `start` (the run's start instant)
// together identify it
router.patch('/competitions/:competition/:event/results', async (req: Request, res: Response) => {
    const { bib, start, status } = req.body ?? {};
    if (typeof bib !== 'string' || typeof start !== 'string' || !RUN_STATUSES.includes(status)) {
        res.status(400).json({ problems: [`bib (string), start (string) and status (${RUN_STATUSES.join(', ')}) are required.`] });
        return;
    }
    const outcome = await setResultStatus(String(req.params.competition), String(req.params.event), bib, start, status);
    if ('problem' in outcome) {
        res.status(outcome.status).json({ problems: [outcome.problem] });
        return;
    }
    res.json(outcome.result);
});

// Race page: the name of this computer and its lines, each with its run (idle, ready or running) and the last run it ended
router.get('/lines', (req: Request, res: Response) => {
    res.json({ computer: computerName(), lines: getLineRuns() });
});

// The run of the line of the URL, or a 404 answer
function lineRun(req: Request, res: Response): { line: string; ready: boolean } | null {
    const line = String(req.params.line);
    if (getRunState(line)) return { line, ready: isLineReady(line) };
    res.status(404).json({ problems: [`Unknown line "${line}".`] });
    return null;
}

// Race page: a participant is ready on a line, its next start crossing starts their run. `bib` must be in the event.
// In an event that measures a distance, `distance` is the distance typed by the operator, in centimetres: it then waits
// for the operator to say whether it is valid (validate, invalidate or disqualify)
router.post('/lines/:line/ready', async (req: Request, res: Response) => {
    const target = lineRun(req, res);
    if (!target) return;
    if (!target.ready) {
        res.status(409).json({ problems: [`${target.line} is not ready: it is disabled, or the app does not listen to the device of its start or finish.`] });
        return;
    }
    const { competition, event, bib, distance, unlock, duel, alone } = req.body ?? {};
    const list = typeof competition === 'string' && typeof event === 'string' ? await loadEventParticipants(competition, event) : null;
    const participant = list?.participants.find((p) => p.bib === String(bib));
    if (!participant) {
        res.status(404).json({ problems: ['Unknown competition, event or participant.'] });
        return;
    }
    const elsewhere = peerRunOf(competition, event, participant.bib);
    if (elsewhere) {
        res.status(409).json({
            problems: [`${participant.bib} ${participant.name} is already ${elsewhere.status} on ${elsewhere.line} of ${elsewhere.computer}.`],
        });
        return;
    }
    const problem = await prepareRun(target.line, competition, event, participant, distance, unlock === true, duel, alone === true);
    if (problem) {
        res.status(409).json({ problems: [problem] });
        return;
    }
    res.json(getRunState(target.line));
});

// Race page: saves the distance a participant is ready with as valid. 409 when no distance waits on the line
router.post('/lines/:line/validate', (req: Request, res: Response) => {
    const target = lineRun(req, res);
    if (!target) return;
    const problem = validateRun(target.line);
    if (problem) {
        res.status(409).json({ problems: [problem] });
        return;
    }
    res.json(getRunState(target.line));
});

// Race page of finals: a finalist disqualified without a run, e.g. absent at their start (`bib`, in `competition` and
// `event`; `duel` when chosen): a DQ run is saved for them in their duel. Only while nobody is ready or running on the
// line
router.post('/lines/:line/disqualify-absent', async (req: Request, res: Response) => {
    const target = lineRun(req, res);
    if (!target) return;
    const { competition, event, bib, duel } = req.body ?? {};
    const list = typeof competition === 'string' && typeof event === 'string' ? await loadEventParticipants(competition, event) : null;
    const participant = list?.participants.find((p) => p.bib === String(bib));
    if (!participant) {
        res.status(404).json({ problems: ['Unknown competition, event or participant.'] });
        return;
    }
    const elsewhere = peerRunOf(competition, event, participant.bib);
    if (elsewhere) {
        res.status(409).json({ problems: [`${participant.bib} ${participant.name} is already ${elsewhere.status} on ${elsewhere.line} of ${elsewhere.computer}.`] });
        return;
    }
    const problem = await disqualifyAbsent(target.line, competition, event, participant, duel);
    if (problem) {
        res.status(409).json({ problems: [problem] });
        return;
    }
    res.json(getRunState(target.line));
});

// Race page: ends the running run of a line now and saves it as DQ (disqualify) or INVALID (invalidate), without a
// time; a distance waiting to be validated is saved with this status. 409 when no run is in progress on the line
for (const [action, status] of [['disqualify', 'dq'], ['invalidate', 'invalid']] as const) {
    router.post(`/lines/:line/${action}`, (req: Request, res: Response) => {
        const target = lineRun(req, res);
        if (!target) return;
        const problem = voidRun(target.line, status);
        if (problem) {
            res.status(409).json({ problems: [problem] });
            return;
        }
        res.json(getRunState(target.line));
    });
}

// Race page of the manual line (events timed by hand): the trigger key of the event was pressed. It is the start crossing of the
// participant who is ready, or the finish crossing of the run in progress. Timestamped on arrival, before anything else
router.post('/lines/:line/key', (req: Request, res: Response) => {
    const instant = Temporal.Now.instant();
    const target = lineRun(req, res);
    if (!target) return;
    if (!isManualLine(target.line)) {
        res.status(409).json({ problems: [`Only the manual lines ("${MANUAL_LINE}") are started and finished with the keyboard.`] });
        return;
    }
    const gate = getRunState(target.line)?.status === 'running' ? 'finish' : 'start';
    handleCrossing(target.line, gate, 'Keyboard', instant);
    res.json(getRunState(target.line));
});

// Race page: abandons the ready or running run of a line, nothing is saved
router.post('/lines/:line/cancel', (req: Request, res: Response) => {
    const target = lineRun(req, res);
    if (!target) return;
    cancelRun(target.line);
    res.json(getRunState(target.line));
});

// Simulated gates (see SIMULATE_GATES): a crossing of the start or finish gate of a line (the first enabled one by default)
// now, as a device button would fire it
if (SIMULATE_GATES) {
    log.warn('Simulated gates are on (TIMING_SIMULATE_GATES=1): POST /api/simulate/crossing fires crossings, POST /api/simulate/reset starts over.');
    router.post('/simulate/crossing', (req: Request, res: Response) => {
        const { gate, line = getLines().find(isLineEnabled) } = req.body ?? {};
        if (!GATES.includes(gate)) {
            res.status(400).json({ problems: [`gate must be ${GATES.join(' or ')}.`] });
            return;
        }
        if (!isLine(line)) {
            res.status(404).json({ problems: [`Unknown line "${line}".`] });
            return;
        }
        // Like its device buttons, which are not listened to
        if (!isLineEnabled(line)) {
            res.status(409).json({ problems: [`${line} is disabled.`] });
            return;
        }
        handleCrossing(line, gate, 'Simulator', Temporal.Now.instant());
        res.json(getRunState(line));
    });

    // Starts over: reads config.yaml again (no file: no line, so the simulated lines), no run in progress and no last
    // result on the live pages (between end-to-end tests)
    router.post('/simulate/reset', async (req: Request, res: Response) => {
        await reloadDevicesConfig();
        resetRuns();
        res.json({ lines: getLineRuns() });
    });
}

// Live page: what this computer and the synced ones are doing
router.get('/live', async (req: Request, res: Response) => {
    res.json({ instances: isLocalRequest(req) ? getLive() : await openInstances(getLive()) });
});

// Sync: whether it is on and which other computers were found (shown in the navigation bar)
router.get('/sync', (req: Request, res: Response) => {
    res.json(getSyncStatus());
});

// Sync between instances: only for peers with the same key, which signs their requests and the responses (see syncAuth.ts)
router.use('/sync', (req: Request, res: Response, next) => {
    const signResponse = acceptPeerRequest(req.method, req.originalUrl, (name) => req.get(name), rawBody(req));
    if (!signResponse) {
        res.status(403).json({ problems: ['Sync is off, the sync key differs, or the request is too old.'] });
        return;
    }
    // Every answer goes through send, as text (json) or bytes
    const send = res.send.bind(res);
    res.send = (body) => {
        if (typeof body === 'string' || Buffer.isBuffer(body)) res.set(SIGNATURE_HEADER, signResponse(res.statusCode, body));
        return send(body);
    };
    next();
});

// Sync: the competition files and results digests this instance offers
router.get('/sync/manifest', async (req: Request, res: Response) => {
    res.json(await buildManifest());
});

// Sync: one competition file, "<competition>/<event>/<file>"
router.get('/sync/file', async (req: Request, res: Response) => {
    const file = syncedFilePath(req.query.path);
    const content = file && (await fs.promises.readFile(file).catch(() => null));
    if (!content) {
        res.status(404).json({ problems: ['Unknown file.'] });
        return;
    }
    res.type('application/octet-stream').send(content);
});

// Sync: every line of the results file of an event
router.get('/sync/results', async (req: Request, res: Response) => {
    const { competition, event } = req.query;
    const rows = isFolderName(competition) && isFolderName(event) ? await readResultRows(competition, event) : null;
    if (!rows) {
        res.status(404).json({ problems: ['Unknown competition or event.'] });
        return;
    }
    res.json({ rows });
});

// Sync: a peer's activity changed (run, last result, race pages shown)
router.post('/sync/activity', (req: Request, res: Response) => {
    onPeerActivity(req.body?.id, req.body?.activity);
    res.json({ ok: true });
});

// Sync: a peer changed something, pull from it now
router.post('/sync/notify', (req: Request, res: Response) => {
    onPeerNotification(req.body?.id);
    res.json({ ok: true });
});

// Config page: the current config.yaml, parsed. `config` is null when the file is missing or invalid
// (`problems` then says why, and `content` holds the text so it can be shown).
router.get('/config', async (req: Request, res: Response) => {
    const { content, modifiedAt } = await readDevicesConfigFile();
    const { config, problems } = content === null ? { config: null, problems: [] } : parseDevicesConfig(content);
    res.json({ path: configPath(), modifiedAt, config, problems, content: config ? undefined : content });
});

// Config page: check a config object without saving it
router.post('/config/validate', (req: Request, res: Response) => {
    res.json({ problems: validateDevicesConfig(req.body?.config) });
});

// Config page: save a config object as config.yaml. The hardware service picks the change up through its
// file watcher. `modifiedAt` is the modification time the page loaded (null for a new file), to detect
// concurrent changes.
router.put('/config', async (req: Request, res: Response) => {
    const { config, modifiedAt } = req.body ?? {};
    const problems = validateDevicesConfig(config);
    if (problems.length > 0) {
        res.status(422).json({ problems });
        return;
    }

    const current = await readDevicesConfigFile();
    if (current.modifiedAt !== modifiedAt) {
        res.status(409).json({ problems: ['config.yaml was changed by someone else since it was loaded.'] });
        return;
    }

    res.json({ modifiedAt: await writeDevicesConfigFile(stringifyDevicesConfig(config)) });
});

// Config page: the working directory, where it comes from (argument, environment, saved or default), the saved
// directory not found at startup, the settings file it is saved in, and whether it holds a config.yaml
router.get('/work-dir', (req: Request, res: Response) => {
    res.json(getWorkDirStatus());
});

// Config page: uses another working directory { path, create }, now and at the next starts. 404 (code notFound) when
// it does not exist and create is not true, 409 (code runActive) while a participant is ready or running on a line
router.put('/work-dir', async (req: Request, res: Response) => {
    try {
        res.json(await changeWorkDir(req.body?.path, req.body?.create));
    } catch (error) {
        if (!(error instanceof WorkDirError)) throw error;
        res.status(error.status).json({ problems: [error.message], code: error.code });
    }
});

// Config page: the subdirectories of ?path= (the working directory by default), to choose a working directory
router.get('/work-dir/browse', async (req: Request, res: Response) => {
    try {
        res.json(await browseDirectory(req.query.path));
    } catch (error) {
        if (!(error instanceof WorkDirError)) throw error;
        res.status(error.status).json({ problems: [error.message], code: error.code });
    }
});

// Config page: creates the folder { parent, name } (parent absolute), to choose it as the working directory. 400 for an
// invalid name, 404 when the parent does not exist, 409 when the folder already exists
router.post('/work-dir/directories', async (req: Request, res: Response) => {
    try {
        res.status(201).json({ path: await createDirectory(req.body?.parent, req.body?.name) });
    } catch (error) {
        if (!(error instanceof WorkDirError)) throw error;
        res.status(error.status).json({ problems: [error.message], code: error.code });
    }
});

// Menu of the pages: closes the app { force }. The pages are told (SHUTDOWN), then the server stops once the results
// being written are written. 409 (code runActive) while a participant is ready or running on a line, unless force is
// true: their run is lost
router.post('/shutdown', (req: Request, res: Response) => {
    if (isAnyRunActive() && req.body?.force !== true) {
        res.status(409).json({ problems: ['A participant is ready or running on a line.'], code: 'runActive' });
        return;
    }
    res.status(202).json({ stopping: true });
    broadcastToUI({ type: 'SHUTDOWN' });
    // Once the answer and the message are sent
    setTimeout(() => shutdown('Closed from a page'), 200);
});

// Administration lock: whether config.yaml has an adminPassword, and whether ?token= (from unlock) unlocks it; and
// whether the page is opened from another computer, which only has the live and results pages
router.get('/admin/lock', (req: Request, res: Response) => {
    res.json({ ...lockState(req.query.token), remote: !isLocalRequest(req) });
});

// Administration lock: the token for the password typed, to send with GET /admin/lock
router.post('/admin/unlock', (req: Request, res: Response) => {
    const token = unlock(req.body?.password);
    if (token === null) {
        log.warn('Wrong administration password typed.');
        res.status(401).json({ problems: ['Wrong password.'] });
        return;
    }
    res.json({ token });
});

export default router;
