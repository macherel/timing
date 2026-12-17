/**
 * A generic portrait for a finalist without one: a cartoon creature, never a realistic face, in the jersey of the race
 * with their bib on it. Always the same for a bib: its shape, colours, eyes, mouth and headgear come from the bib. An SVG
 * image (a data URL), 3:4 like a photo, so it is shown just as one.
 */

export interface GenericFeatures {
  shape: number;
  skin: number;
  jersey: number;
  background: number;
  eyes: number;
  mouth: number;
  top: number;
  cheeks: number;
}

const SKINS = ['#7bd389', '#ff8fab', '#5ec8f2', '#ffb347', '#b28dff', '#ffe066', '#4fd1c5', '#ff6b6b', '#a3e635', '#f9a8d4'];
const JERSEYS = ['#7a1fd1', '#e8590c', '#1f6feb', '#15803d', '#1f2937', '#be123c'];
const BACKGROUNDS: [string, string][] = [
  ['#fde68a', '#f59e0b'],
  ['#bae6fd', '#3b82f6'],
  ['#ddd6fe', '#8b5cf6'],
  ['#bbf7d0', '#10b981'],
  ['#fecdd3', '#f43f5e'],
  ['#fed7aa', '#ea580c'],
];
const INK = '#2b1236';

// The head, its top at about y = 80
const SHAPES = [
  '<circle cx="150" cy="190" r="100"/>',
  '<path d="M150 80C215 80 255 150 255 215C255 280 210 300 150 300C90 300 45 280 45 215C45 150 85 80 150 80Z"/>',
  '<rect x="55" y="92" width="190" height="200" rx="56"/>',
  '<ellipse cx="150" cy="188" rx="86" ry="112"/>',
];

const eye = (x: number, y: number, r: number, look: number) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" stroke="${INK}" stroke-width="4"/>` +
  `<circle cx="${x + look * r * 0.35}" cy="${y + r * 0.2}" r="${r * 0.45}" fill="${INK}"/>` +
  `<circle cx="${x + look * r * 0.35 - r * 0.15}" cy="${y + r * 0.05}" r="${r * 0.14}" fill="#fff"/>`;

const EYES: ((look: number) => string)[] = [
  (look) => eye(110, 175, 26, look) + eye(190, 175, 26, look),
  (look) => eye(150, 168, 42, look),
  (look) => eye(105, 188, 20, look) + eye(150, 150, 22, look) + eye(195, 188, 20, look),
  (look) => eye(110, 172, 32, look) + eye(192, 180, 20, look),
  // Sunglasses
  () =>
    `<path d="M68 160H232" stroke="${INK}" stroke-width="8"/>` +
    `<rect x="72" y="152" width="68" height="44" rx="18" fill="${INK}"/><rect x="160" y="152" width="68" height="44" rx="18" fill="${INK}"/>` +
    `<path d="M86 164L104 164M174 164L192 164" stroke="#fff" stroke-width="6" stroke-linecap="round" opacity=".6"/>`,
  // Half closed, very relaxed
  () =>
    `<path d="M86 180Q110 196 134 180M166 180Q190 196 214 180" fill="none" stroke="${INK}" stroke-width="7" stroke-linecap="round"/>`,
];

const MOUTHS = [
  `<path d="M100 228Q150 292 200 228Z" fill="${INK}"/><path d="M128 262Q150 252 172 262Q162 276 150 276Q138 276 128 262Z" fill="#ff6b8b"/>`,
  `<path d="M110 236Q150 268 190 236" fill="none" stroke="${INK}" stroke-width="7" stroke-linecap="round"/><path d="M148 252h28v14a14 14 0 0 1-28 0Z" fill="#ff6b8b" stroke="${INK}" stroke-width="4"/>`,
  `<path d="M95 232Q150 282 205 232Q150 252 95 232Z" fill="${INK}"/><path d="M118 240l10 18 10-15M162 243l10 15 10-18" fill="#fff"/>`,
  `<ellipse cx="150" cy="250" rx="18" ry="22" fill="${INK}"/>`,
  `<path d="M115 246Q162 270 196 230" fill="none" stroke="${INK}" stroke-width="8" stroke-linecap="round"/>`,
  `<rect x="112" y="232" width="76" height="30" rx="15" fill="#fff" stroke="${INK}" stroke-width="5"/><path d="M131 232v30M150 232v30M169 232v30" stroke="${INK}" stroke-width="3"/>`,
];

// What is on the head: behind it (back), on it cut to its shape (band) or over it (over), in the colour of the jersey
const TOPS: { back?: string; band?: (color: string) => string; over?: (color: string) => string }[] = [
  {},
  { back: `<path d="M88 130Q55 70 78 30Q100 80 128 104ZM212 130Q245 70 222 30Q200 80 172 104Z" fill="#fff7e0" stroke="${INK}" stroke-width="4"/>` },
  {
    back:
      `<path d="M128 100L104 40M172 100L196 40" stroke="${INK}" stroke-width="6" stroke-linecap="round"/>` +
      `<circle cx="104" cy="38" r="13" fill="#ffe066" stroke="${INK}" stroke-width="4"/><circle cx="196" cy="38" r="13" fill="#ffe066" stroke="${INK}" stroke-width="4"/>`,
  },
  {
    // A sweatband, its knot on the side
    back: `<path d="M240 122L282 104L272 136ZM240 126L276 150L256 158Z" fill="#fff" stroke="${INK}" stroke-width="4"/>`,
    band: (color) => `<rect x="0" y="108" width="300" height="30" fill="#fff"/><rect x="0" y="118" width="300" height="10" fill="${color}"/>`,
  },
  {
    // A cap, its peak to the side
    over: (color) =>
      `<path d="M58 140Q58 44 150 44Q242 44 242 140Z" fill="${color}" stroke="${INK}" stroke-width="5"/><circle cx="150" cy="50" r="9" fill="#fff" stroke="${INK}" stroke-width="3"/>` +
      `<path d="M150 132L284 138Q282 160 150 152Z" fill="${color}" stroke="${INK}" stroke-width="5"/>`,
  },
  { back: `<path d="M100 104L112 50L130 96L146 36L162 94L182 48L198 104Z" fill="${INK}"/>` },
];

const CHEEKS = [
  '',
  '<ellipse cx="92" cy="226" rx="17" ry="10" fill="#ff4d6d" opacity=".35"/><ellipse cx="208" cy="226" rx="17" ry="10" fill="#ff4d6d" opacity=".35"/>',
  `<g fill="#fff" opacity=".35"><circle cx="78" cy="150" r="12"/><circle cx="222" cy="240" r="16"/><circle cx="205" cy="118" r="8"/><circle cx="85" cy="262" r="9"/></g>`,
];

/** A number from a text, the same each time (FNV-1a). */
function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) value = Math.imul(value ^ text.charCodeAt(index), 0x01000193);
  return value >>> 0;
}

/** The features of the generic portrait of a bib. */
export function genericFeatures(bib: string): GenericFeatures {
  // mulberry32, seeded by the bib
  let state = hash(bib);
  const pick = (count: number) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return (((value ^ (value >>> 14)) >>> 0) % count);
  };
  return {
    shape: pick(SHAPES.length),
    skin: pick(SKINS.length),
    jersey: pick(JERSEYS.length),
    background: pick(BACKGROUNDS.length),
    eyes: pick(EYES.length),
    mouth: pick(MOUTHS.length),
    top: pick(TOPS.length),
    cheeks: pick(CHEEKS.length),
  };
}

const escape = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** The SVG of a generic portrait. */
export function genericPortraitSvg(bib: string, features: GenericFeatures = genericFeatures(bib)): string {
  const skin = SKINS[features.skin];
  const jersey = JERSEYS[features.jersey];
  const [light, dark] = BACKGROUNDS[features.background];
  const top = TOPS[features.top];
  const head = SHAPES[features.shape];
  const look = (hash(`${bib}:look`) % 3) - 1;
  // A long bib is narrowed to fit
  const label = bib.length > 7 ? `${bib.slice(0, 6)}…` : bib;
  const fit = label.length > 3 ? ` textLength="${Math.min(74, label.length * 16)}" lengthAdjust="spacingAndGlyphs"` : '';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 400">` +
    `<defs><linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${light}"/><stop offset="1" stop-color="${dark}"/></linearGradient>` +
    `<clipPath id="h">${head}</clipPath></defs>` +
    `<rect width="300" height="400" fill="url(#b)"/>` +
    `<g fill="#fff" opacity=".18"><circle cx="40" cy="60" r="26"/><circle cx="268" cy="250" r="40"/><circle cx="250" cy="40" r="12"/></g>` +
    // The jersey, with the bib
    `<path d="M10 400C10 322 70 288 150 288C230 288 290 322 290 400Z" fill="${jersey}" stroke="${INK}" stroke-width="5"/>` +
    `<path d="M112 292L150 330L188 292" fill="none" stroke="#fff" stroke-width="8" opacity=".8"/>` +
    `<rect x="108" y="336" width="84" height="50" rx="6" fill="#fff" stroke="${INK}" stroke-width="4"/>` +
    `<text x="150" y="372" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-size="30" font-weight="900" fill="${INK}"${fit}>${escape(label)}</text>` +
    (top.back ?? '') +
    `<g fill="${skin}" stroke="${INK}" stroke-width="5">${head}</g>` +
    `<g clip-path="url(#h)">${CHEEKS[features.cheeks]}${top.band?.(jersey) ?? ''}</g>` +
    `<g fill="none" stroke="${INK}" stroke-width="5">${head}</g>` +
    (top.over?.(jersey) ?? '') +
    EYES[features.eyes](look) +
    MOUTHS[features.mouth] +
    `</svg>`
  );
}

/** The generic portrait of a bib, as the URL of an image. */
export const genericPortrait = (bib: string): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(genericPortraitSvg(bib))}`;
