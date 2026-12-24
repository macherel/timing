import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import tls from 'tls';
import https from 'https';
import { afterEach, describe, expect, it } from 'vitest';
import { ensureCertificates, serverNames } from '../src/utils/certificates.js';

const dirs: string[] = [];
const tempDir = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'timing-certs-'));
    dirs.push(dir);
    return dir;
};
afterEach(() => dirs.splice(0).forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

describe('ensureCertificates', () => {
    it('makes an authority and a certificate of the server it signed, for localhost, this computer and its addresses', () => {
        const dir = tempDir();
        const { key, cert, ca, caFingerprint } = ensureCertificates(dir);
        const server = new crypto.X509Certificate(cert);
        const authority = new crypto.X509Certificate(ca);
        expect(authority.ca).toBe(true);
        expect(server.ca).toBe(false);
        expect(server.verify(authority.publicKey)).toBe(true);
        expect(server.checkHost('localhost')).toBe('localhost');
        expect(server.checkIP('127.0.0.1')).toBe('127.0.0.1');
        for (const ip of serverNames().ips) expect(server.checkIP(ip)).toBe(ip);
        expect(server.checkPrivateKey(crypto.createPrivateKey(key))).toBe(true);
        expect(caFingerprint).toBe(authority.fingerprint256);
        expect(fs.readdirSync(dir).sort()).toEqual(['ca.crt', 'ca.key', 'server.crt', 'server.key']);
        // Valid at most 397 days
        expect(new Date(server.validTo).getTime() - Date.now()).toBeLessThanOrEqual(397 * 24 * 3600 * 1000);
    });

    it('keeps them once made, and makes the certificate of the server again, with the same authority, when it no longer fits', () => {
        const dir = tempDir();
        const first = ensureCertificates(dir);
        expect(ensureCertificates(dir)).toEqual(first);

        // Another authority signed it (e.g. a file copied from elsewhere): a new one, signed by this authority
        const other = ensureCertificates(tempDir());
        fs.writeFileSync(path.join(dir, 'server.crt'), other.cert);
        fs.writeFileSync(path.join(dir, 'server.key'), other.key);
        const again = ensureCertificates(dir);
        expect(again.ca).toBe(first.ca);
        expect(again.cert).not.toBe(other.cert);
        expect(new crypto.X509Certificate(again.cert).verify(new crypto.X509Certificate(first.ca).publicKey)).toBe(true);
    });

    it('is trusted by a client that trusts the authority, without a warning', async () => {
        const { key, cert, ca } = ensureCertificates(tempDir());
        const server = https.createServer({ key, cert }, (_req, res) => res.end('ok'));
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
        const { port } = server.address() as { port: number };
        try {
            const body = await new Promise<string>((resolve, reject) => {
                https
                    .get({ host: '127.0.0.1', port, path: '/', ca, servername: 'localhost' }, (res) => {
                        let data = '';
                        res.on('data', (chunk) => (data += chunk));
                        res.on('end', () => resolve(data));
                    })
                    .on('error', reject);
            });
            expect(body).toBe('ok');
            // Without the authority: refused
            await expect(
                new Promise((resolve, reject) => tls.connect({ host: '127.0.0.1', port, servername: 'localhost' }, () => resolve(null)).on('error', reject)),
            ).rejects.toThrow(/self[- ]signed|unable to verify|issuer/i);
        } finally {
            server.close();
        }
    });
});
