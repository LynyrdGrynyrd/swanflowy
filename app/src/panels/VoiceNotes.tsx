import { useEffect, useState } from 'react';
import type { VoiceSettings } from '@swanflowy/core';
import { api } from '../data/engine.ts';
import { toast } from '../ui.ts';
import { phoneCanListen, usePhone, usesPhone } from '../voice.ts';

export function VoiceNotes() {
  const [settings, setSettings] = useState<VoiceSettings | null>(null);
  /** Null where the phone cannot do it by itself. */
  const [onPhone, setOnPhone] = useState<boolean | null>(null);
  useEffect(() => {
    void api.json<VoiceSettings>('/api/voice').then(setSettings, () => {});
    void phoneCanListen().then(async (can) => setOnPhone(can ? await usesPhone() : null));
  }, []);
  const choose = (phone: boolean) => {
    usePhone(phone);
    setOnPhone(phone);
  };
  const save = async (json: Record<string, unknown>, done: string) => {
    try {
      setSettings(await api.json<VoiceSettings>('/api/voice', { json }));
      toast(done);
    } catch (error) {
      toast(error instanceof Error ? error.message : 'That didn’t work');
    }
  };

  return (
    <section>
      <h2>Voice notes</h2>
      <p>The microphone in quick add turns speech into text.</p>
      {onPhone !== null && (
        <fieldset>
          <legend>On this phone, use</legend>
          <label><input type="radio" name="voice" checked={onPhone} onChange={() => choose(true)} />Android itself: works offline, and nothing leaves the phone</label>
          <label><input type="radio" name="voice" checked={!onPhone} onChange={() => choose(false)} />The service below: usually more accurate</label>
        </fieldset>
      )}
      {!settings ? <p>The service can be set up when the server can be reached.</p> : (
        <form
          className="stack" key={JSON.stringify(settings)}
          onSubmit={(e) => {
            e.preventDefault();
            const { url, model, key } = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
            void save({ url, model, ...(key ? { key } : {}) }, 'Voice notes are set up');
          }}
        >
          <label>Service<input name="url" type="url" required defaultValue={settings.url} /></label>
          <label>Model<input name="model" required defaultValue={settings.model} autoCapitalize="none" /></label>
          <label>API key<input name="key" type="password" autoComplete="off" placeholder={settings.hasKey ? 'Saved on your server' : ''} /></label>
          <p>Recordings go from your server to this service, and are not kept here. OpenAI is filled in; a Whisper server of your own with the same interface works too, usually without a key.</p>
          <div className="buttons">
            <button className="primary">Save</button>
            {settings.hasKey && <button type="button" onClick={() => void save({ url: settings.url, model: settings.model, key: '' }, 'Key removed')}>Remove key</button>}
          </div>
        </form>
      )}
    </section>
  );
}
