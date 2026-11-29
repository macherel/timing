import type { EventType } from './types';

/** The types of event (GET /api/event-types), in the order of their file, with the problems found in it. */
export async function loadEventTypes(): Promise<{ types: EventType[]; problems: string[] }> {
  const response = await fetch('/api/event-types');
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
