import type { Request, Response } from 'express';
import { eventSponsors, sponsorImageUrl } from '../services/publicData.js';
import {
    deleteSponsorImage,
    existingSponsorFolder,
    isPlacement,
    listSponsorImages,
    MAX_SPONSOR_BYTES,
    ownZoneSettings,
    placeSponsorImage,
    renameSponsorImage,
    saveSponsorImage,
    setZoneSettings,
    sponsorFolder,
    type SponsorFolder,
    sponsorImagePath,
    widerScopes,
    type ZoneChanges,
    zoneSettingProblem,
    zoneSettingsOf,
} from '../services/sponsors.js';
import { PLACEMENTS, ZONE_SETTINGS } from '../shared/sponsors.js';
import { HttpError } from '../utils/httpError.js';
import { notifyLocalChange } from '../utils/localChanges.js';
import { broadcastToUI } from '../websocket/wsServer.js';
import { bytesBody, bytesOf, createRouter, found, requestedEvent } from './http.js';

/** The sponsor images, and where they are shown. */
const router = createRouter();

// Pages of an event: its sponsor images (every competition's, its competition's and its own, sorted by name), each
// with its placement and the URL of its image, and the settings of each zone
router.get('/competitions/:competition/:event/sponsors', async (req: Request, res: Response) => {
    const { competition, event } = await requestedEvent(req);
    res.json((await eventSponsors(competition, event)).data);
});

// The sponsors folders, to manage their images: of the working directory (/sponsors/all), of a competition
// (/sponsors/competition/<competition>) and of an event (/sponsors/event/<competition>/<event>)
const SPONSOR_FOLDER_PATHS = [
    { scope: 'all', folderPath: '/sponsors/all' },
    { scope: 'competition', folderPath: '/sponsors/competition/:competition' },
    { scope: 'event', folderPath: '/sponsors/event/:competition/:event' },
] as const;

/** The sponsors folder of a request, or a 404 (unknown competition or event). */
const requestedFolder = async (scope: string, req: Request): Promise<SponsorFolder> =>
    found(await existingSponsorFolder(scope, String(req.params.competition ?? ''), String(req.params.event ?? '')));

/** After a change of a sponsors folder: the pages show the images again, and the other computers get it. */
function sponsorsChanged(folder: SponsorFolder): void {
    broadcastToUI({ type: 'SPONSORS_UPDATE' });
    notifyLocalChange(folder.competition, folder.event);
}

for (const { scope, folderPath } of SPONSOR_FOLDER_PATHS) {
    // The images of the folder, sorted by name, with their placement, and those of the wider folders; the settings of
    // the zones set in the folder, and those it inherits from the wider folders (or the default ones)
    router.get(folderPath, async (req: Request, res: Response) => {
        const folder = await requestedFolder(scope, req);
        const images = (await listSponsorImages(folder.dir)).map(({ file, placement }) => ({ file, placement, url: sponsorImageUrl(folder, file) }));
        // Shown with them, not changed here: the images of the wider folders
        const inheritedImages = [];
        for (const wider of widerScopes(scope)) {
            const widerFolder = sponsorFolder(wider, folder.competition, folder.event);
            for (const { file, placement } of await listSponsorImages(widerFolder.dir)) {
                inheritedImages.push({ scope: wider, file, placement, url: sponsorImageUrl(widerFolder, file) });
            }
        }
        const zones = await ownZoneSettings(folder.dir);
        const inheritedZones = await zoneSettingsOf(widerScopes(scope), folder.competition, folder.event);
        res.json({ images, inheritedImages, zones, inheritedZones });
    });

    // Changes settings of zones of the folder ({ zones: { <zone>: { size?, speed?, direction? } }, a value or null for
    // the inherited one)
    router.patch(folderPath, async (req: Request, res: Response) => {
        const zones = req.body?.zones;
        const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
        const entries = isObject(zones) ? Object.entries(zones) : [];
        const problems = entries.flatMap(([placement, changes]) => {
            if (!isPlacement(placement)) return [`Unknown zone ${placement}.`];
            if (!isObject(changes) || Object.keys(changes).length === 0) return [`The settings of ${placement} are an object.`];
            return Object.entries(changes)
                .map(([name, value]) => (value === null && (ZONE_SETTINGS as readonly string[]).includes(name) ? null : zoneSettingProblem(placement, name, value)))
                .filter((problem) => problem !== null);
        });
        if (entries.length === 0 || problems.length > 0) {
            throw new HttpError(400, problems.length > 0 ? problems : `zones ({ <${PLACEMENTS.join(' | ')}>: { size?, speed?, direction? } }) is required.`);
        }
        const folder = await requestedFolder(scope, req);
        await setZoneSettings(folder.dir, zones as ZoneChanges);
        sponsorsChanged(folder);
        res.json({ zones: await ownZoneSettings(folder.dir) });
    });

    // An image. An SVG file is shown as an image only: it can run nothing, even opened on its own
    router.get(`${folderPath}/:file`, async (req: Request, res: Response) => {
        const folder = await requestedFolder(scope, req);
        const file = await sponsorImagePath(folder.dir, String(req.params.file));
        if (!file) throw new HttpError(404, 'Unknown sponsor image.');
        res.set('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'");
        res.set('X-Content-Type-Options', 'nosniff');
        res.sendFile(file);
    });

    // Adds an image, or replaces the one of the same name, as the raw bytes of the body; at the place given by
    // ?placement= if any
    router.put(`${folderPath}/:file`, bytesBody(MAX_SPONSOR_BYTES), async (req: Request, res: Response) => {
        const placement = req.query.placement;
        if (placement !== undefined && !isPlacement(placement)) throw new HttpError(400, `placement is one of ${PLACEMENTS.join(', ')}.`);
        const folder = await requestedFolder(scope, req);
        const content = bytesOf(req);
        const { created } = await saveSponsorImage(folder.dir, String(req.params.file), content, placement);
        sponsorsChanged(folder);
        res.status(created ? 201 : 200).json({ file: String(req.params.file), created });
    });

    // Renames an image (name, its extension kept when it has none), and/or changes its placement
    router.patch(`${folderPath}/:file`, async (req: Request, res: Response) => {
        const folder = await requestedFolder(scope, req);
        const { name, placement } = req.body ?? {};
        if ((name !== undefined && typeof name !== 'string') || (placement !== undefined && !isPlacement(placement)) || (name === undefined && placement === undefined)) {
            throw new HttpError(400, `name (string) and/or placement (${PLACEMENTS.join(', ')}) are required.`);
        }
        let file = String(req.params.file);
        if (placement !== undefined) await placeSponsorImage(folder.dir, file, placement);
        if (name !== undefined) file = await renameSponsorImage(folder.dir, file, name);
        sponsorsChanged(folder);
        res.json({ file, url: sponsorImageUrl(folder, file) });
    });

    // Deletes an image, on the other computers too
    router.delete(`${folderPath}/:file`, async (req: Request, res: Response) => {
        const folder = await requestedFolder(scope, req);
        await deleteSponsorImage(folder.dir, String(req.params.file));
        sponsorsChanged(folder);
        res.status(204).end();
    });
}

export default router;
