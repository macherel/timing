import fs from 'node:fs';
import path from 'node:path';
import yaml from 'yaml';
import { beforeAll, describe, expect, it } from 'vitest';
import { SETTING_NAMES, validateEventSettings } from '../src/services/competitions/eventSettings.js';
import { DEFAULT_SETTINGS } from '../src/shared/eventSettings.js';

/**
 * openapi.yaml documents the API: it must list exactly the routes of src/routes/, and be consistent.
 */
const METHODS = ['get', 'put', 'post', 'patch', 'delete'];
const file = path.resolve(import.meta.dirname, '../openapi.yaml');

let spec: any;
let routes: string[];

beforeAll(async () => {
    const document = yaml.parseDocument(fs.readFileSync(file, 'utf8'));
    expect(document.errors.map((error) => error.message)).toEqual([]);
    spec = document.toJS();

    // The simulated gates are only registered with this variable: document them too
    process.env.TIMING_SIMULATE_GATES = '1';
    const { default: router } = await import('../src/routes/api.js');
    delete process.env.TIMING_SIMULATE_GATES;
    // Those of each router the API is made of
    routes = router.stack
        .flatMap((layer: any) => layer.handle.stack ?? [])
        .filter((layer: any) => layer.route)
        .flatMap((layer: any) =>
            Object.keys(layer.route.methods).map((method) => `${method.toUpperCase()} ${layer.route.path.replace(/:(\w+)/g, '{$1}')}`),
        );
});

const documented = () =>
    Object.entries(spec.paths).flatMap(([route, item]: [string, any]) =>
        Object.keys(item)
            .filter((key) => METHODS.includes(key))
            .map((method) => `${method.toUpperCase()} ${route}`),
    );

/** Every $ref of the document, with where it is. */
function refs(node: unknown, where = ''): [string, string][] {
    if (Array.isArray(node)) return node.flatMap((item, index) => refs(item, `${where}[${index}]`));
    if (!node || typeof node !== 'object') return [];
    return Object.entries(node).flatMap(([key, value]) =>
        key === '$ref' ? [[where, value as string]] : refs(value, `${where}.${key}`),
    );
}

describe('openapi.yaml', () => {
    it('documents every route of the API, and only those', () => {
        expect(documented().sort()).toEqual([...routes].sort());
    });

    it('is an OpenAPI 3.1 document', () => {
        expect(spec.openapi).toBe('3.1.0');
        expect(spec.info.title).toBeTruthy();
    });

    it('only refers to components that exist', () => {
        const missing = refs(spec)
            .filter(([, ref]) => !ref.startsWith('#/') || ref.slice(2).split('/').reduce((node: any, part) => node?.[part], spec) === undefined)
            .map(([where, ref]) => `${where}: ${ref}`);
        expect(missing).toEqual([]);
    });

    it('gives each operation a unique id, a summary, a tag and responses', () => {
        const operations = Object.values(spec.paths).flatMap((item: any) => METHODS.filter((method) => item[method]).map((method) => item[method]));
        const ids = operations.map((operation) => operation.operationId);
        expect(new Set(ids).size).toBe(ids.length);
        for (const operation of operations) {
            expect(operation.summary, operation.operationId).toBeTruthy();
            expect(operation.tags?.length, operation.operationId).toBeGreaterThan(0);
            expect(Object.keys(operation.responses ?? {}).length, operation.operationId).toBeGreaterThan(0);
        }
        const tags = new Set(spec.tags.map((tag: any) => tag.name));
        expect(operations.flatMap((operation) => operation.tags).filter((tag) => !tags.has(tag))).toEqual([]);
    });

    it('declares the parameters of each path', () => {
        const resolve = (parameter: any) =>
            parameter.$ref ? parameter.$ref.slice(2).split('/').reduce((node: any, part: string) => node[part], spec) : parameter;
        for (const [route, item] of Object.entries(spec.paths) as [string, any][]) {
            const inPath = [...route.matchAll(/\{(\w+)\}/g)].map((match) => match[1]);
            const declared = (item.parameters ?? []).map(resolve).filter((p: any) => p.in === 'path').map((p: any) => p.name);
            expect(declared.sort(), route).toEqual(inPath.sort());
        }
    });

    it('describes the settings of an event as the app checks them', () => {
        const resolve = (node: any): any => (node.$ref ? node.$ref.slice(2).split('/').reduce((at: any, part: string) => at[part], spec) : node);
        const schema = spec.components.schemas.EventSettings;
        expect(Object.keys(schema.properties).sort()).toEqual([...SETTING_NAMES].sort());
        expect([...schema.required].sort()).toEqual([...SETTING_NAMES].sort());

        const accepts = (name: string, value: unknown) => validateEventSettings({ [name]: value }).length === 0;
        for (const name of SETTING_NAMES) {
            const property = resolve(schema.properties[name]);
            const types = [property.type, ...(property.oneOf ?? []).map((option: any) => option.type)].flat();
            const usual = DEFAULT_SETTINGS[name];
            expect(types.includes('null'), `${name}: null`).toBe(accepts(name, null));
            if (property.default !== undefined) expect(property.default, `${name}: default`).toEqual(usual);
            if (property.enum) {
                for (const value of property.enum) expect(accepts(name, value), `${name}: ${value}`).toBe(true);
                expect(property.enum, `${name}: default`).toContain(usual);
                // As many as in the message of a wrong value
                const [problem] = validateEventSettings({ [name]: '?' });
                expect(problem.split(/, | or /), `${name}: values`).toHaveLength(property.enum.length);
            }
            if (property.minimum !== undefined) expect([accepts(name, property.minimum), accepts(name, property.minimum - 1)], `${name}: minimum`).toEqual([true, false]);
            if (property.maximum !== undefined) expect([accepts(name, property.maximum), accepts(name, property.maximum + 1)], `${name}: maximum`).toEqual([true, false]);
            if (types.includes('boolean')) expect([accepts(name, true), accepts(name, 'yes')], `${name}: boolean`).toEqual([true, false]);
        }
    });
});
