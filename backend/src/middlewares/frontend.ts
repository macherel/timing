import express, { Express, Request, Response, NextFunction } from 'express';
import fs from 'fs';
import path from 'path';

// Frontend build output; the relative path is the same from src/middlewares and dist/middlewares
const FRONTEND_DIST_PATH = path.join(import.meta.dirname, '../../../frontend/dist');

/**
 * index.html for the path the app is served below (see utils/basePath.ts). The same page is given at every address, so
 * the files it loads, relative in the build (./assets/…), get their whole path; and the pages read theirs in a <meta>.
 */
export const pageAt = (basePath: string, html: string): string =>
    html.replace(/(\s(?:src|href)=")\.\//g, `$1${basePath}/`).replace('<meta name="base-path" content=""', `<meta name="base-path" content="${basePath}"`);

/**
 * Serves the built frontend (production mode). In dev mode the frontend is served by Vite instead.
 */
export function setupFrontendMiddleware(app: Express, basePath: string): void {
    const sendPage = async (_req: Request, res: Response) => {
        let html: string;
        try {
            html = await fs.promises.readFile(path.join(FRONTEND_DIST_PATH, 'index.html'), 'utf8');
        } catch {
            res.status(404).send('Dev mode detected: The frontend must be run via Vite (npm run dev at root) rather than the Node server.');
            return;
        }
        res.set('Cache-Control', 'public, max-age=0');
        res.type('html').send(pageAt(basePath, html));
    };

    // Not as it is in the build
    app.get('/index.html', sendPage);

    // Static assets (JS, CSS, images)
    app.use(express.static(FRONTEND_DIST_PATH, { index: false, redirect: false }));

    // SPA fallback: every non-API route returns index.html
    app.get(/(.*)/, (req: Request, res: Response, next: NextFunction) => {
        if (req.path.startsWith('/api')) {
            return next(); // Let unknown API routes reach the standard 404 handler
        }
        return sendPage(req, res);
    });
}
