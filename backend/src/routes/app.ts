import type { Request, Response } from 'express';
import { lockState, unlock } from '../services/adminLock.js';
import { getHardwareStatus } from '../services/hardwareService.js';
import { authorityCertificate, httpsStatus } from '../services/httpsService.js';
import { isAnyRunActive } from '../services/runs/lineRuns.js';
import { HttpError } from '../utils/httpError.js';
import { createLogger } from '../utils/logger.js';
import { isLocalRequest } from '../utils/networkAccess.js';
import { shutdown } from '../utils/shutdown.js';
import { broadcastToUI } from '../websocket/wsServer.js';
import { createRouter } from './http.js';

/** The app itself: its state, its HTTPS, its devices, the administration lock, and how it is closed. */
const router = createRouter();
const log = createLogger('API');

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
    if (!ca) throw new HttpError(404, 'This computer has no HTTPS.');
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

// Menu of the pages: closes the app { force }. The pages are told (SHUTDOWN), then the server stops once the results
// being written are written. 409 (code runActive) while a participant is ready or running on a line, unless force is
// true: their run is lost
router.post('/shutdown', (req: Request, res: Response) => {
    if (isAnyRunActive() && req.body?.force !== true) {
        throw new HttpError(409, 'A participant is ready or running on a line.', 'runActive');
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
        throw new HttpError(401, 'Wrong password.');
    }
    res.json({ token });
});

export default router;
