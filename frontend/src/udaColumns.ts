import { DEFAULT_SEPARATOR, DEFAULT_SORT, defaultColumns } from '@shared/udaTemplate';
import type { Measure, UdaColumn, UdaFormat } from './types';

/** Whether columns are those of the UDA format for a measure. */
export function isDefault(columns: UdaColumn[], measure: Measure): boolean {
  const defaults = defaultColumns(measure);
  return columns.length === defaults.length && columns.every((column, index) => column.title === defaults[index].title && column.value === defaults[index].value);
}

/** The UDA export settings edited on the settings page. */
export interface UdaExport {
  header: boolean;
  columns: UdaColumn[];
  separator: string;
  sort: string;
}

/** The UDA format: no header, its columns for the measure, comma separated, by bib. */
export const defaultExport = (measure: Measure): UdaExport => ({ header: false, columns: defaultColumns(measure), separator: DEFAULT_SEPARATOR, sort: DEFAULT_SORT });

/** The export settings of a format, for an event of a measure (columns not set: those of the UDA format). */
export const exportOf = (format: UdaFormat, measure: Measure): UdaExport => ({
  header: format.udaHeader,
  columns: format.udaColumns ?? defaultColumns(measure),
  separator: format.udaSeparator,
  sort: format.udaSort,
});

/** Whether a format is not the UDA format. */
export const isCustom = (format: UdaFormat) => format.udaHeader || format.udaColumns !== null || format.udaSeparator !== DEFAULT_SEPARATOR || format.udaSort !== DEFAULT_SORT;

/** The UDA export formats of every event, the last saved first. */
export async function loadUdaFormats(): Promise<UdaFormat[]> {
  const response = await fetch('/api/uda-formats');
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()).formats;
}
