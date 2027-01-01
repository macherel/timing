import type { Request, Response } from 'express';
import { loadEventParticipants } from '../services/finals.js';
import { reloadDevicesConfig } from '../services/hardwareService.js';
import { getLines, isLine, isLineEnabled, isLineReady, SIMULATE_GATES } from '../services/lines.js';
import { openInstances } from '../services/openCompetitions.js';
import { handleCrossing } from '../services/raceService.js';
import { getLineRuns, getRunState, resetRuns, unknownLine } from '../services/runs/lineRuns.js';
import { getLive, peerRunOf } from '../services/runs/live.js';
import { cancelRun, prepareRun, validateRun, voidRun } from '../services/runs/runService.js';
import { disqualifyAbsent } from '../services/runs/withoutRun.js';
import { GATES } from '../shared/devicesConfig.js';
import { isManualLine, MANUAL_LINE } from '../shared/manualLines.js';
import type { Participant } from '../shared/messages.js';
import { computerName } from '../utils/computerName.js';
import { HttpError } from '../utils/httpError.js';
import { createLogger } from '../utils/logger.js';
import { isLocalRequest } from '../utils/networkAccess.js';
import { createRouter } from './http.js';
import { objectOf } from '../utils/unknown.js';

/** The timing lines of this computer and their runs, and what every computer is doing. */
const router = createRouter();
const log = createLogger('API');

// Race page: the name of this computer and its lines, each with its run (idle, ready or running) and the last run it ended
router.get('/lines', (req: Request, res: Response) => {
    res.json({ computer: computerName(), lines: getLineRuns() });
});

/** The line of a request, or a 404. */
function requestedLine(req: Request): string {
    const line = String(req.params.line);
    if (!getRunState(line)) throw new HttpError(404, unknownLine(line));
    return line;
}

/**
 * The participant a request names (`bib`, in `competition` and `event`), or a 404; a 409 when they are ready or running on
 * a synced computer.
 */
async function requestedParticipant(body: unknown): Promise<{ competition: string; event: string; participant: Participant }> {
    const { competition, event, bib } = objectOf(body);
    const unknown = new HttpError(404, 'Unknown competition, event or participant.');
    if (typeof competition !== 'string' || typeof event !== 'string') throw unknown;
    const participant = (await loadEventParticipants(competition, event))?.participants.find((p) => p.bib === String(bib));
    if (!participant) throw unknown;
    const elsewhere = peerRunOf(competition, event, participant.bib);
    if (elsewhere) {
        throw new HttpError(409, `${participant.bib} ${participant.name} is already ${elsewhere.status} on ${elsewhere.line} of ${elsewhere.computer}.`);
    }
    return { competition, event, participant };
}

/** Answers the run of a line after an action on it, or a 409 when the action has a problem. */
function answerRun(res: Response, line: string, problem: string | null = null): void {
    if (problem) throw new HttpError(409, problem);
    res.json(getRunState(line));
}

// Race page: a participant is ready on a line, its next start crossing starts their run. `bib` must be in the event.
// In an event that measures a distance, `distance` is the distance typed by the operator, in centimetres: it then waits
// for the operator to say whether it is valid (validate, invalidate or disqualify)
router.post('/lines/:line/ready', async (req: Request, res: Response) => {
    const line = requestedLine(req);
    if (!isLineReady(line)) {
        throw new HttpError(409, `${line} is not ready: it is disabled, or the app does not listen to the device of its start or finish.`);
    }
    const { competition, event, participant } = await requestedParticipant(req.body);
    const { distance, unlock, duel, alone } = req.body;
    answerRun(res, line, await prepareRun(line, competition, event, participant, distance, unlock === true, duel, alone === true));
});

// Race page: saves the distance a participant is ready with as valid. 409 when no distance waits on the line
router.post('/lines/:line/validate', (req: Request, res: Response) => {
    const line = requestedLine(req);
    answerRun(res, line, validateRun(line));
});

// Race page of finals: a finalist disqualified without a run, e.g. absent at their start (`bib`, in `competition` and
// `event`; `duel` when chosen): a DQ run is saved for them in their duel. Only while nobody is ready or running on the
// line
router.post('/lines/:line/disqualify-absent', async (req: Request, res: Response) => {
    const line = requestedLine(req);
    const { competition, event, participant } = await requestedParticipant(req.body);
    answerRun(res, line, await disqualifyAbsent(line, competition, event, participant, req.body.duel));
});

// Race page: ends the running run of a line now and saves it as DQ (disqualify) or INVALID (invalidate), without a
// time; a distance waiting to be validated is saved with this status. 409 when no run is in progress on the line
for (const [action, status] of [['disqualify', 'dq'], ['invalidate', 'invalid']] as const) {
    router.post(`/lines/:line/${action}`, (req: Request, res: Response) => {
        const line = requestedLine(req);
        answerRun(res, line, voidRun(line, status));
    });
}

// Race page of the manual line (events timed by hand): the trigger key of the event was pressed. It is the start crossing of the
// participant who is ready, or the finish crossing of the run in progress. Timestamped on arrival, before anything else
router.post('/lines/:line/key', (req: Request, res: Response) => {
    const instant = Temporal.Now.instant();
    const line = requestedLine(req);
    if (!isManualLine(line)) {
        throw new HttpError(409, `Only the manual lines ("${MANUAL_LINE}") are started and finished with the keyboard.`);
    }
    const gate = getRunState(line)?.status === 'running' ? 'finish' : 'start';
    handleCrossing(line, gate, 'Keyboard', instant);
    answerRun(res, line);
});

// Race page: abandons the ready or running run of a line, nothing is saved
router.post('/lines/:line/cancel', (req: Request, res: Response) => {
    const line = requestedLine(req);
    cancelRun(line);
    answerRun(res, line);
});

// Simulated gates (see SIMULATE_GATES): a crossing of the start or finish gate of a line (the first enabled one by default)
// now, as a device button would fire it
if (SIMULATE_GATES) {
    log.warn('Simulated gates are on (TIMING_SIMULATE_GATES=1): POST /api/simulate/crossing fires crossings, POST /api/simulate/reset starts over.');
    router.post('/simulate/crossing', (req: Request, res: Response) => {
        const { gate, line = getLines().find(isLineEnabled) } = req.body ?? {};
        if (!GATES.includes(gate)) throw new HttpError(400, `gate must be ${GATES.join(' or ')}.`);
        if (!isLine(line)) throw new HttpError(404, unknownLine(line));
        // Like its device buttons, which are not listened to
        if (!isLineEnabled(line)) throw new HttpError(409, `${line} is disabled.`);
        handleCrossing(line, gate, 'Simulator', Temporal.Now.instant());
        answerRun(res, line);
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

export default router;
