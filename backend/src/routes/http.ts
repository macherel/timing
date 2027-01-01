import express, { type NextFunction, type Request, type RequestHandler, type Response, Router } from 'express';
import { lockState } from '../services/adminLock.js';
import { competitionDir, eventDir } from '../services/competitions/folders.js';
import { isCompetitionOpen } from '../services/openCompetitions.js';
import { HttpError } from '../utils/httpError.js';
import { notifyLocalChange } from '../utils/localChanges.js';
import { isLocalRequest } from '../utils/networkAccess.js';
import { broadcastToUI } from '../websocket/wsServer.js';

/** What the routers of the API share: what their requests are about, the bodies they read, and how they refuse. */

const UNKNOWN_EVENT = 'Unknown competition or event.';

/** A router of the API. Each one is made here: for the other computers, a competition that is not open does not exist. */
export function createRouter(): Router {
    const router = Router();
    router.param('competition', async (req: Request, _res: Response, next, competition: string) => {
        if (!isLocalRequest(req) && !(await isCompetitionOpen(competition))) throw new HttpError(404, UNKNOWN_EVENT);
        next();
    });
    return router;
}

/** Sends why a request is refused ({ problems, code? }), whoever threw it. Any other error is for Express: a 500. */
export function sendErrors(error: unknown, _req: Request, res: Response, next: NextFunction): void {
    if (error instanceof HttpError) res.status(error.status).json({ problems: error.problems, code: error.code });
    else next(error);
}

/** What was read about the event of a request, or a 404 when there is no such event. */
export function found<T>(value: T | null | undefined): T {
    if (value === null || value === undefined) throw new HttpError(404, UNKNOWN_EVENT);
    return value;
}

/** The names of the competition and of the event of a request, as in its URL. */
export const eventNames = (req: Request) => ({ competition: String(req.params.competition), event: String(req.params.event) });

/** The event of a request, with its folder, or a 404. */
export async function requestedEvent(req: Request): Promise<{ competition: string; event: string; dir: string }> {
    const { competition, event } = eventNames(req);
    return { competition, event, dir: found(await eventDir(competition, event)) };
}

/** The competition of a request, with its folder, or a 404. */
export async function requestedCompetition(req: Request): Promise<{ competition: string; dir: string }> {
    const competition = String(req.params.competition);
    const dir = await competitionDir(competition);
    if (!dir) throw new HttpError(404, 'Unknown competition.');
    return { competition, dir };
}

/** Only for a page whose administration is unlocked: it sends the token of the password (X-Admin-Token), when there is one. */
export const adminOnly: RequestHandler = (req, _res, next) => {
    if (!lockState(req.get('X-Admin-Token')).unlocked) throw new HttpError(403, 'The administration is locked.', 'adminLocked');
    next();
};

/** Reads a body as its raw bytes, whatever its type: a file sent as it is (see bytesOf). */
export const bytesBody = (limit: number) => express.raw({ type: () => true, limit });

export const bytesOf = (req: Request): Buffer => (Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));

/** After a change of the results or participants of an event here: the pages and the synced computers get it. */
export function eventChanged(competition: string, event: string): void {
    broadcastToUI({ type: 'SYNC_UPDATE', competition, event });
    notifyLocalChange(competition, event);
}
