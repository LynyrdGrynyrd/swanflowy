import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const pairOf = (name: string) => css.match(new RegExp(`--${name}: light-dark\\((#\\w{6}), (#\\w{6})\\)`))!.slice(1);

/** How light a color is, and how far two of them are apart, as WCAG 2 has it. */
const parts = (color: string) => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
const mix = (by: number[], rgb: number[]) => rgb.reduce((sum, c, i) => sum + c * by[i]!, 0);
const BRIGHT = [0.2126, 0.7152, 0.0722];
const light = (color: string) => mix(BRIGHT, parts(color));
const contrast = (a: string, b: string) => {
  const [low, high] = [light(a), light(b)].sort((x, y) => x - y);
  return (high! + 0.05) / (low! + 0.05);
};

it('keeps small gray text readable on everything it stands on, by day and by night', () => {
  const on = { soft: ['bg', 'panel', 'raised', 'hover', 'select'], faint: ['bg', 'panel', 'raised'] };
  for (const [text, grounds] of Object.entries(on)) {
    for (const ground of grounds) {
      for (const i of [0, 1]) expect(contrast(pairOf(text)[i]!, pairOf(ground)[i]!), `${text} on ${ground}`).toBeGreaterThan(4.5);
    }
  }
});

it('draws a better mood brighter, for every kind of eye, with a number on it that can be read', () => {
  const moods = [1, 2, 3, 4, 5].map((mood) => css.match(new RegExp(`\\[data-mood='${mood}'\\] { --mood: (#\\w{6})`))![1]!);
  // What is left of red, green and blue without one of the three kinds of cones: Machado, Oliveira and Fernandes, 2009.
  const eyes = {
    all: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    'no red': [[0.1523, 1.0526, -0.2049], [0.1145, 0.7863, 0.0992], [-0.0039, -0.0481, 1.052]],
    'no green': [[0.3673, 0.8606, -0.228], [0.2801, 0.6725, 0.0474], [-0.0118, 0.0429, 0.9689]],
    'no blue': [[1.2555, -0.0767, -0.1788], [-0.0784, 0.9308, 0.1476], [0.0047, 0.6914, 0.3039]],
  };
  for (const [kind, eye] of Object.entries(eyes)) {
    const seen = moods.map((mood) => mix(BRIGHT, eye.map((by) => Math.min(1, Math.max(0, mix(by, parts(mood)))))) + 0.05);
    for (const i of [1, 2, 3, 4]) expect(seen[i]! / seen[i - 1]!, `${kind}: ${i + 1} after ${i}`).toBeGreaterThan(1.08);
    expect(seen[3]! / seen[1]!, `${kind}: good after bad`).toBeGreaterThan(1.45);
    expect(seen[4]! / seen[0]!, `${kind}: great after awful`).toBeGreaterThan(2.2);
  }
  const ink = css.match(/\.filled { color: (#\w{6})/)![1]!;
  for (const mood of moods) expect(contrast(mood, ink)).toBeGreaterThan(4.5);
});
