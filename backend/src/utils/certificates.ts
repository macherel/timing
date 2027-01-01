import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import forge from 'node-forge';
import { createLogger, errorMessage } from './logger.js';
import { userSettingsDir } from './workDir.js';
import { errorCode } from './unknown.js';

const log = createLogger('HTTPS');

/**
 * The certificates of the HTTPS server, so that the other computers of the network open the app in a secure context:
 * browsers allow some features only there (e.g. keeping the screen on, see useWakeLock.ts in the frontend), and only
 * localhost is one over HTTP.
 *
 * - An authority of this computer (ca.crt and ca.key), made once and kept: installed once on the other computers (the
 *   config page offers it), it makes them trust the certificate of the server without a warning.
 * - The certificate of the server (server.crt and server.key), signed by that authority for the names and the IPv4
 *   addresses of this computer, made again at startup when one of them is new (e.g. another address from the router) or
 *   when it expires within a month: the other computers still trust it.
 *
 * Kept in the https folder of the settings of the user (see userSettingsDir), outside the app folder: they survive an
 * update of the app, and the key of the authority never leaves this computer.
 */
export interface Certificates {
    key: string;
    cert: string;
    // The certificate of the authority, in PEM, to install on the other computers
    ca: string;
    // Its SHA-256 fingerprint (hex pairs separated by colons), shown to check the file installed
    caFingerprint: string;
}

const CA_DAYS = 3650;
// The certificate of the server: at most 397 days, as browsers ask of certificates
const SERVER_DAYS = 397;
const RENEW_BEFORE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export const certificatesDir = () => path.join(userSettingsDir(), 'https');

/** The names and the IPv4 addresses the certificate of the server is for: localhost, this computer, its networks. */
export function serverNames(): { dns: string[]; ips: string[] } {
    const host = os.hostname().toLowerCase();
    const dns = [...new Set(['localhost', host, host.includes('.') ? host : `${host}.local`])];
    const ips = ['127.0.0.1'];
    for (const addresses of Object.values(os.networkInterfaces())) {
        for (const address of addresses ?? []) {
            if (address.family === 'IPv4' && !address.internal && !ips.includes(address.address)) ips.push(address.address);
        }
    }
    return { dns, ips };
}

/** Its certificates, made or made again when needed (see Certificates). Throws when they cannot be written. */
export function ensureCertificates(dir = certificatesDir()): Certificates {
    fs.mkdirSync(dir, { recursive: true });
    const file = (name: string) => path.join(dir, name);

    let ca = readPair(file('ca.crt'), file('ca.key'));
    if (!ca || ca.cert.validity.notAfter.getTime() - Date.now() < RENEW_BEFORE_DAYS * DAY_MS) {
        ca = makeAuthority();
        writePair(file('ca.crt'), file('ca.key'), ca);
        log.info(`New certificate authority in ${dir}: install ca.crt on the other computers again.`);
    }

    const names = serverNames();
    let server = readPair(file('server.crt'), file('server.key'));
    if (!server || !serverStillGood(server.cert, ca.cert, names)) {
        server = makeServerCertificate(ca, names);
        writePair(file('server.crt'), file('server.key'), server);
        log.info(`New certificate for ${[...names.dns, ...names.ips].join(', ')}.`);
    }

    const caPem = forge.pki.certificateToPem(ca.cert);
    return {
        key: forge.pki.privateKeyToPem(server.key),
        cert: forge.pki.certificateToPem(server.cert),
        ca: caPem,
        caFingerprint: fingerprint(caPem),
    };
}

interface Pair {
    cert: forge.pki.Certificate;
    key: forge.pki.rsa.PrivateKey;
}

function readPair(certFile: string, keyFile: string): Pair | null {
    try {
        return {
            cert: forge.pki.certificateFromPem(fs.readFileSync(certFile, 'utf8')),
            key: forge.pki.privateKeyFromPem(fs.readFileSync(keyFile, 'utf8')) as forge.pki.rsa.PrivateKey,
        };
    } catch (error) {
        if (errorCode(error) !== 'ENOENT') log.warn(`${certFile} cannot be read, made again: ${errorMessage(error)}`);
        return null;
    }
}

function writePair(certFile: string, keyFile: string, pair: Pair): void {
    // The key first, readable by the user only
    fs.writeFileSync(keyFile, forge.pki.privateKeyToPem(pair.key), { mode: 0o600 });
    fs.writeFileSync(certFile, forge.pki.certificateToPem(pair.cert));
}

/** A key pair made by Node (much faster than in JavaScript), for forge. */
function newKeys(): { privateKey: forge.pki.rsa.PrivateKey; publicKey: forge.pki.rsa.PublicKey } {
    const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const key = forge.pki.privateKeyFromPem(privateKey.export({ type: 'pkcs1', format: 'pem' }).toString()) as forge.pki.rsa.PrivateKey;
    return { privateKey: key, publicKey: forge.pki.setRsaPublicKey(key.n, key.e) };
}

function newCertificate(publicKey: forge.pki.PublicKey, days: number): forge.pki.Certificate {
    const cert = forge.pki.createCertificate();
    cert.publicKey = publicKey;
    // Positive (the first bit clear), unique
    cert.serialNumber = `0${crypto.randomBytes(15).toString('hex')}`;
    // A little in the past: computers whose clock is a bit behind accept it
    cert.validity.notBefore = new Date(Date.now() - DAY_MS);
    cert.validity.notAfter = new Date(Date.now() + days * DAY_MS);
    return cert;
}

function makeAuthority(): Pair {
    const keys = newKeys();
    const cert = newCertificate(keys.publicKey, CA_DAYS);
    const subject = [
        { name: 'commonName', value: `Timing CA (${os.hostname()})` },
        { name: 'organizationName', value: 'Timing' },
    ];
    cert.setSubject(subject);
    cert.setIssuer(subject);
    cert.setExtensions([
        { name: 'basicConstraints', cA: true, pathLenConstraint: 0, critical: true },
        { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
        { name: 'subjectKeyIdentifier' },
    ]);
    cert.sign(keys.privateKey, forge.md.sha256.create());
    return { cert, key: keys.privateKey };
}

function makeServerCertificate(ca: Pair, names: { dns: string[]; ips: string[] }): Pair {
    const keys = newKeys();
    const cert = newCertificate(keys.publicKey, SERVER_DAYS);
    cert.setSubject([{ name: 'commonName', value: os.hostname() }]);
    cert.setIssuer(ca.cert.subject.attributes);
    cert.setExtensions([
        { name: 'basicConstraints', cA: false },
        { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
        { name: 'extKeyUsage', serverAuth: true },
        { name: 'subjectAltName', altNames: [...names.dns.map((value) => ({ type: 2, value })), ...names.ips.map((ip) => ({ type: 7, ip }))] },
        { name: 'subjectKeyIdentifier' },
        { name: 'authorityKeyIdentifier', keyIdentifier: ca.cert.generateSubjectKeyIdentifier().getBytes() },
    ]);
    cert.sign(ca.key, forge.md.sha256.create());
    return { cert, key: keys.privateKey };
}

/** Whether the certificate of the server is signed by this authority, for all these names, and not about to expire. */
function serverStillGood(cert: forge.pki.Certificate, ca: forge.pki.Certificate, names: { dns: string[]; ips: string[] }): boolean {
    try {
        if (!ca.verify(cert)) return false;
    } catch {
        return false;
    }
    if (cert.validity.notAfter.getTime() - Date.now() < RENEW_BEFORE_DAYS * DAY_MS) return false;
    const { altNames = [] } = (cert.getExtension('subjectAltName') ?? {}) as { altNames?: { type: number; value?: string; ip?: string }[] };
    const dns = new Set(altNames.filter((name) => name.type === 2).map((name) => name.value));
    const ips = new Set(altNames.filter((name) => name.type === 7).map((name) => name.ip));
    return names.dns.every((name) => dns.has(name)) && names.ips.every((ip) => ips.has(ip));
}

function fingerprint(pem: string): string {
    return new crypto.X509Certificate(pem).fingerprint256;
}
