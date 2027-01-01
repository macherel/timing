import { inject, provide, type InjectionKey } from 'vue';

/**
 * What to bind on the field, or the group of fields, of a part (see useAutoSave): highlighted in orange while it is not
 * saved, in red when it is wrong.
 */
type PartBinding = (part: string) => { 'data-part': string; class: { unsaved: boolean; refused: boolean } };
const KEY: InjectionKey<PartBinding> = Symbol('unsavedParts');

/** For a form: tells its fields, those of its components too, which parts are not saved, and which are wrong. */
export function provideUnsavedParts(isUnsaved: (part: string) => boolean, isWrong: (part: string) => boolean): PartBinding {
  const binding: PartBinding = (part) => ({ 'data-part': part, class: { unsaved: isUnsaved(part), refused: isWrong(part) } });
  provide(KEY, binding);
  return binding;
}

/** For the components of a form: v-bind="part('attempts')". */
export const useUnsavedParts = (): PartBinding => inject(KEY, (part) => ({ 'data-part': part, class: { unsaved: false, refused: false } }));
