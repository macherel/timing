import fs from 'fs';
import type { Request, Response } from 'express';
import { readResultRows } from '../services/results/eventResults.js';
import { SIGNATURE_HEADER } from '../services/syncAuth.js';
import {
    acceptPeerRequest,
    buildManifest,
    getSyncStatus,
    isFolderName,
    onPeerActivity,
    onPeerNotification,
    syncedFilePath,
} from '../services/syncService.js';
import { HttpError } from '../utils/httpError.js';
import { rawBody } from '../utils/networkAccess.js';
import { createRouter, found } from './http.js';

/** What the synced computers ask each other. */
const router = createRouter();

// Sync: whether it is on and which other computers were found (shown in the navigation bar)
router.get('/sync', (req: Request, res: Response) => {
    res.json(getSyncStatus());
});

// Sync between instances: only for peers with the same key, which signs their requests and the responses (see syncAuth.ts)
router.use('/sync', (req: Request, res: Response, next) => {
    const signResponse = acceptPeerRequest(req.method, req.originalUrl, (name) => req.get(name), rawBody(req));
    if (!signResponse) throw new HttpError(403, 'Sync is off, the sync key differs, or the request is too old.');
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
    if (!content) throw new HttpError(404, 'Unknown file.');
    res.type('application/octet-stream').send(content);
});

// Sync: every line of the results file of an event
router.get('/sync/results', async (req: Request, res: Response) => {
    const { competition, event } = req.query;
    const rows = isFolderName(competition) && isFolderName(event) ? await readResultRows(competition, event) : null;
    res.json({ rows: found(rows) });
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

export default router;
