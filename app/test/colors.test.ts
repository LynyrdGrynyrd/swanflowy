import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const pairOf = (name: string) => css.match(new RegExp(`--${name}: light-dark\\((#\\w{6}), (#\\w{6})\\)`))!.slice(1);

/** How light a color is, and how far two of them are apart, as WCAG 2 has it. */
const light = (color: string) => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255)
  .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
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
