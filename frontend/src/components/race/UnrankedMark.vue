<script setup lang="ts">
import { UNRANKED_MARK } from '../../race/finals';

/**
 * The mark after the name of a finalist without a place of their own in the ranking (see rankedFilter): small, not to
 * draw the eye. What it means is its title.
 */
</script>

<template>
  <span class="unranked-mark" role="img" :title="$t('finals.unranked')" :aria-label="$t('finals.unranked')" data-testid="unranked-mark">{{ UNRANKED_MARK }}</span>
</template>

<style scoped>
.unranked-mark {
  color: var(--text-muted);
  font-size: 0.7em;
  font-weight: 400;
  opacity: 0.6;
  /* Raised, without making its line higher */
  line-height: 0;
  vertical-align: super;
}
</style>
