import { useEffect, useState } from 'react';
import type { VoiceSettings } from '@swanflowy/core';
import { api } from '../data/engine.ts';
import { fail, toast } from '../ui.ts';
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
      fail(error);
    }
  };

  const openai = !settings || new URL(settings.url).hostname === 'api.openai.com';
  return (
    <>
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
            void save({ url, model, ...(key ? { key } : {}) }, 'Saved. Say something in quick add to try it.');
          }}
        >
          <label>{openai ? 'Key from OpenAI' : 'Key'}<input name="key" type="password" autoComplete="off" placeholder={settings.hasKey ? 'Saved on your server' : ''} /></label>
          <p>{openai ? 'Make one at platform.openai.com, under API keys. ' : ''}Recordings go from your server to {openai ? 'OpenAI' : 'this service'}, and are not kept here.</p>
          <details open={!openai}>
            <summary>Another service</summary>
            <div className="stack">
              <p>A Whisper server of your own works too, usually without a key. Leave both empty to go back to OpenAI.</p>
              <label>Address<input name="url" type="url" defaultValue={settings.url} /></label>
              <label>Model<input name="model" defaultValue={settings.model} autoCapitalize="none" /></label>
            </div>
          </details>
          <div className="buttons">
            <button className="primary">Save</button>
            {settings.hasKey && <button type="button" onClick={() => void save({ url: settings.url, model: settings.model, key: '' }, 'Key removed')}>Remove key</button>}
          </div>
        </form>
      )}
    </>
  );
}
