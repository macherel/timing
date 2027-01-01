import { describe, expect, it } from 'vitest';
import {
    acceptRequest,
    NONCE_HEADER,
    requestHeaders,
    sameSignature,
    secretOf,
    SIGNATURE_HEADER,
    type SignedRequest,
    signResponse,
} from '../src/services/syncAuth.js';

const secret = secretOf('amber-otter-glide');
const NOW = 1_800_000_000_000;

function signed(changes: Partial<SignedRequest> = {}): [SignedRequest, string] {
    const request = { method: 'POST', url: '/api/sync/notify', to: 'b', time: NOW, body: '{"id":"a"}', ...changes };
    const headers = requestHeaders(secret, request);
    return [{ ...request, nonce: headers[NONCE_HEADER] }, headers[SIGNATURE_HEADER]];
}

describe('signed sync requests', () => {
    it('accepts a request once', () => {
        const [request, signature] = signed();
        expect(acceptRequest(secret, request, signature, NOW)).toBe(true);
        expect(acceptRequest(secret, request, signature, NOW)).toBe(false);
        expect(acceptRequest(secret, ...signed(), NOW)).toBe(true);
    });

    it('refuses another key, no signature, and any change', () => {
        const [request, signature] = signed();
        expect(acceptRequest(secretOf('other'), request, signature, NOW)).toBe(false);
        expect(acceptRequest(secret, request, undefined, NOW)).toBe(false);
        for (const change of [{ method: 'GET' }, { url: '/api/sync/manifest' }, { to: 'c' }, { time: NOW + 1 }, { nonce: 'x' }, { body: '{"id":"c"}' }]) {
            expect(acceptRequest(secret, { ...request, ...change }, signature, NOW), JSON.stringify(change)).toBe(false);
        }
        expect(acceptRequest(secret, request, signature, NOW)).toBe(true);
    });

    it('refuses an old request, or one without a time', () => {
        expect(acceptRequest(secret, ...signed(), NOW + 31_000)).toBe(false);
        expect(acceptRequest(secret, ...signed({ time: NaN }), NOW)).toBe(false);
    });

    it('signs a response for its request only', () => {
        const signature = signResponse(secret, 'request', 200, 'body');
        expect(sameSignature(signature, signResponse(secret, 'request', 200, Buffer.from('body')))).toBe(true);
        expect(sameSignature(signature, signResponse(secret, 'other', 200, 'body'))).toBe(false);
        expect(sameSignature(signature, signResponse(secret, 'request', 200, 'changed'))).toBe(false);
    });
});
