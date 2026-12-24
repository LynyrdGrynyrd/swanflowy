import { useEffect, useState } from 'react';
import type { Place, Services, WeatherSettings } from '@swanflowy/core';
import { api } from '../data/engine.ts';
import { WeatherSource } from '../journal/WeatherSource.tsx';
import { fail } from '../ui.ts';
import { Part } from './Part.tsx';

/** The place of which the journal gets the weather. A server before version 0.14 has no such thing, and then neither has this page. */
export function Weather() {
  const [now, setNow] = useState<WeatherSettings>();
  const [changing, change] = useState(false);
  const [found, setFound] = useState<Place[] | null>(null);
  useEffect(() => void api.json<Services>('/api/services').then((s) => setNow(s.weather), () => {}), []);
  if (!now) return null;
  const done = () => {
    change(false);
    setFound(null);
  };
  const choose = (weather: Place | null) => void api.json<Services>('/api/services', { json: { weather } }).then((s) => {
    setNow(s.weather);
    done();
  }, fail);
  const find = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get('name'));
    void api.json<Place[]>(`/api/services/places?name=${encodeURIComponent(name)}`).then(setFound, fail);
  };
  return (
    <Part title="Weather" now={now.place ? now.place.split(',')[0] : 'Off'}>
      {() => (
        <>
          <p>When a day in your journal is over, your server adds its weather: a word, such as rain, and the highest temperature in °F. <i>Trends</i> then shows whether your mood goes along with it. Days with nothing in them are left alone, and the last three months are filled in at once.</p>
          <p>It is the weather of one place, wherever you are. The weather service hears which place and how many days back, and nothing from your journal.</p>
          {now.place && <p>The place is <b>{now.place}</b>.</p>}
          {now.place && now.problem && <p className="error">Last time: {now.problem}</p>}
          {now.place && !changing ? (
            <div className="buttons"><button onClick={() => change(true)}>Another place</button><button onClick={() => choose(null)}>Turn off</button></div>
          ) : (
            <form className="stack" onSubmit={find}>
              <label>Town<input name="name" required minLength={2} maxLength={100} autoComplete="off" autoFocus={changing} placeholder="Name or ZIP code" /></label>
              <div className="buttons">
                <button className="primary">Find</button>
                {changing && <button type="button" onClick={done}>Cancel</button>}
              </div>
            </form>
          )}
          {found && !found.length && <p>No such place was found. Try the nearest larger town.</p>}
          {found && found.length > 0 && (
            <div className="buttons" role="group" aria-label="Places">
              {found.map((p) => <button key={`${p.latitude} ${p.longitude}`} onClick={() => choose(p)}>{p.name}</button>)}
            </div>
          )}
          <p className="source"><WeatherSource />{found && found.length > 0 && <small className="source">, places by <a href="https://www.geonames.org/" target="_blank" rel="noreferrer">GeoNames</a></small>}</p>
        </>
      )}
    </Part>
  );
}
