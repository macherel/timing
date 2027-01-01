import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import MirrorBanner from '../src/components/nav/MirrorBanner.vue';
import { setLocale } from '../src/i18n';
import { interruptedSince, onMirrorUpdate, onPageConnection } from '../src/mirrorLink';
import { mountWithI18n } from './mount';

const NOW = new Date(2026, 6, 12, 14, 40);
const update = (connected: boolean, seenAt: Date | null) => onMirrorUpdate({ type: 'MIRROR_UPDATE', connected, seenAt: seenAt?.toISOString() ?? null });

describe('banner of the public mirror', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    onPageConnection(true);
  });
  afterEach(async () => {
    vi.useRealTimers();
    await setLocale('en');
  });

  // First: the mirror was never heard of
  it('never shows in the timing app, even when the page loses it', () => {
    onPageConnection(false);
    vi.advanceTimersByTime(60_000);
    expect(interruptedSince.value).toBeNull();
  });

  it('says until when the page is up to date, once the competition is cut', async () => {
    const wrapper = mountWithI18n(MirrorBanner);
    update(true, NOW);
    await nextTick();
    expect(wrapper.text()).toBe('');
    update(false, new Date(2026, 6, 12, 14, 32));
    await nextTick();
    expect(wrapper.text()).toMatch(/^Connection lost, last updated at 2:32\sPM$/);
    await setLocale('fr');
    await nextTick();
    expect(wrapper.text()).toBe('Connexion interrompue, dernière mise à jour à 14 h 32');

    // Left open until the next day: the competition is over
    vi.advanceTimersByTime(13 * 3600_000);
    await nextTick();
    expect(wrapper.text()).toBe('Dernière mise à jour le 12 juillet à 14 h 32');
    expect(wrapper.find('.recent').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows nothing before anything was published', () => {
    update(false, null);
    expect(interruptedSince.value).toBeNull();
  });

  it('also shows when the page itself loses the mirror, unless it is back within a few seconds', () => {
    update(true, NOW);
    onPageConnection(false);
    vi.advanceTimersByTime(5000);
    onPageConnection(true);
    vi.advanceTimersByTime(60_000);
    expect(interruptedSince.value).toBeNull();

    const lostAt = new Date().toISOString();
    onPageConnection(false);
    vi.advanceTimersByTime(11_000);
    expect(interruptedSince.value).toBe(lostAt);
    onPageConnection(true);
    expect(interruptedSince.value).toBeNull();
  });
});
