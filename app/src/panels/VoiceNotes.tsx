import { useEffect, useState } from 'react';
import type { VoiceService, VoiceSettings } from '@swanflowy/core';
import { api } from '../data/engine.ts';
import { fail, toast } from '../ui.ts';
import { loadServices } from './Links.tsx';
import { phoneCanListen, usePhone, usesPhone } from '../voice.ts';

const isOpenAI = (url: string) => new URL(url).hostname === 'api.openai.com';
const hostOf = (url: string) => (isOpenAI(url) ? 'OpenAI' : new URL(url).host);

export function VoiceNotes() {
  const [settings, setSettings] = useState<VoiceSettings | null>(null);
  /** The one that is being changed, or "new". */
  const [editing, edit] = useState<string | null>(null);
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
  const send = async (json: Record<string, unknown>, done: string) => {
    try {
      setSettings(await api.json<VoiceSettings>('/api/voice', { json }));
      loadServices();
      edit(null);
      toast(done);
    } catch (error) {
      fail(error);
    }
  };
  // A server before version 0.12 keeps one, and does not say its name.
  const services: VoiceService[] = settings?.services ?? (settings && (settings.hasKey || settings.ready) ? [{ id: 'first', name: '', ...settings }] : []);
  const isOld = settings !== null && !settings.services;
  const form = (service?: VoiceService) => (
    <ServiceForm
      key={service?.id ?? 'new'} service={service} isFirst={!services.length} close={services.length ? () => edit(null) : undefined}
      save={(changed) => void send({ ...changed, ...(isOld ? {} : { id: service?.id ?? 'new' }) }, 'Saved. Say something in quick add to try it.')}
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
      {!settings && <p>The service can be set up when the server can be reached.</p>}
      {services.map((s, i) => (editing === s.id ? form(s) : (
        <div className="entry" key={s.id}>
          <div className="what">
            <span>{s.name || hostOf(s.url)}</span>
            <small>{[s.name && hostOf(s.url), s.model, services.length > 1 && (i ? 'when the one above does not work' : 'comes first')].filter(Boolean).join('  ·  ')}</small>
            {s.problem && <small className="error">Last time: {s.problem}</small>}
          </div>
          {i > 0 && <button onClick={() => void send({ first: s.id }, `${s.name || hostOf(s.url)} comes first now`)}>Put first</button>}
          <button onClick={() => edit(s.id)}>Change</button>
          <button onClick={() => void send(isOld ? { url: s.url, model: s.model, key: '' } : { remove: s.id }, 'Removed')}>Remove</button>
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
  save: (service: Record<string, string>) => void;
  close?: () => void;
}

function ServiceForm({ service, isFirst, save, close }: FormProps) {
  const openai = !service || isOpenAI(service.url);
  return (
    <form
      className="stack service"
      onSubmit={(e) => {
        e.preventDefault();
        const { key, ...rest } = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
        // Without a key there has to be an address of another service.
        if (!key && !service && !rest.url) return e.currentTarget.querySelector('input')!.focus();
        save({ ...rest, ...(key ? { key } : {}) });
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
      <div className="buttons">
        <button className="primary">Save</button>
        {close && <button type="button" onClick={close}>Cancel</button>}
      </div>
    </form>
  );
}
