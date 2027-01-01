import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { defineComponent } from 'vue';
import { useTypedFields } from '../src/composables/useTypedFields';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function edit() {
  const saves: string[] = [];
  let fields!: ReturnType<typeof useTypedFields>;
  const save = async (field: string, text: string) => {
    await new Promise((resolve) => setTimeout(resolve, 100));
    if (text === 'wrong') return 'Not this.';
    saves.push(`${field}=${text}`);
    if (text === 'moved') fields.move(field, 'new');
    return null;
  };
  const wrapper = mount(defineComponent({ setup: () => ((fields = useTypedFields(save)), () => null) }));
  return { fields, saves, wrapper };
}

describe('useTypedFields', () => {
  it('saves a field once left, or a moment after the last change', async () => {
    const { fields, saves } = edit();
    fields.type('a', 'x', '');
    expect(fields.highlight('a')).toEqual({ unsaved: true, refused: false });
    await vi.advanceTimersByTimeAsync(900);
    fields.type('a', 'xy', '');
    fields.type('b', 'z', '');
    fields.leave('b');
    await vi.advanceTimersByTimeAsync(150);
    expect(saves).toEqual(['b=z']);
    await vi.advanceTimersByTimeAsync(1000);
    expect(saves).toEqual(['b=z', 'a=xy']);
    expect(fields.state.value).toBe('saved');
  });

  it('keeps what is wrong in its field until it is corrected, or back to what is saved', async () => {
    const { fields, saves } = edit();
    fields.type('a', 'wrong', 'x');
    await vi.advanceTimersByTimeAsync(5000);
    expect([fields.state.value, fields.textOf('a', 'x'), fields.problems.value]).toEqual(['wrong', 'wrong', ['Not this.']]);
    fields.type('a', 'x', 'x');
    expect(fields.state.value).toBe('saved');
    expect(saves).toEqual([]);
  });

  it('follows a field that takes another name, and saves what is left when it goes', async () => {
    const { fields, saves, wrapper } = edit();
    fields.type('a', 'moved', '');
    fields.leave('a');
    await vi.advanceTimersByTimeAsync(50);
    fields.type('a', 'again', '');
    await vi.advanceTimersByTimeAsync(100);
    expect(fields.textOf('new', '')).toBe('again');
    wrapper.unmount();
    await vi.advanceTimersByTimeAsync(200);
    expect(saves).toEqual(['a=moved', 'new=again']);
  });
});
