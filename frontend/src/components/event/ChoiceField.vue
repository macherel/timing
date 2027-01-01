<script setup lang="ts" generic="Value extends string">
/** A setting with a few values, side by side; what the one chosen does is said below (and the slot after it). */
defineProps<{ name: string; legend: string; options: { value: Value; label: string; hint?: string }[]; hintTestId?: string }>();
const chosen = defineModel<Value>({ required: true });
const emit = defineEmits<{ change: [] }>();
</script>

<template>
  <fieldset class="choice">
    <legend>{{ legend }}</legend>
    <div class="segmented" role="radiogroup">
      <label v-for="option in options" :key="option.value" :class="[option.value, { checked: chosen === option.value }]" :title="option.hint">
        <input v-model="chosen" type="radio" :name="name" :value="option.value" @change="emit('change')" />
        {{ option.label }}
      </label>
    </div>
    <p v-if="options[0].hint" class="muted small" :data-testid="hintTestId">{{ options.find((option) => option.value === chosen)?.hint }}<slot /></p>
  </fieldset>
</template>

<style scoped>
.choice {
  margin: 12px 0 0;
  padding: 0;
  border: none;
}
.choice legend {
  font-size: 0.85em;
  color: var(--text-muted);
  margin-bottom: 4px;
}
.segmented {
  display: inline-flex;
  border: 1px solid var(--border);
  border-radius: 6px;
  overflow: hidden;
}
.segmented label {
  padding: 5px 14px;
  cursor: pointer;
  color: var(--text);
  border-left: 1px solid var(--border);
}
.segmented label:first-child {
  border-left: none;
}
.segmented input {
  position: absolute;
  opacity: 0;
  pointer-events: none;
}
.segmented label:has(input:focus-visible) {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.segmented label.checked {
  background: var(--accent-bg);
  color: var(--accent);
  font-weight: 600;
}
.segmented label.open.checked {
  background: var(--ok-bg);
  color: var(--ok);
}
.segmented label.locked.checked {
  background: var(--error-bg);
  color: var(--error);
}
.small {
  font-size: 0.85em;
  margin-top: 6px;
}
</style>
