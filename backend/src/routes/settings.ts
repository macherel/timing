import type { Request, Response } from 'express';
import {
    loadEventSettings,
    normalizeEventSettings,
    saveEventSettings,
    validateEventSettings,
} from '../services/competitions/eventSettings.js';
import { deleteEventType, loadEventTypes, saveEventType } from '../services/competitions/eventTypes.js';
import { finalsSettingsProblem } from '../services/finals.js';
import { writeUdaResults } from '../services/results/eventResults.js';
import { releaseDuelStarts } from '../services/runs/duelStarts.js';
import { HttpError } from '../utils/httpError.js';
import { notifyLocalChange } from '../utils/localChanges.js';
import { broadcastToUI } from '../websocket/wsServer.js';
import { createRouter, requestedEvent } from './http.js';

/** The settings of an event, and the event types: named settings to give an event. */
const router = createRouter();

// Race page: the settings of an event, from its config.yaml, with the problems found in it
router.get('/competitions/:competition/:event/settings', async (req: Request, res: Response) => {
    const { dir } = await requestedEvent(req);
    res.json(await loadEventSettings(dir));
});

// Race page: saves the settings of an event to its config.yaml, then returns them as read back from the file
router.put('/competitions/:competition/:event/settings', async (req: Request, res: Response) => {
    const { competition, event, dir } = await requestedEvent(req);
    const problems = validateEventSettings(req.body?.settings);
    if (problems.length > 0) throw new HttpError(422, problems);
    const settings = normalizeEventSettings(req.body.settings);
    const finalsProblem = await finalsSettingsProblem(competition, event, dir, settings);
    if (finalsProblem) throw new HttpError(409, finalsProblem);
    await saveEventSettings(dir, settings);
    await releaseDuelStarts(competition, event);
    // The best result of each participant and its time may have changed (shortest or longest, precision, rounding)
    await writeUdaResults(competition, event);
    const saved = await loadEventSettings(dir);
    broadcastToUI({ type: 'SETTINGS_UPDATE', competition, event, settings: saved.settings });
    notifyLocalChange(competition, event);
    res.json(saved);
});

// Event types page, settings page of an event and home page: the event types, in alphabetical
// order, with the problems found in their file
router.get('/event-types', async (_req: Request, res: Response) => {
    const { types, problems } = await loadEventTypes();
    types.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    res.json({ types, problems });
});

// Event types page: adds a type
router.post('/event-types', async (req: Request, res: Response) => {
    res.status(201).json({ type: await saveEventType(null, req.body?.name, req.body?.settings) });
});

// Event types page: changes a type, its name too
router.put('/event-types/:name', async (req: Request, res: Response) => {
    res.json({ type: await saveEventType(String(req.params.name), req.body?.name, req.body?.settings) });
});

// Event types page: removes a type (the events that took its settings keep them)
router.delete('/event-types/:name', async (req: Request, res: Response) => {
    await deleteEventType(String(req.params.name));
    res.json({});
});

export default router;
