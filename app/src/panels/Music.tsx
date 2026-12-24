import { Music as Note, Pause, Play, SkipForward } from 'lucide-react';
import { music, next, pause, play, setVolume, songs } from '../music.ts';
import { useStore } from '../store.ts';
import { toast, ui } from '../ui.ts';

/** So that a tap does not take the caret, and on a phone the keyboard, away from what is being written. */
export const keepCaret = (e: React.PointerEvent) => e.preventDefault();

/** For the music: always on a quiet page, and on the others for as long as it plays. */
export function Music() {
  const quiet = useStore(ui, (s) => s.quiet);
  const { on, volume } = useStore(music, (s) => s);
  if (!on && !quiet) return null;
  if (!on && !songs().length) {
    return (
      <button className="icon player" aria-label="Music" title="Music" onPointerDown={keepCaret}
        onClick={() => toast('For music, attach songs to a bullet and choose “Play as music” in its menu.', undefined, 10_000)}><Note size={18} /></button>
    );
  }
  const stop = () => {
    pause();
    // There, the button for it goes away with the music.
    if (!quiet) toast('The music is off', { label: 'Play', run: play });
  };
  const label = on ? 'Pause the music' : 'Play music';
  return (
    <span className="player" role="group" aria-label="Music">
      <button className="icon" aria-label={label} title={label} onPointerDown={keepCaret} onClick={on ? stop : play}>{on ? <Pause size={18} /> : <Play size={18} />}</button>
      <button className="icon" aria-label="Next song" title="Next song" onPointerDown={keepCaret} onClick={next}><SkipForward size={18} /></button>
      <input type="range" aria-label="Volume" title="Volume" min={0} max={1} step={0.05} value={volume} onChange={(e) => setVolume(Number(e.target.value))} />
    </span>
  );
}
