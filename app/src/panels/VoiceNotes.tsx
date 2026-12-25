import { useEffect, useState } from 'react';
import type { VoiceService, VoiceSettings } from '@swanflowy/core';
import { fail, toast } from '../ui.ts';
import { phoneCanListen, usePhone, usesPhone } from '../voice.ts';
import { AskForm, NoAnswer, useServer } from './Part.tsx';

const isOpenAI = (url: string) => new URL(url).hostname === 'api.openai.com';
const hostOf = (url: string) => (isOpenAI(url) ? 'OpenAI' : new URL(url).host);

/** One of the keys may be for something else too, so others want to hear of a change. */
export function VoiceNotes({ onChange }: { onChange: () => void }) {
  const { now: settings, send } = useServer<VoiceSettings>('/api/voice');
  /** The one that is being changed, or "new". */
  const [editing, edit] = useState<string | null>(null);
  /** Null where the phone cannot do it by itself. */
  const [onPhone, setOnPhone] = useState<boolean | null>(null);
  useEffect(() => {
    void phoneCanListen().then(async (can) => setOnPhone(can ? await usesPhone() : null));
  }, []);
  const choose = (phone: boolean) => {
    usePhone(phone);
    setOnPhone(phone);
  };
  const change = async (json: Record<string, unknown>, done: string) => {
    await send({ json });
    onChange();
    edit(null);
    toast(done);
  };
  // A server before version 0.12 keeps one, and does not say its name.
  const services: VoiceService[] = !settings ? [] : settings.services ?? (settings.hasKey || settings.ready ? [{ id: 'first', name: '', ...settings }] : []);
  const isOld = !!settings && !settings.services;
  const form = (service?: VoiceService) => (
    <ServiceForm
      key={service?.id ?? 'new'} service={service} isFirst={!services.length} close={services.length ? () => edit(null) : null}
      save={(changed) => change({ ...changed, ...(isOld ? {} : { id: service?.id ?? 'new' }) }, 'Saved. Say something in quick add to try it.')}
    />
  );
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
      {!settings && <NoAnswer now={settings} />}
      {services.map((s, i) => (editing === s.id ? form(s) : (
        <div className="entry" key={s.id}>
          <div className="what">
            <span>{s.name || hostOf(s.url)}</span>
            <small>{[s.name && hostOf(s.url), s.model, services.length > 1 && (i ? 'when the one above does not work' : 'comes first')].filter(Boolean).join('  ·  ')}</small>
            {s.problem && <small className="error">Last time: {s.problem}</small>}
          </div>
          {i > 0 && <button onClick={() => void change({ first: s.id }, `${s.name || hostOf(s.url)} comes first now`).catch(fail)}>Put first</button>}
          <button onClick={() => edit(s.id)}>Change</button>
          <button onClick={() => void change(isOld ? { url: s.url, model: s.model, key: '' } : { remove: s.id }, 'Removed').catch(fail)}>Remove</button>
        </div>
      )))}
      {settings && (!services.length || editing === 'new' ? form() : !isOld && editing === null && (
        <div className="buttons"><button onClick={() => edit('new')}>Add another key</button></div>
      ))}
    </>
  );
}

interface FormProps {
  service?: VoiceService;
  /** There is no other one yet. */
  isFirst: boolean;
  save: (service: Record<string, string>) => Promise<void>;
  close: (() => void) | null;
}

function ServiceForm({ service, isFirst, save, close }: FormProps) {
  const openai = !service || isOpenAI(service.url);
  return (
    <AskForm
      label="Save" close={close}
      send={async ({ key, ...rest }) => {
        if (!key && !service && !rest.url) throw new Error('Enter a key, or the address of another service');
        await save({ ...rest, ...(key ? { key } : {}) });
      }}
    >
      <label>{openai ? 'Key from OpenAI' : 'Key'}<input name="key" type="password" autoComplete="off" autoFocus={!isFirst} placeholder={service?.hasKey ? 'Saved on your server' : ''} /></label>
      {(!isFirst || service) && <label>Name, to tell them apart<input name="name" maxLength={60} autoComplete="off" defaultValue={service?.name} placeholder="Work" /></label>}
      <p>{openai ? 'Make one at platform.openai.com, under API keys. ' : ''}Recordings go from your server to {openai ? 'OpenAI' : 'this service'}, and are not kept here.</p>
      <details open={!openai}>
        <summary>Another service</summary>
        <div className="stack">
          <p>A Whisper server of your own works too, usually without a key. Leave both empty to go back to OpenAI.</p>
          <label>Address<input name="url" type="url" defaultValue={service?.url} placeholder="https://api.openai.com/v1" /></label>
          <label>Model<input name="model" defaultValue={service?.model} placeholder="gpt-transcribe" autoCapitalize="none" /></label>
        </div>
      </details>
    </AskForm>
  );
}
