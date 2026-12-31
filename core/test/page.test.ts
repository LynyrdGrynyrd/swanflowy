import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addTo, filesOnPage, fromText, insertTrees, mirror, MOMENTS, nodeLink, Outline, PRIVATE, ROOT, setDone, toList, toPage, toText, type FileRef } from '../src/index.ts';

const NOW = new Date(2026, 11, 24);
const build = (text: string) => {
  const o = new Outline({ now: () => NOW.getTime() });
  o.run(insertTrees(o, fromText(text), ROOT, null).drafts);
  return { o, id: (start: string) => [...o.walk()].find((n) => n.text.startsWith(start))!.id };
};
const body = (html: string) => html.slice(html.indexOf('<body'));

describe('a list for the clipboard', () => {
  it('keeps the levels, and says what is a to-do, when, and whether it is done', () => {
    const { o, id } = build(`
- # Trip
  - [ ] Book **soon** @2026-12-25
    > by phone
    > or mail
  - [x] Pack
    - Coat <new>
- Home`);
    const ids = [id('Trip'), id('Home')];
    expect(toList(o, ids)).toBe(`<ul data-swanflowy="${toText(o, ids).length}"><li><b>Trip</b><ul>`
      + '<li>☐ Book <b>soon</b> <time>Fri, Dec 25, 2026</time><br>by phone<br>or mail</li>'
      + '<li>☑ Pack<ul><li>Coat &lt;new&gt;</li></ul></li></ul></li><li>Home</li></ul>');
  });

  it('ends with a mirror inside of its original', () => {
    const { o, id } = build('- House\n  - Kitchen');
    o.run(mirror(o, id('House'), id('Kitchen'), null).drafts);
    expect(toList(o, [id('House')])).toContain('><li>House<ul><li>Kitchen<ul><li>House</li></ul></li></ul></li></ul>');
  });
});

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

  describe('with its files next to it', () => {
    let n = 0;
    const attach = (o: Outline, id: string, name: string, type = 'image/jpeg', hash = `h${++n}`) =>
      o.run([{ t: 'file+', id, file: { id: `f${++n}`, hash, name, type, size: 1 } }]);
    const names = (o: Outline, id: string, showDone = false) => [...filesOnPage(o, id, showDone).values()].map((f) => f.name);

    it('shows each by what it is, and lets nothing else in', () => {
      const { o, id } = build('- Kim');
      for (const [name, type] of [['a "1".png', 'image/png'], ['b.weba', 'audio/webm'], ['c.heic', 'image/heic'], ['d.mp4', 'video/mp4'], ['gone.jpg', 'image/jpeg']] as const) attach(o, id('Kim'), name, type);
      const page = (folder: string) => toPage(o, id('Kim'), { showDone: false, contents: (f) => (f.name === 'gone.jpg' ? undefined : `${folder}${encodeURIComponent(f.name)}`), now: NOW });
      const html = page('files/');
      expect(html).toContain('<img src="files/a%20%221%22.png" alt="a &quot;1&quot;.png">');
      expect(html).toContain('<audio controls src="files/b.weba" title="b.weba"></audio>');
      expect(html).toContain('<a download="c.heic" href="files/c.heic">c.heic</a>');
      expect(html).toContain('<a download="d.mp4" href="files/d.mp4">d.mp4</a>');
      expect(html).toContain('gone.jpg is not included');
      expect(html).toContain("default-src 'none'; img-src file: 'self'; media-src file: 'self'; style-src 'unsafe-inline'");
      // One that has everything in it still asks for nothing else.
      expect(page('data:image/jpeg;base64,')).toContain("default-src 'none'; img-src data:; media-src data:; style-src 'unsafe-inline'");
    });

    it('gives each a name that is good anywhere: by day, in order, and none twice', () => {
      const { o, id } = build('- Kim\n  - Beach\n    - Later');
      const beach = id('Beach');
      for (const name of ['beach.jpg', 'beach.jpg', '../../.bashrc', '..\\..\\x.exe', '..', '', 'a/b:c?.png', 'is 100% #1?.png', 'nul\0\n\u202egpj.exe', 'half \ud83d.png', 'end. ']) attach(o, beach, name);
      attach(o, id('Later'), 'later.pdf', 'application/pdf');
      // What is attached twice is one file.
      attach(o, id('Later'), 'again.jpg', 'image/jpeg', o.get(beach)!.files[0]!.hash);
      expect(names(o, id('Kim'))).toEqual([
        '2026-12-24 001 beach.jpg', '2026-12-24 002 beach.jpg', '2026-12-24 003 .._.._.bashrc', '2026-12-24 004 .._.._x.exe', '2026-12-24 005', '2026-12-24 006',
        '2026-12-24 007 a_b_c_.png', '2026-12-24 008 is 100% #1_.png', '2026-12-24 009 nul___gpj.exe', '2026-12-24 010 half _.png', '2026-12-24 011 end', '2026-12-24 012 later.pdf',
      ]);
    });

    it('shortens a long name, and keeps its ending', () => {
      const { o, id } = build('- Kim');
      attach(o, id('Kim'), `${'👩‍👧 '.repeat(100)}.jpeg`);
      attach(o, id('Kim'), 'x'.repeat(300));
      attach(o, id('Kim'), `x.${'y'.repeat(300)}`);
      const [picture, ...others] = names(o, id('Kim'));
      expect(picture).toMatch(/^2026-12-24 001 .+\.jpeg$/u);
      // No system takes more than 255 bytes.
      for (const name of [picture!, ...others]) {
        expect(new TextEncoder().encode(name).length).toBeLessThan(250);
        expect(() => encodeURIComponent(name)).not.toThrow();
      }
    });

    it('gives the moments and their files the same dates and order on a shared page', () => {
      const { o, id } = build('- x');
      o.run(addTo(o, MOMENTS, fromText('- Kim\n  - Beach @2024-09-10 09:00 @2026-12-28\n  - Home')).drafts);
      for (const place of ['Beach', 'Home']) attach(o, id(place), place + '.jpg');
      const page = body(toPage(o, id('Kim'), { showDone: false, contents: () => undefined, now: NOW }));
      expect(page).toContain('<p class="note">Tue, Sep 10, 2024</p>Beach');
      expect(page.indexOf('Home')).toBeLessThan(page.indexOf('Beach'));
      for (const copy of [toText(o, [id('Kim')]), toList(o, [id('Kim')])]) {
        expect(copy).toMatch(/Home[\s\S]+Beach/);
      }
      expect(names(o, id('Kim'))).toEqual(['2026-12-24 001 Home.jpg', '2024-09-10 002 Beach.jpg']);
    });

    it('dates a mirror on a page of moments by the words in the original', () => {
      const { o, id } = build('- Beach @2024-09-10');
      o.run(addTo(o, MOMENTS, fromText('Kim')).drafts);
      attach(o, id('Beach'), 'Trip.jpg');
      o.run(mirror(o, id('Beach'), id('Kim'), null).drafts);
      expect(names(o, id('Kim'))).toEqual(['2024-09-10 001 Trip.jpg']);
      expect(body(toPage(o, id('Kim'), { showDone: false, contents: () => undefined, now: NOW }))).toContain('<p class="note">Tue, Sep 10, 2024</p>Beach');
    });

    it('has what is on the page of one person, and nothing of others or from Private', () => {
      const { o } = build('- x');
      const add = (to: string, text: string) => {
        const { ids, drafts } = addTo(o, to, fromText(text));
        o.run(drafts);
        return ids[0]!;
      };
      const [kim, sam, secret] = [add(MOMENTS, '- Kim'), add(MOMENTS, '- Sam'), add(PRIVATE, '- Where the gift is')];
      const both = add(sam, '- At the lake');
      for (const [id, name] of [[both, 'lake.jpg'], [add(sam, '- Alone'), 'sam.jpg'], [secret, 'gift.jpg'], [add(kim, `- See [this](${nodeLink(secret)}) and [that](${nodeLink(sam)})`), 'kim.jpg']] as const) attach(o, id, name);
      o.run(mirror(o, both, kim, null).drafts);
      const html = toPage(o, kim, { showDone: false, contents: (f) => `files/${f.name}`, now: NOW });
      // A moment with two people is mirrored to the second page, and is in both.
      expect(names(o, kim).map((name) => name.slice(15)).sort()).toEqual(['kim.jpg', 'lake.jpg']);
      expect(html).toContain('At the lake');
      for (const other of ['Alone', 'sam.jpg', 'gift', secret, sam]) expect(html).not.toContain(other);
    });

    it('has the files of what is done when that is on the screen', () => {
      const { o, id } = build('- Kim\n  - Swim');
      attach(o, id('Swim'), 'swim.jpg');
      o.run(setDone(o, [id('Swim')], true));
      expect([names(o, id('Kim')).length, names(o, id('Kim'), true).length]).toEqual([0, 1]);
    });
  });
});
