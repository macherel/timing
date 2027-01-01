import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type EventSettings } from '@shared/eventSettings';
import { formProblems, settingParts, takeSettings, toSettings, toSettingsForm, typeSettingsOf } from '../src/event/settingsForm';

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
/** What is saved, or what is wrong. */
const saved = (form: ReturnType<typeof toSettingsForm>) => {
  const problems = formProblems(form);
  return problems.length > 0 ? { problems } : { settings: toSettings(form) };
};

describe('the form of the settings', () => {
  it('gives back the settings it was made from, when nothing is changed', () => {
    for (const settings of [DEFAULT_SETTINGS, SETTINGS]) expect(saved(toSettingsForm(settings))).toEqual({ settings });
  });

  it('takes an empty field as the default setting', () => {
    const form = { ...toSettingsForm(SETTINGS), attempts: '', recentRuns: '', finalists: '', duelSeconds: '', udaSort: ' ' };
    expect(saved(form)).toEqual({ settings: { ...SETTINGS, attempts: null, recentRuns: 3 } });
  });

  it('says what is wrong, and which settings to correct', () => {
    const form = toSettingsForm(SETTINGS);
    expect(saved({ ...form, attempts: 0 })).toEqual({ problems: [{ settings: ['attempts'], message: 'settings.attemptsInvalid' }] });
    expect(saved({ ...form, minDistance: '100000' })).toEqual({ problems: [{ settings: ['minDistance'], message: 'settings.minDistanceInvalid' }] });
    expect(saved({ ...form, resultRows: '1.5' })).toEqual({ problems: [{ settings: ['resultRows'], message: 'settings.resultRowsInvalid' }] });
    expect(saved({ ...form, end: form.start })).toEqual({ problems: [{ settings: ['start', 'end'], message: 'settings.startAfterEnd' }] });
  });

  it('only refuses a duration of an animation while the field is shown', () => {
    const form = { ...toSettingsForm(SETTINGS), duelSeconds: '1' };
    expect(saved(form)).toEqual({ problems: [{ settings: ['duelSeconds'], message: 'finals.settings.seconds.invalid', values: { min: 3, max: 30 } }] });
    expect(saved({ ...form, announcements: false })).toEqual({ settings: { ...SETTINGS, announcements: false } });
  });

  it('is changed by what is typed, not by how it is written', () => {
    const form = toSettingsForm(SETTINGS);
    expect(settingParts({ ...form, attempts: '3', displayName: ' Final ' })).toEqual(settingParts(form));
    expect(settingParts({ ...form, attempts: '4' })).toEqual({ ...settingParts(form), attempts: '"4"' });
    // Wrong, so not saved, but typed
    expect(settingParts({ ...form, attempts: 'x' })).not.toEqual(settingParts(form));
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
