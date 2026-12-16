import type { LiveInstance } from '../types';

/** Where a participant is already taken: the computer and, when known, its line. */
export interface TakenBy {
  computer: string;
  line: string | null;
}

/**
 * The participants of an event already taken on another race page, of this computer or of a synced one: selected
 * there, or ready or running on a line. A participant is timed on one line at a time, so the race page does not let
 * them be selected again. What this page shows itself is left out: the participant selected here (`own.bib`) on its
 * line (`own.line`), the one selected just before (`own.previous`: the last update may still be about them), and the
 * run of its line.
 */
export function takenParticipants(
  instances: LiveInstance[],
  competition: string,
  event: string,
  own: { line: string | null; bib: string | null; previous?: string | null },
): Map<string, TakenBy> {
  const taken = new Map<string, TakenBy>();
  for (const instance of instances) {
    for (const item of instance.lines) {
      const run = item.run;
      if (run.status === 'idle' || run.competition !== competition || run.event !== event) continue;
      if (instance.self && item.line === own.line) continue;
      taken.set(run.participant.bib, { computer: instance.name, line: item.line });
    }
    for (const view of instance.viewing) {
      if (!view.participant || view.competition !== competition || view.event !== event) continue;
      if (instance.self && view.line === own.line && [own.bib, own.previous].includes(view.participant.bib)) continue;
      if (!taken.has(view.participant.bib)) taken.set(view.participant.bib, { computer: instance.name, line: view.line });
    }
  }
  return taken;
}
