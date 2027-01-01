/**
 * Why a request cannot be done: its HTTP status, what is wrong, for the page, and a code when the page tells the cases
 * apart. Thrown by the services as by the routes, and sent by sendErrors (see routes/http.ts).
 */
export class HttpError extends Error {
    readonly problems: string[];

    constructor(readonly status: number, problems: string | string[], readonly code?: string) {
        super([problems].flat().join('\n'));
        this.problems = [problems].flat();
    }
}
