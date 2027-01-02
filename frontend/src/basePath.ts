/**
 * The path the app is served below (--base-path of the server), e.g. /timing; '' at the root. The server writes it in
 * index.html; in dev mode, it is that of Vite.
 */
const written = import.meta.env.DEV ? import.meta.env.BASE_URL : document.querySelector<HTMLMetaElement>('meta[name="base-path"]')?.content;

export const BASE_PATH = (written ?? '').replace(/\/$/, '');

/** The URL of a path of the app, e.g. one given by the API: /api/theme is /timing/api/theme. */
export const appUrl = (path: string) => `${BASE_PATH}${path}`;
