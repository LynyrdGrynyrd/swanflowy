import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addTo, fromText, insertTrees, mirror, MOMENTS, Outline, ROOT, setDone, toPage, type FileRef } from '../src/index.ts';

const NOW = new Date(2026, 11, 24);
const build = (text: string) => {
  const o = new Outline({ now: () => NOW.getTime() });
  o.run(insertTrees(o, fromText(text), ROOT, null).drafts);
  return { o, id: (start: string) => [...o.walk()].find((n) => n.text.startsWith(start))!.id };
};
const body = (html: string) => html.slice(html.indexOf('<body'));

describe('a page to share', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: NOW }));
  afterEach(() => void vi.useRealTimers());

  it('has everything in the bullet, and nothing from elsewhere', () => {
    const { o, id } = build(`
- Secret plan
- For a sitter
  > Thank you!
  - ## Call
    - **Kim**: (555) 010-9999
    - [the plan](#/nowhere1) and [the evening](#/HERE)
  - [ ] Water the plants @2026-12-25 09:00 every week
  - Be nice
  - Evening`);
    o.run([{ t: 'text', id: id('[the plan]'), f: 'text', base: o.get(id('[the plan]'))!.text, v: `[the plan](#/${id('Secret')}) and [the evening](#/${id('Evening')})` }]);
    o.run([{ t: 'set', id: id('Be nice'), f: 'kind', v: 'quote' }]);
    const html = toPage(o, id('For a sitter'), { showDone: false, contents: () => undefined, now: NOW });
    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html).toContain('<title>For a sitter</title>');
    expect(html).toContain('<h1>For a sitter</h1>\n<p class="note">Thank you!</p>');
    expect(html).toContain('<h3>Call</h3>');
    expect(html).toContain('<b>Kim</b>: <a href="tel:5550109999">(555) 010-9999</a>');
    expect(html).toContain('<time>Fri, Dec 25, 2026 9:00 AM, every week</time>');
    expect(html).toContain('<blockquote>Be nice</blockquote>');
    expect(html).toContain('Made on December 24, 2026');
    // A link to something in the page stays one; other bullets are nobody's business.
    expect(html).toContain(`<a href="#${id('Evening')}">the evening</a>`);
    expect(html).toContain('the plan and ');
    expect(html).not.toContain('Secret');
    expect(html).not.toContain(id('Secret'));
  });

  it('runs nothing that was written or saved in it', () => {
    const { o, id } = build(`
- Page <script>alert(1)</script>
  - <img src=x onerror=alert(1)> "a" & 'b'
  - [click](javascript:alert(1)) [data](data:text/html,x) [fine](https://a.com/?a=1&b="2")
  - kim+x@a.com and x@y`);
    const file: FileRef = { id: 'f1', hash: 'h1', name: '"><script>.png', type: 'image/png', size: 1 };
    o.run([{ t: 'file+', id: id('kim'), file }, { t: 'file+', id: id('kim'), file: { ...file, id: 'f2', hash: 'h2', name: '<b>.zip' } }]);
    const html = body(toPage(o, id('Page'), { showDone: false, contents: (f) => (f.hash === 'h1' ? 'data:image/jpeg;base64,AA' : undefined), now: NOW }));
    expect(html).not.toMatch(/<script|<img src=x|javascript:|data:text/);
    expect(html).toContain('<img src="data:image/jpeg;base64,AA" alt="&quot;&gt;&lt;script&gt;.png">');
    expect(html).toContain('&lt;b&gt;.zip is not included');
    expect(html).toContain('<a href="mailto:kim+x@a.com">kim+x@a.com</a> and x@y');
    expect([...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1])).toEqual(['https://a.com/?a=1&amp;b=&quot;2&quot;', 'mailto:kim+x@a.com']);
  });

  it('has folded bullets and mirrors, once around, and what is done only when that is on the screen', () => {
    const { o, id } = build('- Trip\n  - Pack\n    - Socks\n    - Shoes\n- Elsewhere\n  - Tent');
    o.run([{ t: 'set', id: id('Pack'), f: 'collapsed', v: true }]);
    o.run(mirror(o, id('Elsewhere'), id('Trip'), null).drafts);
    o.run(mirror(o, id('Trip'), id('Elsewhere'), null).drafts);
    o.run(setDone(o, [id('Socks')], true));
    const page = (showDone: boolean) => body(toPage(o, id('Trip'), { showDone, contents: () => undefined, now: NOW }));
    expect(page(false)).toContain('Shoes');
    expect(page(false)).toContain('Tent');
    expect(page(false)).not.toContain('Socks');
    expect(page(true)).toMatch(/class="bullet done">Socks/);
    expect(page(true).match(/Shoes/g)).toHaveLength(1);
  });

  it('has the date of each moment', () => {
    const { o } = build('- x');
    const kim = addTo(o, MOMENTS, fromText('- Kim\n  - First tooth'));
    o.run(kim.drafts);
    expect(body(toPage(o, kim.ids[0]!, { showDone: false, contents: () => undefined, now: NOW }))).toContain('<p class="note">Thu, Dec 24, 2026</p>First tooth');
  });

  it('knows a number for a phone from other numbers', () => {
    const { o, id } = build('- Page\n  - +1 555 010 9999, 555-010-9999, 555.010.9999\n  - 2026-12-24, 4111 1111 1111 1111, SN 12-555-010-9999-1, 10.123.45.0, 911');
    const html = body(toPage(o, id('Page'), { showDone: false, contents: () => undefined, now: NOW }));
    expect([...html.matchAll(/tel:([^"]*)/g)].map((m) => m[1])).toEqual(['+15550109999', '5550109999', '5550109999']);
  });
});
