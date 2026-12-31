import { afterEach, describe, expect, it, vi } from 'vitest';
import { readPageData } from '../src/pageData';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const answer = (body: unknown, headers: Record<string, string> = {}, status = 200) => new Response(JSON.stringify(body), { status, headers });

afterEach(() => vi.unstubAllGlobals());

/** Answers the next requests in order, and gives their addresses. */
function server(...answers: Response[]): string[] {
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url);
    return answers.shift()!;
  });
  return asked;
}

describe('data of the live and results pages', () => {
  it('only reads what changed from the mirror, and everything again when it cannot be applied', async () => {
    const asked = server(
      answer({ results: [1] }, { etag: `W/"${A}-gzip"` }),
      answer({ o: { results: { a: [[0, 1], { v: 2 }] } } }, { 'x-timing-delta': B }),
      answer(null, { 'x-timing-delta': B }),
      answer({ a: [] }, { 'x-timing-delta': A }),
      answer({ results: [3] }, { etag: `"${A}"` }),
      answer({ problems: [] }, {}, 404),
      answer({ results: [] }),
    );
    const first = await readPageData('/results');
    expect(first).toEqual({ ok: true, status: 200, body: { results: [1] } });
    expect((await readPageData('/results')).body).toEqual({ results: [1, 2] });
    expect(first.body).toEqual({ results: [1] });
    expect((await readPageData('/results')).body).toEqual({ results: [1, 2] });
    expect((await readPageData('/results')).body).toEqual({ results: [3] });
    // Withdrawn: the version is forgotten
    expect(await readPageData('/results')).toMatchObject({ ok: false, status: 404 });
    await readPageData('/results');
    expect(asked).toEqual(['/results', `/results?since=${A}`, `/results?since=${B}`, `/results?since=${B}`, '/results', `/results?since=${A}`, '/results']);
  });

  it('always reads everything from the timing app', async () => {
    const asked = server(answer([1], { etag: 'W/"1f-abc"' }), answer([2], { etag: 'W/"1f-abd"' }));
    await readPageData('/local');
    expect((await readPageData('/local')).body).toEqual([2]);
    expect(asked).toEqual(['/local', '/local']);
  });
});
