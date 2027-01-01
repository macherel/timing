import type { Parts } from '../composables/useAutoSave';
import { parseHex, type ConfigForm, type DeviceForm, type GateForm, type LineForm } from './configForm';

/**
 * The configuration saved in parts: what is wrong in one place of the form stays as it is in the file, and the rest is
 * saved. Each field is a part, named by its path: `port`, `lines.<key>.start.mask`, `devices.<key>.name`… `lines.<key>` is
 * the line itself (not saved: a new one), `lines` their order. The fields that only make sense together are saved
 * together, as a unit: e.g. the address and the key of the mirror, or the pattern of a gate. A new line or device is saved
 * once all of it is right.
 */

type Simple = Exclude<keyof ConfigForm, 'lines' | 'devices'>;
const SIMPLE_UNITS: Record<Simple, string> = {
  port: 'port',
  useHttps: 'httpsPort',
  httpsPort: 'httpsPort',
  useSync: 'sync',
  syncKey: 'sync',
  syncName: 'sync',
  useMirror: 'mirror',
  mirrorUrl: 'mirror',
  mirrorKey: 'mirror',
  adminPassword: 'adminPassword',
  useDiscoveryFilter: 'discoveryFilter',
  discoveryUsagePage: 'discoveryFilter',
  discoveryUsage: 'discoveryFilter',
};
const SIMPLE = Object.keys(SIMPLE_UNITS) as Simple[];
// The fields of a device saved together
const DEVICE_UNITS: Record<string, string> = { vendorId: 'ids', productId: 'ids', usagePage: 'usage', usage: 'usage' };
const LISTS = ['lines', 'devices'] as const;

type Item = LineForm | DeviceForm;

/** What the form says for each part, to compare with what is saved. */
export function configParts(form: ConfigForm): Parts {
  const parts: Parts = {};
  // Spaces are part of the password
  const textOf = (name: string, value: unknown) => (typeof value === 'string' && name !== 'adminPassword' ? value.trim() : String(value));
  for (const name of SIMPLE) parts[name] = textOf(name, form[name]);
  for (const list of LISTS) {
    parts[list] = form[list].map(({ key }) => key).join();
    for (const { key, ...fields } of form[list] as Item[]) {
      parts[`${list}.${key}`] = '';
      for (const [name, value] of Object.entries(fields) as [string, string | boolean | GateForm][]) {
        if (typeof value !== 'object') parts[`${list}.${key}.${name}`] = textOf(name, value);
        else for (const [field, text] of Object.entries(value)) parts[`${list}.${key}.${name}.${field}`] = textOf(field, text);
      }
    }
  }
  return parts;
}

/** The unit a part is saved with. */
function unitOf(part: string): string {
  const [first, key, field] = part.split('.');
  if (field === undefined) return SIMPLE_UNITS[first as Simple] ?? part;
  return `${first}.${key}.${first === 'devices' ? (DEVICE_UNITS[field] ?? field) : field}`;
}
export const unitsOf = (parts: Iterable<string>): Set<string> => new Set([...parts].map(unitOf));

/**
 * The form with the units refused as they are saved: without the new lines and devices that have some, and with those
 * removed when `lines` or `devices` is refused.
 */
export function withSavedUnits(form: ConfigForm, saved: ConfigForm, refused: Set<string>): ConfigForm {
  const kept: ConfigForm = { ...form };
  for (const name of SIMPLE) if (refused.has(SIMPLE_UNITS[name])) Object.assign(kept, { [name]: saved[name] });
  const keptItems = <T extends Item>(list: (typeof LISTS)[number], items: T[], savedItems: T[]): T[] => [
    ...items.flatMap((item) => {
      const before = savedItems.find(({ key }) => key === item.key);
      const isRefused = (name: string) => refused.has(unitOf(`${list}.${item.key}.${name}`));
      const wrong = Object.keys(item).filter((name) => name !== 'key' && isRefused(name));
      if (!before) return wrong.length > 0 || refused.has(`${list}.${item.key}`) ? [] : [item];
      return [{ ...item, ...Object.fromEntries(wrong.map((name) => [name, before[name as keyof T]])) }];
    }),
    ...(refused.has(list) ? savedItems.filter(({ key }) => !items.some((item) => item.key === key)) : []),
  ];
  kept.lines = keptItems('lines', form.lines, saved.lines);
  kept.devices = keptItems('devices', form.devices, saved.devices);
  return kept;
}

/**
 * The units to refuse for the problems the server found in `sent`, among those changed: the one each problem is about,
 * else, when that one is not changed, what may have caused it (the other name that is the same, a device removed while a line
 * uses it…), else all of them.
 */
export function refusedUnits(problems: string[], sent: ConfigForm, changed: Set<string>): Set<string> {
  const refused = new Set<string>();
  for (const problem of problems) {
    for (const unit of causes(problem, sent, changed).find((units) => units.length > 0) ?? changed) refused.add(unit);
  }
  return refused;
}

function causes(problem: string, sent: ConfigForm, changed: Set<string>): string[][] {
  const among = (...units: string[]) => units.filter((unit) => changed.has(unit));
  const match = /^(lines|devices)\[(\d+)\]\.(\w+)/.exec(problem);
  if (!match) {
    const [name] = /^\w+/.exec(problem) ?? [''];
    return [among(name), name === 'httpsPort' ? among('port') : []];
  }
  const [, list, index, field] = match;
  const item = sent[list as (typeof LISTS)[number]][Number(index)];
  return [
    item ? among(unitOf(`${list}.${item.key}.${field}`)) : [],
    field === 'name' ? [...changed].filter((unit) => unit.startsWith(`${list}.`) && unit.endsWith('.name')) : among('devices'),
  ];
}

// The fields of the simple settings, by their name in the problems
const SIMPLE_FIELDS: Record<string, Simple> = {
  port: 'port',
  httpsPort: 'httpsPort',
  'sync.key': 'syncKey',
  'sync.name': 'syncName',
  'mirror.url': 'mirrorUrl',
  'mirror.key': 'mirrorKey',
  adminPassword: 'adminPassword',
  'discoveryFilter.usagePage': 'discoveryUsagePage',
  'discoveryFilter.usage': 'discoveryUsage',
};
const isNumber = (text: string) => !Number.isNaN(parseHex(text) ?? NaN);

/** The fields to correct for the problems the server found in the form. Of several numbers, only those that are not one. */
export function wrongParts(problems: string[], form: ConfigForm): Set<string> {
  const parts = configParts(form);
  const wrong = new Set<string>();
  for (const problem of problems) {
    const match = /^(lines|devices)\[(\d+)\]\.(?:(start|finish)\b\.?)?(.*)$/s.exec(problem);
    const item = match && form[match[1] as (typeof LISTS)[number]][Number(match[2])];
    // What is before the quotes and the verb: the names of the fields
    const names: string[] = (match ? match[4] : problem).split(/ (?:must|has|"|is)/)[0].match(/[\w.]+/g) ?? [];
    // "value has bits outside mask"
    if (/bits outside mask/.test(problem)) names.push('mask');
    const paths = names
      .map((name) => (match && item ? [match[1], item.key, match[3], name === 'device' ? 'deviceKey' : name].filter(Boolean).join('.') : SIMPLE_FIELDS[name]))
      .filter((path) => path in parts);
    const notNumbers = paths.filter((path) => !isNumber(parts[path]));
    for (const path of /must be integers/.test(problem) && notNumbers.length > 0 ? notNumbers : paths) wrong.add(path);
  }
  return wrong;
}
