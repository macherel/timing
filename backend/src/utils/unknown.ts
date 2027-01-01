/** Reading what comes from elsewhere (a file written by hand, a request, another computer), whose shape is not known. */

/** The properties of a value, none when it is not an object: each has still to be checked. */
export const objectOf = (value: unknown): Record<string, unknown> => (value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {});

/** The code of a system error, e.g. ENOENT for a file that does not exist. */
export const errorCode = (error: unknown): unknown => objectOf(error).code;
