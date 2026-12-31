/**
 * What changed between two versions of JSON data, to send only that: after a run, one line of the results and the ranks
 * of a few participants, rather than whole lists.
 *
 * This file is imported by the frontend too (see templates.ts there), so it imports nothing.
 */

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export type Delta =
    // Another value
    | { v: Json }
    // An object: the keys changed or added, and those removed
    | { o: Record<string, Delta>; r?: string[] }
    // An array, item by item: [first, count] items of the old one as they were, the item i of the old one changed, or
    // a new one
    | { a: ([number, number] | { i: number; d: Delta } | { v: Json })[] };

const isObject = (value: Json): value is { [key: string]: Json } => value !== null && typeof value === 'object' && !Array.isArray(value);

/** What makes a line the same one once changed: its bib, and its start for a run. Null: only itself. */
const lineKey = (item: Json): string | null =>
    isObject(item) && typeof item.bib === 'string' ? `${item.bib}\n${typeof item.start === 'string' ? item.start : ''}` : null;

function diffArrays(before: Json[], after: Json[]): Delta {
    const texts = before.map((item) => JSON.stringify(item));
    const byText = new Map(texts.map((text, index) => [text, index]));
    const byKey = new Map(before.flatMap((item, index) => (lineKey(item) === null ? [] : [[lineKey(item)!, index] as const])));
    const items: Extract<Delta, { a: unknown }>['a'] = [];
    // The item of the old array after the last one used: the next one, when nothing moved
    let next = 0;
    for (const item of after) {
        const text = JSON.stringify(item);
        const same = texts[next] === text ? next : byText.get(text);
        if (same !== undefined) {
            const last = items.at(-1);
            if (Array.isArray(last) && last[0] + last[1] === same) last[1]++;
            else items.push([same, 1]);
            next = same + 1;
            continue;
        }
        const key = lineKey(item);
        const changed = key === null ? undefined : byKey.get(key);
        if (changed === undefined) {
            items.push({ v: item });
        } else {
            items.push({ i: changed, d: diffJson(before[changed], item) });
            next = changed + 1;
        }
    }
    return { a: items };
}

/** What changes `before` into `after`. */
export function diffJson(before: Json, after: Json): Delta {
    if (Array.isArray(before) && Array.isArray(after)) return diffArrays(before, after);
    if (!isObject(before) || !isObject(after)) return { v: after };
    const changed: [string, Delta][] = [];
    for (const [key, value] of Object.entries(after)) {
        if (!Object.hasOwn(before, key)) changed.push([key, { v: value }]);
        else if (JSON.stringify(before[key]) !== JSON.stringify(value)) changed.push([key, diffJson(before[key], value)]);
    }
    const removed = Object.keys(before).filter((key) => !Object.hasOwn(after, key));
    return { o: Object.fromEntries(changed), ...(removed.length > 0 ? { r: removed } : {}) };
}

/** `before` with a delta applied: another value, `before` is not changed. Throws when the delta is for another one. */
export function applyDelta(before: Json, delta: Delta): Json {
    if ('v' in delta) return delta.v;
    if ('o' in delta) {
        if (!isObject(before)) throw new Error('the delta is for an object');
        const after = Object.fromEntries(Object.entries(before).filter(([key]) => !delta.r?.includes(key)));
        for (const [key, change] of Object.entries(delta.o)) after[key] = applyDelta(before[key] ?? null, change);
        return after;
    }
    if (!Array.isArray(before)) throw new Error('the delta is for a list');
    return delta.a.flatMap((item) => {
        if (Array.isArray(item)) {
            const [first, count] = item;
            if (first < 0 || first + count > before.length) throw new Error('the delta is for a longer list');
            return before.slice(first, first + count);
        }
        if ('v' in item) return [item.v];
        if (!(item.i in before)) throw new Error('the delta is for a longer list');
        return [applyDelta(before[item.i], item.d)];
    });
}

/** The delta between two versions as texts, or null when it would not give the very same text. */
export function textDelta(before: string, after: string): Delta | null {
    const old: Json = JSON.parse(before);
    const delta = diffJson(old, JSON.parse(after));
    return JSON.stringify(applyDelta(old, delta)) === after ? delta : null;
}
