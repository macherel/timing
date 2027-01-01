import type { Request, Response } from 'express';
import { validateEventSettings } from '../services/competitions/eventSettings.js';
import { listUdaFormats } from '../services/competitions/folders.js';
import { loadFinals } from '../services/finals.js';
import {
    eventStandings,
    forgetMissingResults,
    loadResults,
    previewUdaResults,
    resetResults,
    setResultStatus,
} from '../services/results/eventResults.js';
import { RUN_STATUSES } from '../services/results/rows.js';
import { getLive } from '../services/runs/live.js';
import { cancelQualification, qualifyFinalist } from '../services/runs/withoutRun.js';
import type { RunState } from '../shared/messages.js';
import { HttpError } from '../utils/httpError.js';
import { isLocalRequest } from '../utils/networkAccess.js';
import { createRouter, eventChanged, eventNames, found } from './http.js';

/** The results of an event: its runs, its rankings, its finals and its UDA export. */
const router = createRouter();

// Settings page of an event: the UDA export settings of every event, the last saved first, to copy one
router.get('/uda-formats', async (_req: Request, res: Response) => {
    res.json({ formats: await listUdaFormats() });
});

// Live and results pages of an event: the variables of the templates of the columns of their ranking, by participant
router.get('/competitions/:competition/:event/standings', async (req: Request, res: Response) => {
    const { competition, event } = eventNames(req);
    const standings = found(await eventStandings(competition, event, !isLocalRequest(req)));
    res.json(standings);
});

// Race, live, results and settings pages of an event: its finals, with their duels. null when it is won by its ranking
router.get('/competitions/:competition/:event/finals', async (req: Request, res: Response) => {
    const { competition, event } = eventNames(req);
    const finals = await loadFinals(competition, event);
    if (finals === undefined) throw new HttpError(404, 'Unknown competition or event.');
    res.json({ finals });
});

// Race page: qualifies a finalist in their duel without a run (e.g. their opponent is absent): they win it at once.
// `line`, where it is done from. DELETE cancels it
router.post('/competitions/:competition/:event/finals/duels/:duel/qualified', async (req: Request, res: Response) => {
    const { competition, event } = eventNames(req);
    const { bib, line } = req.body ?? {};
    if (typeof bib !== 'string' || bib === '') throw new HttpError(400, 'bib must be the bib of a finalist of the duel.');
    const problem = await qualifyFinalist(competition, event, String(req.params.duel), bib, typeof line === 'string' ? line : null);
    if (problem) throw new HttpError(problem.status, problem.problem);
    res.json({ finals: await loadFinals(competition, event) });
});

router.delete('/competitions/:competition/:event/finals/duels/:duel/qualified', async (req: Request, res: Response) => {
    const { competition, event } = eventNames(req);
    const problem = await cancelQualification(competition, event, String(req.params.duel));
    if (problem) throw new HttpError(problem.status, problem.problem);
    res.json({ finals: await loadFinals(competition, event) });
});

// Settings page of finals: starts them over. Their runs are saved in a backup, then dropped, and the finalists follow the
// ranking of their source again. 409 while a participant is ready or running in them
router.post('/competitions/:competition/:event/finals/restart', async (req: Request, res: Response) => {
    const { competition, event } = eventNames(req);
    if (!(await loadFinals(competition, event))) throw new HttpError(404, 'Unknown competition or event, or not finals.');
    const isHere = ({ run }: { run: RunState }) => run.status !== 'idle' && run.competition === competition && run.event === event;
    if (getLive().some((instance) => instance.lines.some(isHere))) {
        throw new HttpError(409, 'A participant is ready or running in these finals.');
    }
    await resetResults(competition, event);
    eventChanged(competition, event);
    res.json({ finals: await loadFinals(competition, event) });
});

// Settings page of an event: its UDA export with the settings being edited (not saved), and their problems
router.post('/competitions/:competition/:event/uda-preview', async (req: Request, res: Response) => {
    const { competition, event } = eventNames(req);
    const changes = req.body?.settings ?? {};
    const problems = validateEventSettings(changes);
    if (problems.length > 0) {
        res.json({ text: '', problems });
        return;
    }
    const keys = ['measure', 'attempts', 'best', 'precision', 'rounding', 'udaHeader', 'udaColumns', 'udaSeparator', 'udaSort'] as const;
    const picked = Object.fromEntries(keys.filter((key) => changes[key] !== undefined).map((key) => [key, changes[key]]));
    const preview = found(await previewUdaResults(competition, event, picked));
    res.json(preview);
});

// Race page: results of an event (every run, oldest first)
router.get('/competitions/:competition/:event/results', async (req: Request, res: Response) => {
    const { competition, event } = eventNames(req);
    const results = found(await loadResults(competition, event));
    // A results file removed or changed by hand: the last results of the lines follow it
    await forgetMissingResults(competition, event);
    res.json({ results });
});

// Race page: changes the status of a saved run (ok, invalid or dq). `bib` and `start` (the run's start instant)
// together identify it
router.patch('/competitions/:competition/:event/results', async (req: Request, res: Response) => {
    const { competition, event } = eventNames(req);
    const { bib, start, status } = req.body ?? {};
    if (typeof bib !== 'string' || typeof start !== 'string' || !RUN_STATUSES.includes(status)) {
        throw new HttpError(400, `bib (string), start (string) and status (${RUN_STATUSES.join(', ')}) are required.`);
    }
    const outcome = await setResultStatus(competition, event, bib, start, status);
    if ('problem' in outcome) throw new HttpError(outcome.status, outcome.problem);
    res.json(outcome.result);
});

export default router;
