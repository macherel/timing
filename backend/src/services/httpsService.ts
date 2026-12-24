import type { Express } from 'express';
import https from 'https';
import type { Server } from 'http';
import { ensureCertificates, serverNames, type Certificates } from '../utils/certificates.js';
import { createLogger, errorMessage } from '../utils/logger.js';

const log = createLogger('HTTPS');

/**
 * The HTTPS server, beside the HTTP one: the same app, for the other computers of the network (see certificates.ts).
 * The HTTP port stays for this computer (localhost is a secure context) and for the sync between computers.
 */
export interface HttpsStatus {
    // Null when there is none (httpsPort: false), or when it cannot start
    port: number | null;
    // Why it cannot start
    problem: string | null;
    // The addresses to open on the other computers: one for each IPv4 address of this computer, then its name
    urls: string[];
    // SHA-256 fingerprint of the authority to install on them
    caFingerprint: string | null;
}

let status: HttpsStatus = { port: null, problem: null, urls: [], caFingerprint: null };
let certificates: Certificates | null = null;

export const httpsStatus = (): HttpsStatus => status;
/** The certificate of the authority of this computer, in PEM, to install on the others; null without HTTPS. */
export const authorityCertificate = (): string | null => certificates?.ca ?? null;

/** Starts the HTTPS server on `port`; null when it cannot (logged, and told by httpsStatus). */
export function startHttpsServer(app: Express, port: number, onListening: (server: Server) => void): Server | null {
    try {
        certificates = ensureCertificates();
    } catch (error) {
        status = { port: null, problem: `The certificates cannot be made: ${errorMessage(error)}`, urls: [], caFingerprint: null };
        log.error(status.problem!);
        return null;
    }
    const server = https.createServer({ key: certificates.key, cert: certificates.cert }, app);
    server.on('error', (error: NodeJS.ErrnoException) => {
        const problem = error.code === 'EADDRINUSE' ? `Port ${port} is already used: choose another httpsPort in config.yaml.` : `Cannot listen on port ${port}: ${error.message}`;
        status = { ...status, port: null, problem };
        log.error(`HTTPS off. ${problem}`);
    });
    server.listen(port, () => {
        const { dns, ips } = serverNames();
        const hosts = [...ips.filter((ip) => ip !== '127.0.0.1'), ...dns.filter((name) => name !== 'localhost')];
        status = { port, problem: null, urls: hosts.map((host) => `https://${host}:${port}`), caFingerprint: certificates!.caFingerprint };
        log.info(`🔒 HTTPS on port ${port}, for the other computers: ${status.urls.join(', ')}`);
        onListening(server);
    });
    return server;
}
