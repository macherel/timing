import type { DisciplineType } from './types';

/** The types of discipline (GET /api/discipline-types), in the order of their file, with the problems found in it. */
export async function loadDisciplineTypes(): Promise<{ types: DisciplineType[]; problems: string[] }> {
  const response = await fetch('/api/discipline-types');
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
