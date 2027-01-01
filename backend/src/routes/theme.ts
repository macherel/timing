import type { Request, Response } from 'express';
import { loadCompetitionTheme, loadGeneralTheme, saveTheme, themeOf, themeProblems } from '../services/theme.js';
import type { Theme } from '../shared/theme.js';
import { HttpError } from '../utils/httpError.js';
import { notifyLocalChange } from '../utils/localChanges.js';
import { getWorkDir } from '../utils/workDir.js';
import { broadcastToUI } from '../websocket/wsServer.js';
import { createRouter, requestedCompetition } from './http.js';

/** The themes: the general one, and that of a competition. */
const router = createRouter();

// The general theme (of every page, but those of the events of a competition with its own), and what is wrong in the
// theme.yaml of the working directory
router.get('/theme', async (_req: Request, res: Response) => {
    res.json(await loadGeneralTheme(getWorkDir()));
});

// Changes the general theme ({ primary, secondary, mode }): the open pages follow it, and the other computers get it
router.put('/theme', async (req: Request, res: Response) => {
    const problems = themeProblems(req.body);
    if (problems.length > 0) throw new HttpError(400, problems);
    const theme = await saveTheme(getWorkDir(), themeOf(req.body), true);
    broadcastToUI({ type: 'THEME_UPDATE', competition: null });
    notifyLocalChange('', '');
    res.json({ theme, problems: [] });
});

// The theme of a competition (on the pages of its events): its own over the general one, whether it has its own, the
// general one, and what is wrong in its theme.yaml
router.get('/competitions/:competition/theme', async (req: Request, res: Response) => {
    const { dir } = await requestedCompetition(req);
    res.json(await loadCompetitionTheme(getWorkDir(), dir));
});

// Gives a competition its own theme ({ primary, secondary, mode }), or (DELETE) takes it back to the general one: the
// open pages of its events follow it, and the other computers get it
router.put('/competitions/:competition/theme', async (req: Request, res: Response) => {
    const problems = themeProblems(req.body);
    if (problems.length > 0) throw new HttpError(400, problems);
    await saveCompetitionTheme(req, res, themeOf(req.body));
});

router.delete('/competitions/:competition/theme', async (req: Request, res: Response) => {
    await saveCompetitionTheme(req, res, null);
});

async function saveCompetitionTheme(req: Request, res: Response, theme: Theme | null): Promise<void> {
    const { competition, dir } = await requestedCompetition(req);
    await saveTheme(dir, theme, false);
    broadcastToUI({ type: 'THEME_UPDATE', competition });
    notifyLocalChange(competition, '');
    res.json(await loadCompetitionTheme(getWorkDir(), dir));
}

export default router;
