import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type EventSettings } from '@shared/eventSettings';
import { fingerprint, takeSettings, toSettings, toSettingsForm, typeSettingsOf } from '../src/event/settingsForm';

const SETTINGS: EventSettings = {
  ...DEFAULT_SETTINGS,
  format: 'finals',
  finalsSource: '100m',
  finalsFilter: { column: 'category', match: 'endsWith', value: 'F' },
  finalsExcluded: ['7'],
  attempts: 3,
  recentRuns: 0,
  start: '2026-11-05T07:00Z',
  access: 'open',
  displayName: 'Final',
  liveColumns: [{ title: 'Bib', value: '{bib}' }],
  udaColumns: [{ title: '', value: '{bib}' }],
};
const saved = (form: ReturnType<typeof toSettingsForm>) => toSettings(form);

describe('the form of the settings', () => {
  it('gives back the settings it was made from, when nothing is changed', () => {
    for (const settings of [DEFAULT_SETTINGS, SETTINGS]) expect(saved(toSettingsForm(settings))).toEqual({ settings });
  });

  it('takes an empty field as the default setting', () => {
    const form = { ...toSettingsForm(SETTINGS), attempts: '', recentRuns: '', finalists: '', duelSeconds: '', udaSort: ' ' };
    expect(saved(form)).toEqual({ settings: { ...SETTINGS, attempts: null, recentRuns: 3 } });
  });

  it('says the first thing wrong', () => {
    const form = toSettingsForm(SETTINGS);
    expect(saved({ ...form, attempts: 0 })).toEqual({ problem: { message: 'settings.attemptsInvalid' } });
    expect(saved({ ...form, minDistance: '100000' })).toEqual({ problem: { message: 'settings.minDistanceInvalid' } });
    expect(saved({ ...form, resultRows: '1.5' })).toEqual({ problem: { message: 'settings.resultRowsInvalid' } });
    expect(saved({ ...form, end: form.start })).toEqual({ problem: { message: 'settings.startAfterEnd' } });
  });

  it('only refuses a duration of an animation while the field is shown', () => {
    const form = { ...toSettingsForm(SETTINGS), duelSeconds: '1' };
    expect(saved(form)).toEqual({ problem: { message: 'finals.settings.seconds.invalid', values: { min: 3, max: 30 } } });
    expect(saved({ ...form, announcements: false })).toEqual({ settings: { ...SETTINGS, announcements: false } });
  });

  it('is changed by what is typed, not by how it is written', () => {
    const form = toSettingsForm(SETTINGS);
    expect(fingerprint({ ...form, attempts: '3', displayName: ' Final ' })).toBe(fingerprint(form));
    expect(fingerprint({ ...form, attempts: '4' })).not.toBe(fingerprint(form));
    // Wrong, so not saved, but typed
    expect(fingerprint({ ...form, attempts: 'x' })).not.toBe(fingerprint(form));
  });

  it('takes settings from elsewhere, but those of each event', () => {
    const type = typeSettingsOf({ ...DEFAULT_SETTINGS, measure: 'distance', attempts: 12 });
    expect(type).not.toHaveProperty('access');
    const { start, access, displayName, finalsExcluded } = SETTINGS;
    expect(saved(takeSettings(toSettingsForm(SETTINGS), type))).toEqual({
      settings: { ...DEFAULT_SETTINGS, measure: 'distance', attempts: 12, start, access, displayName, finalsExcluded },
    });
  });
});
