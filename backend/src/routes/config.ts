import type { Request, Response } from 'express';
import {
    configPath,
    parseDevicesConfig,
    readDevicesConfigFile,
    stringifyDevicesConfig,
    validateDevicesConfig,
    writeDevicesConfigFile,
} from '../services/hardware/deviceConfig.js';
import { browseDirectory, changeWorkDir, createDirectory, getWorkDirStatus } from '../services/workDirService.js';
import { HttpError } from '../utils/httpError.js';
import { createRouter } from './http.js';

/** The config page: config.yaml, and the working directory. */
const router = createRouter();

// Config page: the current config.yaml, parsed. `config` is null when the file is missing or invalid
// (`problems` then says why, and `content` holds the text so it can be shown).
router.get('/config', async (req: Request, res: Response) => {
    const { content, modifiedAt } = await readDevicesConfigFile();
    const { config, problems } = content === null ? { config: null, problems: [] } : parseDevicesConfig(content);
    res.json({ path: configPath(), modifiedAt, config, problems, content: config ? undefined : content });
});

// Config page: check a config object without saving it
router.post('/config/validate', (req: Request, res: Response) => {
    res.json({ problems: validateDevicesConfig(req.body?.config) });
});

// Config page: save a config object as config.yaml. The hardware service picks the change up through its
// file watcher. `modifiedAt` is the modification time the page loaded (null for a new file), to detect
// concurrent changes.
router.put('/config', async (req: Request, res: Response) => {
    const { config, modifiedAt } = req.body ?? {};
    const problems = validateDevicesConfig(config);
    if (problems.length > 0) throw new HttpError(422, problems);

    const current = await readDevicesConfigFile();
    if (current.modifiedAt !== modifiedAt) throw new HttpError(409, 'config.yaml was changed by someone else since it was loaded.');

    res.json({ modifiedAt: await writeDevicesConfigFile(stringifyDevicesConfig(config)) });
});

// Config page: the working directory, where it comes from (argument, environment, saved or default), the saved
// directory not found at startup, the settings file it is saved in, and whether it holds a config.yaml
router.get('/work-dir', (req: Request, res: Response) => {
    res.json(getWorkDirStatus());
});

// Config page: uses another working directory { path, create }, now and at the next starts. 404 (code notFound) when
// it does not exist and create is not true, 409 (code runActive) while a participant is ready or running on a line
router.put('/work-dir', async (req: Request, res: Response) => {
    res.json(await changeWorkDir(req.body?.path, req.body?.create));
});

// Config page: the subdirectories of ?path= (the working directory by default), to choose a working directory
router.get('/work-dir/browse', async (req: Request, res: Response) => {
    res.json(await browseDirectory(req.query.path));
});

// Config page: creates the folder { parent, name } (parent absolute), to choose it as the working directory. 400 for an
// invalid name, 404 when the parent does not exist, 409 when the folder already exists
router.post('/work-dir/directories', async (req: Request, res: Response) => {
    res.status(201).json({ path: await createDirectory(req.body?.parent, req.body?.name) });
});

export default router;
