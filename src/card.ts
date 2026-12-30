/** Checks for generated cards. They are written from untrusted READMEs and go straight into a public page. */
const TAGS = new Set(['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polygon', 'polyline']);
const ATTRS = new Set(
  'viewBox aria-hidden class pathLength fill stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray opacity d x y width height rx ry cx cy r x1 y1 x2 y2 points'.split(' '),
);

const MOTION = /^(sway|lift|drip|draw|stamp|sun|seq (pop|wave|beat))$/;

export interface Note {
  what: string;
  tags: string[];
  why: string;
  parts: [string, string][];
  flow?: string[];
  good: string;
  bad: string;
  color: string;
  /** What the picture shows, in English, so later cards can avoid repeating it. */
  idea: string;
}

export interface Card {
  note: Note;
  svg: string;
}

/** The repo name is unique only within its owner. */
export const artPath = (repo: string) => `art/${repo.replace('/', '_')}.svg`;

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const distance = (a: string, b: string) => Math.hypot(...rgb(a).map((v, i) => v - rgb(b)[i]!));

/** Returns why a generated card cannot be used, or null. The text goes back to the model on a retry. */
export function cardProblem(card: Card, colorsInUse: string[]): string | null {
  const n = card?.note;
  if (!n || typeof card.svg !== 'string') return 'reply needs note and svg';
  const text = (v: unknown, max: number) => typeof v === 'string' && v.trim() !== '' && v.length <= max;
  const list = (v: unknown, min: number, max: number, ok: (x: unknown) => boolean) =>
    Array.isArray(v) && v.length >= min && v.length <= max && v.every(ok);
  if (!text(n.what, 45)) return 'what must be 1-45 characters';
  if (!text(n.why, 160)) return 'why must be 1-160 characters';
  if (!text(n.good, 80) || !text(n.bad, 100) || !text(n.idea, 120)) return 'good, bad or idea is missing or too long';
  if (!list(n.tags, 1, 3, (t) => text(t, 14))) return 'tags must be 1-3 short words';
  if (!list(n.parts, 1, 4, (p) => list(p, 2, 2, (t) => text(t, 60)))) return 'parts must be 1-4 pairs';
  if (n.flow !== undefined && !list(n.flow, 2, 7, (t) => text(t, 40))) return 'flow must be 2-7 short steps';
  if (!/^#[0-9a-f]{6}$/i.test(n.color)) return 'color must be #rrggbb';
  const near = colorsInUse.find((c) => distance(c, n.color) < 50);
  if (near) return `color ${n.color} is too close to ${near}, pick another hue`;
  return svgProblem(card.svg);
}

/** Returns why the picture cannot be used, or null when it is safe to inline. */
export function svgProblem(svg: string): string | null {
  const s = svg.trim();
  if (!/^<svg viewBox="0 0 200 200"[^>]*>.*<\/svg>$/s.test(s) || s.length > 6000) return 'not a single 200x200 svg';
  const open: string[] = [];
  // Every character must belong to a tag we understand, so nothing slips through between tags.
  const rest = s.replace(/<(\/?)([a-z]+)((?:\s+[\w-]+="[^"<>&]*")*)\s*(\/?)>/gi, (all, close, tag, attrs: string, self) => {
    const bad = !TAGS.has(tag) || [...attrs.matchAll(/([\w-]+)="([^"]*)"/g)].some(([, k, v]) => !ATTRS.has(k!) || /[():;]/.test(v!) || (k === 'class' && !MOTION.test(v!)));
    if (bad) return all;
    if (close) return open.pop() === tag ? '' : all;
    if (!self) open.push(tag);
    return '';
  });
  if (rest.trim() || open.length) return `not allowed: ${(rest.trim() || open.join()).slice(0, 80)}`;
  return null;
}
