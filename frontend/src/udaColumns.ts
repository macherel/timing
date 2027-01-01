import { DEFAULT_SEPARATOR, DEFAULT_SORT, defaultColumns } from '@shared/udaTemplate';
import { DEFAULT_SETTINGS } from '@shared/eventSettings';
import { getJson } from './api';
import type { EventSettings, Measure, UdaColumn, UdaFormat } from './types';

/** Whether columns are those of the UDA format for a measure. */
export function isDefault(columns: UdaColumn[], measure: Measure): boolean {
  const defaults = defaultColumns(measure);
  return columns.length === defaults.length && columns.every((column, index) => column.title === defaults[index].title && column.value === defaults[index].value);
}

/** The UDA export settings edited on the settings page. */
export type UdaExport = Pick<EventSettings, 'udaHeader' | 'udaSeparator' | 'udaSort'> & { udaColumns: UdaColumn[] };

/** The export settings of a format, for an event of a measure (columns not set: those of the UDA format). */
export const exportOf = ({ udaHeader, udaColumns, udaSeparator, udaSort }: Pick<UdaFormat, 'udaHeader' | 'udaColumns' | 'udaSeparator' | 'udaSort'>, measure: Measure): UdaExport => ({
  udaHeader,
  udaColumns: udaColumns ?? defaultColumns(measure),
  udaSeparator,
  udaSort,
});

/** The UDA format: no header, its columns for the measure, comma separated, by bib. */
export const defaultExport = (measure: Measure): UdaExport => exportOf(DEFAULT_SETTINGS, measure);

/** Whether a format is not the UDA format. */
export const isCustom = (format: UdaFormat) => format.udaHeader || format.udaColumns !== null || format.udaSeparator !== DEFAULT_SEPARATOR || format.udaSort !== DEFAULT_SORT;

/** The UDA export formats of every event, the last saved first. */
export const loadUdaFormats = async () => (await getJson<{ formats: UdaFormat[] }>('/api/uda-formats')).formats;
