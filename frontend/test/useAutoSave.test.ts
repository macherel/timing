import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { defineComponent, ref } from 'vue';
import { useAutoSave, type Parts } from '../src/composables/useAutoSave';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** A text saved by itself; `answers`: what each save gives ('refused': nothing saved), the text saved by default. */
function edit(answers: ('refused' | 'retry')[] = []) {
  const text = ref('a');
  const saves: string[] = [];
  let auto!: ReturnType<typeof useAutoSave>;
  let kept = 'a';
  const save = async (): Promise<Parts | 'retry'> => {
    const sent = text.value;
    saves.push(sent);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const answer = answers.shift();
    if (answer === 'retry') return answer;
    if (!answer) kept = sent;
    return { text: kept };
  };
  const wrapper = mount(defineComponent({ setup: () => ((auto = useAutoSave(() => ({ text: text.value }), save)), () => null) }));
  return { text, saves, auto, wrapper };
}

describe('useAutoSave', () => {
  it('saves nothing until loaded, then the last change, once', async () => {
    const { text, saves, auto } = edit();
    text.value = 'b';
    await vi.advanceTimersByTimeAsync(1000);
    expect(saves).toEqual([]);
    auto.markSaved();
    text.value = 'c';
    await vi.advanceTimersByTimeAsync(300);
    text.value = 'cd';
    await vi.advanceTimersByTimeAsync(300);
    expect(auto.state.value).toBe('pending');
    await vi.advanceTimersByTimeAsync(1000);
    expect(saves).toEqual(['cd']);
    expect(auto.state.value).toBe('saved');
  });

  it('saves again what changed during a save, one save at a time', async () => {
    const { text, saves, auto } = edit();
    auto.markSaved();
    text.value = 'b';
    const done = auto.flush();
    await vi.advanceTimersByTimeAsync(50);
    text.value = 'c';
    await vi.advanceTimersByTimeAsync(200);
    expect(await done).toBe(true);
    expect(saves).toEqual(['b', 'c']);
  });

  it('keeps a refused change until the next one, and tries again alone when the server did not answer', async () => {
    const { text, saves, auto } = edit(['refused', 'retry']);
    auto.markSaved();
    text.value = 'b';
    await vi.advanceTimersByTimeAsync(20_000);
    expect(auto.state.value).toBe('failed');
    expect(saves).toEqual(['b']);
    text.value = 'c';
    await vi.advanceTimersByTimeAsync(20_000);
    expect(saves).toEqual(['b', 'c', 'c']);
    expect(auto.state.value).toBe('saved');
  });

  it('saves the parts that can be, and tells the others', async () => {
    const edited = ref({ a: '1', b: '1' });
    let saves = 0;
    let auto!: ReturnType<typeof useAutoSave>;
    // b is wrong: it stays as it was
    const save = async () => (saves++, { a: edited.value.a, b: '1' });
    mount(defineComponent({ setup: () => ((auto = useAutoSave(() => edited.value, save)), () => null) }));
    auto.markSaved();
    edited.value = { a: '2', b: 'x' };
    expect([...auto.unsaved.value]).toEqual(['a', 'b']);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(saves).toBe(1);
    expect([...auto.unsaved.value]).toEqual(['b']);
    expect(auto.state.value).toBe('failed');
    expect(await auto.flush()).toBe(false);
  });

  it('saves the last change when it goes', () => {
    const { text, saves, auto, wrapper } = edit();
    auto.markSaved();
    text.value = 'b';
    wrapper.unmount();
    expect(saves).toEqual(['b']);
  });
});
