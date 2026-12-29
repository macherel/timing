import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import EventSettingsForm from '../src/components/event/EventSettingsForm.vue';
import NewNameForm from '../src/components/choice/NewNameForm.vue';
import type { EventSettings, EventType } from '../src/types';
import { mountWithI18n } from './mount';

const SETTINGS: EventSettings = {
  measure: 'time',
  attempts: 3,
  attemptsPerDistance: null,
  minDistance: null,
  allowDistanceChange: false,
  start: '2026-11-05T07:00Z',
  end: null,
  access: 'open',
  best: 'shortest',
  precision: 'hundredth',
  rounding: 'up',
  recentRuns: 3,
  resultRows: 5,
  trigger: 'gates',
  triggerKey: 'Space',
  udaHeader: false,
  udaColumns: null,
  udaSeparator: ',',
  udaSort: 'bib',
};
const { start: _start, end: _end, access: _access, ...JUMP_BASE } = SETTINGS;
const JUMP: EventType = { name: 'Long jump', settings: { ...JUMP_BASE, measure: 'distance', attempts: 12, attemptsPerDistance: 3, minDistance: 100 } };

/** Answers the API calls of the form; the requests sent are kept. `withRules`: the start of the URLs that have rules. */
function stubApi(...withRules: string[]): { method: string; url: string; body: any }[] {
  const sent: { method: string; url: string; body: any }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      sent.push({ method, url, body });
      const answer = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
      if (url.endsWith('/rules')) return answer({ rules: withRules.some((path) => url.startsWith(path)) ? { kind: 'markdown', text: 'x' } : null });
      if (url.endsWith('/rules/copy')) return new Response(null, { status: 204 });
      if (url === '/api/event-types' && method === 'GET') return answer({ types: [JUMP], problems: [] });
      if (url.startsWith('/api/event-types')) return answer({ type: { name: body.name, settings: body.settings } }, method === 'POST' ? 201 : 200);
      if (url === '/api/competitions') return answer({ workDir: '/w', competitions: [{ name: 'CFM26', events: ['100m'] }] });
      if (url.endsWith('/settings')) return answer({ settings: method === 'PUT' ? body.settings : SETTINGS, problems: [] });
      if (url === '/api/uda-formats') return answer({ formats: [] });
      if (url.endsWith('/uda-preview')) return answer({ text: '', problems: [] });
      return answer({}, 404);
    }),
  );
  return sent;
}

afterEach(() => vi.unstubAllGlobals());

describe('EventSettingsForm with the types of event', () => {
  it('applies a type to an event, but its period and access, and saves it with them', async () => {
    const sent = stubApi();
    const wrapper = mountWithI18n(EventSettingsForm, { props: { competition: 'CFM26', event: '100m', section: 'basic' } });
    await flushPromises();
    const select = wrapper.get('[data-testid="settings-source"]');
    expect(select.findAll('option').map((option) => option.text())).toEqual(['Choose an event type…', 'Long jump']);

    await select.setValue('Long jump');
    await flushPromises();
    expect(wrapper.get('[data-testid="settings-applied"]').text()).toContain('Long jump');
    expect((wrapper.get('[data-testid="min-distance"]').element as HTMLInputElement).value).toBe('100');
    expect(wrapper.vm.dirty).toBe(true);

    await wrapper.get('form').trigger('submit');
    await flushPromises();
    const saved = sent.find((request) => request.method === 'PUT');
    expect(saved?.url).toBe('/api/competitions/CFM26/100m/settings');
    expect(saved?.body.settings).toMatchObject({ measure: 'distance', attempts: 12, attemptsPerDistance: 3, minDistance: 100, start: '2026-11-05T07:00Z', access: 'open' });
  });

  it('copies the rules of the type once the event is saved, instead of its own only when confirmed', async () => {
    const copied = async (accepted: boolean, ...withRules: string[]) => {
      const sent = stubApi(...withRules);
      const ask = vi.fn(() => accepted);
      vi.stubGlobal('confirm', ask);
      const wrapper = mountWithI18n(EventSettingsForm, { props: { competition: 'CFM26', event: '100m', section: 'basic' } });
      await flushPromises();
      await wrapper.get('[data-testid="settings-source"]').setValue('Long jump');
      await flushPromises();
      const isCopy = ({ url }: { url: string }) => url.endsWith('/rules/copy');
      expect(sent.some(isCopy)).toBe(false);
      await wrapper.get('form').trigger('submit');
      await flushPromises();
      expect(wrapper.emitted('done')).toHaveLength(1);
      return { copy: sent.find(isCopy), asked: ask.mock.calls.length };
    };
    const type = '/api/event-types/';
    const event = '/api/competitions/';
    expect(await copied(true, type)).toMatchObject({ copy: { url: '/api/competitions/CFM26/100m/rules/copy', body: { type: 'Long jump' } }, asked: 0 });
    expect(await copied(false, type, event)).toEqual({ copy: undefined, asked: 1 });
    expect((await copied(true, type, event)).copy).toBeDefined();
    // The type has none: those of the event stay
    expect(await copied(true, event)).toEqual({ copy: undefined, asked: 0 });
  });

  it('creates a type from the settings of an event, with a name and no lock section', async () => {
    const sent = stubApi();
    const wrapper = mountWithI18n(EventSettingsForm, { props: { forType: true, typeName: null, section: 'basic' } });
    await flushPromises();
    expect(wrapper.find('[data-section="lock"]').exists()).toBe(false);
    const select = wrapper.get('[data-testid="settings-source"]');
    expect(select.findAll('option').map((option) => option.text())).toEqual(['Choose an event…', 'CFM26 · 100m']);
    await select.setValue('0');
    await flushPromises();

    // A name first
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    // (the preview of the UDA export is a POST too, sent a moment after the settings are loaded)
    const isCreation = (request: { method: string; url: string }) => request.method === 'POST' && request.url === '/api/event-types';
    expect(sent.some(isCreation)).toBe(false);

    await wrapper.get('[data-testid="type-name"]').setValue(' Sprint ');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    const created = sent.find(isCreation);
    expect(created?.body).toMatchObject({ name: 'Sprint', settings: { measure: 'time', attempts: 3 } });
    expect(wrapper.emitted('done')).toHaveLength(1);
  });

  it('changes a type under its name', async () => {
    const sent = stubApi();
    const wrapper = mountWithI18n(EventSettingsForm, { props: { forType: true, typeName: 'Long jump', section: 'basic' } });
    await flushPromises();
    expect((wrapper.get('[data-testid="type-name"]').element as HTMLInputElement).value).toBe('Long jump');
    expect(wrapper.vm.dirty).toBe(false);
    await wrapper.get('[data-testid="attempts-per-distance"]').setValue('4');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    const saved = sent.find((request) => request.method === 'PUT');
    expect(saved?.url).toBe('/api/event-types/Long%20jump');
    expect(saved?.body).toMatchObject({ name: 'Long jump', settings: { measure: 'distance', attemptsPerDistance: 4 } });
  });
});

describe('NewNameForm', () => {
  it('creates with the choice made in its menu, or none', async () => {
    const create = vi.fn(async () => null);
    const wrapper = mountWithI18n(NewNameForm, {
      props: { label: '+ New', fieldLabel: 'Name', create, choices: ['Long jump'], choiceLabel: 'Type', noChoice: 'No type', initiallyOpen: true },
    });
    await flushPromises();
    await wrapper.get('input').setValue('Jump');
    await wrapper.get('[data-testid="new-name-choice"]').setValue('Long jump');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(create).toHaveBeenLastCalledWith('Jump', 'Long jump');

    await wrapper.get('button').trigger('click');
    await wrapper.get('input').setValue('Other');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(create).toHaveBeenLastCalledWith('Other', null);
  });
});
