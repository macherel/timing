import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises } from '@vue/test-utils';
import EventSettingsForm from '../src/components/event/EventSettingsForm.vue';
import NewNameForm from '../src/components/choice/NewNameForm.vue';
import { DEFAULT_SETTINGS } from '../src/types';
import type { EventSettings, EventType } from '../src/types';
import { mountWithI18n } from './mount';

const SETTINGS: EventSettings = { ...DEFAULT_SETTINGS, attempts: 3, start: '2026-11-05T07:00Z', access: 'open' };
const { start: _start, end: _end, access: _access, displayName: _displayName, finalsExcluded: _finalsExcluded, ...JUMP_BASE } = SETTINGS;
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

beforeEach(() => vi.stubGlobal('confirm', () => true));
afterEach(() => vi.unstubAllGlobals());
// Before the API is no longer stubbed
enableAutoUnmount(afterEach);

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

    await wrapper.get('form').trigger('submit');
    await flushPromises();
    const saved = sent.find((request) => request.method === 'PUT');
    expect(saved?.url).toBe('/api/competitions/CFM26/100m/settings');
    expect(saved?.body.settings).toMatchObject({ measure: 'distance', attempts: 12, attemptsPerDistance: 3, minDistance: 100, start: '2026-11-05T07:00Z', access: 'open' });
  });

  it('copies the rules of the type once the event is saved, instead of its own only when confirmed', async () => {
    const copied = async (accepted: boolean, ...withRules: string[]) => {
      const sent = stubApi(...withRules);
      // The settings are taken, then asks for the rules
      const ask = vi.fn(() => ask.mock.calls.length === 1 || accepted);
      vi.stubGlobal('confirm', ask);
      const wrapper = mountWithI18n(EventSettingsForm, { props: { competition: 'CFM26', event: '100m', section: 'basic' } });
      await flushPromises();
      await wrapper.get('[data-testid="settings-source"]').setValue('Long jump');
      await flushPromises();
      const isCopy = ({ url }: { url: string }) => url.endsWith('/rules/copy');
      await wrapper.get('form').trigger('submit');
      await flushPromises();
      return { copy: sent.find(isCopy), asked: ask.mock.calls.length - 1 };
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
    expect(wrapper.find('#settings-lock').exists()).toBe(false);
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
    expect(wrapper.emitted('named')).toEqual([['Sprint']]);
  });

  it('changes a type under its name', async () => {
    const sent = stubApi();
    const wrapper = mountWithI18n(EventSettingsForm, { props: { forType: true, typeName: 'Long jump', section: 'basic' } });
    await flushPromises();
    expect((wrapper.get('[data-testid="type-name"]').element as HTMLInputElement).value).toBe('Long jump');
    await wrapper.get('[data-testid="attempts-per-distance"]').setValue('4');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    const saved = sent.find((request) => request.method === 'PUT');
    expect(saved?.url).toBe('/api/event-types/Long%20jump');
    expect(saved?.body).toMatchObject({ name: 'Long jump', settings: { measure: 'distance', attemptsPerDistance: 4 } });
  });
});

describe('EventSettingsForm saving by itself', () => {
  const open = async () => {
    const sent = stubApi();
    // In the page: a field left tells the form
    const wrapper = mountWithI18n(EventSettingsForm, { props: { competition: 'CFM26', event: '100m', section: 'basic' }, attachTo: document.body });
    await flushPromises();
    const settings = () => sent.filter(({ method }) => method === 'PUT').map(({ body }) => body.settings as EventSettings);
    return { wrapper, settings, saves: () => settings().map(({ attempts }) => attempts), form: wrapper.vm };
  };

  it('saves a change without a button, and keeps a wrong one unsaved, saying why', async () => {
    const { wrapper, saves, form } = await open();
    expect(await form.save()).toBe(true);
    expect(saves()).toEqual([]);
    await wrapper.get('input.attempts').setValue('5');
    await vi.waitFor(() => expect(saves()).toEqual([5]), 2000);

    await wrapper.get('input.attempts').setValue('0');
    expect(await form.save()).toBe(false);
    expect(saves()).toEqual([5]);
    expect(form.sectionState('basic')).toBe('wrong');
    expect(form.sectionState('advanced')).toBe('saved');
    expect(wrapper.get('.status.error').text()).toContain('Attempts');
  });

  it('saves a field as soon as it is left, and the others while one is wrong, which stays highlighted', async () => {
    const { wrapper, settings } = await open();
    const unsaved = () => wrapper.findAll('.unsaved').map((field) => field.attributes('data-part'));
    await wrapper.get('input.attempts').setValue('0');
    expect(unsaved()).toEqual(['attempts']);
    await wrapper.get('[data-testid="recent-runs-input"]').setValue('7');
    expect(unsaved()).toEqual(['attempts', 'recentRuns']);
    await wrapper.get('[data-testid="recent-runs-input"]').trigger('change');
    await flushPromises();
    // In red once known to be wrong
    expect(wrapper.findAll('.refused').map((field) => field.attributes('data-part'))).toEqual(['attempts']);
    // The wrong one is sent as it was saved
    expect(settings()).toMatchObject([{ attempts: 3, recentRuns: 7 }]);
    expect(unsaved()).toEqual(['attempts']);

    await wrapper.get('input.attempts').setValue('4');
    await wrapper.get('input.attempts').trigger('change');
    await flushPromises();
    expect(settings().at(-1)).toMatchObject({ attempts: 4, recentRuns: 7 });
    expect(unsaved()).toEqual([]);
  });

  it('asks for the event that gives the finalists, in red, before it is finals', async () => {
    const { wrapper, settings } = await open();
    await wrapper.get('input[value="finals"]').setValue(true);
    await wrapper.get('input.attempts').setValue('2');
    expect(await wrapper.vm.save()).toBe(false);
    expect(settings().at(-1)).toMatchObject({ format: 'ranking', attempts: 2 });
    expect(wrapper.findAll('.refused').map((field) => field.attributes('data-part'))).toEqual(['finalsSource']);
    expect(wrapper.get('.status.error').text()).toContain('finalists');
  });

  it('leaves out the setting the server refuses, and saves the others', async () => {
    const { wrapper, settings } = await open();
    const answer = fetch;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) =>
      init?.method === 'PUT' && JSON.parse(String(init.body)).settings.udaSort === 'nope'
        ? new Response(JSON.stringify({ problems: ['udaSort unknown variable "nope"'] }), { status: 422 })
        : answer(url, init),
    );
    await wrapper.get('[data-testid="uda-sort"]').setValue('nope');
    await wrapper.get('input.attempts').setValue('9');
    expect(await wrapper.vm.save()).toBe(false);
    expect(settings()).toMatchObject([{ attempts: 9, udaSort: 'bib' }]);
    expect(wrapper.get('[data-testid="save-problems"]').text()).toContain('unknown variable "nope"');
    expect(wrapper.findAll('.unsaved').map((field) => field.attributes('data-part'))).toEqual(['udaSort']);
  });

  it('follows the settings changed elsewhere, unless it has a change not saved', async () => {
    const { wrapper, form } = await open();
    const attempts = () => (wrapper.get('input.attempts').element as HTMLInputElement).value;
    const update = (n: number) => form.onMessage({ type: 'SETTINGS_UPDATE', competition: 'CFM26', event: '100m', settings: { ...SETTINGS, attempts: n } });
    await update(7);
    expect(attempts()).toBe('7');
    await wrapper.get('input.attempts').setValue('0');
    await update(8);
    expect(attempts()).toBe('0');
    // The other settings are followed meanwhile
    await form.onMessage({ type: 'SETTINGS_UPDATE', competition: 'CFM26', event: '100m', settings: { ...SETTINGS, recentRuns: 9 } });
    expect((wrapper.get('[data-testid="recent-runs-input"]').element as HTMLInputElement).value).toBe('9');
    expect(attempts()).toBe('0');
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
