/** The sponsor images on the pages: their places and the settings of their zones (see services/sponsors.ts). */

export const PLACEMENTS = ['bottom', 'left', 'right', 'top-left', 'top-right'] as const;
export type Placement = (typeof PLACEMENTS)[number];
export const DEFAULT_PLACEMENT: Placement = 'bottom';

/**
 * The settings of a zone: the size of its images in pixels (their height in a row, their width in a column), and,
 * when they do not fit, the speed of their scrolling in pixels per second (0: they do not scroll) and its direction
 * (forward: from right to left in a row, from bottom to top in a column; backward: the other way).
 */
export interface ZoneSettings {
    size: number;
    speed: number;
    direction: ScrollDirection;
}
export const SCROLL_DIRECTIONS = ['forward', 'backward'] as const;
export type ScrollDirection = (typeof SCROLL_DIRECTIONS)[number];
export type ZonesSettings = Record<Placement, ZoneSettings>;
export const ZONE_SETTINGS = ['size', 'speed', 'direction'] as const;
export type ZoneSettingName = (typeof ZONE_SETTINGS)[number];

const DEFAULT_SIZES: Record<Placement, number> = { bottom: 64, left: 120, right: 120, 'top-left': 32, 'top-right': 32 };
// By default, a row scrolls from right to left, a column from top to bottom
const DEFAULT_DIRECTIONS: Record<Placement, ScrollDirection> = { bottom: 'forward', left: 'backward', right: 'backward', 'top-left': 'forward', 'top-right': 'forward' };
export const DEFAULT_ZONES = Object.fromEntries(
    PLACEMENTS.map((placement) => [placement, { size: DEFAULT_SIZES[placement], speed: 40, direction: DEFAULT_DIRECTIONS[placement] }])
) as ZonesSettings;
// The sizes allowed for each zone (the title bar stays a bar), and the speeds
export const SPONSOR_SIZE_LIMITS: Record<Placement, { min: number; max: number }> = {
    bottom: { min: 24, max: 240 },
    left: { min: 40, max: 400 },
    right: { min: 40, max: 400 },
    'top-left': { min: 16, max: 120 },
    'top-right': { min: 16, max: 120 },
};
export const SPONSOR_SPEED_LIMITS = { min: 0, max: 400 };
