import type { Request, Response } from 'express';
import {
    backupFile,
    eventFile,
    listBackups,
    listEventFiles,
    MAX_UPLOAD_BYTES,
    writeParticipantFile,
} from '../services/competitions/eventFiles.js';
import {
    addParticipant,
    loadEditableParticipants,
    type ParticipantInput,
    removeParticipant,
    updateParticipant,
} from '../services/competitions/participantEdits.js';
import { loadEventParticipants } from '../services/finals.js';
import { resetResults, writeUdaResults } from '../services/results/eventResults.js';
import { HttpError } from '../utils/httpError.js';
import { bytesBody, bytesOf, createRouter, eventChanged, eventNames, found, requestedEvent } from './http.js';
import { objectOf } from '../utils/unknown.js';

/** The participants of an event, and its files. */
const router = createRouter();

// Race page: participants of an event, merged from its CSV files (for finals, the finalists). 404 when the competition or event does not exist
router.get('/competitions/:competition/:event/participants', async (req: Request, res: Response) => {
    const { competition, event } = eventNames(req);
    const list = found(await loadEventParticipants(competition, event));
    res.json(list);
});

// Settings page of an event: its participants as written in their files, to change them by hand
router.get('/competitions/:competition/:event/participants/editable', async (req: Request, res: Response) => {
    const { competition, event } = eventNames(req);
    const list = found(await loadEditableParticipants(competition, event));
    res.json(list);
});

/** The participant of a request body, or null when a field is missing or wrong. */
function participantInput(body: unknown): ParticipantInput | null {
    const sent = objectOf(body);
    const bib = typeof sent.bib === 'number' ? String(sent.bib) : sent.bib;
    const fields = sent.fields ?? {};
    const category = sent.category ?? '';
    if (typeof bib !== 'string' || typeof category !== 'string' || typeof fields !== 'object' || Array.isArray(fields)) return null;
    if (!['name', 'firstName', 'lastName'].every((field) => ['undefined', 'string'].includes(typeof objectOf(fields)[field]))) return null;
    return { bib: bib.trim(), fields: fields as ParticipantInput['fields'], category };
}

/**
 * Makes a change to the participants of an event, then sends them back as the editor shows them. The results are
 * kept; the UDA export is written again (it lists the participants), the sync copies the file, and pages get a
 * SYNC_UPDATE message.
 */
async function changeParticipants(req: Request, res: Response, status: 200 | 201, change: (competition: string, event: string) => Promise<void>): Promise<void> {
    const { competition, event } = eventNames(req);
    await change(competition, event);
    await writeUdaResults(competition, event);
    eventChanged(competition, event);
    res.status(status).json(await loadEditableParticipants(competition, event));
}

// Settings page of an event: adds a participant by hand, to the file named (else the first one)
router.post('/competitions/:competition/:event/participants', async (req: Request, res: Response) => {
    const input = participantInput(req.body);
    const file = req.body?.file;
    if (!input || (file !== undefined && typeof file !== 'string')) {
        throw new HttpError(400, 'bib, fields, category and file must be strings (fields: name, firstName, lastName).');
    }
    await changeParticipants(req, res, 201, (competition, event) => addParticipant(competition, event, input, file));
});

// Settings page of an event: changes a participant by hand
router.put('/competitions/:competition/:event/participants/:bib', async (req: Request, res: Response) => {
    const input = participantInput(req.body);
    if (!input) throw new HttpError(400, 'bib, fields and category must be strings (fields: name, firstName, lastName).');
    await changeParticipants(req, res, 200, (competition, event) =>
        updateParticipant(competition, event, String(req.params.bib), input),
    );
});

// Settings page of an event: removes a participant by hand
router.delete('/competitions/:competition/:event/participants/:bib', async (req: Request, res: Response) => {
    await changeParticipants(req, res, 200, (competition, event) => removeParticipant(competition, event, String(req.params.bib)));
});

// Settings page of an event: its participant files, the files the app writes, and the backups of its results
router.get('/competitions/:competition/:event/files', async (req: Request, res: Response) => {
    const { dir } = await requestedEvent(req);
    res.json({ files: await listEventFiles(dir), backups: await listBackups(dir) });
});

// Settings page of an event: downloads a file of one of its backups
router.get('/competitions/:competition/:event/backups/:backup/:file', async (req: Request, res: Response) => {
    const { dir } = await requestedEvent(req);
    const file = await backupFile(dir, String(req.params.backup), String(req.params.file));
    if (!file) throw new HttpError(404, 'Unknown backup or file.');
    res.download(file);
});

// Settings page of an event: downloads one of its files
router.get('/competitions/:competition/:event/files/:file', async (req: Request, res: Response) => {
    const { dir } = await requestedEvent(req);
    const file = await eventFile(dir, String(req.params.file));
    if (!file) throw new HttpError(404, 'Unknown file.');
    res.download(file);
});

// Settings page of an event: uploads its participant file (the first one, or one replacing a file), as the raw
// bytes of the body
router.put(
    '/competitions/:competition/:event/files/:file',
    bytesBody(MAX_UPLOAD_BYTES),
    async (req: Request, res: Response) => {
        const { competition, event, dir } = await requestedEvent(req);
        const content = bytesOf(req);
        if (content.length === 0) throw new HttpError(400, 'The file is empty.');
        // New participants, new results: the runs timed so far are saved with the participants they were timed
        // for, then dropped
        const written = await writeParticipantFile(dir, String(req.params.file), content, () => resetResults(competition, event));
        // The participants decide which bibs the UDA export lists
        await writeUdaResults(competition, event);
        eventChanged(competition, event);
        res.status(written.created ? 201 : 200).json(written);
    },
);

export default router;
