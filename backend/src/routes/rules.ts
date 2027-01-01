import express, { type Request, type Response } from 'express';
import { eventTypeRulesDir } from '../services/competitions/eventTypes.js';
import { eventDir } from '../services/competitions/folders.js';
import { copyRules, deleteRules, MAX_RULES_BYTES, readRules, rulesPdfPath, saveRulesMarkdown, saveRulesPdf } from '../services/rules.js';
import { HttpError } from '../utils/httpError.js';
import { notifyLocalChange } from '../utils/localChanges.js';
import { broadcastToUI } from '../websocket/wsServer.js';
import { bytesBody, bytesOf, createRouter, found, requestedEvent } from './http.js';

/** The rules of an event, and those of an event type. */
const router = createRouter();

/** The folder of the rules of an event type, or a 404. */
async function typeDir(name: string, written = false): Promise<string> {
    const dir = await eventTypeRulesDir(name, written);
    if (!dir) throw new HttpError(404, 'Unknown event type.');
    return dir;
}

/** Answers the rules of a folder: a text in Markdown, or a PDF (`pdfUrl`, which changes with the file). */
async function answerRules(res: Response, dir: string, pdfUrl: string): Promise<void> {
    const rules = await readRules(dir);
    res.json({
        rules: !rules ? null : rules.kind === 'markdown' ? { kind: 'markdown', text: rules.text } : { kind: 'pdf', size: rules.size, url: `${pdfUrl}?v=${rules.mtimeMs}` },
    });
}

/** Answers the PDF of the rules of a folder. */
async function answerRulesPdf(res: Response, dir: string): Promise<void> {
    const file = await rulesPdfPath(dir);
    if (!file) throw new HttpError(404, 'The rules are not a PDF.');
    res.set('X-Content-Type-Options', 'nosniff');
    res.type('application/pdf');
    // Those of the event types are in a hidden folder
    res.sendFile(file, { dotfiles: 'allow' });
}

// The rules of an event, shown by the race pages
router.get('/competitions/:competition/:event/rules', async (req: Request, res: Response) => {
    const { competition, event, dir } = await requestedEvent(req);
    await answerRules(res, dir, `/api/competitions/${encodeURIComponent(competition)}/${encodeURIComponent(event)}/rules.pdf`);
});

router.get('/competitions/:competition/:event/rules.pdf', async (req: Request, res: Response) => {
    await answerRulesPdf(res, (await requestedEvent(req)).dir);
});

// The rules of an event type, copied to the events that take its settings
router.get('/event-types/:name/rules', async (req: Request, res: Response) => {
    const name = String(req.params.name);
    await answerRules(res, await typeDir(name), `/api/event-types/${encodeURIComponent(name)}/rules.pdf`);
});

router.get('/event-types/:name/rules.pdf', async (req: Request, res: Response) => {
    await answerRulesPdf(res, await typeDir(String(req.params.name)));
});

/**
 * Changes the rules of the event of a request, or of its event type (`:name`). The pages and the synced computers get
 * those of an event.
 */
async function sendRules(req: Request, res: Response, save: (dir: string) => Promise<void>): Promise<void> {
    if (req.params.name !== undefined) {
        await save(await typeDir(String(req.params.name), true));
    } else {
        const { competition, event, dir } = await requestedEvent(req);
        await save(dir);
        broadcastToUI({ type: 'RULES_UPDATE', competition, event });
        notifyLocalChange(competition, event);
    }
    res.status(204).end();
}

for (const path of ['/competitions/:competition/:event/rules', '/event-types/:name/rules']) {
    // The text as the body (text/markdown), not JSON, whose parser for every request is limited to 100 KB
    router.put(`${path}/markdown`, express.text({ type: () => true, limit: MAX_RULES_BYTES }), (req: Request, res: Response) =>
        sendRules(req, res, (dir) => saveRulesMarkdown(dir, typeof req.body === 'string' ? req.body : ''))
    );

    router.put(`${path}/pdf`, bytesBody(MAX_RULES_BYTES), (req: Request, res: Response) =>
        sendRules(req, res, (dir) => saveRulesPdf(dir, bytesOf(req)))
    );

    router.delete(path, (req: Request, res: Response) => sendRules(req, res, deleteRules));
}

// Settings page of an event: it takes a copy of the rules of an event type
router.post('/competitions/:competition/:event/rules/copy', async (req: Request, res: Response) => {
    const from = await typeDir(String(req.body?.type ?? ''));
    await sendRules(req, res, async (dir) => void (await copyRules(from, dir)));
});

// Settings page of an event type: it takes a copy of the rules of an event
router.post('/event-types/:name/rules/copy', async (req: Request, res: Response) => {
    const from = found(await eventDir(String(req.body?.competition ?? ''), String(req.body?.event ?? '')));
    await sendRules(req, res, async (dir) => void (await copyRules(from, dir)));
});

export default router;
