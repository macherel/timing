import type { Request, Response } from 'express';
import { deletePortrait, listPortraits, MAX_PORTRAIT_BYTES, portraitPath, savePortrait } from '../services/portraits.js';
import { eventPortraits, portraitUrl } from '../services/publicData.js';
import { HttpError } from '../utils/httpError.js';
import { notifyLocalChange } from '../utils/localChanges.js';
import { broadcastToUI } from '../websocket/wsServer.js';
import { bytesBody, bytesOf, createRouter, requestedEvent } from './http.js';

/** The portraits of the participants of an event. */
const router = createRouter();

router.get('/competitions/:competition/:event/portraits', async (req: Request, res: Response) => {
    const { competition, event, dir } = await requestedEvent(req);
    res.json((await eventPortraits(dir, competition, event)).data);
});

router.get('/competitions/:competition/:event/portraits/:bib', async (req: Request, res: Response) => {
    const { dir } = await requestedEvent(req);
    const file = await portraitPath(dir, String(req.params.bib));
    if (!file) throw new HttpError(404, `No portrait for ${req.params.bib}.`);
    res.set('X-Content-Type-Options', 'nosniff');
    res.sendFile(file);
});

// Sets the portrait of a bib, as the raw bytes of a JPEG, PNG or WebP image
router.put(
    '/competitions/:competition/:event/portraits/:bib',
    bytesBody(MAX_PORTRAIT_BYTES),
    async (req: Request, res: Response) => {
        const { competition, event, dir } = await requestedEvent(req);
        const bib = String(req.params.bib);
        const { created } = await savePortrait(dir, bib, bytesOf(req));
        broadcastToUI({ type: 'PORTRAITS_UPDATE', competition, event });
        notifyLocalChange(competition, event);
        const saved = (await listPortraits(dir)).find((portrait) => portrait.bib === bib)!;
        res.status(created ? 201 : 200).json({ bib, url: portraitUrl(competition, event, bib, saved.mtimeMs) });
    }
);

router.delete('/competitions/:competition/:event/portraits/:bib', async (req: Request, res: Response) => {
    const { competition, event, dir } = await requestedEvent(req);
    const bib = String(req.params.bib);
    await deletePortrait(dir, bib);
    broadcastToUI({ type: 'PORTRAITS_UPDATE', competition, event });
    notifyLocalChange(competition, event);
    res.status(204).end();
});

export default router;
