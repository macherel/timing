import type { Request, Response } from 'express';
import { saveCompetitionState } from '../services/competitions/competitionState.js';
import { eventTypeRulesDir, findEventType } from '../services/competitions/eventTypes.js';
import { createCompetition, createEvent, eventDir, listCompetitions } from '../services/competitions/folders.js';
import { listOpenCompetitions } from '../services/openCompetitions.js';
import { getPublishStatus } from '../services/publishService.js';
import { copyRules } from '../services/rules.js';
import { HttpError } from '../utils/httpError.js';
import { notifyLocalChange } from '../utils/localChanges.js';
import { isLocalRequest } from '../utils/networkAccess.js';
import { getWorkDir } from '../utils/workDir.js';
import { broadcastToUI } from '../websocket/wsServer.js';
import { adminOnly, createRouter, requestedCompetition } from './http.js';

/** The competitions of the working directory, and their events: listed, created, locked and published. */
const router = createRouter();

// Race page: competitions of the working directory, with their events; for the other computers, the open ones only,
// without the directory
router.get('/competitions', async (req: Request, res: Response) => {
    if (isLocalRequest(req)) res.json({ workDir: getWorkDir(), competitions: await listCompetitions() });
    else res.json({ workDir: '', competitions: await listOpenCompetitions() });
});

// Home page (administration): creates a competition, an empty folder
router.post('/competitions', async (req: Request, res: Response) => {
    if (typeof req.body?.name !== 'string') throw new HttpError(400, 'name must be a string.');
    const competition = await createCompetition(req.body.name);
    broadcastToUI({ type: 'COMPETITIONS_UPDATE' });
    res.status(201).json({ competition });
});

// Home page (administration): creates an event in a competition, a folder with its settings file
router.post('/competitions/:competition/events', async (req: Request, res: Response) => {
    if (typeof req.body?.name !== 'string') throw new HttpError(400, 'name must be a string.');
    const competition = String(req.params.competition);
    // The event type whose settings it takes, by name
    const typeName = req.body.type ?? null;
    if (typeName !== null && typeof typeName !== 'string') throw new HttpError(400, 'type must be a string or null.');
    const type = typeName === null ? null : await findEventType(typeName);
    if (typeName !== null && !type) throw new HttpError(422, 'Unknown event type.');
    const event = await createEvent(competition, req.body.name, type?.settings);
    // A copy of the rules of the type too
    const [rulesDir, dir] = type ? [await eventTypeRulesDir(type.name), await eventDir(competition, event)] : [null, null];
    if (rulesDir && dir) await copyRules(rulesDir, dir);
    broadcastToUI({ type: 'COMPETITIONS_UPDATE' });
    notifyLocalChange(competition, event);
    res.status(201).json({ competition, event });
});

// Home page (administration): locks a whole competition ({ locked }), whatever the settings of its
// events, or unlocks it. The pages read the competitions again, and the other computers get it
router.put('/competitions/:competition/lock', adminOnly, async (req: Request, res: Response) => {
    const locked = req.body?.locked;
    if (typeof locked !== 'boolean') throw new HttpError(400, 'locked must be true or false.');
    const { competition, dir } = await requestedCompetition(req);
    await saveCompetitionState(dir, { locked });
    broadcastToUI({ type: 'COMPETITIONS_UPDATE' });
    notifyLocalChange(competition, '');
    res.json({ locked });
});

// Home page (administration): publishes a competition on the public mirror ({ published }), or withdraws it. The other
// computers get it: whichever publishes knows it
router.put('/competitions/:competition/published', adminOnly, async (req: Request, res: Response) => {
    const published = req.body?.published;
    if (typeof published !== 'boolean') throw new HttpError(400, 'published must be true or false.');
    const { competition, dir } = await requestedCompetition(req);
    await saveCompetitionState(dir, { published });
    broadcastToUI({ type: 'COMPETITIONS_UPDATE' });
    notifyLocalChange(competition, '');
    res.json({ published });
});

// Whether this computer publishes on the public mirror of config.yaml, and why not
router.get('/mirror', (_req: Request, res: Response) => {
    res.json(getPublishStatus());
});

export default router;
