/** The config.yaml of the working directory: the lines, their devices and the app (see services/hardware/deviceConfig.ts). */

/** Bits of a HID report that a button sets: it is pressed while (report[byteIndex] & mask) === value. */
export interface ReportPattern {
    reportId?: number;       // Optional: only look at reports whose byte 0 (report ID) has this value
    byteIndex: number;       // Byte to inspect (index 0 is the report ID for numbered reports)
    mask: number;            // Bits of that byte to compare
    value: number;           // Matches when (byte & mask) === value
}

export type Gate = 'start' | 'finish';
export const GATES: Gate[] = ['start', 'finish'];

/** The button of a device that marks the start or the finish of a line. */
export interface GateRule extends ReportPattern {
    device: string;               // Name of a device of the devices list
    edge?: 'press' | 'release';   // When the crossing is recorded: when the pattern starts matching (default) or stops
}

/**
 * A timing line: one participant at a time is timed on it, from a crossing of its start gate to one of its finish gate.
 */
export interface LineRule {
    name: string;            // Shown on the race and live pages, so it must be unique
    enabled: boolean;
    start: GateRule;
    finish: GateRule;
}

/**
 * A device to listen to: which HID interface it is. The lines say which of its buttons start or finish them.
 */
export interface DeviceRule {
    name: string;           // Referred to by the lines, so it must be unique
    vendorId: number;
    productId: number;
    usagePage?: number;     // Optional: HID interface to use, overrides discoveryFilter for this rule
    usage?: number;
    serialNumber?: string;  // Optional: bind the rule to one specific unit
    usbPort?: string;       // Optional: bind the rule to a physical USB port, e.g. "3-5" (Linux, and Windows over WinUSB)
    logReports?: boolean;   // Optional: log every changed raw report, to work out the button bits
}

export interface SyncSettings {
    key: string | number;   // Only instances with the same key sync together
    name?: string;          // Shown to the other instances (the computer name by default)
}

export interface MirrorSettings {
    url: string;            // The address of the public mirror, http or https
    key: string;            // Its key (see mirror/server.ts)
}

export interface DevicesConfig {
    // Optional HTTP port of the app, read at startup (--port and the PORT environment variable take precedence)
    port?: number;
    // Optional HTTPS port, for the other computers of the network (see certificates.ts): the HTTP port + 1 by default,
    // false for none. Read at startup (--https-port and the HTTPS_PORT environment variable take precedence)
    httpsPort?: number | false;
    // Optional: sync with the instances on the local network that have the same key
    sync?: SyncSettings;
    // Optional: the public mirror this computer publishes on (see publishService.ts). On one computer only
    mirror?: MirrorSettings;
    // Optional: hides the administration pages and the event settings until it is typed (see adminLock.ts)
    adminPassword?: string;
    // Optional default HID interface for all rules (usagePage 1 / usage 2 = mouse)
    discoveryFilter?: {
        usagePage: number;
        usage: number;
    };
    // Missing in a file without lines: nothing is timed
    lines?: LineRule[];
    devices: DeviceRule[];
}
