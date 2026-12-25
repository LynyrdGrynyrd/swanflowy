import { describe, expect, it } from 'vitest';
import { insertTrees, mirror, nextTrack, Outline, remove, ROOT, tracksIn, type FileRef } from '../src/index.ts';

const file = (name: string, type = 'audio/mpeg'): FileRef => ({ id: name, hash: name.toLowerCase(), name, type, size: 1 });
const names = (files: FileRef[]) => files.map((f) => f.name);

describe('music', () => {
  const o = new Outline();
  const leaf = (text: string) => ({ text, children: [] });
  o.run(insertTrees(o, [{ text: 'Music', children: [{ text: 'Rain', children: [leaf('Long ones')] }, leaf('Quiet')] }, leaf('Piano')], ROOT, null).drafts);
  const [music, other] = o.children(ROOT) as [string, string];
  const [rain, quiet] = o.children(music) as [string, string];
  const attach = (id: string, ...files: FileRef[]) => { for (const f of files) o.run([{ t: 'file+', id, file: f }]); };
  attach(music, file('A'), file('cover.jpg', 'image/jpeg'));
  attach(o.children(rain)[0]!, file('B'));
  attach(quiet, file('C'), { ...file('A again'), hash: 'a' });
  attach(other, file('D'));

  it('finds what is attached to a bullet and to all that is in it, once', () => {
    expect(tracksIn(o, music).map((f) => f.hash)).toEqual(['a', 'b', 'c']);
    expect(names(tracksIn(o, rain))).toEqual(['B']);
    expect(tracksIn(o, 'nowhere')).toEqual([]);
  });

  it('does not take a voice note for a song', () => {
    const spoken = new Outline();
    spoken.run(insertTrees(spoken, [leaf('Call Ana back')], ROOT, null).drafts);
    const id = spoken.children(ROOT)[0]!;
    spoken.run([{ t: 'file+', id, file: file('Voice note 2026-12-24 17.05.webm', 'audio/webm') }]);
    expect(tracksIn(spoken, id)).toEqual([]);
  });

  it('takes along what a mirror shows, and nothing from the trash', () => {
    o.run(mirror(o, other, music, null).drafts);
    expect(tracksIn(o, music).map((f) => f.hash).sort()).toEqual(['a', 'b', 'c', 'd']);
    o.run(remove(o, [rain]));
    expect(tracksIn(o, music).map((f) => f.hash).sort()).toEqual(['a', 'c', 'd']);
    o.run(remove(o, [music]));
    expect(tracksIn(o, music)).toEqual([]);
  });

  const player = (tracks: FileRef[], random?: () => number) => {
    const played = new Set<string>();
    let last: string | undefined;
    return () => {
      const next = nextTrack(tracks, played, last, random)!;
      played.add((last = next.hash));
      return next.name;
    };
  };

  it('plays all of them before one comes again, and never the same twice in a row', () => {
    const tracks = ['A', 'B', 'C', 'D'].map((n) => file(n));
    const play = player(tracks);
    let last: string | undefined;
    for (let round = 0; round < 50; round++) {
      const heard = tracks.map(play);
      expect([...heard].sort()).toEqual(['A', 'B', 'C', 'D']);
      expect(heard[0]).not.toBe(last);
      last = heard.at(-1);
    }
    const alone = player([file('A')]);
    expect([alone(), alone(), alone()]).toEqual(['A', 'A', 'A']);
    expect(nextTrack([], new Set())).toBeUndefined();
  });

  it('takes in what was added meanwhile', () => {
    const tracks = [file('A'), file('B')];
    const play = player(tracks, () => 0);
    expect(play()).toBe('A');
    tracks.push(file('C'));
    expect([play(), play(), play()]).toEqual(['B', 'C', 'A']);
  });
});
