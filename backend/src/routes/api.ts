import { Router } from 'express';
import appRoutes from './app.js';
import competitionsRoutes from './competitions.js';
import configRoutes from './config.js';
import linesRoutes from './lines.js';
import participantsRoutes from './participants.js';
import portraitsRoutes from './portraits.js';
import resultsRoutes from './results.js';
import rulesRoutes from './rules.js';
import settingsRoutes from './settings.js';
import sponsorsRoutes from './sponsors.js';
import syncRoutes from './sync.js';
import themeRoutes from './theme.js';
import { sendErrors } from './http.js';

/** The API, below /api: a router for each domain, documented in openapi.yaml. */
const router = Router();

router.use(appRoutes, competitionsRoutes, settingsRoutes, participantsRoutes, resultsRoutes, linesRoutes, rulesRoutes, portraitsRoutes, sponsorsRoutes, themeRoutes, syncRoutes, configRoutes);
router.use(sendErrors);

export default router;
