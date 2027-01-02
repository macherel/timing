import { applyDelta, type Delta, type Json } from '@shared/jsonDelta';
import { appUrl } from './basePath';

/**
 * Reads the data of the live and results pages, again after each run. The public mirror then only sends what changed:
 * the page tells which version it has (?since=), named by the ETag of the mirror. The timing app names none, and always
 * sends everything.
 */

// Those of the event shown, and of one or two others
const MAX_KEPT = 12;
const DELTA_HEADER = 'x-timing-delta';

interface Version {
  hash: string;
  body: Json;
}
// By address, the last used at the end
const versions = new Map<string, Version>();

function keep(url: string, version: Version): void {
  versions.delete(url);
  versions.set(url, version);
  for (const oldest of versions.keys()) {
    if (versions.size <= MAX_KEPT) break;
    versions.delete(oldest);
  }
}

export interface PageData<T> {
  ok: boolean;
  status: number;
  body: T;
}

/** The JSON data at an address. What it gives is shared: it is not to be changed. */
export async function readPageData<T>(url: string): Promise<PageData<T>> {
  const known = versions.get(url);
  if (known) {
    const response = await fetch(appUrl(`${url}?since=${known.hash}`));
    const hash = response.headers.get(DELTA_HEADER);
    if (response.ok && hash) {
      const delta: Delta | null = await response.json();
      try {
        const body = delta === null ? known.body : applyDelta(known.body, delta);
        keep(url, { hash, body });
        return { ok: true, status: response.status, body: body as T };
      } catch {
        // Not for the version kept (it should not happen): everything is read again
        versions.delete(url);
        return readPageData(url);
      }
    }
    return whole(url, response);
  }
  return whole(url, await fetch(appUrl(url)));
}

async function whole<T>(url: string, response: Response): Promise<PageData<T>> {
  const body = await response.json();
  // A server in between may write it otherwise (W/"…", "…-gzip"): only the hash counts
  const hash = response.ok ? /[0-9a-f]{64}/.exec(response.headers.get('etag') ?? '')?.[0] : undefined;
  if (hash) keep(url, { hash, body });
  else versions.delete(url);
  return { ok: response.ok, status: response.status, body };
}
