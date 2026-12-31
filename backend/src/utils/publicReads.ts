/**
 * The data of the live and results pages, below /api: what the other computers of the network may read (see
 * networkAccess.ts), and all that the public mirror takes and shows (see mirror/server.ts).
 */
const EVENT = '/competitions/[^/]+/[^/]+';
const IMAGES = [
    `${EVENT}/portraits/[^/]+`,
    // The sponsor images, not the lists of their folders
    '/sponsors/all/[^/]+',
    '/sponsors/competition/[^/]+/[^/]+',
    '/sponsors/event/[^/]+/[^/]+/[^/]+',
];
const DATA = [
    '/live',
    '/competitions',
    '/theme',
    '/competitions/[^/]+/theme',
    `${EVENT}/(settings|participants|results|standings|finals|sponsors|portraits)`,
];

const matcher = (patterns: string[]) => {
    const expression = new RegExp(`^(${patterns.join('|')})$`);
    return (path: string) => expression.test(path);
};

/** Whether a path below /api is an image of the live and results pages. */
export const isPublicImage = matcher(IMAGES);

/** Whether a path below /api is an image or JSON data of the live and results pages. */
export const isPublicRead = matcher([...IMAGES, ...DATA]);
