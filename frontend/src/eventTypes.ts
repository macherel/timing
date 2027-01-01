import { getJson } from './api';
import type { EventType } from './types';

/** The types of event (GET /api/event-types), in alphabetical order, with the problems found in their file. */
export const loadEventTypes = () => getJson<{ types: EventType[]; problems: string[] }>('/api/event-types');
