import fs from 'fs';
import path from 'path';
import { getWorkDir } from '../utils/workDir.js';
import { isCompetitionPublished } from './competitions/competitionState.js';
import { loadEventSettings } from './competitions/eventSettings.js';
import { competitionDir, eventDir, listCompetitions } from './competitions/folders.js';
import { loadEventParticipants, loadFinals } from './finals.js';
import { firstOpenEvent, type OpenCompetition } from './openCompetitions.js';
import { listPortraits, portraitsDir } from './portraits.js';
import { eventStandings, loadResults } from './results/eventResults.js';
import { listSponsors, SPONSOR_SCOPES, sponsorFolder, type SponsorFolder, zoneSettingsOf } from './sponsors.js';
import { loadCompetitionTheme, loadGeneralTheme } from './theme.js';

/**
 * What the live and results pages read about the published competitions, for the public mirror (see publishService.ts):
 * the same answers as those of the API to another computer of the network, without the problems found in the files.
 */

// ---------------------------------------------------------------------------
// Shared with the routes of the API
// ---------------------------------------------------------------------------

export function sponsorFolderPath({ scope, competition, event }: SponsorFolder): string {
    return ['/api/sponsors', scope, ...(scope === 'all' ? [] : [competition]), ...(scope === 'event' ? [event] : [])]
        .map((part, index) => (index === 0 ? part : encodeURIComponent(part)))
        .join('/');
}
export const sponsorImageUrl = (folder: SponsorFolder, file: string) => `${sponsorFolderPath(folder)}/${encodeURIComponent(file)}`;

// Their address changes with the image, so that one replaced under the same name is read again
const versioned = (url: string, mtimeMs: number) => `${url}?v=${Math.round(mtimeMs)}`;

/** An image shown on the pages of an event: its address, and its file. */
export interface PublicImage {
    // Below /api, without its version
    path: string;
    file: string;
}

/** The sponsors of an event as its pages read them: every competition's, its competition's and its own. */
export async function eventSponsors(competition: string, event: string) {
    const images: PublicImage[] = [];
    const sponsors = await Promise.all(
        (await listSponsors(competition, event)).map(async ({ scope, file, placement }) => {
            const folder = sponsorFolder(scope, competition, event);
            const url = sponsorImageUrl(folder, file);
            images.push({ path: url.slice('/api'.length), file: path.join(folder.dir, file) });
            const stats = await fs.promises.stat(path.join(folder.dir, file)).catch(() => null);
            return { name: path.parse(file).name, placement, url: versioned(url, stats?.mtimeMs ?? 0) };
        }),
    );
    return { data: { sponsors, zones: await zoneSettingsOf(SPONSOR_SCOPES, competition, event) }, images };
}

const eventPath = (competition: string, event: string) => `/competitions/${encodeURIComponent(competition)}/${encodeURIComponent(event)}`;

const portraitPath = (competition: string, event: string, bib: string) => `${eventPath(competition, event)}/portraits/${encodeURIComponent(bib)}`;
export const portraitUrl = (competition: string, event: string, bib: string, mtimeMs: number) => versioned(`/api${portraitPath(competition, event, bib)}`, mtimeMs);

/** The portraits of the participants of an event (shown by the live page of finals), by bib. */
export async function eventPortraits(dir: string, competition: string, event: string) {
    const images: PublicImage[] = [];
    const portraits = (await listPortraits(dir)).map(({ bib, file, mtimeMs }) => {
        images.push({ path: portraitPath(competition, event, bib), file: path.join(portraitsDir(dir), file) });
        return { bib, url: portraitUrl(competition, event, bib, mtimeMs) };
    });
    return { data: { portraits }, images };
}

// ---------------------------------------------------------------------------
// The published competitions
// ---------------------------------------------------------------------------

/** JSON data by address below /api, and the images it refers to. */
export interface PublicData {
    json: Map<string, unknown>;
    images: PublicImage[];
}

/**
 * What changes with the runs of an event: its settings, participants, results, ranking and finals. Null for an unknown
 * event.
 */
export async function eventResults(competition: string, event: string): Promise<Map<string, unknown> | null> {
    const dir = await eventDir(competition, event);
    if (!dir) return null;
    const [settings, participants, results, standings, finals] = await Promise.all([
        loadEventSettings(dir),
        loadEventParticipants(competition, event),
        loadResults(competition, event),
        eventStandings(competition, event, true),
        loadFinals(competition, event),
    ]);
    const base = eventPath(competition, event);
    return new Map<string, unknown>([
        [`${base}/settings`, { ...settings, problems: [] }],
        [`${base}/participants`, { ...participants, problems: [] }],
        [`${base}/results`, { results }],
        [`${base}/standings`, standings],
        [`${base}/finals`, { finals: finals ?? null }],
    ]);
}

/**
 * The competitions published, whether they are open or not: it is chosen for each one. Each with the event its pages
 * open at first. Fails, rather than leaving one out, when that cannot be read.
 */
export async function listPublishedCompetitions(): Promise<OpenCompetition[]> {
    const published: OpenCompetition[] = [];
    for (const { name, events } of await listCompetitions()) {
        const dir = await competitionDir(name);
        if (!dir || events.length === 0 || !(await isCompetitionPublished(dir))) continue;
        published.push({ name, events, openEvent: (await firstOpenEvent({ name, events })) ?? events[0] });
    }
    return published;
}

/** Everything the pages read about the published competitions. */
export async function publishedData(competitions: OpenCompetition[]): Promise<PublicData> {
    // A folder not found (a USB stick unplugged…) is not one without competitions
    await fs.promises.access(getWorkDir());
    const json = new Map<string, unknown>([
        ['/competitions', { workDir: '', competitions }],
        ['/theme', { ...(await loadGeneralTheme(getWorkDir())), problems: [] }],
    ]);
    const images = new Map<string, PublicImage>();
    for (const { name, events } of competitions) {
        const dir = await competitionDir(name);
        if (!dir) continue;
        json.set(`/competitions/${encodeURIComponent(name)}/theme`, { ...(await loadCompetitionTheme(getWorkDir(), dir)), problems: [] });
        for (const event of events) {
            const own = await eventDir(name, event);
            const results = await eventResults(name, event);
            if (!own || !results) continue;
            for (const [address, data] of results) json.set(address, data);
            const sponsors = await eventSponsors(name, event);
            const portraits = await eventPortraits(own, name, event);
            json.set(`${eventPath(name, event)}/sponsors`, sponsors.data);
            json.set(`${eventPath(name, event)}/portraits`, portraits.data);
            for (const image of [...sponsors.images, ...portraits.images]) images.set(image.path, image);
        }
    }
    return { json, images: [...images.values()] };
}
