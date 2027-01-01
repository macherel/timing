import {
  DEFAULT_SETTINGS,
  EVENT_ONLY_SETTINGS,
  MAX_ANIMATION_SECONDS,
  MAX_DISTANCE_CM,
  MIN_ANIMATION_SECONDS,
  type EventSettings,
  type EventTypeSettings,
  type FinalsFilter,
} from '@shared/eventSettings';
import { defaultColumns, DEFAULT_SORT, type UdaColumn } from '@shared/udaTemplate';
import { fromLocalInput, toLocalInput } from '../race/dateTime';
import { defaultRankingColumns, sameColumns } from '../race/rankingColumns';
import { isDefault } from '../udaColumns';

/** The settings of an event, or of a type of event, as the fields of their form edit them (see EventSettingsForm). */

// A number as typed: Vue gives that of a number input as a number, and an empty field as ''
type Typed = string | number;
const textOf = (typed: Typed | null | undefined) => String(typed ?? '').trim();

/**
 * The settings typed as whole numbers: the limits of each, and the message when it is out of them. An empty field is the
 * default setting (e.g. unlimited attempts).
 */
const NUMBERS = {
  attempts: { min: 1, invalid: 'settings.attemptsInvalid' },
  attemptsPerDistance: { min: 1, invalid: 'settings.attemptsPerDistanceInvalid' },
  minDistance: { min: 1, max: MAX_DISTANCE_CM, invalid: 'settings.minDistanceInvalid' },
  recentRuns: { min: 0, invalid: 'settings.recentRunsInvalid' },
  resultRows: { min: 1, invalid: 'settings.resultRowsInvalid' },
  rankingRows: { min: 1, invalid: 'settings.rankingRowsInvalid' },
  highlightSeconds: { min: 0, invalid: 'settings.highlightSecondsInvalid' },
} satisfies Partial<Record<keyof EventSettings, { min: number; max?: number; invalid: string }>>;
type WholeNumber = keyof typeof NUMBERS;
const WHOLE_NUMBERS = Object.keys(NUMBERS) as WholeNumber[];

/** The durations of the animations of the live page in finals, in seconds. */
export const ANIMATION_SETTINGS = ['duelSeconds', 'winnerSeconds', 'podiumSeconds'] as const;
type AnimationSetting = (typeof ANIMATION_SETTINGS)[number];

/** The fields that edit a setting otherwise than as it is saved. */
interface EditedFields extends Record<WholeNumber | AnimationSetting | 'finalists', Typed> {
  // Local YYYY-MM-DDTHH:MM, empty for no limit
  start: string;
  end: string;
  // Empty: not chosen
  finalsSource: string;
  // None while their column or value is empty
  finalsFilter: FinalsFilter;
  rankedFilter: FinalsFilter;
  // The usual ones until they are changed
  liveColumns: UdaColumn[];
  resultsColumns: UdaColumn[];
  udaColumns: UdaColumn[];
}
export type SettingsForm = Omit<EventSettings, keyof EditedFields> & EditedFields;

/** The form of settings. Those a type leaves to each event (its period, access...) are the default ones. */
export function toSettingsForm(settings: EventSettings | EventTypeSettings): SettingsForm {
  const all: EventSettings = { ...DEFAULT_SETTINGS, ...settings };
  const numbers = Object.fromEntries(WHOLE_NUMBERS.map((name) => [name, all[name] ?? ''])) as Record<WholeNumber, Typed>;
  return {
    ...all,
    ...numbers,
    start: toLocalInput(all.start),
    end: toLocalInput(all.end),
    finalsSource: all.finalsSource ?? '',
    finalsFilter: all.finalsFilter ? { ...all.finalsFilter } : { column: '', match: 'endsWith', value: '' },
    rankedFilter: all.rankedFilter ? { ...all.rankedFilter } : { column: '', match: 'equals', value: '' },
    liveColumns: all.liveColumns ?? defaultRankingColumns('live'),
    resultsColumns: all.resultsColumns ?? defaultRankingColumns('results'),
    udaColumns: all.udaColumns ?? defaultColumns(all.measure),
  };
}

/** A whole number typed, null when the field is empty or wrong. */
export function wholeNumberOf(form: SettingsForm, name: WholeNumber): number | null {
  const { min, max = Infinity }: { min: number; max?: number } = NUMBERS[name];
  const text = textOf(form[name]);
  const value = Number(text);
  return text !== '' && Number.isInteger(value) && value >= min && value <= max ? value : null;
}

/** A filter as applied: null while its column or value is empty. */
export const filterOf = ({ column, match, value }: FinalsFilter): FinalsFilter | null => (column && value.trim() ? { column, match, value: value.trim() } : null);

/** What the form says, without the numbers: the settings as saved, but not checked. */
function savedFields(form: SettingsForm) {
  return {
    ...form,
    start: fromLocalInput(form.start),
    end: fromLocalInput(form.end),
    displayName: form.displayName.trim(),
    finalsSource: form.finalsSource.trim() || null,
    finalsFilter: filterOf(form.finalsFilter),
    rankedFilter: filterOf(form.rankedFilter),
    // The usual columns are saved as none: they follow the measure, or the language of the page
    liveColumns: sameColumns(form.liveColumns, defaultRankingColumns('live')) ? null : form.liveColumns,
    resultsColumns: sameColumns(form.resultsColumns, defaultRankingColumns('results')) ? null : form.resultsColumns,
    udaColumns: isDefault(form.udaColumns, form.measure) ? null : form.udaColumns,
    udaSort: form.udaSort.trim() || DEFAULT_SORT,
  };
}

export type SettingName = keyof EventSettings;

/** What the form says for each setting, to compare: the same text as long as it is not changed. */
export function settingParts(form: SettingsForm): Record<SettingName, string> {
  const numbers = [...WHOLE_NUMBERS, ...ANIMATION_SETTINGS, 'finalists' as const].map((name) => [name, textOf(form[name])]);
  const said = { ...savedFields(form), ...Object.fromEntries(numbers), finalsExcluded: [...form.finalsExcluded].sort() };
  return Object.fromEntries(Object.entries(said).map(([name, value]) => [name, JSON.stringify(value)])) as Record<SettingName, string>;
}

/** What is wrong in the form: the settings to correct, the key of its message, and what it is about. */
export interface FormProblem {
  settings: SettingName[];
  message: string;
  values?: Record<string, unknown>;
}

const isAnimationTime = (form: SettingsForm, name: AnimationSetting) => {
  const seconds = Number(textOf(form[name]) || DEFAULT_SETTINGS[name]);
  return seconds >= MIN_ANIMATION_SECONDS && seconds <= MAX_ANIMATION_SECONDS;
};

/** Everything wrong in the form. */
export function formProblems(form: SettingsForm): FormProblem[] {
  const problems: FormProblem[] = WHOLE_NUMBERS.filter((name) => wholeNumberOf(form, name) === null && textOf(form[name]) !== '').map((name) => ({
    settings: [name],
    message: NUMBERS[name].invalid,
  }));
  const seconds = ANIMATION_SETTINGS.filter((name) => !isAnimationTime(form, name));
  // Not shown: nothing to correct (see toSettings)
  if (seconds.length > 0 && form.format === 'finals' && form.announcements) {
    problems.push({ settings: seconds, message: 'finals.settings.seconds.invalid', values: { min: MIN_ANIMATION_SECONDS, max: MAX_ANIMATION_SECONDS } });
  }
  if (form.start && form.end && form.start >= form.end) problems.push({ settings: ['start', 'end'], message: 'settings.startAfterEnd' });
  return problems;
}

/** The form with some settings as they are saved, e.g. those that are wrong. */
export function withSaved(form: SettingsForm, saved: SettingsForm, names: Iterable<SettingName>): SettingsForm {
  return { ...form, ...Object.fromEntries([...names].map((name) => [name, saved[name]])) };
}

/** The settings the form says, once nothing is wrong in it (see formProblems): an empty or wrong number is the usual one. */
export function toSettings(form: SettingsForm): EventSettings {
  const numbers = Object.fromEntries([
    ...WHOLE_NUMBERS.map((name) => [name, wholeNumberOf(form, name) ?? DEFAULT_SETTINGS[name]]),
    ...ANIMATION_SETTINGS.map((name) => [name, isAnimationTime(form, name) ? Number(textOf(form[name]) || DEFAULT_SETTINGS[name]) : DEFAULT_SETTINGS[name]]),
  ]) as Pick<EventSettings, WholeNumber | AnimationSetting>;
  return { ...savedFields(form), ...numbers, finalists: Number(textOf(form.finalists) || DEFAULT_SETTINGS.finalists) };
}

/** Settings without those that belong to each event, as a type of event has them. */
export function typeSettingsOf(settings: EventSettings): EventTypeSettings {
  return Object.fromEntries(Object.entries(settings).filter(([name]) => !(EVENT_ONLY_SETTINGS as readonly string[]).includes(name))) as EventTypeSettings;
}

/** Fills the form with settings taken from elsewhere, but those that belong to each event. */
export function takeSettings(form: SettingsForm, settings: EventSettings | EventTypeSettings): SettingsForm {
  const own = Object.fromEntries(EVENT_ONLY_SETTINGS.map((name) => [name, form[name]]));
  return { ...toSettingsForm(settings), ...own };
}
