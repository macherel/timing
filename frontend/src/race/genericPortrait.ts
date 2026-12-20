/**
 * A generic portrait for a finalist without one, never a realistic face, in the jersey of the race with their bib on it,
 * in one of several styles (the setting portraitStyle): a cartoon creature, a robot, an animal, a pixel art character,
 * a masked superhero, a fruit or a face of flat geometric shapes; or, less childish, a faceless silhouette under the
 * floodlights, a racing helmet, the crest of a club or a graphic poster; or a neon sign, an animal of
 * folded paper, an astronaut, a medal or a landscape on a travel poster.
 * Always the same for a bib in a competition: its features come from both, so that each year (a new competition) a bib
 * gets another look. An SVG image (a data URL), 3:4 like a photo, so it is shown just as one.
 */

export const PORTRAIT_STYLES = ['creature', 'robot', 'animal', 'pixel', 'hero', 'fruit', 'abstract', 'silhouette', 'helmet', 'crest', 'poster', 'neon', 'origami', 'astronaut', 'medal', 'landscape'] as const;
export type PortraitStyle = (typeof PORTRAIT_STYLES)[number];
export const DEFAULT_PORTRAIT_STYLE: PortraitStyle = 'creature';

/** The style of a setting, the default one for a missing or unknown one (e.g. from a server of another version). */
export const portraitStyleOf = (value: unknown): PortraitStyle =>
  PORTRAIT_STYLES.includes(value as PortraitStyle) ? (value as PortraitStyle) : DEFAULT_PORTRAIT_STYLE;

/** Gives a whole number below a count, from a sequence that is always the same for a seed. */
type Pick = (count: number) => number;

const INK = '#2b1236';
const FONT = 'Arial,Helvetica,sans-serif';
const JERSEYS = ['#7a1fd1', '#e8590c', '#1f6feb', '#15803d', '#1f2937', '#be123c'];
const BACKGROUNDS: [string, string][] = [
  ['#fde68a', '#f59e0b'],
  ['#bae6fd', '#3b82f6'],
  ['#ddd6fe', '#8b5cf6'],
  ['#bbf7d0', '#10b981'],
  ['#fecdd3', '#f43f5e'],
  ['#fed7aa', '#ea580c'],
];

/** A number from a text, the same each time (FNV-1a). */
function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) value = Math.imul(value ^ text.charCodeAt(index), 0x01000193);
  return value >>> 0;
}

/** The sequence of a seed (mulberry32). */
function picker(seed: string): Pick {
  let state = hash(seed);
  return (count) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) % count;
  };
}

const choose = <T>(pick: Pick, items: readonly T[]): T => items[pick(items.length)];

/** A colour between two others, t from 0 (the first) to 1 (the second). */
function mix(color: string, other: string, t: number): string {
  const channels = (hex: string) => [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));
  const [a, b] = [channels(color), channels(other)];
  return `#${a.map((value, index) => Math.round(value + (b[index] - value) * t).toString(16).padStart(2, '0')).join('')}`;
}

const escape = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** The bib, written in a card of 84 wide centred on x = 150; a long one is narrowed to fit. */
function bibText(bib: string, y: number, font = FONT, size = 30): string {
  const label = bib.length > 7 ? `${bib.slice(0, 6)}…` : bib;
  const fit = label.length > 3 ? ` textLength="${Math.min(74, label.length * 16)}" lengthAdjust="spacingAndGlyphs"` : '';
  return `<text x="150" y="${y}" text-anchor="middle" font-family="${font}" font-size="${size}" font-weight="900" fill="${INK}"${fit}>${escape(label)}</text>`;
}

/** The background: a gradient with a few bubbles. */
function backdrop(pick: Pick): string {
  const [light, dark] = choose(pick, BACKGROUNDS);
  return (
    `<defs><linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${light}"/><stop offset="1" stop-color="${dark}"/></linearGradient></defs>` +
    `<rect width="300" height="400" fill="url(#b)"/>` +
    `<g fill="#fff" opacity=".18"><circle cx="40" cy="60" r="26"/><circle cx="268" cy="250" r="40"/><circle cx="250" cy="40" r="12"/></g>`
  );
}

/** The jersey, with the bib. */
const jersey = (color: string, bib: string) =>
  `<path d="M10 400C10 322 70 288 150 288C230 288 290 322 290 400Z" fill="${color}" stroke="${INK}" stroke-width="5"/>` +
  `<path d="M112 292L150 330L188 292" fill="none" stroke="#fff" stroke-width="8" opacity=".8"/>` +
  `<rect x="108" y="336" width="84" height="50" rx="6" fill="#fff" stroke="${INK}" stroke-width="4"/>` +
  bibText(bib, 372);

/** A head: drawn filled, then what is on it cut to its shape, then its outline over both. */
const head = (shape: string, fill: string, inside: string) =>
  `<clipPath id="h">${shape}</clipPath>` +
  `<g fill="${fill}" stroke="${INK}" stroke-width="5">${shape}</g>` +
  `<g clip-path="url(#h)">${inside}</g>` +
  `<g fill="none" stroke="${INK}" stroke-width="5">${shape}</g>`;

/** A cartoon eye, its pupil looking left (-1), ahead (0) or right (1). */
const eye = (x: number, y: number, r: number, look: number) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" stroke="${INK}" stroke-width="4"/>` +
  `<circle cx="${x + look * r * 0.35}" cy="${y + r * 0.2}" r="${r * 0.45}" fill="${INK}"/>` +
  `<circle cx="${x + look * r * 0.35 - r * 0.15}" cy="${y + r * 0.05}" r="${r * 0.14}" fill="#fff"/>`;

/** A sweatband around a head, in the colour of the jersey, to cut to the head. */
const sweatband = (y: number, color: string) =>
  `<rect x="0" y="${y}" width="300" height="30" fill="#fff"/><rect x="0" y="${y + 10}" width="300" height="10" fill="${color}"/>`;

// ---------------------------------------------------------------------------------------------------------------------
// Creature: a monster with one to three eyes, horns, antennae, a cap…

const CREATURE_SKINS = ['#7bd389', '#ff8fab', '#5ec8f2', '#ffb347', '#b28dff', '#ffe066', '#4fd1c5', '#ff6b6b', '#a3e635', '#f9a8d4'];

// The head, its top at about y = 80
const CREATURE_SHAPES = [
  '<circle cx="150" cy="190" r="100"/>',
  '<path d="M150 80C215 80 255 150 255 215C255 280 210 300 150 300C90 300 45 280 45 215C45 150 85 80 150 80Z"/>',
  '<rect x="55" y="92" width="190" height="200" rx="56"/>',
  '<ellipse cx="150" cy="188" rx="86" ry="112"/>',
];

const CREATURE_EYES: ((look: number) => string)[] = [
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

const CREATURE_MOUTHS = [
  `<path d="M100 228Q150 292 200 228Z" fill="${INK}"/><path d="M128 262Q150 252 172 262Q162 276 150 276Q138 276 128 262Z" fill="#ff6b8b"/>`,
  `<path d="M110 236Q150 268 190 236" fill="none" stroke="${INK}" stroke-width="7" stroke-linecap="round"/><path d="M148 252h28v14a14 14 0 0 1-28 0Z" fill="#ff6b8b" stroke="${INK}" stroke-width="4"/>`,
  `<path d="M95 232Q150 282 205 232Q150 252 95 232Z" fill="${INK}"/><path d="M118 240l10 18 10-15M162 243l10 15 10-18" fill="#fff"/>`,
  `<ellipse cx="150" cy="250" rx="18" ry="22" fill="${INK}"/>`,
  `<path d="M115 246Q162 270 196 230" fill="none" stroke="${INK}" stroke-width="8" stroke-linecap="round"/>`,
  `<rect x="112" y="232" width="76" height="30" rx="15" fill="#fff" stroke="${INK}" stroke-width="5"/><path d="M131 232v30M150 232v30M169 232v30" stroke="${INK}" stroke-width="3"/>`,
];

// What is on the head: behind it (back), on it cut to its shape (band) or over it (over), in the colour of the jersey
const CREATURE_TOPS: { back?: string; band?: (color: string) => string; over?: (color: string) => string }[] = [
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
    band: (color) => sweatband(108, color),
  },
  {
    // A cap, its peak to the side
    over: (color) =>
      `<path d="M58 140Q58 44 150 44Q242 44 242 140Z" fill="${color}" stroke="${INK}" stroke-width="5"/><circle cx="150" cy="50" r="9" fill="#fff" stroke="${INK}" stroke-width="3"/>` +
      `<path d="M150 132L284 138Q282 160 150 152Z" fill="${color}" stroke="${INK}" stroke-width="5"/>`,
  },
  { back: `<path d="M100 104L112 50L130 96L146 36L162 94L182 48L198 104Z" fill="${INK}"/>` },
];

const CREATURE_CHEEKS = [
  '',
  '<ellipse cx="92" cy="226" rx="17" ry="10" fill="#ff4d6d" opacity=".35"/><ellipse cx="208" cy="226" rx="17" ry="10" fill="#ff4d6d" opacity=".35"/>',
  `<g fill="#fff" opacity=".35"><circle cx="78" cy="150" r="12"/><circle cx="222" cy="240" r="16"/><circle cx="205" cy="118" r="8"/><circle cx="85" cy="262" r="9"/></g>`,
];

function creature(pick: Pick, bib: string): string {
  const shape = choose(pick, CREATURE_SHAPES);
  const skin = choose(pick, CREATURE_SKINS);
  const color = choose(pick, JERSEYS);
  const background = backdrop(pick);
  const eyes = choose(pick, CREATURE_EYES);
  const mouth = choose(pick, CREATURE_MOUTHS);
  const top = choose(pick, CREATURE_TOPS);
  const cheeks = choose(pick, CREATURE_CHEEKS);
  const look = pick(3) - 1;
  return (
    background +
    jersey(color, bib) +
    (top.back ?? '') +
    head(shape, skin, cheeks + (top.band?.(color) ?? '')) +
    (top.over?.(color) ?? '') +
    eyes(look) +
    mouth
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Robot: a metal head on a neck, with lights for eyes, an antenna, bolts…

const METALS = ['#cbd5e1', '#94a3b8', '#fcd34d', '#93c5fd', '#fca5a5', '#86efac', '#d8b4fe', '#fdba74'];
const GLOWS = ['#22d3ee', '#a3e635', '#f472b6', '#facc15', '#fb7185', '#60a5fa'];
const SCREEN = '#1e293b';

// The head, with its top, left and right
const ROBOT_SHAPES = [
  { shape: '<rect x="62" y="104" width="176" height="168" rx="20"/>', top: 104, left: 62, right: 238 },
  { shape: '<rect x="46" y="118" width="208" height="150" rx="34"/>', top: 118, left: 46, right: 254 },
  { shape: '<path d="M64 272V184A86 86 0 0 1 236 184V272Z"/>', top: 98, left: 64, right: 236 },
  { shape: '<rect x="76" y="92" width="148" height="184" rx="44"/>', top: 92, left: 76, right: 224 },
];

// Behind the head, from its top
const ANTENNAS: ((top: number, metal: string, glow: string) => string)[] = [
  (top, _metal, glow) =>
    `<path d="M150 ${top}V${top - 46}" stroke="${INK}" stroke-width="6"/><circle cx="150" cy="${top - 52}" r="14" fill="${glow}" stroke="${INK}" stroke-width="4"/>`,
  (top, metal) =>
    `<path d="M120 ${top + 6}L96 ${top - 44}M180 ${top + 6}L204 ${top - 44}" stroke="${INK}" stroke-width="6" stroke-linecap="round"/>` +
    `<rect x="84" y="${top - 56}" width="24" height="16" rx="4" fill="${metal}" stroke="${INK}" stroke-width="4"/><rect x="192" y="${top - 56}" width="24" height="16" rx="4" fill="${metal}" stroke="${INK}" stroke-width="4"/>`,
  // A dish
  (top, metal) =>
    `<path d="M150 ${top}V${top - 24}" stroke="${INK}" stroke-width="6"/>` +
    `<path d="M112 ${top - 50}Q150 ${top - 6} 188 ${top - 50}Z" fill="${metal}" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>` +
    `<path d="M150 ${top - 30}L166 ${top - 62}" stroke="${INK}" stroke-width="4"/><circle cx="167" cy="${top - 64}" r="6" fill="${INK}"/>`,
  // A propeller
  (top, _metal, glow) =>
    `<path d="M150 ${top}V${top - 30}" stroke="${INK}" stroke-width="7"/>` +
    `<path d="M150 ${top - 34}Q120 ${top - 52} 96 ${top - 38}Q120 ${top - 24} 150 ${top - 34}Q180 ${top - 44} 204 ${top - 30}Q180 ${top - 18} 150 ${top - 34}Z" fill="${glow}" stroke="${INK}" stroke-width="4"/>` +
    `<circle cx="150" cy="${top - 34}" r="7" fill="${INK}"/>`,
  () => '',
];

// On each side of the head, at its left and right
const ROBOT_EARS: ((left: number, right: number, metal: string) => string)[] = [
  (left, right, metal) =>
    [left, right].map((x) => `<circle cx="${x}" cy="186" r="20" fill="${metal}" stroke="${INK}" stroke-width="5"/><circle cx="${x}" cy="186" r="8" fill="${INK}"/>`).join(''),
  (left, right, metal) =>
    `<rect x="${left - 18}" y="164" width="22" height="46" rx="6" fill="${metal}" stroke="${INK}" stroke-width="5"/>` +
    `<rect x="${right - 4}" y="164" width="22" height="46" rx="6" fill="${metal}" stroke="${INK}" stroke-width="5"/>`,
  // Springs
  (left, right) =>
    `<path d="M${left} 176l-12 6 12 6-12 6 12 6M${right} 176l12 6-12 6 12 6-12 6" fill="none" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>`,
  () => '',
];

const heart = (x: number, y: number) =>
  `M${x} ${y + 14}C${x - 30} ${y - 6} ${x - 14} ${y - 28} ${x} ${y - 10}C${x + 14} ${y - 28} ${x + 30} ${y - 6} ${x} ${y + 14}Z`;

const ROBOT_EYES: ((glow: string, look: number) => string)[] = [
  // Two lights
  (glow, look) =>
    [110, 190]
      .map(
        (x) =>
          `<circle cx="${x}" cy="172" r="24" fill="${SCREEN}" stroke="${INK}" stroke-width="4"/><circle cx="${x + look * 6}" cy="172" r="13" fill="${glow}"/>` +
          `<circle cx="${x + look * 6 - 4}" cy="168" r="4" fill="#fff" opacity=".8"/>`,
      )
      .join(''),
  // A visor, its light scanning
  (glow, look) =>
    `<rect x="74" y="150" width="152" height="44" rx="22" fill="${SCREEN}" stroke="${INK}" stroke-width="4"/>` +
    `<rect x="${130 + look * 44}" y="164" width="40" height="16" rx="8" fill="${glow}"/><path d="M90 172H210" stroke="${glow}" stroke-width="2" opacity=".4"/>`,
  // One big lens
  (glow, look) =>
    `<circle cx="150" cy="168" r="38" fill="${SCREEN}" stroke="${INK}" stroke-width="5"/><circle cx="150" cy="168" r="26" fill="none" stroke="${glow}" stroke-width="5"/>` +
    `<circle cx="${150 + look * 8}" cy="168" r="12" fill="${glow}"/><circle cx="${144 + look * 8}" cy="162" r="4" fill="#fff"/>`,
  // Two screens, smiling
  (glow) =>
    [110, 190]
      .map((x) => `<rect x="${x - 28}" y="150" width="56" height="42" rx="8" fill="${SCREEN}" stroke="${INK}" stroke-width="4"/><path d="M${x - 14} 178L${x} 164L${x + 14} 178" fill="none" stroke="${glow}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`)
      .join(''),
  // Hearts
  (glow) =>
    [110, 190]
      .map((x) => `<circle cx="${x}" cy="172" r="26" fill="${SCREEN}" stroke="${INK}" stroke-width="4"/><path d="${heart(x, 172)}" fill="${glow}"/>`)
      .join(''),
];

const ROBOT_MOUTHS: ((glow: string, metal: string) => string)[] = [
  // A grille
  (_glow, metal) =>
    `<rect x="106" y="220" width="88" height="34" rx="8" fill="${SCREEN}" stroke="${INK}" stroke-width="4"/>` +
    `<path d="M122 224v26M136 224v26M150 224v26M164 224v26M178 224v26" stroke="${metal}" stroke-width="4"/>`,
  // A sound wave
  (glow) =>
    `<rect x="98" y="218" width="104" height="38" rx="10" fill="${SCREEN}" stroke="${INK}" stroke-width="4"/>` +
    `<path d="M106 237L118 237L126 226L136 248L146 222L156 252L166 228L174 244L182 237L194 237" fill="none" stroke="${glow}" stroke-width="4" stroke-linejoin="round"/>`,
  // A smile of lights
  (glow) =>
    [
      [112, 226],
      [131, 238],
      [150, 242],
      [169, 238],
      [188, 226],
    ]
      .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="7" fill="${glow}" stroke="${INK}" stroke-width="3"/>`)
      .join(''),
  // Teeth
  () => `<rect x="110" y="224" width="80" height="30" rx="6" fill="#fff" stroke="${INK}" stroke-width="5"/><path d="M130 224v30M150 224v30M170 224v30" stroke="${INK}" stroke-width="3"/>`,
  // A speaker
  () => [124, 150, 176].map((x) => `<circle cx="${x}" cy="238" r="9" fill="${SCREEN}" stroke="${INK}" stroke-width="3"/>`).join(''),
];

// Cut to the head, with its bounds
const ROBOT_DECORS: ((shape: (typeof ROBOT_SHAPES)[number], color: string) => string)[] = [
  ({ top, left, right }) =>
    [left + 16, right - 16].flatMap((x) => [top + 16, 258].map((y) => `<circle cx="${x}" cy="${y}" r="5" fill="${INK}" opacity=".55"/>`)).join(''),
  (_shape, color) => `<rect x="0" y="122" width="300" height="12" fill="${color}"/><path d="M0 122H300M0 134H300" stroke="${INK}" stroke-width="3"/>`,
  () => `<path d="M0 206H300" stroke="${INK}" stroke-width="3" opacity=".35"/>`,
  () => '',
];

function robot(pick: Pick, bib: string): string {
  const form = choose(pick, ROBOT_SHAPES);
  const metal = choose(pick, METALS);
  const glow = choose(pick, GLOWS);
  const color = choose(pick, JERSEYS);
  const background = backdrop(pick);
  const antenna = choose(pick, ANTENNAS);
  const ears = choose(pick, ROBOT_EARS);
  const eyes = choose(pick, ROBOT_EYES);
  const mouth = choose(pick, ROBOT_MOUTHS);
  const decor = choose(pick, ROBOT_DECORS);
  const look = pick(3) - 1;
  // A shine on the top left of the head
  const shine = `<path d="M0 0H130L0 180Z" fill="#fff" opacity=".28"/>`;
  return (
    background +
    `<rect x="122" y="262" width="56" height="34" fill="${mix(metal, INK, 0.35)}" stroke="${INK}" stroke-width="5"/>` +
    jersey(color, bib) +
    antenna(form.top, metal, glow) +
    ears(form.left, form.right, metal) +
    head(form.shape, metal, shine + decor(form, color)) +
    eyes(glow, look) +
    mouth(glow, metal)
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Animal: a cat, a bear, a rabbit, a fox, a panda, a mouse or a frog

const PINK = '#ffb3c6';
const ANIMAL_HEAD = '<ellipse cx="150" cy="196" rx="100" ry="92"/>';
const whiskers = `<path d="M96 226L54 216M96 238L56 244M204 226L246 216M204 238L244 244" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>`;
const catMouth = `<path d="M150 236Q140 252 126 244M150 236Q160 252 174 244" fill="none" stroke="${INK}" stroke-width="5" stroke-linecap="round"/>`;
const pair = (draw: (x: number, side: number) => string) => draw(150, -1) + draw(150, 1);

interface Species {
  furs: string[];
  // Behind the head
  ears: (fur: string) => string;
  // On the head, cut to its shape
  markings?: (fur: string) => string;
  // Over the head, after the eyes
  muzzle: (fur: string) => string;
  // The height of the eyes
  eyeY?: number;
}

const SPECIES: Species[] = [
  {
    // Cat
    furs: ['#f4a261', '#9ca3af', '#fde68a', '#e5e7eb', '#57534e'],
    ears: (fur) =>
      pair((x, side) => `<path d="M${x + side * 88} 160L${x + side * 78} 72L${x + side * 10} 118Z" fill="${fur}" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>`) +
      pair((x, side) => `<path d="M${x + side * 72} 140L${x + side * 66} 98L${x + side * 32} 120Z" fill="${PINK}"/>`),
    markings: (fur) => `<path d="M128 104L134 138M150 100V142M172 104L166 138" stroke="${mix(fur, INK, 0.35)}" stroke-width="8" stroke-linecap="round"/>`,
    muzzle: () => `<path d="M140 222H160L150 234Z" fill="#ff8fab" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>` + catMouth + whiskers,
  },
  {
    // Bear
    furs: ['#8b5e3c', '#a16207', '#d6b38a', '#57534e'],
    ears: (fur) =>
      pair((x, side) => `<circle cx="${x + side * 70}" cy="118" r="34" fill="${fur}" stroke="${INK}" stroke-width="5"/><circle cx="${x + side * 70}" cy="118" r="17" fill="${mix(fur, '#ffffff', 0.45)}"/>`),
    muzzle: (fur) =>
      `<ellipse cx="150" cy="238" rx="50" ry="36" fill="${mix(fur, '#ffffff', 0.55)}" stroke="${INK}" stroke-width="4"/>` +
      `<ellipse cx="150" cy="224" rx="16" ry="11" fill="${INK}"/>` +
      `<path d="M150 234V246M150 246Q140 256 130 248M150 246Q160 256 170 248" fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round"/>`,
  },
  {
    // Rabbit
    furs: ['#f5f5f4', '#d6d3d1', '#c8a27a', '#a8a29e'],
    ears: (fur) =>
      pair(
        (x, side) =>
          `<ellipse cx="${x + side * 40}" cy="70" rx="24" ry="70" transform="rotate(${side * 10} ${x + side * 40} 70)" fill="${fur}" stroke="${INK}" stroke-width="5"/>` +
          `<ellipse cx="${x + side * 40}" cy="74" rx="11" ry="50" transform="rotate(${side * 10} ${x + side * 40} 70)" fill="${PINK}"/>`,
      ),
    muzzle: () =>
      `<ellipse cx="150" cy="226" rx="11" ry="8" fill="#ff8fab" stroke="${INK}" stroke-width="3"/>` +
      catMouth +
      `<rect x="138" y="244" width="24" height="18" rx="3" fill="#fff" stroke="${INK}" stroke-width="3"/><path d="M150 244v18" stroke="${INK}" stroke-width="2"/>`,
  },
  {
    // Fox
    furs: ['#ea580c', '#f97316', '#c2410c', '#e7e5e4'],
    ears: (fur) =>
      pair((x, side) => `<path d="M${x + side * 92} 170L${x + side * 86} 54L${x + side * 8} 114Z" fill="${fur}" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>`) +
      pair((x, side) => `<path d="M${x + side * 72} 146L${x + side * 70} 88L${x + side * 28} 116Z" fill="${INK}" opacity=".7"/>`),
    markings: () => `<path d="M40 300V214Q90 196 150 240Q210 196 260 214V300Z" fill="#fff7ed" stroke="${INK}" stroke-width="4"/>`,
    muzzle: () =>
      `<ellipse cx="150" cy="236" rx="13" ry="9" fill="${INK}"/>` +
      `<path d="M150 245Q142 256 132 250M150 245Q158 256 168 250" fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round"/>`,
  },
  {
    // Panda
    furs: ['#fafafa'],
    ears: () => pair((x, side) => `<circle cx="${x + side * 72}" cy="116" r="32" fill="${INK}"/>`),
    markings: () => pair((x, side) => `<ellipse cx="${x + side * 40}" cy="190" rx="28" ry="38" transform="rotate(${side * -28} ${x + side * 40} 190)" fill="${INK}"/>`),
    muzzle: () =>
      `<ellipse cx="150" cy="228" rx="15" ry="10" fill="${INK}"/>` +
      `<path d="M150 236V246M150 246Q140 256 130 248M150 246Q160 256 170 248" fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round"/>`,
  },
  {
    // Mouse
    furs: ['#a8a29e', '#d6d3d1', '#78716c', '#e7d5c0'],
    ears: (fur) =>
      pair((x, side) => `<circle cx="${x + side * 82}" cy="112" r="46" fill="${fur}" stroke="${INK}" stroke-width="5"/><circle cx="${x + side * 82}" cy="112" r="29" fill="${PINK}"/>`),
    muzzle: () => `<circle cx="150" cy="228" r="10" fill="#ff8fab" stroke="${INK}" stroke-width="3"/>` + catMouth + whiskers,
  },
  {
    // Frog: its eyes on top of its head
    furs: ['#4ade80', '#84cc16', '#22c55e', '#2dd4bf'],
    ears: (fur) => pair((x, side) => `<circle cx="${x + side * 46}" cy="120" r="38" fill="${fur}" stroke="${INK}" stroke-width="5"/>`),
    muzzle: () =>
      `<circle cx="140" cy="204" r="4" fill="${INK}"/><circle cx="160" cy="204" r="4" fill="${INK}"/>` +
      `<path d="M78 222Q150 278 222 222" fill="none" stroke="${INK}" stroke-width="6" stroke-linecap="round"/>`,
    eyeY: 116,
  },
];

const ANIMAL_EYES: ((y: number, look: number) => string)[] = [
  (y, look) => eye(112, y, 22, look) + eye(188, y, 22, look),
  // Little dots
  (y) => [112, 188].map((x) => `<ellipse cx="${x}" cy="${y}" rx="11" ry="14" fill="${INK}"/><circle cx="${x - 3}" cy="${y - 5}" r="4" fill="#fff"/>`).join(''),
  // Happy
  (y) => `<path d="M94 ${y + 6}Q112 ${y - 16} 130 ${y + 6}M170 ${y + 6}Q188 ${y - 16} 206 ${y + 6}" fill="none" stroke="${INK}" stroke-width="7" stroke-linecap="round"/>`,
  // Sparkling
  (y) =>
    [112, 188]
      .map((x) => `<circle cx="${x}" cy="${y}" r="20" fill="${INK}"/><circle cx="${x - 7}" cy="${y - 7}" r="7" fill="#fff"/><circle cx="${x + 7}" cy="${y + 8}" r="3.5" fill="#fff"/>`)
      .join(''),
];

// Over the head: in the colour of the jersey (band: cut to the head), at the height of the eyes
const ANIMAL_EXTRAS: { band?: (color: string) => string; over?: (y: number, color: string) => string }[] = [
  {},
  { band: (color) => sweatband(122, color) },
  {
    over: (y) =>
      `<g fill="#fff" fill-opacity=".25" stroke="${INK}" stroke-width="5"><circle cx="112" cy="${y}" r="30"/><circle cx="188" cy="${y}" r="30"/></g>` +
      `<path d="M142 ${y}Q150 ${y - 8} 158 ${y}" fill="none" stroke="${INK}" stroke-width="5"/>`,
  },
  {
    // A bow tie on the collar
    over: (_y, color) =>
      `<path d="M150 296L116 280V314ZM150 296L184 280V314Z" fill="${color}" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/><circle cx="150" cy="296" r="8" fill="${color}" stroke="${INK}" stroke-width="4"/>`,
  },
];

function animal(pick: Pick, bib: string): string {
  const species = choose(pick, SPECIES);
  const fur = choose(pick, species.furs);
  const color = choose(pick, JERSEYS);
  const background = backdrop(pick);
  const eyes = choose(pick, ANIMAL_EYES);
  const extra = choose(pick, ANIMAL_EXTRAS);
  const blush = pick(2) === 1;
  const look = pick(3) - 1;
  const eyeY = species.eyeY ?? 186;
  const cheeks = blush ? '<ellipse cx="84" cy="230" rx="16" ry="9" fill="#ff4d6d" opacity=".35"/><ellipse cx="216" cy="230" rx="16" ry="9" fill="#ff4d6d" opacity=".35"/>' : '';
  return (
    background +
    jersey(color, bib) +
    species.ears(fur) +
    head(ANIMAL_HEAD, fur, (species.markings?.(fur) ?? '') + cheeks + (extra.band?.(color) ?? '')) +
    eyes(eyeY, look) +
    species.muzzle(fur) +
    (extra.over?.(eyeY, color) ?? '')
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Pixel: a character of an old video game, of squares of 20, outlined, symmetric

const CELL = 20;
const COLUMNS = 15; // 300 / 20
const ROWS = 20; // 400 / 20
const PIXEL_SKINS = ['#7bd389', '#ff8fab', '#5ec8f2', '#ffb347', '#b28dff', '#ffe066', '#4fd1c5', '#ff6b6b', '#f1c27d', '#c68642'];
const PIXEL_BACKGROUNDS = ['#fde68a', '#bae6fd', '#ddd6fe', '#bbf7d0', '#fecdd3', '#fed7aa', '#1e293b', '#312e81'];

// The half width of the head on each of its rows, from the centre (1: the centre only): head rows 0 to 11 are rows 2
// to 13 of the image, its centre column 7
const PIXEL_PROFILES = [
  [0, 0, 3, 5, 6, 6, 6, 6, 6, 5, 3, 2],
  [0, 0, 6, 6, 6, 6, 6, 6, 6, 6, 5, 2],
  [0, 2, 4, 5, 5, 6, 6, 6, 5, 5, 4, 2],
  [0, 0, 0, 5, 7, 7, 7, 7, 7, 6, 4, 2],
];

// What sticks out of the top of the head, as [head row, distance from the centre]
const PIXEL_TOPS: [number, number][][] = [
  [],
  // Horns
  [
    [0, 4],
    [1, 4],
    [1, 3],
  ],
  // An antenna
  [
    [0, 0],
    [1, 0],
  ],
  // Ears
  [
    [0, 5],
    [1, 5],
    [1, 4],
  ],
  // A crest
  [
    [0, 0],
    [1, 0],
    [1, 1],
  ],
];

type Cells = Map<string, string>;
const at = (row: number, column: number) => `${row},${column}`;

// The eyes, on head row 5, at a distance from the centre
const PIXEL_EYES: ((cells: Cells, distance: number) => void)[] = [
  (cells, distance) => [-distance, distance].forEach((offset) => cells.set(at(7, 7 + offset), INK)),
  (cells, distance) => [-distance, distance].forEach((offset) => [6, 7].forEach((row) => cells.set(at(row, 7 + offset), INK))),
  // White with a pupil, looking at the centre
  (cells, distance) =>
    [-1, 1].forEach((side) => {
      const outer = 7 + side * (distance + 1);
      const inner = 7 + side * distance;
      [6, 7].forEach((row) => cells.set(at(row, outer), '#ffffff'));
      cells.set(at(6, inner), '#ffffff');
      cells.set(at(7, inner), INK);
    }),
  // Sunglasses
  (cells) => {
    for (let offset = -5; offset <= 5; offset++) cells.set(at(6, 7 + offset), INK);
    [-4, -3, -2, 2, 3, 4].forEach((offset) => cells.set(at(7, 7 + offset), INK));
  },
];

// The mouth, as [head row, distance from the centre], on both sides
const PIXEL_MOUTHS: [number, number][][] = [
  [
    [8, 3],
    [9, 2],
    [9, 1],
    [9, 0],
  ],
  [
    [9, 2],
    [9, 1],
    [9, 0],
  ],
  [
    [8, 1],
    [8, 0],
    [9, 1],
    [9, 0],
  ],
  [
    [9, 3],
    [8, 2],
    [9, 1],
    [8, 0],
  ],
];

function pixel(pick: Pick, bib: string): string {
  const profile = choose(pick, PIXEL_PROFILES);
  const skin = choose(pick, PIXEL_SKINS);
  const background = choose(pick, PIXEL_BACKGROUNDS);
  const color = choose(pick, JERSEYS);
  const top = choose(pick, PIXEL_TOPS);
  const eyes = choose(pick, PIXEL_EYES);
  const distance = 2 + pick(2);
  const mouth = choose(pick, PIXEL_MOUTHS);
  const blush = pick(2) === 1;

  // The colour of each square of the body (head and jersey), by row and column of the image
  const body: Cells = new Map();
  const mirror = (row: number, distance: number, fill: string) => [7 - distance, 7 + distance].forEach((column) => body.set(at(row, column), fill));
  profile.forEach((half, row) => {
    for (let distance = 0; distance < half; distance++) mirror(row + 2, distance, skin);
  });
  top.forEach(([row, distance]) => mirror(row + 2, distance, skin));
  // The jersey, wider row by row, with a white collar
  [3, 5, 6, 7, 7, 7].forEach((half, index) => {
    for (let distance = 0; distance <= half; distance++) mirror(14 + index, distance, color);
  });
  [0, 1].forEach((distance) => mirror(14, distance, '#ffffff'));
  mirror(15, 0, '#ffffff');

  // The face, over the head
  const face: Cells = new Map();
  eyes(face, distance);
  mouth.forEach(([row, distance]) => [7 - distance, 7 + distance].forEach((column) => face.set(at(row + 2, column), INK)));
  if (blush) [5, 6].forEach((distance) => [7 - distance, 7 + distance].forEach((column) => body.has(at(10, column)) && face.set(at(10, column), '#ff6b8b')));

  // The outline: the squares next to the body
  const outline: string[] = [];
  for (let row = 0; row < ROWS; row++) {
    for (let column = 0; column < COLUMNS; column++) {
      const near = [
        [row - 1, column],
        [row + 1, column],
        [row, column - 1],
        [row, column + 1],
      ].some(([r, c]) => body.has(at(r, c)));
      if (!body.has(at(row, column)) && near) outline.push(at(row, column));
    }
  }

  const square = (key: string, fill: string) => {
    const [row, column] = key.split(',').map(Number);
    return `<rect x="${column * CELL}" y="${row * CELL}" width="${CELL}" height="${CELL}" fill="${fill}"/>`;
  };
  // A checkerboard on the background
  let checks = '';
  for (let row = 0; row < ROWS; row++) for (let column = (row % 2); column < COLUMNS; column += 2) checks += `<rect x="${column * CELL}" y="${row * CELL}" width="${CELL}" height="${CELL}"/>`;
  return (
    `<g shape-rendering="crispEdges">` +
    `<rect width="300" height="400" fill="${background}"/><g fill="#fff" opacity=".08">${checks}</g>` +
    outline.map((key) => square(key, INK)).join('') +
    [...body].map(([key, fill]) => square(key, fill)).join('') +
    [...face].map(([key, fill]) => square(key, fill)).join('') +
    // The bib, on a square card
    `<rect x="100" y="320" width="100" height="60" fill="#fff" stroke="${INK}" stroke-width="5"/>` +
    `</g>` +
    bibText(bib, 362, "'Courier New',Courier,monospace", 34)
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Hero: a cartoon superhero, a mask in the colour of the jersey, a cape behind them

const HERO_SKINS = ['#ffdbac', '#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#ffe0bd'];
const HAIRS = ['#2b1236', '#6b3e26', '#f4c542', '#d9480f', '#9ca3af', '#7c3aed', '#0ea5e9'];
const HERO_HEAD = '<ellipse cx="150" cy="196" rx="84" ry="96"/>';

// Behind the head (back) and over it (over)
const HERO_HAIRS: { back?: (hair: string) => string; over?: (hair: string) => string }[] = [
  // Spikes
  { over: (hair) => `<path d="M66 168L58 112L90 128L96 74L126 112L150 62L174 112L204 74L210 128L242 112L234 168Q150 120 66 168Z" fill="${hair}" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>` },
  // A quiff
  { over: (hair) => `<path d="M68 172Q60 96 130 92Q118 62 170 58Q232 64 234 172Q210 120 150 128Q100 128 68 172Z" fill="${hair}" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>` },
  // A bun
  {
    back: (hair) => `<circle cx="150" cy="86" r="30" fill="${hair}" stroke="${INK}" stroke-width="5"/>`,
    over: (hair) => `<path d="M66 180Q60 100 150 100Q240 100 234 180Q220 132 150 134Q80 132 66 180Z" fill="${hair}" stroke="${INK}" stroke-width="5"/>`,
  },
  // Curls
  {
    over: (hair) =>
      `<g fill="${hair}" stroke="${INK}" stroke-width="5">${[
        [76, 150],
        [92, 116],
        [124, 96],
        [160, 92],
        [194, 104],
        [218, 132],
        [228, 166],
      ]
        .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="26"/>`)
        .join('')}</g>`,
  },
  // Long, down to the shoulders
  {
    back: (hair) => `<path d="M58 190Q50 90 150 88Q250 90 242 190L250 290H50Z" fill="${hair}" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>`,
    over: (hair) => `<path d="M70 170Q80 104 150 106Q220 104 230 170Q190 126 150 140Q110 126 70 170Z" fill="${hair}" stroke="${INK}" stroke-width="5"/>`,
  },
  // A helmet, its wings on the sides
  {
    over: () =>
      `<path d="M64 168Q60 92 150 92Q240 92 236 168Z" fill="#e2e8f0" stroke="${INK}" stroke-width="5"/>` +
      pair((x, side) => `<path d="M${x + side * 84} 140L${x + side * 128} 104L${x + side * 112} 130L${x + side * 134} 126L${x + side * 88} 158Z" fill="#fff" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>`),
  },
];

const HERO_MOUTHS = [
  `<path d="M120 246Q150 266 180 246" fill="none" stroke="${INK}" stroke-width="6" stroke-linecap="round"/>`,
  `<path d="M116 240Q150 282 184 240Z" fill="#fff" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/><path d="M118 250H182" stroke="${INK}" stroke-width="3"/>`,
  `<path d="M126 252Q160 258 182 238" fill="none" stroke="${INK}" stroke-width="6" stroke-linecap="round"/>`,
  `<path d="M126 248H174" stroke="${INK}" stroke-width="7" stroke-linecap="round"/>`,
  `<ellipse cx="150" cy="252" rx="16" ry="14" fill="${INK}"/>`,
];

// The emblem on the jersey, above the bib
const EMBLEMS = [
  (fill: string) => `<path d="M150 296L158 312L176 314L162 326H138L124 314L142 312Z" fill="${fill}" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>`,
  (fill: string) => `<path d="M156 296L136 318H150L144 334L166 310H152Z" fill="${fill}" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>`,
  (fill: string) => `<circle cx="150" cy="316" r="12" fill="${fill}" stroke="${INK}" stroke-width="3"/>`,
];

function hero(pick: Pick, bib: string): string {
  const skin = choose(pick, HERO_SKINS);
  const hair = choose(pick, HAIRS);
  const hairStyle = choose(pick, HERO_HAIRS);
  const color = choose(pick, JERSEYS);
  const cape = choose(pick, JERSEYS.filter((other) => other !== color));
  const background = backdrop(pick);
  const mouth = choose(pick, HERO_MOUTHS);
  const emblem = choose(pick, EMBLEMS);
  const look = pick(3) - 1;
  // The mask in the colour of the cape, with two holes for the eyes
  const mask =
    `<path d="M62 176Q100 146 150 168Q200 146 238 176Q240 212 200 214Q170 214 150 196Q130 214 100 214Q60 212 62 176Z" fill="${cape}" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>` +
    pair((x, side) => `<path d="M${x + side * 22} 186Q${x + side * 44} 168 ${x + side * 68} 184Q${x + side * 46} 200 ${x + side * 22} 186Z" fill="#fff" stroke="${INK}" stroke-width="3"/>`) +
    pair((x, side) => `<circle cx="${x + side * 45 + look * 5}" cy="186" r="7" fill="${INK}"/>`);
  return (
    background +
    // The cape, behind the shoulders
    `<path d="M40 400L70 300Q150 270 230 300L260 400Z" fill="${cape}" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>` +
    (hairStyle.back?.(hair) ?? '') +
    `<rect x="124" y="262" width="52" height="36" fill="${skin}" stroke="${INK}" stroke-width="5"/>` +
    jersey(color, bib) +
    emblem('#ffe066') +
    pair((x, side) => `<ellipse cx="${x + side * 84}" cy="204" rx="14" ry="20" fill="${skin}" stroke="${INK}" stroke-width="5"/>`) +
    head(HERO_HEAD, skin, '<ellipse cx="92" cy="236" rx="14" ry="8" fill="#ff4d6d" opacity=".25"/><ellipse cx="208" cy="236" rx="14" ry="8" fill="#ff4d6d" opacity=".25"/>') +
    (hairStyle.over?.(hair) ?? '') +
    mask +
    `<path d="M150 210Q142 228 152 230" fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round"/>` +
    mouth
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Fruit: an apple, an orange, a pear, a strawberry, a lemon or an aubergine, with a face

interface Fruit {
  colors: string[];
  shape: string;
  // Behind the fruit (its stalk, its leaves)
  back: string;
  // On the fruit, cut to its shape
  texture?: (color: string) => string;
  // Over the fruit
  over?: string;
}

const LEAF = '#4ade80';
const stalk = (x: number, y: number) =>
  `<path d="M${x} ${y + 20}Q${x - 4} ${y - 10} ${x + 8} ${y - 26}" fill="none" stroke="#7c4a1e" stroke-width="9" stroke-linecap="round"/>` +
  `<path d="M${x + 6} ${y - 6}Q${x + 40} ${y - 40} ${x + 70} ${y - 16}Q${x + 40} ${y + 10} ${x + 6} ${y - 6}Z" fill="${LEAF}" stroke="${INK}" stroke-width="4"/>`;

const FRUITS: Fruit[] = [
  {
    // Apple
    colors: ['#ef4444', '#84cc16', '#facc15'],
    shape: '<path d="M150 112C110 84 46 104 50 184C54 262 104 300 150 286C196 300 246 262 250 184C254 104 190 84 150 112Z"/>',
    back: stalk(146, 104),
  },
  {
    // Orange
    colors: ['#fb923c', '#f97316'],
    shape: '<circle cx="150" cy="194" r="100"/>',
    back: stalk(146, 100),
    texture: (color) =>
      `<g fill="${mix(color, INK, 0.2)}">${[
        [96, 140],
        [210, 150],
        [80, 230],
        [222, 236],
        [130, 120],
        [180, 276],
      ]
        .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="4"/>`)
        .join('')}</g>`,
  },
  {
    // Pear
    colors: ['#bef264', '#fde047', '#a3e635'],
    shape: '<path d="M150 80C120 80 112 120 108 150C100 178 54 200 56 244C58 284 104 300 150 298C196 300 242 284 244 244C246 200 200 178 192 150C188 120 180 80 150 80Z"/>',
    back: stalk(150, 70),
  },
  {
    // Strawberry, its leaves over it
    colors: ['#f43f5e', '#e11d48'],
    shape: '<path d="M150 296C90 270 46 200 56 150C64 112 110 104 150 116C190 104 236 112 244 150C254 200 210 270 150 296Z"/>',
    back: '',
    texture: () =>
      `<g fill="#fef08a">${[
        [84, 156],
        [112, 136],
        [216, 156],
        [188, 136],
        [78, 200],
        [222, 200],
        [100, 240],
        [200, 240],
        [150, 280],
        [126, 268],
        [174, 268],
      ]
        .map(([x, y]) => `<ellipse cx="${x}" cy="${y}" rx="4" ry="6"/>`)
        .join('')}</g>`,
    over: `<path d="M150 136L112 104L86 128L72 104L110 98L102 76L150 96L198 76L190 98L228 104L214 128L188 104Z" fill="${LEAF}" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>`,
  },
  {
    // Lemon
    colors: ['#fde047', '#facc15'],
    shape: '<path d="M150 98C214 98 250 150 262 196C250 242 214 292 150 292C86 292 50 242 38 196C50 150 86 98 150 98Z"/>',
    back: stalk(150, 94),
  },
  {
    // Aubergine, its cap over it
    colors: ['#7e22ce', '#6b21a8'],
    shape: '<path d="M150 96C200 96 226 150 232 200C238 256 198 296 150 296C102 296 62 256 68 200C74 150 100 96 150 96Z"/>',
    back: `<path d="M150 104V58" stroke="#15803d" stroke-width="12" stroke-linecap="round"/>`,
    over: `<path d="M86 148Q90 104 150 98Q210 104 214 148L188 128L172 152L150 124L128 152L112 128Z" fill="#22c55e" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>`,
  },
];

function fruit(pick: Pick, bib: string): string {
  const kind = choose(pick, FRUITS);
  const color = choose(pick, kind.colors);
  const shirt = choose(pick, JERSEYS);
  const background = backdrop(pick);
  const eyes = choose(pick, ANIMAL_EYES);
  const mouth = choose(pick, CREATURE_MOUTHS);
  const look = pick(3) - 1;
  // A shine on the top left
  const shine = `<ellipse cx="96" cy="150" rx="18" ry="30" transform="rotate(30 96 150)" fill="#fff" opacity=".4"/>`;
  return (
    background +
    jersey(shirt, bib) +
    kind.back +
    head(kind.shape, color, (kind.texture?.(color) ?? '') + shine) +
    (kind.over ?? '') +
    eyes(190, look) +
    `<g transform="translate(150 244) scale(.8) translate(-150 -244)">${mouth}</g>`
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Abstract: a face of flat geometric shapes and colours, as a modern poster

const POSTERS: { paper: string; colors: string[] }[] = [
  { paper: '#f5efe0', colors: ['#e63946', '#1d3557', '#f4a261', '#2a9d8f'] },
  { paper: '#fdf6e3', colors: ['#d62828', '#003049', '#fcbf49', '#f77f00'] },
  { paper: '#f1faee', colors: ['#264653', '#e76f51', '#e9c46a', '#2a9d8f'] },
  { paper: '#fff8f0', colors: ['#ff006e', '#3a86ff', '#ffbe0b', '#8338ec'] },
  { paper: '#1f2937', colors: ['#f72585', '#4cc9f0', '#fee440', '#7209b7'] },
];

const ABSTRACT_HEADS = [
  '<circle cx="150" cy="190" r="96"/>',
  '<rect x="58" y="96" width="184" height="190"/>',
  '<path d="M54 286V190A96 96 0 0 1 246 190V286Z"/>',
  '<path d="M150 88L248 190L150 292L52 190Z"/>',
  '<path d="M60 96H240V200A90 90 0 0 1 60 200Z"/>',
];

const ABSTRACT_EYES: ((fill: string) => string)[] = [
  (fill) => `<circle cx="112" cy="178" r="18" fill="${fill}"/><circle cx="188" cy="178" r="18" fill="${fill}"/>`,
  (fill) => `<rect x="92" y="164" width="40" height="22" fill="${fill}"/><rect x="168" y="164" width="40" height="22" fill="${fill}"/>`,
  (fill) => `<path d="M90 186A22 22 0 0 1 134 186ZM166 186A22 22 0 0 1 210 186Z" fill="${fill}"/>`,
  (fill) => `<circle cx="150" cy="170" r="30" fill="#fff"/><circle cx="150" cy="170" r="14" fill="${fill}"/>`,
  (fill) => `<path d="M92 160L132 180L92 200ZM208 160L168 180L208 200Z" fill="${fill}"/>`,
];

const ABSTRACT_MOUTHS: ((fill: string) => string)[] = [
  (fill) => `<path d="M110 230A40 40 0 0 0 190 230Z" fill="${fill}"/>`,
  (fill) => `<rect x="118" y="236" width="64" height="14" fill="${fill}"/>`,
  (fill) => `<circle cx="150" cy="244" r="16" fill="${fill}"/>`,
  (fill) => `<path d="M112 246L131 230L150 246L169 230L188 246" fill="none" stroke="${fill}" stroke-width="10"/>`,
];

// Shapes on the paper, behind the head
const ABSTRACT_SHAPES: ((a: string, b: string) => string)[] = [
  (a, b) => `<circle cx="250" cy="70" r="46" fill="${a}"/><rect x="0" y="230" width="60" height="60" fill="${b}"/>`,
  (a, b) => `<path d="M0 0H120L0 120Z" fill="${a}"/><circle cx="262" cy="250" r="30" fill="${b}"/>`,
  (a, b) => `<rect x="196" y="20" width="84" height="84" fill="${a}" transform="rotate(15 238 62)"/><path d="M20 300A60 60 0 0 1 20 180Z" fill="${b}"/>`,
  (a, b) => `<path d="M0 90H300" stroke="${a}" stroke-width="22"/><circle cx="46" cy="46" r="22" fill="${b}"/>`,
];

function abstract(pick: Pick, bib: string): string {
  const { paper, colors } = choose(pick, POSTERS);
  // Four different colours of the poster, in an order of the seed
  const order = [...colors];
  for (let index = order.length - 1; index > 0; index--) {
    const other = pick(index + 1);
    [order[index], order[other]] = [order[other], order[index]];
  }
  const [face, body, feature, accent] = order;
  const shape = choose(pick, ABSTRACT_HEADS);
  const eyes = choose(pick, ABSTRACT_EYES);
  const mouth = choose(pick, ABSTRACT_MOUTHS);
  const shapes = choose(pick, ABSTRACT_SHAPES);
  // Half of the face in a darker shade, or not
  const split = pick(2) === 1 ? `<rect x="150" y="0" width="150" height="400" fill="${INK}" opacity=".18"/>` : '';
  return (
    `<rect width="300" height="400" fill="${paper}"/>` +
    shapes(accent, feature) +
    `<path d="M20 400V320Q20 288 60 288H240Q280 288 280 320V400Z" fill="${body}"/>` +
    `<rect x="108" y="330" width="84" height="50" fill="#fff"/>` +
    bibText(bib, 366) +
    `<clipPath id="h">${shape}</clipPath><g fill="${face}">${shape}</g><g clip-path="url(#h)">${split}</g>` +
    eyes(feature) +
    mouth(accent)
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Silhouette: a faceless bust against the light, at night under the floodlights of a stadium, over a city or the stars

const NIGHTS: [string, string][] = [
  ['#1e293b', '#020617'],
  ['#312e81', '#0f0a1e'],
  ['#134e4a', '#021412'],
  ['#4c0519', '#12020a'],
  ['#1c1917', '#000000'],
  ['#0c4a6e', '#020617'],
  ['#9a3412', '#1e1b4b'],
  ['#9d174d', '#1e1b4b'],
  ['#3f6212', '#0a0f02'],
];
const RIMS = ['#fbbf24', '#38bdf8', '#f472b6', '#a3e635', '#f8fafc', '#fb923c', '#a78bfa', '#2dd4bf', '#f87171'];
const SHADOW = '#0b0f19';

/** The head: its centre, its half width and its half height, and whether it is seen from the side. */
type Bust = { cy: number; w: number; h: number; jaw: number; profile: boolean };

/** The outline of a head seen from the front: a round top, the jaw from pointed (small jaw) to square. */
function frontHead({ cy, w, h, jaw }: Bust): string {
  const top = cy - h * 1.33;
  return (
    `<path d="M${150 - w} ${cy}C${150 - w} ${top} ${150 + w} ${top} ${150 + w} ${cy}` +
    `C${150 + w} ${cy + h * 0.62} ${150 + jaw} ${cy + h} 150 ${cy + h}C${150 - jaw} ${cy + h} ${150 - w} ${cy + h * 0.62} ${150 - w} ${cy}Z"/>` +
    `<ellipse cx="${150 - w}" cy="${cy + 8}" rx="9" ry="16"/><ellipse cx="${150 + w}" cy="${cy + 8}" rx="9" ry="16"/>`
  );
}

/** The outline of a head seen from the side, looking right, with a nose from small (0) to strong (1). */
function profileHead({ cy, w, h }: Bust, nose: number): string {
  const x = (dx: number) => 150 + (dx * w) / 58;
  const y = (dy: number) => cy + (dy * h) / 72;
  const tip = 14 + nose * 12;
  return (
    `<path d="M${x(0)} ${y(-72)}C${x(46)} ${y(-72)} ${x(62)} ${y(-45)} ${x(60)} ${y(-15)}L${x(58)} ${y(-5)}` +
    `L${x(58 + tip)} ${y(18)}L${x(60)} ${y(24)}C${x(64)} ${y(30)} ${x(62)} ${y(34)} ${x(58)} ${y(36)}` +
    `C${x(62)} ${y(40)} ${x(60)} ${y(46)} ${x(56)} ${y(48)}C${x(56)} ${y(62)} ${x(46)} ${y(72)} ${x(30)} ${y(72)}` +
    `C${x(18)} ${y(74)} ${x(8)} ${y(70)} ${x(0)} ${y(64)}C${x(-38)} ${y(60)} ${x(-58)} ${y(34)} ${x(-58)} ${y(-6)}` +
    `C${x(-58)} ${y(-48)} ${x(-34)} ${y(-72)} ${x(0)} ${y(-72)}Z"/>`
  );
}

/** The band of headphones over the hair: from ear to ear seen from the front, from the ear to the top from the side. */
function headphonesBand({ cy, w, h, profile }: { cy: number; w: number; h: number; profile: boolean }): string {
  return profile
    ? `M${150 - w * 0.15} ${cy - 14}Q${150 - w * 0.2} ${cy - h * 1.18} ${150 + w * 0.1} ${cy - h * 1.12 - 6}`
    : `M${150 - w - 10} ${cy}V${cy - h * 0.42}A${w + 10} ${h * 0.7 + 6} 0 0 1 ${150 + w + 10} ${cy - h * 0.42}V${cy}`;
}

/** The cups of headphones on the ears (one seen from the side), with the given attributes. */
function headphonesCups({ cy, w, profile }: { cy: number; w: number; profile: boolean }, attributes: string): string {
  return profile
    ? `<rect x="${150 - w * 0.15 - 17}" y="${cy - 14}" width="34" height="46" rx="14"${attributes}/>`
    : `<rect x="${150 - w - 22}" y="${cy - 12}" width="24" height="44" rx="10"${attributes}/><rect x="${150 + w - 2}" y="${cy - 12}" width="24" height="44" rx="10"${attributes}/>`;
}

/** Curls: circles along an ellipse, from one angle to another (in degrees, 270 at the top). */
function curls(cx: number, cy: number, rx: number, ry: number, from: number, to: number, count: number, r: number): string {
  let circles = '';
  for (let index = 0; index < count; index++) {
    const angle = ((from + ((to - from) * index) / (count - (to - from >= 360 ? 0 : 1))) * Math.PI) / 180;
    circles += `<circle cx="${(cx + Math.cos(angle) * rx).toFixed(1)}" cy="${(cy + Math.sin(angle) * ry).toFixed(1)}" r="${r.toFixed(1)}"/>`;
  }
  return circles;
}

// Added to the head, in the same shadow (shape), whether it is a hat (no headband then), whether it hides the ears, and
// what is drawn behind the head in the colour of the jersey (back): nothing that would tell whether it is a man or a woman
// (no beard, no long hair, no bun…), so that a portrait suits anyone
// A head without them that would look plain (plain) always gets an accessory; the top of the hair (top), for a band over
// it, is a little above the head unless given
const SILHOUETTE_HAIRS: {
  shape: (b: Bust) => string;
  hat?: boolean;
  ears?: false;
  back?: (b: Bust) => string;
  shine?: (b: Bust, rim: string) => string;
  plain?: true;
  top?: (b: Bust) => number;
}[] = [
  // Short, parted on the side: a lock over the outline and the hairline catching the light, so as not to look bald
  {
    plain: true,
    shape: ({ cy, w, h }) =>
      `<ellipse cx="150" cy="${cy - h * 0.44}" rx="${w + 6}" ry="${h * 0.74}"/>` +
      `<path d="M${150 - w * 0.35} ${cy - h * 1.12}Q${150 + w * 0.5} ${cy - h * 1.32} ${150 + w + 12} ${cy - h * 0.62}Q${150 + w * 0.6} ${cy - h * 0.95} ${150 - w * 0.1} ${cy - h * 0.98}Z"/>`,
    shine: ({ cy, w, h, profile }, rim) =>
      `<path d="${
        profile
          ? `M${150 + w * 0.2} ${cy - h * 1.0}Q${150 + w * 0.75} ${cy - h * 0.85} ${150 + w * 0.95} ${cy - h * 0.5}`
          : `M${150 - w + 2} ${cy - h * 0.3}Q${150 - w + 4} ${cy - h * 0.8} ${150 - w * 0.35} ${cy - h * 0.86}Q${150 + w * 0.4} ${cy - h * 0.8} ${150 + w - 2} ${cy - h * 0.3}`
      }" fill="none" stroke="${rim}" stroke-width="2.5" opacity=".5"/>` +
      (profile ? '' : `<path d="M${150 - w * 0.35} ${cy - h * 0.86}L${150 - w * 0.25} ${cy - h * 1.1}" stroke="${rim}" stroke-width="2" opacity=".45"/>`),
    top: ({ cy, h }) => cy - h * 1.2,
  },
  // Short curls all over the top
  {
    shape: ({ cy, w, h }) =>
      `<ellipse cx="150" cy="${cy - h * 0.42}" rx="${w + 3}" ry="${h * 0.7}"/>` + curls(150, cy - h * 0.42, w + 3, h * 0.7, 160, 380, 11, 12),
    top: ({ cy, h }) => cy - h * 1.12 - 12,
  },
  // A fringe swept to the side, its edge catching the light
  {
    shape: ({ cy, w, h }) =>
      `<ellipse cx="150" cy="${cy - h * 0.42}" rx="${w + 4}" ry="${h * 0.72}"/>` +
      `<path d="M${150 - w * 0.6} ${cy - h * 1.0}Q${150 + w * 0.6} ${cy - h * 1.2} ${150 + w + 10} ${cy - h * 0.3}Q${150 + w * 0.6} ${cy - h * 0.45} ${150 - w * 0.2} ${cy - h * 0.8}Z"/>`,
    shine: ({ cy, w, h }, rim) =>
      `<path d="M${150 - w * 0.45} ${cy - h * 0.88}Q${150 + w * 0.4} ${cy - h * 0.62} ${150 + w + 8} ${cy - h * 0.32}" fill="none" stroke="${rim}" stroke-width="2.5" opacity=".5"/>`,
  },
  // A bowl cut over the ears, its fringe straight
  {
    ears: false,
    shape: ({ cy, w, h }) =>
      `<path d="M${150 - w - 9} ${cy + h * 0.2}C${150 - w - 14} ${cy - h * 1.5} ${150 + w + 14} ${cy - h * 1.5} ${150 + w + 9} ${cy + h * 0.2}Q${150 + w} ${cy + h * 0.3} ${150 + w - 6} ${cy + h * 0.1}L${150 + w - 8} ${cy - h * 0.38}H${150 - w + 8}L${150 - w + 6} ${cy + h * 0.1}Q${150 - w} ${cy + h * 0.3} ${150 - w - 9} ${cy + h * 0.2}Z"/>`,
    shine: ({ cy, w, h, profile }, rim) =>
      `<path d="${
        profile
          ? `M${150 + w * 0.3} ${cy - h * 0.42}Q${150 + w * 0.7} ${cy - h * 0.34} ${150 + w - 6} ${cy - h * 0.4}`
          : `M${150 - w + 10} ${cy - h * 0.4}Q150 ${cy - h * 0.32} ${150 + w - 10} ${cy - h * 0.4}`
      }" fill="none" stroke="${rim}" stroke-width="2.5" opacity=".5"/>`,
  },
  // A shag: volume on top and locks falling over the ears
  {
    ears: false,
    top: ({ cy, h }) => cy - h * 1.16,
    shape: ({ cy, w, h }) =>
      `<ellipse cx="150" cy="${cy - h * 0.4}" rx="${w + 7}" ry="${h * 0.76}"/>` +
      [-1, 1]
        .map((side) => {
          const x = (dx: number) => 150 + side * dx;
          return (
            `<path d="M${x(w - 14)} ${cy - h * 0.5}Q${x(w + 16)} ${cy - h * 0.2} ${x(w + 10)} ${cy + h * 0.38}Q${x(w + 2)} ${cy + h * 0.05} ${x(w - 6)} ${cy - h * 0.1}Z"/>` +
            `<path d="M${x(w - 2)} ${cy - h * 0.45}Q${x(w + 22)} ${cy - h * 0.1} ${x(w + 18)} ${cy + h * 0.22}Q${x(w + 10)} ${cy} ${x(w + 2)} ${cy - h * 0.15}Z"/>`
          );
        })
        .join(''),
  },
  // An afro, its outline curly on top, smooth along the cheeks
  {
    plain: true,
    shape: ({ cy, w, h }) => `<circle cx="150" cy="${cy - h * 0.3}" r="${w * 1.3}"/>` + curls(150, cy - h * 0.3, w * 1.3, w * 1.3, 180, 360, 11, w * 0.26),
    top: ({ cy, w, h }) => cy - h * 0.3 - w * 1.56,
  },
  // A cap, its peak to the side (forward when seen from the side)
  {
    hat: true,
    shape: ({ cy, w, h }) =>
      `<path d="M${150 - w - 4} ${cy - h * 0.2}Q${150 - w} ${cy - h * 1.15} 150 ${cy - h * 1.15}Q${150 + w} ${cy - h * 1.15} ${150 + w + 4} ${cy - h * 0.2}Z"/>` +
      `<path d="M${150 + w - 10} ${cy - h * 0.38}L${150 + w + 52} ${cy - h * 0.26}L${150 + w - 6} ${cy - h * 0.12}Z"/>`,
  },
  // A cap the wrong way round
  {
    hat: true,
    shape: ({ cy, w, h, profile }) =>
      `<path d="M${150 - w - 4} ${cy - h * 0.2}Q${150 - w} ${cy - h * 1.15} 150 ${cy - h * 1.15}Q${150 + w} ${cy - h * 1.15} ${150 + w + 4} ${cy - h * 0.2}Z"/>` +
      (profile
        ? `<path d="M${150 - w + 6} ${cy - h * 0.36}L${150 - w - 34} ${cy - h * 0.18}L${150 - w + 4} ${cy - h * 0.12}Z"/>`
        : `<rect x="${150 - w - 6}" y="${cy - h * 0.3}" width="${2 * w + 12}" height="10" rx="5"/>`) +
      `<circle cx="150" cy="${cy - h * 1.15}" r="6"/>`,
    // Its seams, its button and its strap catching the light
    shine: ({ cy, w, h, profile }, rim) =>
      `<g fill="none" stroke="${rim}" stroke-width="2.5" opacity=".55">` +
      (profile
        ? `<path d="M150 ${cy - h * 1.12}Q${150 - w * 0.2} ${cy - h * 0.7} ${150 - w * 0.3} ${cy - h * 0.3}M${150 - w - 4} ${cy - h * 0.22}Q150 ${cy - h * 0.34} ${150 + w + 4} ${cy - h * 0.22}"/>`
        : `<path d="M150 ${cy - h * 1.1}V${cy - h * 0.32}M150 ${cy - h * 1.1}Q${150 - w * 0.55} ${cy - h * 0.9} ${150 - w * 0.7} ${cy - h * 0.32}M150 ${cy - h * 1.1}Q${150 + w * 0.55} ${cy - h * 0.9} ${150 + w * 0.7} ${cy - h * 0.32}"/>` +
          `<rect x="${150 - 12}" y="${cy - h * 0.3}" width="24" height="10" rx="3"/>`) +
      `</g>`,
  },
  // A beanie, its brim turned up above the eyebrows
  {
    hat: true,
    shape: ({ cy, w, h }) =>
      `<path d="M${150 - w - 2} ${cy - h * 0.52}Q${150 - w} ${cy - h * 1.4} 150 ${cy - h * 1.4}Q${150 + w} ${cy - h * 1.4} ${150 + w + 2} ${cy - h * 0.52}Z"/>` +
      `<rect x="${150 - w - 8}" y="${cy - h * 0.64}" width="${2 * w + 16}" height="${h * 0.26}" rx="8"/>`,
    // The ribs of its brim and the edge of its brim catching the light
    shine: ({ cy, w, h }, rim) => {
      let ribs = '';
      for (let x = 150 - w + 2; x <= 150 + w - 2; x += 9) ribs += `M${x} ${cy - h * 0.6}V${cy - h * 0.42}`;
      return `<path d="${ribs}" stroke="${rim}" stroke-width="2" opacity=".35"/><path d="M${150 - w - 6} ${cy - h * 0.64}H${150 + w + 6}" stroke="${rim}" stroke-width="3" opacity=".55"/>`;
    },
  },
  // A bucket hat
  {
    hat: true,
    shape: ({ cy, w, h }) =>
      `<path d="M${150 - w + 4} ${cy - h * 0.4}Q${150 - w + 8} ${cy - h * 1.2} 150 ${cy - h * 1.2}Q${150 + w - 8} ${cy - h * 1.2} ${150 + w - 4} ${cy - h * 0.4}Z"/>` +
      `<path d="M${150 - w - 30} ${cy - h * 0.12}Q150 ${cy - h * 0.66} ${150 + w + 30} ${cy - h * 0.12}Q150 ${cy - h * 0.36} ${150 - w - 30} ${cy - h * 0.12}Z"/>`,
    // Its band and the edge of its brim catching the light
    shine: ({ cy, w, h }, rim) =>
      `<path d="M${150 - w + 6} ${cy - h * 0.48}Q150 ${cy - h * 0.6} ${150 + w - 6} ${cy - h * 0.48}" fill="none" stroke="${rim}" stroke-width="6" opacity=".45"/>` +
      `<path d="M${150 - w - 30} ${cy - h * 0.12}Q150 ${cy - h * 0.36} ${150 + w + 30} ${cy - h * 0.12}" fill="none" stroke="${rim}" stroke-width="2.5" opacity=".55"/>`,
  },
  // A hood, in the colour of the jersey
  {
    plain: true,
    hat: true,
    ears: false,
    shape: () => '',
    // Down into the jersey, which is drawn over it, so that it comes out of the shoulders; seen from the side, round
    // behind the head and open in front of the face
    back: ({ cy, w, h, profile }) =>
      profile
        ? `<path d="M${150 + w * 0.75} ${cy - h * 1.05}C${150 + w * 0.2} ${cy - h * 1.5} ${150 - w - 30} ${cy - h * 1.35} ${150 - w - 34} ${cy - h * 0.1}C${150 - w - 36} ${cy + h} ${150 - w - 16} ${cy + h * 1.4} ${150 - w - 8} 330H${150 + w * 0.35}L${150 + w * 0.45} ${cy + h * 0.95}C${150 + w * 0.6} ${cy + h * 0.3} ${150 + w * 0.55} ${cy - h * 0.6} ${150 + w * 0.75} ${cy - h * 1.05}Z"/>`
        : `<path d="M${150 - w - 6} 330C${150 - w - 40} ${cy + h * 0.4} ${150 - w - 30} ${cy - h * 1.36} 150 ${cy - h * 1.36}C${150 + w + 30} ${cy - h * 1.36} ${150 + w + 40} ${cy + h * 0.4} ${150 + w + 6} 330Z"/>`,
  },
  // A cycling helmet
  {
    hat: true,
    shape: ({ cy, w, h, profile }) =>
      `<path d="M${150 - w - 8} ${cy - h * 0.25}Q${150 - w - 6} ${cy - h * 1.3} ${150 + (profile ? w * 0.3 : 0)} ${cy - h * 1.3}Q${150 + w + 10} ${cy - h * 1.25} ${150 + w + (profile ? 18 : 8)} ${cy - h * 0.25}Z"/>`,
    // Its vents, its edge and its strap catching the light, so that it is not taken for a bald head
    shine: ({ cy, w, h, profile }, rim) =>
      `<g fill="none" stroke="${rim}" stroke-linecap="round" opacity=".55">` +
      (profile
        ? `<path d="M${150 - w * 0.5} ${cy - h * 1.0}L${150 - w * 0.1} ${cy - h * 1.18}M${150 - w * 0.2} ${cy - h * 0.85}L${150 + w * 0.3} ${cy - h * 1.05}M${150 + w * 0.15} ${cy - h * 0.7}L${150 + w * 0.65} ${cy - h * 0.88}" stroke-width="5"/>` +
          `<path d="M${150 - w - 8} ${cy - h * 0.25}Q150 ${cy - h * 0.4} ${150 + w + 18} ${cy - h * 0.25}M${150 - w * 0.1} ${cy - h * 0.32}L${150 + w * 0.2} ${cy + h * 0.95}" stroke-width="2.5"/>`
        : `<path d="M${150 - w * 0.45} ${cy - h * 1.08}V${cy - h * 0.72}M150 ${cy - h * 1.2}V${cy - h * 0.78}M${150 + w * 0.45} ${cy - h * 1.08}V${cy - h * 0.72}" stroke-width="5"/>` +
          `<path d="M${150 - w - 8} ${cy - h * 0.25}Q150 ${cy - h * 0.5} ${150 + w + 8} ${cy - h * 0.25}M${150 - w + 2} ${cy - h * 0.2}L${150 - w * 0.3} ${cy + h * 0.95}M${150 + w - 2} ${cy - h * 0.2}L${150 + w * 0.3} ${cy + h * 0.95}" stroke-width="2.5"/>`) +
      `</g>`,
  },
  // A bandana knotted behind, its knot showing on one side, its edge and its pattern catching the light
  {
    hat: true,
    shape: ({ cy, w, h, profile }) =>
      `<ellipse cx="150" cy="${cy - h * 0.45}" rx="${w + 4}" ry="${h * 0.7}"/>` +
      (profile
        ? `<path d="M${150 - w + 4} ${cy - h * 0.5}L${150 - w - 30} ${cy - h * 0.1}L${150 - w - 16} ${cy + h * 0.05}L${150 - w + 6} ${cy - h * 0.3}Z"/>`
        : `<path d="M${150 + w - 4} ${cy - h * 0.5}L${150 + w + 28} ${cy - h * 0.3}L${150 + w + 20} ${cy - h * 0.1}L${150 + w} ${cy - h * 0.32}Z"/>` +
          `<path d="M${150 + w - 4} ${cy - h * 0.42}L${150 + w + 16} ${cy + h * 0.05}L${150 + w + 4} ${cy + h * 0.1}L${150 + w - 6} ${cy - h * 0.25}Z"/>`),
    shine: ({ cy, w, h, profile }, rim) =>
      `<path d="${
        profile ? `M${150 - w + 4} ${cy - h * 0.38}Q${150 + w * 0.3} ${cy - h * 0.62} ${150 + w * 0.95} ${cy - h * 0.55}` : `M${150 - w - 2} ${cy - h * 0.32}Q150 ${cy - h * 0.62} ${150 + w + 2} ${cy - h * 0.32}`
      }" fill="none" stroke="${rim}" stroke-width="3" opacity=".55"/>` +
      `<g fill="${rim}" opacity=".35"><circle cx="${150 - w * 0.4}" cy="${cy - h * 0.85}" r="3.5"/><circle cx="150" cy="${cy - h * 1.0}" r="3.5"/><circle cx="${150 + w * 0.4}" cy="${cy - h * 0.85}" r="3.5"/></g>`,
  },
  // Headphones: from the front, a band over the hair from one ear to the other; from the side, from the ear to the top
  {
    hat: true,
    ears: false,
    shape: (bust) =>
      `<ellipse cx="150" cy="${bust.cy - bust.h * 0.42}" rx="${bust.w + 4}" ry="${bust.h * 0.7}"/>` +
      `<path d="${headphonesBand(bust)}" fill="none" stroke-width="9"/>` +
      headphonesCups(bust, ''),
    // The band and the cups outlined in the light, so that they show on the shadow of the head
    shine: (bust, rim) =>
      `<path d="${headphonesBand(bust)}" fill="none" stroke="${rim}" stroke-width="2.5" opacity=".6"/>` +
      headphonesCups(bust, ` fill="none" stroke="${rim}" stroke-width="3" opacity=".8"`),
  },
];

// On the head: the part cut to its shape with the hair, and the part over it. Some need a bare head (bare), some ears that show (ears)
const cut = (svg: string): [string, string] => [svg, ''];
const over = (svg: string): [string, string] => ['', svg];
// Given the top of the hair, for what goes over it. Some come three times less often than the others (rare)
const SILHOUETTE_ACCENTS: {
  draw: (b: Bust, rim: string, colors: [string, string], top: number) => [string, string];
  bare?: true;
  ears?: true;
  rare?: true;
}[] = [
  // A headband
  {
    bare: true,
    draw: ({ cy, h }, rim) => cut(`<rect x="0" y="${cy - h * 0.72}" width="300" height="13" fill="${rim}" opacity=".85"/>`),
  },
  // Sunglasses catching the light
  {
    draw: ({ cy, w, profile }, rim) =>
      cut(
        profile
          ? `<path d="M${150 + w * 0.55} ${cy - 16}H${150 + w + 6}L${150 + w + 2} ${cy + 2}H${150 + w * 0.6}Z" fill="${rim}" opacity=".85"/><rect x="0" y="${cy - 14}" width="${150 + w * 0.6}" height="4" fill="${rim}" opacity=".6"/>`
          : `<g fill="${rim}" opacity=".85"><path d="M${150 - w + 6} ${cy - 16}H${144}L${140} ${cy + 2}H${150 - w + 12}Z"/><path d="M${150 + w - 6} ${cy - 16}H${156}L${160} ${cy + 2}H${150 + w - 12}Z"/><rect x="140" y="${cy - 14}" width="20" height="4"/></g>`,
      ),
  },
  // Goggles over the eyes
  {
    draw: ({ cy, h }, rim) =>
      cut(
        `<rect x="0" y="${cy - h * 0.5}" width="300" height="9" fill="${rim}" opacity=".5"/><rect x="0" y="${cy - h * 0.62}" width="300" height="26" rx="13" fill="${rim}" opacity=".35"/>`,
      ),
  },
  // Stripes painted on the cheeks, in the colours of the jersey
  {
    rare: true,
    draw: ({ cy, w, profile }, _rim, [color, second]) =>
      cut(
        (profile ? [150 + w * 0.45] : [150 - w * 0.5, 150 + w * 0.5])
          .map(
            (x) =>
              `<rect x="${x - 12}" y="${cy + 14}" width="24" height="6" rx="3" fill="${color}"/><rect x="${x - 12}" y="${cy + 24}" width="24" height="6" rx="3" fill="${second}"/>`,
          )
          .join(''),
      ),
  },
  // A plaster on a cheek
  {
    rare: true,
    draw: ({ cy, w, profile }) => {
      const [x, y] = [150 + w * (profile ? 0.5 : 0.42), cy + 20];
      return cut(
        `<g transform="rotate(-30 ${x} ${y})"><rect x="${x - 14}" y="${y - 5}" width="28" height="10" rx="4" fill="#fde68a" opacity=".85"/><rect x="${x - 4}" y="${y - 5}" width="8" height="10" fill="#fbbf24" opacity=".85"/></g>`,
      );
    },
  },
  // Earmuffs
  {
    bare: true,
    // The band follows the hair, from one ear over its top to the other (seen from the side, from the ear to the top)
    draw: ({ cy, w, profile }, rim, [, second], top) => {
      const middle = Math.min(cy - 10, top + 40);
      const band = profile
        ? `M${150 - w * 0.25} ${cy - 10}V${middle}Q${150 - w * 0.25} ${top - 4} 150 ${top - 4}`
        : `M${150 - w - 2} ${cy - 6}V${middle}A${w + 2} ${middle - top + 4} 0 0 1 ${150 + w + 2} ${middle}V${cy - 6}`;
      return over(
        `<path d="${band}" fill="none" stroke="${rim}" stroke-width="5"/>` +
          (profile
            ? `<circle cx="${150 - w * 0.25}" cy="${cy + 6}" r="16" fill="${second}" stroke="${rim}" stroke-width="3"/>`
            : `<circle cx="${150 - w - 2}" cy="${cy + 6}" r="17" fill="${second}" stroke="${rim}" stroke-width="3"/><circle cx="${150 + w + 2}" cy="${cy + 6}" r="17" fill="${second}" stroke="${rim}" stroke-width="3"/>`),
      );
    },
  },
  // Earbuds, their light on
  {
    ears: true,
    draw: ({ cy, w, profile }, rim) =>
      over(
        (profile ? [150 - w * 0.08] : [150 - w - 1, 150 + w + 1])
          .map((x) => `<circle cx="${x}" cy="${cy + 12}" r="10" fill="${rim}" opacity=".3"/><circle cx="${x}" cy="${cy + 12}" r="4.5" fill="${rim}"/>`)
          .join(''),
      ),
  },
];

// Around the neck: under the head (under) or over the jersey
type Neckwear = {
  under?: true;
  draw: (neck: number, shoulders: number, rim: string, second: string, chin: number) => string;
};
const NECKWEAR: Neckwear[] = [
  // A scarf in the second colour of the jersey
  {
    draw: (neck, _shoulders, _rim, second) =>
      `<g fill="${second}"><path d="M${150 - neck - 16} 284Q150 304 ${150 + neck + 16} 284L${150 + neck + 18} 300Q150 322 ${150 - neck - 18} 300Z"/>` +
      `<path d="M${150 + neck - 4} 302L${150 + neck + 16} 300L${150 + neck + 22} 334L${150 + neck + 4} 336Z"/></g>`,
  },
  // A medal on its ribbon
  {
    draw: (neck, _shoulders, _rim, second) =>
      `<path d="M${150 - neck - 10} 288L144 326M${150 + neck + 10} 288L156 326" stroke="${second}" stroke-width="8"/>` +
      `<circle cx="150" cy="326" r="11" fill="#facc15" stroke="#a16207" stroke-width="3"/>`,
  },
  // A whistle on its cord
  {
    draw: (neck, _shoulders, rim) =>
      `<path d="M${150 - neck - 6} 290Q${150 - 8} 330 ${150 + 14} 326Q${150 + neck + 4} 316 ${150 + neck + 6} 290" fill="none" stroke="${rim}" stroke-width="2.5"/>` +
      `<rect x="${150 + 10}" y="322" width="18" height="10" rx="4" fill="#e5e7eb"/>`,
  },
  // A towel over a shoulder
  {
    draw: (neck, shoulders) =>
      `<path d="M${150 - shoulders + 8} 344Q${150 - shoulders + 22} 296 ${150 - neck - 8} 288L${150 - neck + 6} 302Q${150 - shoulders + 44} 312 ${150 - shoulders + 32} 350Z" fill="#e5e7eb"/>` +
      `<path d="M${150 - shoulders + 14} 334Q${150 - shoulders + 30} 302 ${150 - neck - 4} 294" fill="none" stroke="#94a3b8" stroke-width="3"/>`,
  },
  // A flag worn as a cape, knotted under the chin
  {
    draw: (neck, shoulders, _rim, second) =>
      [-1, 1]
        .map(
          (side) =>
            `<path d="M${150 + side * (neck + 8)} 288Q${150 + side * (shoulders - 10)} 298 ${150 + side * (shoulders - 2)} 372L${150 + side * (shoulders - 22)} 380Q${150 + side * (shoulders - 30)} 320 ${150 + side * (neck - 2)} 302Z" fill="${second}"/>`,
        )
        .join('') +
      `<path d="M150 300L138 326L148 324ZM150 300L162 326L152 324Z" fill="${mix(second, '#000000', 0.2)}"/><circle cx="150" cy="300" r="8" fill="${mix(second, '#000000', 0.2)}"/>`,
  },
  // The straps of a backpack
  {
    draw: (neck, shoulders, rim) =>
      [-1, 1]
        .map((side) => {
          const d = `M${150 + side * (neck + 22)} 290C${150 + side * (neck + 30)} 320 ${150 + side * (shoulders - 34)} 350 ${150 + side * (shoulders - 30)} 400`;
          return `<path d="${d}" fill="none" stroke="#334155" stroke-width="15"/><path d="${d}" fill="none" stroke="${rim}" stroke-width="2" opacity=".6"/>`;
        })
        .join(''),
  },
  // A neck gaiter pulled up to the chin
  {
    under: true,
    draw: (neck, _shoulders, rim, second, chin) =>
      `<rect x="${150 - neck - 10}" y="${chin - 14}" width="${2 * neck + 20}" height="${300 - chin + 14}" rx="10" fill="${mix(second, '#000000', 0.35)}"/>` +
      `<path d="M${150 - neck - 10} ${chin + 8}H${150 + neck + 10}" stroke="${rim}" stroke-width="2" opacity=".5"/>`,
  },
];

/** A beam of light from a point, towards an angle (in degrees, 90 straight down), as wide at its source and spreading. */
function beam(x: number, y: number, angle: number, spread: number, width: number): string {
  const point = (degrees: number, length: number) => {
    const radians = (degrees * Math.PI) / 180;
    return `${Math.round(x + Math.cos(radians) * length)} ${Math.round(y + Math.sin(radians) * length)}`;
  };
  return `<path d="M${point(angle - 90, width / 2)}L${point(angle - spread / 2, 700)}L${point(angle + spread / 2, 700)}L${point(angle + 90, width / 2)}Z"/>`;
}

/** The beams of the floodlights: crossed from the corners, one from above, a fan from one point or parallel shafts. */
function floodlights(pick: Pick, rim: string): string {
  const spread = () => 6 + pick(14);
  let beams = '';
  switch (pick(5)) {
    case 0: {
      const y = -20 + pick(80);
      beams = beam(-10, y, 30 + pick(25), spread(), 30) + beam(310, y, 150 - pick(25), spread(), 30);
      break;
    }
    case 1:
      beams = beam(60 + pick(180), -10, 80 + pick(20), 14 + pick(16), 40);
      break;
    case 2: {
      const x = choose(pick, [-10, 150, 310]);
      const start = x < 0 ? 20 : x > 300 ? 110 : 55;
      const count = 3 + pick(3);
      for (let index = 0; index < count; index++) beams += beam(x, -10, start + index * (50 / (count - 1)) + pick(6), 4 + pick(6), 8);
      break;
    }
    case 3: {
      const angle = choose(pick, [55, 70, 110, 125]);
      for (let index = 0; index < 2 + pick(3); index++)
        beams += beam(-40 + index * (70 + pick(30)) + (angle > 90 ? 120 : 0), -10, angle, 2 + pick(3), 16 + pick(26));
      break;
    }
    default:
      // Two banks of lights high in the corners, each throwing a few beams
      for (const [x, angles] of [
        [20, [40, 60, 75]],
        [280, [140, 120, 105]],
      ] as const)
        for (const angle of angles) if (pick(4) > 0) beams += beam(x, 10 + pick(20), angle + pick(8) - 4, 3 + pick(5), 6);
  }
  const tinted = pick(3) === 0;
  return `<g fill="${tinted ? rim : '#fff'}" opacity="${(tinted ? 0.1 : 0.06) + pick(4) * 0.015}">${beams}</g>`;
}

// Behind the bust, in a lighter shade of the night
const SCENES: ((pick: Pick, rim: string, sky: string) => string)[] = [
  // Nothing but the night
  () => '',
  // A city at night, in two rows, its windows lit
  (pick, rim) => {
    const row = (top: number, height: number, opacity: number, lit: boolean) => {
      let towers = '';
      let windows = '';
      for (let x = -pick(20); x < 300;) {
        const width = 18 + pick(30);
        const y = top + pick(height);
        towers += `<rect x="${x}" y="${y}" width="${width - 3}" height="${400 - y}"/>`;
        // Its roof: flat, a mast, a point or steps
        const middle = x + (width - 3) / 2;
        towers += [
          '',
          `<rect x="${middle - 1.5}" y="${y - 22}" width="3" height="22"/>`,
          `<path d="M${x} ${y}L${middle} ${y - 18}L${x + width - 3} ${y}Z"/>`,
          `<rect x="${x + 5}" y="${y - 8}" width="${width - 13}" height="8"/>`,
        ][pick(4)];
        if (lit)
          for (let wy = y + 8; wy < 330; wy += 14)
            for (let wx = x + 4; wx < x + width - 8; wx += 9) if (pick(3) === 0) windows += `<rect x="${wx}" y="${wy}" width="4" height="6"/>`;
        x += width;
      }
      return `<g fill="#fff" opacity="${opacity}">${towers}</g>${windows && `<g fill="${rim}" opacity=".45">${windows}</g>`}`;
    };
    return (pick(2) === 0 ? row(150, 80, 0.05, false) : '') + row(210, 90, 0.1, true);
  },
  // The stars and the moon, full or a crescent
  (pick, rim, sky) => {
    let stars = '';
    for (let index = 0; index < 40; index++) stars += `<circle cx="${pick(300)}" cy="${pick(260)}" r="${1 + pick(3) * 0.5}"/>`;
    const [mx, my] = choose(pick, [
      [56, 64],
      [244, 60],
      [230, 110],
      [70, 110],
    ]);
    const crescent = pick(2) === 0 ? `<circle cx="${mx + 12}" cy="${my - 8}" r="24" fill="${sky}"/>` : '';
    return `<g fill="#fff" opacity=".6">${stars}</g><circle cx="${mx}" cy="${my}" r="26" fill="${mix(rim, '#ffffff', 0.6)}" opacity=".7"/>${crescent}`;
  },
  // The crowd in the stands, some arms in the air, some flags waving
  (pick, rim) => {
    let crowd = '';
    let flags = '';
    const rows = 2 + pick(3);
    for (let row = 0; row < rows; row++)
      for (let x = -10 + row * 9; x < 310; x += 16 + pick(8)) {
        const y = 330 - (rows - row) * 24 - pick(6);
        crowd += `<circle cx="${x}" cy="${y}" r="${8 + pick(3)}"/><rect x="${x - 11}" y="${y + 4}" width="22" height="30" rx="8"/>`;
        const raise = pick(7);
        if (raise === 0)
          crowd += `<path d="M${x - 9} ${y + 8}L${x - 16} ${y - 22}M${x + 9} ${y + 8}L${x + 16} ${y - 22}" stroke="#fff" stroke-width="6" stroke-linecap="round"/>`;
        else if (raise === 1)
          flags += `<path d="M${x + 8} ${y + 6}V${y - 40}"/><path d="M${x + 8} ${y - 40}Q${x + 22} ${y - 46} ${x + 36} ${y - 38}V${y - 22}Q${x + 22} ${y - 30} ${x + 8} ${y - 24}Z" fill="${rim}" stroke="none" opacity=".5"/>`;
      }
    return `<g fill="#fff" opacity=".08">${crowd}</g><g stroke="#fff" stroke-opacity=".2" stroke-width="2">${flags}</g>`;
  },
  // Lights out of focus
  (pick, rim) => {
    let bokeh = '';
    for (let index = 0; index < 9 + pick(8); index++) bokeh += `<circle cx="${pick(300)}" cy="${pick(260)}" r="${6 + pick(22)}"/>`;
    return `<g fill="${rim}" opacity=".16">${bokeh}</g>`;
  },
  // Mountains, a far ridge and a near one, maybe snow on the far peaks
  (pick) => {
    const ridge = (base: number, height: number, peaks: number) => {
      let d = `M0 400L0 ${base}`;
      for (let index = 0; index < peaks; index++)
        d += `L${((index + 0.5) * 300) / peaks + pick(20) - 10} ${base - height * (0.5 + pick(6) / 10)}L${((index + 1) * 300) / peaks} ${base - pick(20)}`;
      return `${d}L300 400Z`;
    };
    return `<path d="${ridge(250, 110, 2 + pick(2))}" fill="#fff" opacity=".06"/><path d="${ridge(300, 70, 3 + pick(3))}" fill="#fff" opacity=".09"/>`;
  },
  // A forest of pines
  (pick) => {
    let trees = '';
    for (let x = -10; x < 310; x += 18 + pick(18)) {
      const height = 60 + pick(70);
      const base = 320 + pick(20);
      trees += `<path d="M${x} ${base - height}L${x + 18} ${base - height * 0.55}L${x + 9} ${base - height * 0.55}L${x + 24} ${base}H${x - 24}L${x - 9} ${base - height * 0.55}H${x - 18}Z"/>`;
    }
    return `<g fill="#fff" opacity=".08">${trees}</g>`;
  },
  // A stadium: its stands, its roof and the towers of its floodlights
  (pick, rim) => {
    const towers = [30 + pick(30), 240 + pick(30)]
      .map(
        (x) =>
          `<rect x="${x - 2}" y="80" width="4" height="200" fill="#fff" opacity=".1"/><g fill="${rim}" opacity=".7">${[0, 1, 2].map((r) => [0, 1, 2, 3].map((c) => `<circle cx="${x - 12 + c * 8}" cy="${70 + r * 8}" r="3"/>`).join('')).join('')}</g>`,
      )
      .join('');
    let seats = '';
    for (let y = 250; y < 330; y += 10) seats += `<path d="M0 ${y}Q150 ${y - 30} 300 ${y}" fill="none" stroke="#fff" stroke-width="2"/>`;
    return `${towers}<path d="M0 230Q150 196 300 230V400H0Z" fill="#fff" opacity=".06"/><g opacity=".08">${seats}</g><path d="M-10 222Q150 186 310 222" fill="none" stroke="#fff" stroke-width="6" opacity=".14"/>`;
  },
  // A big wheel at a fair, its lights on
  (pick, rim) => {
    const [x, y, r] = [choose(pick, [60, 240]), 150 + pick(40), 70 + pick(30)];
    let wheel = `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="#fff" stroke-width="3"/><path d="M${x} ${y}L${x - r * 0.6} 400M${x} ${y}L${x + r * 0.6} 400" stroke="#fff" stroke-width="5"/>`;
    let lights = '';
    for (let index = 0; index < 12; index++) {
      const angle = (index * Math.PI) / 6;
      const [cx, cy] = [x + Math.cos(angle) * r, y + Math.sin(angle) * r];
      wheel += `<path d="M${x} ${y}L${cx.toFixed(1)} ${cy.toFixed(1)}" stroke="#fff" stroke-width="1.5"/>`;
      lights += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4"/>`;
    }
    return `<g opacity=".12">${wheel}</g><g fill="${rim}" opacity=".6">${lights}</g>`;
  },
  // Northern lights
  (pick, rim) => {
    const other = choose(
      pick,
      RIMS.filter((color) => color !== rim),
    );
    const band = (y: number, color: string) =>
      `<path d="M-20 ${y}C60 ${y - 40 - pick(30)} 140 ${y + 30} 200 ${y - 20 - pick(30)}S280 ${y - 50} 320 ${y - 30}V${y + 50}C260 ${y + 20} 200 ${y + 60} 120 ${y + 40}S20 ${y + 60} -20 ${y + 50}Z" fill="${color}"/>`;
    return `<g opacity=".16">${band(80 + pick(40), rim)}${band(150 + pick(40), other)}</g>`;
  },
  // Clouds lit by the moon
  (pick) => {
    let clouds = '';
    for (let index = 0; index < 3 + pick(3); index++) {
      const [x, y, size] = [pick(300), 30 + pick(200), 18 + pick(16)];
      clouds += `<ellipse cx="${x}" cy="${y}" rx="${size * 2.4}" ry="${size * 0.7}"/><circle cx="${x - size * 0.6}" cy="${y - size * 0.4}" r="${size * 0.8}"/><circle cx="${x + size * 0.5}" cy="${y - size * 0.6}" r="${size}"/>`;
    }
    return `<g fill="#fff" opacity=".07">${clouds}</g>`;
  },
];

/** Confetti falling, in the colours of the jerseys. */
function confetti(pick: Pick): string {
  let pieces = '';
  for (let index = 0; index < 30; index++) {
    const [x, y] = [pick(300), pick(270)];
    pieces += `<rect x="${x}" y="${y}" width="${4 + pick(4)}" height="${7 + pick(5)}" fill="${choose(pick, [...JERSEYS, '#facc15', '#f8fafc', '#f472b6', '#22d3ee'])}" transform="rotate(${pick(180)} ${x} ${y})"/>`;
  }
  return `<g opacity=".75">${pieces}</g>`;
}

// On the jersey, in its second colour, cut to the jersey
const JERSEY_PATTERNS: ((color: string) => string)[] = [
  () => '',
  (color) => `<rect x="0" y="340" width="300" height="22" fill="${color}"/>`,
  (color) => `<path d="M40 290L110 290L300 400L230 400Z" fill="${color}"/>`,
  (color) => `<path d="M0 280H300V318Q150 300 0 318Z" fill="${color}"/>`,
  (color) => `<g fill="${color}">${[30, 78, 202, 250].map((x) => `<rect x="${x}" y="280" width="18" height="120"/>`).join('')}</g>`,
  (color) => `<path d="M0 300L150 360L300 300V330L150 390L0 330Z" fill="${color}"/>`,
];

function silhouette(pick: Pick, bib: string): string {
  const [sky, ground] = choose(pick, NIGHTS);
  const rim = choose(pick, RIMS);
  const color = choose(pick, JERSEYS);
  const second = choose(pick, [...JERSEYS.filter((other) => other !== color), '#f8fafc', '#facc15']);
  const profile = pick(3) === 0;
  const facing = pick(2) === 0 ? -1 : 1;
  const bust: Bust = {
    cy: 162 + pick(14),
    w: 50 + pick(14),
    h: 64 + pick(14),
    jaw: 18 + pick(12),
    profile,
  };
  // Hair three times as often as each thing on the head
  const hair = choose(
    pick,
    SILHOUETTE_HAIRS.flatMap((item) => (item.hat ? [item] : [item, item, item])),
  );
  const accents = SILHOUETTE_ACCENTS.filter((item) => !(item.bare && hair.hat) && !(item.ears && hair.ears === false)).flatMap((item) =>
    item.rare ? [item] : [item, item, item],
  );
  const [accentCut, accentOver] =
    pick(3) > 0 || hair.plain ? choose(pick, accents).draw(bust, rim, [color, second], hair.top?.(bust) ?? bust.cy - bust.h * 1.14) : ['', ''];
  // A small stud in an ear that shows
  const earring = !profile && hair.ears !== false && pick(6) === 0 ? pick(2) : -1;
  const neckwear = pick(3) > 0 ? choose(pick, NECKWEAR) : undefined;
  // From the left (-1), the right (1) or behind (0)
  const light = pick(3) - 1;
  const scene = choose(pick, SCENES)(pick, rim, sky) + (pick(5) > 0 ? floodlights(pick, rim) : '') + (pick(6) === 0 ? confetti(pick) : '');
  const neck = 14 + pick(6);
  const shoulders = 110 + pick(14);
  const collar = pick(3);
  const tilt = pick(5) * 3 - 6;

  const headShape = profile ? profileHead(bust, pick(3) / 2) : frontHead(bust);
  const head = headShape + hair.shape(bust);
  // Seen from the side, the head looks one way or the other
  const turned = (inner: string) => (profile && facing < 0 ? `<g transform="matrix(-1 0 0 1 300 0)">${inner}</g>` : inner);
  const neckShape = `<path d="M${150 - neck} ${bust.cy + bust.h * 0.5}L${150 - neck - 4} 300H${150 + neck + 4}L${150 + neck} ${bust.cy + bust.h * 0.5}Z"/>`;
  const shirtShape = `<path d="M${150 - shoulders} 400C${150 - shoulders} 330 ${150 - shoulders + 36} 298 ${150 - neck - 12} 290Q150 ${300 + collar * 12} ${150 + neck + 12} 290C${150 + shoulders - 36} 298 ${150 + shoulders} 330 ${150 + shoulders} 400Z"/>`;

  // The rim of light: the shapes in the colour of the light, then in shadow shifted away from the light
  const offsets =
    light === 0
      ? [
          [-4, 0],
          [4, 0],
          [0, -4],
        ]
      : [[light * 5, -1]];
  const rimmed = (shape: string, fill: string, under = '') =>
    offsets.map(([dx, dy]) => `<g transform="translate(${dx} ${dy})" fill="${rim}" stroke="${rim}">${shape}</g>`).join('') +
    `<g fill="${fill}" stroke="${fill}">${shape}</g>${under}`;

  const shirt = mix(color, '#000000', 0.4);
  const pattern = mix(second, '#000000', 0.4);
  const glowX = light === 0 ? 0.5 : light < 0 ? 0.2 : 0.8;
  const collarLine = [
    `<path d="M${150 - neck - 12} 290L150 ${320}L${150 + neck + 12} 290" fill="none" stroke="${second === '#f8fafc' ? '#f8fafc' : mix(second, '#ffffff', 0.2)}" stroke-width="6"/>`,
    `<path d="M${150 - neck - 12} 290Q150 ${312} ${150 + neck + 12} 290" fill="none" stroke="${mix(second, '#ffffff', 0.2)}" stroke-width="7"/>`,
    `<path d="M${150 - neck - 14} 288L${150 - 4} 322L${150 - 22} 324ZM${150 + neck + 14} 288L${150 + 4} 322L${150 + 22} 324Z" fill="${mix(second, '#ffffff', 0.2)}"/>`,
  ][collar];
  return (
    `<defs><linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${sky}"/><stop offset="1" stop-color="${ground}"/></linearGradient>` +
    `<radialGradient id="g" cx="${glowX}" cy=".4" r=".55"><stop offset="0" stop-color="${rim}" stop-opacity=".5"/><stop offset="1" stop-color="${rim}" stop-opacity="0"/></radialGradient>` +
    `<clipPath id="s">${shirtShape}</clipPath><clipPath id="h">${head}</clipPath></defs>` +
    `<rect width="300" height="400" fill="url(#b)"/>` +
    scene +
    `<rect width="300" height="400" fill="url(#g)"/>` +
    rimmed(neckShape, SHADOW) +
    (neckwear?.under ? neckwear.draw(neck, shoulders, rim, second, bust.cy + bust.h) : '') +
    (hair.back ? `<g transform="rotate(${tilt} 150 ${bust.cy + bust.h})">${turned(rimmed(hair.back(bust), mix(color, '#000000', 0.62)))}</g>` : '') +
    // The head, tilted, and what catches the light on it cut to its shape with the hair (the clip is in the same tilted space)
    `<g transform="rotate(${tilt} 150 ${bust.cy + bust.h})">${turned(
      rimmed(head, SHADOW) +
        (hair.shine?.(bust, rim) ?? '') +
        (accentCut && `<g clip-path="url(#h)">${accentCut}</g>`) +
        accentOver +
        // A stud or a small hoop in each ear
        [-1, 1]
          .map((side) =>
            earring === 0
              ? `<circle cx="${150 + side * (bust.w + 1)}" cy="${bust.cy + 22}" r="3.5" fill="${rim}"/>`
              : earring === 1
                ? `<circle cx="${150 + side * (bust.w + 1)}" cy="${bust.cy + 28}" r="6" fill="none" stroke="${rim}" stroke-width="2.5"/>`
                : '',
          )
          .join(''),
    )}</g>` +
    rimmed(shirtShape, shirt, `<g clip-path="url(#s)">${choose(pick, JERSEY_PATTERNS)(pattern)}</g>`) +
    collarLine +
    `<rect x="108" y="336" width="84" height="50" rx="4" fill="#f8fafc"/>` +
    bibText(bib, 372) +
    (neckwear && !neckwear.under ? neckwear.draw(neck, shoulders, rim, second, bust.cy + bust.h) : '')
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Helmet: a full face racing helmet, its visor a mirror, its livery in the colour of the jersey

const SHELLS = ['#f8fafc', '#111827', '#9ca3af', '#e5e7eb', '#1f2937', '#fde047'];
// The visor, from its top to its bottom
const VISORS: [string, string, string][] = [
  ['#1e3a8a', '#7c3aed', '#f97316'],
  ['#0f172a', '#334155', '#94a3b8'],
  ['#78350f', '#f59e0b', '#fde68a'],
  ['#064e3b', '#10b981', '#a7f3d0'],
  ['#4c1d95', '#db2777', '#fbcfe8'],
];
const SHELL = '<path d="M62 232Q54 98 150 90Q246 98 238 232Q236 282 198 292H102Q64 282 62 232Z"/>';

// The livery, cut to the shell
const LIVERIES: ((color: string, shell: string) => string)[] = [
  // Two stripes from the front to the back
  (color) => `<path d="M128 80V300M172 80V300" stroke="${color}" stroke-width="14"/>`,
  // The top in the colour, cut by a curve
  (color) => `<path d="M0 0H300V130Q150 90 0 150Z" fill="${color}"/>`,
  // A chevron
  (color, shell) => `<path d="M40 140L150 220L260 140" fill="none" stroke="${color}" stroke-width="26"/><path d="M40 176L150 256L260 176" fill="none" stroke="${mix(shell, color, 0.5)}" stroke-width="8"/>`,
  // Half and half, on a slant
  (color) => `<path d="M0 0H190L110 400H0Z" fill="${color}"/>`,
  // Thin lines along the sides
  (color) => `<path d="M80 270Q70 150 150 108Q230 150 220 270" fill="none" stroke="${color}" stroke-width="8"/><path d="M96 270Q88 170 150 128Q212 170 204 270" fill="none" stroke="${color}" stroke-width="4"/>`,
];

function helmet(pick: Pick, bib: string): string {
  const shell = choose(pick, SHELLS);
  const color = choose(pick, JERSEYS.filter((other) => other !== shell));
  const [top, middle, bottom] = choose(pick, VISORS);
  const livery = choose(pick, LIVERIES);
  const [light, dark] = choose(pick, [['#e2e8f0', '#64748b'], ['#cbd5e1', '#1e293b'], ['#fecaca', '#7f1d1d'], ['#bfdbfe', '#1e3a8a'], ['#d9f99d', '#365314']] as [string, string][]);
  const vents = pick(2) === 1;
  const line = shell === '#111827' || shell === '#1f2937' ? '#475569' : INK;
  return (
    `<defs><linearGradient id="b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${light}"/><stop offset="1" stop-color="${dark}"/></linearGradient>` +
    `<linearGradient id="v" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset=".55" stop-color="${middle}"/><stop offset="1" stop-color="${bottom}"/></linearGradient></defs>` +
    `<rect width="300" height="400" fill="url(#b)"/>` +
    // Speed lines
    `<g stroke="#fff" stroke-width="3" opacity=".25" stroke-linecap="round"><path d="M0 70L70 40M0 110L110 64M190 30L300 -10M230 60L300 34"/></g>` +
    jersey(color, bib) +
    `<path d="M104 280H196L190 300H110Z" fill="${SHADOW}"/>` +
    `<clipPath id="h">${SHELL}</clipPath>` +
    `<g fill="${shell}">${SHELL}</g>` +
    `<g clip-path="url(#h)">${livery(color, shell)}<path d="M0 0H140L40 400H0Z" fill="#fff" opacity=".14"/></g>` +
    `<g fill="none" stroke="${line}" stroke-width="5">${SHELL}</g>` +
    (vents ? `<g fill="${SHADOW}" opacity=".75"><rect x="120" y="104" width="12" height="26" rx="6"/><rect x="144" y="100" width="12" height="28" rx="6"/><rect x="168" y="104" width="12" height="26" rx="6"/></g>` : '') +
    // The visor, with a reflection
    `<path d="M76 166Q150 136 224 166L216 222Q150 240 84 222Z" fill="url(#v)" stroke="${line}" stroke-width="5" stroke-linejoin="round"/>` +
    `<path d="M96 168Q150 150 204 168L200 180Q150 164 100 180Z" fill="#fff" opacity=".35"/>` +
    `<circle cx="72" cy="196" r="9" fill="${shell}" stroke="${line}" stroke-width="4"/><circle cx="228" cy="196" r="9" fill="${shell}" stroke="${line}" stroke-width="4"/>` +
    // The chin guard, with its vents
    `<path d="M126 250H174M130 262H170" stroke="${SHADOW}" stroke-width="5" stroke-linecap="round" opacity=".7"/>`
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Crest: the badge of a club, the bib on a ribbon under it

const TINCTURES: [string, string][] = [
  ['#1e3a8a', '#f8fafc'],
  ['#7f1d1d', '#fbbf24'],
  ['#14532d', '#f8fafc'],
  ['#111827', '#d4af37'],
  ['#581c87', '#f8fafc'],
  ['#0c4a6e', '#fbbf24'],
  ['#9a3412', '#111827'],
];
const SHIELDS = [
  // A heater shield
  '<path d="M66 70H234V176Q234 262 150 304Q66 262 66 176Z"/>',
  // A shield with a pointed top
  '<path d="M66 82L150 56L234 82V184Q234 260 150 304Q66 260 66 184Z"/>',
  // A roundel
  '<circle cx="150" cy="180" r="100"/>',
  // A rounded square
  '<rect x="60" y="80" width="180" height="200" rx="40"/>',
];
// How the shield is divided between the two colours, in the second one
const DIVISIONS: ((second: string) => string)[] = [
  () => '',
  (second) => `<rect x="150" y="0" width="150" height="400" fill="${second}"/>`,
  (second) => `<path d="M0 60L300 300V400H0Z" fill="${second}"/>`,
  (second) => `<path d="M0 260L150 150L300 260V400H0Z" fill="${second}"/>`,
  (second) => `<g fill="${second}"><rect x="84" y="0" width="22" height="400"/><rect x="128" y="0" width="22" height="400"/><rect x="172" y="0" width="22" height="400"/><rect x="216" y="0" width="22" height="400"/></g>`,
  (second) => `<rect x="150" y="0" width="150" height="180" fill="${second}"/><rect x="0" y="180" width="150" height="220" fill="${second}"/>`,
];
// In the middle of the shield, on a disc
const CHARGES = [
  // A star
  'M150 138L161 170H195L168 190L178 222L150 202L122 222L132 190L105 170H139Z',
  // A lightning
  'M162 132L120 190H148L136 232L182 168H154Z',
  // Mountains
  'M104 220L136 160L152 186L166 166L198 220Z',
  // A laurel leaf and a stem, both sides
  'M150 226V146M150 170Q128 160 122 140Q144 146 150 170ZM150 170Q172 160 178 140Q156 146 150 170ZM150 196Q126 188 118 166Q142 172 150 196ZM150 196Q174 188 182 166Q158 172 150 196Z',
  // A chevron pointing up, like a summit
  'M110 212L150 156L190 212H170L150 184L130 212Z',
];

const star = (x: number, y: number, r: number) => {
  const points = Array.from({ length: 10 }, (_, index) => {
    const angle = -Math.PI / 2 + (index * Math.PI) / 5;
    const radius = index % 2 === 0 ? r : r * 0.42;
    return `${(x + radius * Math.cos(angle)).toFixed(1)} ${(y + radius * Math.sin(angle)).toFixed(1)}`;
  });
  return `M${points.join('L')}Z`;
};

function crest(pick: Pick, bib: string): string {
  const [first, second] = choose(pick, TINCTURES);
  const shield = choose(pick, SHIELDS);
  const division = choose(pick, DIVISIONS);
  const charge = choose(pick, CHARGES);
  const stars = pick(4);
  const paper = choose(pick, ['#f5f0e6', '#e7e5e4', '#1f2937', '#0f172a']);
  const dark = paper === '#1f2937' || paper === '#0f172a';
  const gold = '#d4af37';
  return (
    `<rect width="300" height="400" fill="${paper}"/>` +
    `<g stroke="${dark ? '#fff' : INK}" stroke-width="1" opacity=".06">${Array.from({ length: 24 }, (_, index) => `<path d="M${index * 26 - 200} 0L${index * 26 + 200} 400"/>`).join('')}</g>` +
    // The stars above the shield
    [[], [150], [124, 176], [110, 150, 190]][stars].map((x) => `<path d="${star(x, 34, 11)}" fill="${gold}"/>`).join('') +
    `<clipPath id="h">${shield}</clipPath>` +
    `<g fill="${first}">${shield}</g>` +
    `<g clip-path="url(#h)">${division(second)}</g>` +
    `<g fill="none" stroke="${gold}" stroke-width="8">${shield}</g>` +
    `<g fill="none" stroke="${dark ? '#000' : INK}" stroke-width="2" opacity=".5">${shield}</g>` +
    `<circle cx="150" cy="186" r="52" fill="${first}" stroke="${gold}" stroke-width="5"/>` +
    `<path d="${charge}" fill="${gold}" stroke="${gold}" stroke-width="3" stroke-linejoin="round"/>` +
    // The ribbon, with the bib
    `<path d="M70 328L46 342L70 356L60 372H96V336ZM230 328L254 342L230 356L240 372H204V336Z" fill="${mix(first, '#000000', 0.35)}"/>` +
    `<path d="M74 318Q150 300 226 318V376Q150 358 74 376Z" fill="${first}" stroke="${gold}" stroke-width="4"/>` +
    `<rect x="108" y="322" width="84" height="44" rx="4" fill="#fff"/>` +
    bibText(bib, 355)
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Poster: a graphic poster, the bib in big, a halftone, and a bold motif (rings, arrows, a starburst…)

const POSTER_COLORS: [string, string, string][] = [
  ['#0f172a', '#f97316', '#f8fafc'],
  ['#f5f0e6', '#dc2626', '#111827'],
  ['#1e3a8a', '#facc15', '#f8fafc'],
  ['#052e16', '#4ade80', '#f8fafc'],
  ['#f8fafc', '#2563eb', '#0f172a'],
  ['#3b0764', '#f472b6', '#f8fafc'],
];

// The motifs, as a Swiss poster, in the ink (a number from the seed varies them)
const MOTIFS: ((ink: string, accent: string, value: number) => string)[] = [
  // Concentric rings, one of them in the accent
  (ink, accent, value) =>
    [36, 64, 92].map((r, index) => `<circle cx="150" cy="166" r="${r}" fill="none" stroke="${index === value % 3 ? accent : ink}" stroke-width="16"/>`).join('') +
    `<circle cx="150" cy="166" r="12" fill="${ink}"/>`,
  // Arrows, one after the other
  (ink, _accent, value) =>
    Array.from({ length: 2 + (value % 2) }, (_, index) => `<path d="M${70 + index * 56} 96L${130 + index * 56} 166L${70 + index * 56} 236" fill="none" stroke="${ink}" stroke-width="26" stroke-linejoin="miter"/>`).join(''),
  // A starburst
  (ink, _accent, value) => {
    const spikes = 10 + (value % 3) * 2;
    const points = Array.from({ length: spikes * 2 }, (_, index) => {
      const angle = (index * Math.PI) / spikes;
      const radius = index % 2 === 0 ? 108 : 70;
      return `${(150 + radius * Math.cos(angle)).toFixed(1)},${(166 + radius * Math.sin(angle)).toFixed(1)}`;
    });
    return `<polygon points="${points.join(' ')}" fill="${ink}"/>`;
  },
  // Bars of different lengths
  (ink, accent, value) =>
    Array.from({ length: 6 }, (_, index) => {
      const width = 70 + ((value * (index + 3) * 37) % 150);
      return `<rect x="${index % 2 === 0 ? 40 : 260 - width}" y="${70 + index * 34}" width="${width}" height="20" fill="${index === value % 6 ? accent : ink}"/>`;
    }).join(''),
  // A grid of dots, some of them big
  (ink, _accent, value) =>
    Array.from({ length: 16 }, (_, index) => {
      const [x, y] = [72 + (index % 4) * 52, 88 + Math.floor(index / 4) * 52];
      return `<circle cx="${x}" cy="${y}" r="${(value >> index) & 1 ? 22 : 9}" fill="${ink}"/>`;
    }).join(''),
  // Half circles, as a rainbow
  (ink, accent) =>
    [100, 74, 48].map((r, index) => `<path d="M${150 - r} 236A${r} ${r} 0 0 1 ${150 + r} 236" fill="none" stroke="${index === 1 ? accent : ink}" stroke-width="22"/>`).join('') +
    `<rect x="30" y="250" width="240" height="14" fill="${ink}"/>`,
  // A lightning
  (ink) => `<path d="M176 56L94 184H144L118 280L210 140H160Z" fill="${ink}"/>`,
  // Squares turned around a centre
  (ink, accent, value) =>
    [0, 15, 30, 45]
      .map((angle, index) => `<rect x="${150 - 80 + index * 14}" y="${166 - 80 + index * 14}" width="${160 - index * 28}" height="${160 - index * 28}" fill="none" stroke="${index === value % 4 ? accent : ink}" stroke-width="8" transform="rotate(${angle} 150 166)"/>`)
      .join(''),
];

function poster(pick: Pick, bib: string): string {
  const [paper, accent, ink] = choose(pick, POSTER_COLORS);
  const motif = choose(pick, MOTIFS);
  // A third colour for a part of the motif, other than the accent of the background
  const highlight = choose(pick, ['#facc15', '#22d3ee', '#f43f5e', '#a3e635', '#f97316'].filter((other) => other !== accent));
  const variant = pick(1 << 16);
  const mirrored = pick(2) === 1;
  const slant = choose(pick, [-12, -6, 6, 12]);
  const band = pick(3);
  const big = bib.length > 4 ? `${bib.slice(0, 3)}…` : bib;
  return (
    `<defs><pattern id="d" width="10" height="10" patternUnits="userSpaceOnUse"><circle cx="5" cy="5" r="2.2" fill="${accent}"/></pattern></defs>` +
    `<rect width="300" height="400" fill="${paper}"/>` +
    // A band of the accent colour, on a slant, then a halftone
    [
      `<path d="M0 230L300 150V300L0 380Z" fill="${accent}"/>`,
      `<path d="M190 0H300V400H110Z" fill="${accent}"/>`,
      `<circle cx="150" cy="170" r="120" fill="${accent}"/>`,
    ][band] +
    `<path d="M0 0H300V140L0 220Z" fill="url(#d)" opacity=".5"/>` +
    // The bib, in big, as an outline
    `<text x="150" y="300" text-anchor="middle" font-family="Impact,'Arial Black',${FONT}" font-size="${big.length > 2 ? 150 : 210}" font-weight="900" fill="none" stroke="${ink}" stroke-width="3" opacity=".35" transform="rotate(${slant} 150 220)">${escape(big)}</text>` +
    // The motif
    `<g${mirrored ? ' transform="translate(300 0) scale(-1 1)"' : ''}>${motif(ink, highlight, variant)}</g>` +
    // A dark band at the bottom, with the bib
    `<rect x="0" y="318" width="300" height="82" fill="${ink === '#f8fafc' ? mix(paper, '#000000', 0.4) : ink}"/>` +
    `<rect x="108" y="332" width="84" height="54" fill="#f8fafc"/>` +
    bibText(bib, 371)
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Neon: a sign of neon tubes on a brick wall at night

const NEONS = ['#ff2bd6', '#22d3ee', '#a3e635', '#facc15', '#fb7185', '#a78bfa', '#38bdf8', '#fb923c'];

// The drawings of the tubes, around a head at (150, 170)
const NEON_SIGNS: string[] = [
  // A smile
  '<circle cx="150" cy="170" r="82"/><path d="M118 150v14M182 150v14M108 196Q150 236 192 196"/>',
  // Sunglasses
  '<circle cx="150" cy="170" r="82"/><path d="M84 150H216M96 150Q96 182 122 182Q144 182 144 150M156 150Q156 182 178 182Q204 182 204 150M126 212Q160 222 182 202"/>',
  // A cat
  '<path d="M78 120L86 60L124 96Q150 88 176 96L214 60L222 120Q240 160 222 204Q190 248 150 248Q110 248 78 204Q60 160 78 120Z"/><path d="M118 156v10M182 156v10M140 190L150 198L160 190M102 196L60 188M102 206L62 214M198 196L240 188M198 206L238 214"/>',
  // A crown over a face
  '<circle cx="150" cy="184" r="70"/><path d="M96 104L108 54L130 84L150 44L170 84L192 54L204 104Z"/><path d="M124 172q4 -8 8 0M168 172q4 -8 8 0M124 210Q150 226 176 210"/>',
  // A wink
  '<circle cx="150" cy="170" r="82"/><path d="M112 156Q122 146 132 156M176 148v16M110 200Q150 232 192 194M188 200l8 10"/>',
  // A lightning in a circle
  '<circle cx="150" cy="170" r="82"/><path d="M162 104L118 180H150L136 240L184 156H152Z"/>',
];

function neon(pick: Pick, bib: string): string {
  const main = choose(pick, NEONS);
  const second = choose(pick, NEONS.filter((other) => other !== main));
  const sign = choose(pick, NEON_SIGNS);
  const wall = choose(pick, ['#1c1917', '#18181b', '#1e1b4b', '#0f172a', '#292524']);
  const framed = pick(2) === 1;
  let bricks = '';
  for (let row = 0; row < 20; row++) {
    for (let column = -1; column < 6; column++) bricks += `<rect x="${column * 60 + (row % 2) * 30}" y="${row * 20}" width="58" height="18" rx="2"/>`;
  }
  const tube = (drawing: string, color: string, width: number) =>
    `<g fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" filter="url(#n)">${drawing}</g>` +
    `<g fill="none" stroke="#fff" stroke-width="${width / 3}" stroke-linecap="round" stroke-linejoin="round" opacity=".85">${drawing}</g>`;
  return (
    `<defs><filter id="n" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>` +
    `<radialGradient id="g" cx=".5" cy=".42" r=".6"><stop offset="0" stop-color="${main}" stop-opacity=".28"/><stop offset="1" stop-color="${main}" stop-opacity="0"/></radialGradient></defs>` +
    `<rect width="300" height="400" fill="${wall}"/>` +
    `<g fill="#fff" opacity=".05">${bricks}</g>` +
    `<rect width="300" height="400" fill="url(#g)"/>` +
    (framed ? tube('<rect x="22" y="22" width="256" height="282" rx="26"/>', second, 5) : '') +
    tube(sign, main, 7) +
    // The bib, in a tube too
    tube('<rect x="96" y="324" width="108" height="56" rx="12"/>', second, 5) +
    bibText(bib, 362).replace(`fill="${INK}"`, `fill="#fff" stroke="${second}" stroke-width="1.5" filter="url(#n)"`)
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Origami: an animal of folded paper, its faces in three shades of a colour

const PAPERS = ['#c2410c', '#0f766e', '#ca8a04', '#3730a3', '#e11d48', '#4d7c0f', '#7c2d12', '#475569'];

// The faces of the paper, as points and a shade (0: lit, 1: the colour, 2: in the shadow), then the eyes
const ORIGAMIS: { faces: [string, number][]; eyes: string }[] = [
  {
    // A fox
    faces: [
      ['60,118 150,118 150,286', 0],
      ['240,118 150,118 150,286', 1],
      ['60,118 84,44 124,118', 1],
      ['240,118 216,44 176,118', 2],
      ['60,118 150,206 106,206', 0],
      ['240,118 150,206 194,206', 2],
      ['126,250 174,250 150,286', 2],
    ],
    eyes: '<path d="M106 160L128 166M194 160L172 166" stroke="#111" stroke-width="7" stroke-linecap="round"/>',
  },
  {
    // A cat
    faces: [
      ['70,110 150,110 150,268 60,200', 0],
      ['230,110 150,110 150,268 240,200', 1],
      ['70,110 86,40 130,110', 1],
      ['230,110 214,40 170,110', 2],
      ['60,200 150,232 150,268', 1],
      ['240,200 150,232 150,268', 2],
      ['132,206 168,206 150,228', 2],
    ],
    eyes: '<path d="M110 160h24M166 160h24" stroke="#111" stroke-width="7" stroke-linecap="round"/><path d="M96 220L56 212M96 230L58 238M204 220L244 212M204 230L242 238" stroke="#111" stroke-width="2.5" opacity=".7"/>',
  },
  {
    // An owl, its beak and eyes over the paper
    faces: [
      ['70,100 150,124 150,290 80,250', 0],
      ['230,100 150,124 150,290 220,250', 1],
      ['70,100 92,46 124,108', 2],
      ['230,100 208,46 176,108', 1],
      ['80,250 150,210 150,290', 1],
      ['220,250 150,210 150,290', 2],
    ],
    eyes:
      '<circle cx="114" cy="162" r="26" fill="#fef3c7"/><circle cx="186" cy="162" r="26" fill="#fef3c7"/><circle cx="114" cy="164" r="11" fill="#111"/><circle cx="186" cy="164" r="11" fill="#111"/>' +
      '<path d="M138 188H162L150 214Z" fill="#f59e0b"/>',
  },
  {
    // A bear
    faces: [
      ['74,116 150,96 150,276 64,214', 0],
      ['226,116 150,96 150,276 236,214', 1],
      ['74,116 70,64 116,102', 2],
      ['226,116 230,64 184,102', 1],
      ['120,200 150,186 150,250 116,226', 1],
      ['180,200 150,186 150,250 184,226', 2],
    ],
    eyes: '<circle cx="114" cy="156" r="7" fill="#111"/><circle cx="186" cy="156" r="7" fill="#111"/><path d="M138 196H162L150 210Z" fill="#111"/>',
  },
  {
    // A penguin
    faces: [
      ['150,70 62,150 76,268 150,290', 2],
      ['150,70 238,150 224,268 150,290', 1],
      ['150,130 100,170 108,262 150,276', 0],
      ['150,130 200,170 192,262 150,276', 0],
    ],
    eyes: '<circle cx="128" cy="168" r="7" fill="#111"/><circle cx="172" cy="168" r="7" fill="#111"/><path d="M136 186H164L150 206Z" fill="#f59e0b"/>',
  },
];

function origami(pick: Pick, bib: string): string {
  const paper = choose(pick, PAPERS);
  const animal = choose(pick, ORIGAMIS);
  const shirt = choose(pick, PAPERS.filter((other) => other !== paper));
  const background = choose(pick, ['#f5efe0', '#ece7df', '#e7eef0', '#f3e8e2']);
  const shades = [mix(paper, '#ffffff', 0.25), paper, mix(paper, '#000000', 0.28)];
  const shirtShades = [mix(shirt, '#ffffff', 0.2), mix(shirt, '#000000', 0.2)];
  return (
    `<rect width="300" height="400" fill="${background}"/>` +
    // The creases of the sheet
    `<path d="M0 0L300 400M300 0L0 400M150 0V400M0 200H300" stroke="#000" stroke-width="1" opacity=".05"/>` +
    `<ellipse cx="150" cy="298" rx="110" ry="14" fill="#000" opacity=".12"/>` +
    // The shirt, folded too
    `<polygon points="30,400 66,300 150,288 150,400" fill="${shirtShades[0]}"/><polygon points="270,400 234,300 150,288 150,400" fill="${shirtShades[1]}"/>` +
    `<polygon points="120,292 150,288 180,292 150,318" fill="${background}"/>` +
    animal.faces.map(([points, shade]) => `<polygon points="${points}" fill="${shades[shade]}" stroke="${shades[shade]}" stroke-width="1" stroke-linejoin="round"/>`).join('') +
    animal.eyes +
    `<rect x="108" y="336" width="84" height="50" fill="#fffdf7"/>` +
    bibText(bib, 372)
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Astronaut: a helmet with a visor in space, the reflection of a planet in it

const SUITS = ['#f8fafc', '#e2e8f0', '#fdba74', '#fde68a', '#cbd5e1'];
const SPACES: [string, string][] = [
  ['#0b1026', '#2b1055'],
  ['#020617', '#1e3a8a'],
  ['#0f0a1e', '#4c1d95'],
  ['#03120e', '#134e4a'],
];
const PLANETS = ['#f97316', '#38bdf8', '#a78bfa', '#f472b6', '#4ade80', '#facc15'];

function astronaut(pick: Pick, bib: string): string {
  const [deep, far] = choose(pick, SPACES);
  const suit = choose(pick, SUITS);
  const planet = choose(pick, PLANETS);
  const visor = choose(pick, [['#0f172a', '#1e40af'], ['#1c1917', '#b45309'], ['#0f172a', '#7e22ce'], ['#022c22', '#0f766e']] as [string, string][]);
  const color = choose(pick, JERSEYS);
  const ringed = pick(2) === 1;
  const lights = pick(2) === 1;
  const stars = Array.from({ length: 26 }, () => `<circle cx="${pick(300)}" cy="${pick(300)}" r="${(pick(3) + 2) / 2}"/>`).join('');
  const [planetX, planetY] = [choose(pick, [52, 248]), 60 + pick(60)];
  const line = '#334155';
  return (
    `<defs><linearGradient id="b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${deep}"/><stop offset="1" stop-color="${far}"/></linearGradient>` +
    `<linearGradient id="v" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${visor[1]}"/><stop offset=".6" stop-color="${visor[0]}"/></linearGradient>` +
    `<clipPath id="h"><ellipse cx="150" cy="182" rx="64" ry="54"/></clipPath></defs>` +
    `<rect width="300" height="400" fill="url(#b)"/>` +
    `<g fill="#fff" opacity=".8">${stars}</g>` +
    `<circle cx="${planetX}" cy="${planetY}" r="30" fill="${planet}"/><path d="M${planetX - 30} ${planetY}A30 30 0 0 0 ${planetX + 30} ${planetY}Z" fill="#000" opacity=".2"/>` +
    (ringed ? `<ellipse cx="${planetX}" cy="${planetY}" rx="50" ry="10" fill="none" stroke="#fff" stroke-width="4" opacity=".6" transform="rotate(-18 ${planetX} ${planetY})"/>` : '') +
    // The suit, its chest panel with the bib
    `<path d="M14 400C14 320 72 282 150 282C228 282 286 320 286 400Z" fill="${suit}" stroke="${line}" stroke-width="5"/>` +
    `<path d="M50 340Q60 300 100 292M250 340Q240 300 200 292" fill="none" stroke="${line}" stroke-width="3" opacity=".5"/>` +
    `<rect x="102" y="326" width="96" height="62" rx="8" fill="${color}" stroke="${line}" stroke-width="4"/>` +
    `<rect x="108" y="332" width="84" height="50" rx="4" fill="#fff"/>` +
    bibText(bib, 368) +
    `<rect x="214" y="320" width="34" height="22" rx="3" fill="${color}" stroke="${line}" stroke-width="3"/>` +
    // The helmet, its visor reflecting the planet
    `<rect x="104" y="258" width="92" height="30" rx="8" fill="#94a3b8" stroke="${line}" stroke-width="5"/>` +
    `<circle cx="150" cy="180" r="96" fill="${suit}" stroke="${line}" stroke-width="5"/>` +
    `<circle cx="150" cy="180" r="96" fill="none" stroke="#fff" stroke-width="8" opacity=".5" stroke-dasharray="80 520" transform="rotate(200 150 180)"/>` +
    `<ellipse cx="150" cy="182" rx="64" ry="54" fill="url(#v)" stroke="${line}" stroke-width="6"/>` +
    `<g clip-path="url(#h)"><circle cx="${planetX < 150 ? 120 : 182}" cy="160" r="16" fill="${planet}" opacity=".75"/>` +
    `<path d="M80 170Q100 130 150 128L150 144Q112 146 96 176Z" fill="#fff" opacity=".35"/><g fill="#fff" opacity=".6"><circle cx="176" cy="206" r="2"/><circle cx="196" cy="186" r="1.5"/><circle cx="130" cy="214" r="1.5"/></g></g>` +
    (lights ? `<circle cx="66" cy="150" r="9" fill="#fde047" stroke="${line}" stroke-width="4"/><circle cx="234" cy="150" r="9" fill="#fde047" stroke="${line}" stroke-width="4"/>` : `<rect x="138" y="78" width="24" height="12" rx="4" fill="#94a3b8" stroke="${line}" stroke-width="4"/>`)
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Medal: a gold medal on its ribbon, the bib engraved in its middle

const RIBBONS: string[][] = [
  ['#1d4ed8', '#f8fafc', '#dc2626'],
  ['#15803d', '#facc15'],
  ['#7a1fd1', '#f8fafc'],
  ['#0f172a', '#f97316', '#0f172a'],
  ['#be123c', '#f8fafc', '#be123c'],
  ['#0e7490', '#fde047', '#0e7490'],
];
const MEDALS = [
  '<circle cx="150" cy="250" r="84"/>',
  `<path d="${'M150 160L176 214L234 218L190 256L204 314L150 284L96 314L110 256L66 218L124 214Z'}"/>`,
  '<path d="M150 164L222 206V290L150 332L78 290V206Z"/>',
  '<path d="M90 172H210V250Q210 306 150 334Q90 306 90 250Z"/>',
];

function medal(pick: Pick, bib: string): string {
  const stripes = choose(pick, RIBBONS);
  const shape = choose(pick, MEDALS);
  const enamel = choose(pick, ['#1d4ed8', '#b91c1c', '#15803d', '#7e22ce', '#0f172a', '#0e7490']);
  const background = choose(pick, [['#1f2937', '#030712'], ['#3b0764', '#0f0a1e'], ['#14532d', '#022c22'], ['#7f1d1d', '#1c0606'], ['#e7e5e4', '#a8a29e']] as [string, string][]);
  const laurel = pick(2) === 1;
  const width = 76;
  // The ribbon: two straps from the top meeting behind the medal, in stripes
  const strap = (from: number, to: number) => {
    const step = width / stripes.length;
    return stripes
      .map((color, index) => `<path d="M${from + index * step} -10L${from + (index + 1) * step} -10L${to + (index + 1) * step * 0.6} 200L${to + index * step * 0.6} 200Z" fill="${color}"/>`)
      .join('');
  };
  const leaves = Array.from({ length: 6 }, (_, index) => {
    const angle = 200 - index * 24;
    const rad = (angle * Math.PI) / 180;
    const [x, y] = [150 + 62 * Math.cos(rad), 252 - 62 * Math.sin(rad) * -1];
    return `<ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="5" ry="11" transform="rotate(${(angle + 90).toFixed(0)} ${x.toFixed(1)} ${y.toFixed(1)})"/>`;
  }).join('');
  return (
    `<defs><linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${background[0]}"/><stop offset="1" stop-color="${background[1]}"/></linearGradient>` +
    `<linearGradient id="m" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff1b8"/><stop offset=".35" stop-color="#e6b422"/><stop offset=".7" stop-color="#b8860b"/><stop offset="1" stop-color="#f5d76e"/></linearGradient>` +
    `<radialGradient id="g" cx=".5" cy=".6" r=".5"><stop offset="0" stop-color="#fff" stop-opacity=".18"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>` +
    `<rect width="300" height="400" fill="url(#b)"/><rect width="300" height="400" fill="url(#g)"/>` +
    `<g stroke="#000" stroke-width="2" stroke-opacity=".25">${strap(40, 108)}${strap(184, 146)}</g>` +
    `<rect x="132" y="168" width="36" height="20" rx="4" fill="url(#m)" stroke="#8a6508" stroke-width="3"/>` +
    `<g fill="url(#m)" stroke="#8a6508" stroke-width="4">${shape}</g>` +
    `<circle cx="150" cy="252" r="50" fill="${enamel}" stroke="#8a6508" stroke-width="4"/>` +
    (laurel ? `<g fill="#f5d76e" opacity=".9">${leaves}</g><g fill="#f5d76e" opacity=".9" transform="translate(300 0) scale(-1 1)">${leaves}</g>` : '') +
    `<rect x="108" y="230" width="84" height="44" rx="6" fill="#fdf6e3" stroke="#8a6508" stroke-width="2"/>` +
    bibText(bib, 263)
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Landscape: a travel poster of old, mountains under the sun or the moon

const SKIES: { sky: [string, string]; sun: string; hills: string[]; night?: boolean }[] = [
  { sky: ['#fde68a', '#fb923c'], sun: '#fff7ed', hills: ['#f59e0b', '#c2410c', '#7c2d12'] },
  { sky: ['#bae6fd', '#e0f2fe'], sun: '#fef9c3', hills: ['#94a3b8', '#475569', '#1e293b'] },
  { sky: ['#fbcfe8', '#a78bfa'], sun: '#fef3c7', hills: ['#8b5cf6', '#5b21b6', '#2e1065'] },
  { sky: ['#0f172a', '#1e3a8a'], sun: '#f8fafc', hills: ['#334155', '#1e293b', '#020617'], night: true },
  { sky: ['#d9f99d', '#86efac'], sun: '#fefce8', hills: ['#4ade80', '#15803d', '#14532d'] },
  { sky: ['#fecaca', '#f87171'], sun: '#fff1f2', hills: ['#be123c', '#881337', '#4c0519'] },
];

/** A ridge of mountains from left to right, with peaks of the seed, down to the bottom. */
function ridge(pick: Pick, base: number, height: number, peaks: number): string {
  const step = 300 / peaks;
  let path = `M0 ${base - pick(height / 2)}`;
  for (let index = 0; index < peaks; index++) {
    path += `L${(index * step + step / 2).toFixed(0)} ${base - height + pick(height / 3)}L${((index + 1) * step).toFixed(0)} ${base - pick(height / 2)}`;
  }
  return `${path}V400H0Z`;
}

function landscape(pick: Pick, bib: string): string {
  const scene = choose(pick, SKIES);
  const sunX = 70 + pick(160);
  const sunY = 80 + pick(50);
  const snowy = pick(2) === 1;
  const ground = pick(3);
  const far = ridge(pick, 210, 110, 3);
  const near = ridge(pick, 250, 90, 4);
  const pine = (x: number, y: number, size: number) => `<path d="M${x} ${y - size * 2.4}L${x + size} ${y}H${x - size}Z"/>`;
  const pines = Array.from({ length: 7 }, (_, index) => pine(18 + index * 44 + pick(16), 300 + pick(14), 10 + pick(8))).join('');
  const rays = scene.night
    ? Array.from({ length: 18 }, () => `<circle cx="${pick(300)}" cy="${pick(150)}" r="1.4"/>`).join('')
    : Array.from({ length: 12 }, (_, index) => {
        const angle = (index * Math.PI) / 6;
        return `<path d="M${sunX} ${sunY}L${(sunX + 300 * Math.cos(angle)).toFixed(0)} ${(sunY + 300 * Math.sin(angle)).toFixed(0)}L${(sunX + 300 * Math.cos(angle + 0.18)).toFixed(0)} ${(sunY + 300 * Math.sin(angle + 0.18)).toFixed(0)}Z"/>`;
      }).join('');
  return (
    `<defs><linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${scene.sky[1]}"/><stop offset="1" stop-color="${scene.sky[0]}"/></linearGradient>` +
    `<clipPath id="s"><path d="${far}"/></clipPath></defs>` +
    `<rect width="300" height="400" fill="url(#b)"/>` +
    `<g fill="#fff" opacity="${scene.night ? 0.8 : 0.12}">${rays}</g>` +
    `<circle cx="${sunX}" cy="${sunY}" r="34" fill="${scene.sun}"/>` +
    (scene.night ? `<circle cx="${sunX + 14}" cy="${sunY - 8}" r="30" fill="${scene.sky[1]}"/>` : '') +
    `<path d="${far}" fill="${scene.hills[0]}"/>` +
    (snowy ? `<rect x="0" y="0" width="300" height="${130 + pick(30)}" fill="#fff" opacity=".85" clip-path="url(#s)"/>` : '') +
    `<path d="${near}" fill="${scene.hills[1]}"/>` +
    [
      `<g fill="${scene.hills[2]}">${pines}</g><rect x="0" y="300" width="300" height="100" fill="${scene.hills[2]}"/>`,
      `<rect x="0" y="282" width="300" height="118" fill="${mix(scene.sky[0], scene.hills[2], 0.4)}"/><path d="M40 300H120M170 316H260M90 334H200" stroke="#fff" stroke-width="3" opacity=".5"/>`,
      `<path d="M0 300Q80 270 150 296T300 284V400H0Z" fill="${scene.hills[2]}"/>`,
    ][ground] +
    // The caption of the poster, with the bib
    `<rect x="0" y="322" width="300" height="78" fill="${scene.hills[2]}"/><path d="M0 322H300" stroke="${scene.sun}" stroke-width="4"/>` +
    `<rect x="108" y="336" width="84" height="50" rx="2" fill="${scene.sun}"/>` +
    bibText(bib, 372, "Georgia,'Times New Roman',serif", 30)
  );
}

// ---------------------------------------------------------------------------------------------------------------------

const DRAW: Record<PortraitStyle, (pick: Pick, bib: string) => string> = { creature, robot, animal, pixel, hero, fruit, abstract, silhouette, helmet, crest, poster, neon, origami, astronaut, medal, landscape };

/**
 * The SVG of the generic portrait of a bib in a competition: the same each time for both, another one for the same bib
 * in another competition.
 */
export function genericPortraitSvg(bib: string, competition = '', style: PortraitStyle = DEFAULT_PORTRAIT_STYLE): string {
  const pick = picker(`${competition}\n${bib}`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 400">${DRAW[portraitStyleOf(style)](pick, bib)}</svg>`;
}

// The portraits already made, as they are asked for at each render
const made = new Map<string, string>();

/** The generic portrait of a bib in a competition, as the URL of an image. */
export function genericPortrait(bib: string, competition = '', style: PortraitStyle = DEFAULT_PORTRAIT_STYLE): string {
  const key = `${style}\n${competition}\n${bib}`;
  let url = made.get(key);
  if (url === undefined) {
    if (made.size >= 500) made.clear();
    url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(genericPortraitSvg(bib, competition, style))}`;
    made.set(key, url);
  }
  return url;
}
