import { describe, expect, it } from 'vitest';
import { changedParts } from '../src/composables/useAutoSave';
import { emptyLine, toConfig, toForm, type ConfigForm } from '../src/config/configForm';
import { configParts, refusedUnits, unitsOf, withSavedUnits, wrongParts } from '../src/config/partialConfig';
import { validateDevicesConfig } from '../../backend/src/services/hardware/deviceConfig';

const button = (device: string, mask: number) => ({ device, byteIndex: 0, mask, value: mask });
const line = (name: string, device: string) => ({ name, enabled: true, start: button(device, 1), finish: button(device, 2) });
const device = (name: string, productId: number) => ({ name, vendorId: 1, productId });
const saved = toForm({ port: 3001, lines: [line('North', 'A'), line('South', 'B')], devices: [device('A', 1), device('B', 2)] });

/** What is saved of the form once changed, with the check of the server, and the parts left unsaved. */
function save(change: (form: ConfigForm) => void) {
  const form: ConfigForm = JSON.parse(JSON.stringify(saved));
  change(form);
  const changed = unitsOf(changedParts(configParts(form), configParts(saved)));
  const refused = new Set<string>();
  for (let tries = 0; tries < 10; tries++) {
    const kept = withSavedUnits(form, saved, refused);
    const problems = validateDevicesConfig(JSON.parse(JSON.stringify(toConfig(kept))));
    if (problems.length === 0) return { config: toConfig(kept), unsaved: [...changedParts(configParts(form), configParts(kept))] };
    for (const unit of refusedUnits(problems, kept, new Set([...changed].filter((unit) => !refused.has(unit))))) refused.add(unit);
  }
  throw new Error('not saved');
}

describe('the configuration saved in parts', () => {
  const [north, south] = saved.lines;

  it('saves the rest when a field is wrong', () => {
    const { config, unsaved } = save((form) => {
      form.port = '70000';
      form.lines[0].name = 'N';
      form.lines[0].start.mask = 'zz';
      form.adminPassword = 'secret';
    });
    expect(config).toMatchObject({ port: 3001, adminPassword: 'secret', lines: [{ name: 'N', start: { mask: 1 } }, { name: 'South' }] });
    expect(unsaved).toEqual(['port', `lines.${north.key}.start.mask`]);
  });

  it('keeps together the fields that only make sense together', () => {
    const { config, unsaved } = save((form) => Object.assign(form, { useMirror: true, mirrorUrl: 'mirror.example', mirrorKey: 'short', port: '8080' }));
    expect(config.mirror).toBeUndefined();
    expect(config.port).toBe(8080);
    expect(unsaved).toEqual(['useMirror', 'mirrorUrl', 'mirrorKey']);
  });

  it('leaves out a new line until all of it is right', () => {
    const { config, unsaved } = save((form) => {
      form.lines.unshift(emptyLine('New', form.devices[0].key));
      form.lines[2].name = 'S';
    });
    expect(config.lines?.map(({ name }) => name)).toEqual(['North', 'S']);
    expect(unsaved).toContain('lines');
  });

  it('keeps a device removed while a line uses it, and saves the other changes', () => {
    const { config, unsaved } = save((form) => {
      form.devices.shift();
      form.lines[1].name = 'S';
    });
    expect(config.devices.map(({ name }) => name).sort()).toEqual(['A', 'B']);
    expect(config.lines?.[1].name).toBe('S');
    expect(unsaved).toContain(`devices.${saved.devices[0].key}`);
  });

  it('refuses a name changed to that of another line, before or after it', () => {
    expect(save((form) => (form.lines[0].name = 'South')).unsaved).toEqual([`lines.${north.key}.name`]);
    expect(save((form) => (form.lines[1].name = 'North')).unsaved).toEqual([`lines.${south.key}.name`]);
  });

  it('tells the fields to correct', () => {
    const wrong = (change: (form: ConfigForm) => void) => {
      const form: ConfigForm = JSON.parse(JSON.stringify(saved));
      change(form);
      return [...wrongParts(validateDevicesConfig(JSON.parse(JSON.stringify(toConfig(form)))), form)];
    };
    const start = `lines.${north.key}.start`;
    expect(wrong((form) => (form.lines[0].start.mask = 'zz'))).toEqual([`${start}.mask`]);
    expect(wrong((form) => (form.lines[0].start.value = '0x02'))).toEqual([`${start}.value`, `${start}.mask`]);
    expect(wrong((form) => form.devices.shift())).toEqual([`${start}.deviceKey`, `lines.${north.key}.finish.deviceKey`]);
    expect(wrong((form) => (form.devices[1].name = 'A'))).toContain(`devices.${saved.devices[1].key}.name`);
    expect(wrong((form) => (form.devices[0].vendorId = ''))).toEqual([`devices.${saved.devices[0].key}.vendorId`]);
    expect(wrong((form) => Object.assign(form, { port: 'x', useMirror: true, mirrorUrl: 'mirror.example', mirrorKey: 'short' }))).toEqual(['port', 'mirrorKey']);
  });

  it('refuses the port that is that of HTTPS, whichever was changed', () => {
    expect(save((form) => (form.httpsPort = '3001')).unsaved).toEqual(['httpsPort']);
  });
});
