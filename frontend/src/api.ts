/**
 * The API of the app: every request of the pages goes through here, but the data of the live and results pages, of which
 * the public mirror only sends what changed (see pageData.ts).
 */
import { appUrl } from './basePath';

/** A request the server refused: its message says why, as the server does. */
export class ApiError extends Error {
  readonly status: number;
  readonly problems: string[];
  /** When the page tells the reasons apart, e.g. runActive. */
  readonly code?: string;

  constructor(status: number, problems: string[], code?: string) {
    super(problems.join(' ') || `HTTP ${status}`);
    this.status = status;
    this.problems = problems;
    this.code = code;
  }
}

/** What to show of an error: why the server refused, or that it cannot be reached. */
export const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The JSON answer of a request, to a path of the app, e.g. /api/theme (null when it has none). Throws an ApiError when it is refused. */
export async function request<T = unknown>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(appUrl(url), init);
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, body?.problems ?? [], body?.code);
  return body;
}

const withJson = (method: string) => <T = unknown>(url: string, body: unknown = {}, headers: Record<string, string> = {}) =>
  request<T>(url, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

export const getJson = <T>(url: string) => request<T>(url);
export const postJson = withJson('POST');
export const putJson = withJson('PUT');
export const patchJson = withJson('PATCH');
export const remove = <T = unknown>(url: string) => request<T>(url, { method: 'DELETE' });
/** Sends a file, or a text, as it is. */
export const putFile = <T = unknown>(url: string, content: Blob | string, type: string) => request<T>(url, { method: 'PUT', headers: { 'Content-Type': type }, body: content });

/** A path of the API, each part encoded: apiPath('lines', 'Line 1') is /api/lines/Line%201. */
export const apiPath = (...parts: string[]) => `/api/${parts.map(encodeURIComponent).join('/')}`;
export const competitionPath = (competition: string, ...parts: string[]) => apiPath('competitions', competition, ...parts);
export const eventPath = (competition: string, event: string, ...parts: string[]) => apiPath('competitions', competition, event, ...parts);
export const eventTypePath = (type: string, ...parts: string[]) => apiPath('event-types', type, ...parts);
