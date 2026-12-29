import { useEffect, useState } from 'react';
import { connectClaude, describeMoment, type Access, type AgentList, type AgentRun, type LogEntry, type NewAgent, type UndoRun } from '@swanflowy/core';
import { reveal } from '../address.ts';
import { outline, api } from '../data/engine.ts';
import { fail, toast } from '../ui.ts';
import { AskForm, NoAnswer, useServer } from './Part.tsx';

const ACCESS: Record<Access, string> = { write: 'Read and change', add: 'Read and add', read: 'Only read' };
const MAY: Record<Access, string> = {
  read: 'Can read visible bullets and open their files.',
  add: 'Can also add bullets and take back its own changes.',
  write: 'Can also edit, move, complete and delete existing bullets.',
};
const day = (t: number) => describeMoment(t, false);

/** Only reachable over https from outside can claude.ai or ChatGPT find the server; programs at home can always. */
const isPublic = (address: string) => {
  const { protocol, hostname } = new URL(address);
  return protocol === 'https:' && !/^(localhost|[\d.]+|\[.*\]|.*\.(local|lan|home|internal|ts\.net))$/.test(hostname);
};

export function Agents() {
  const { now, load } = useServer<AgentList>('/api/agents');
  const [adding, setAdding] = useState(false);
  const [made, setMade] = useState<{ name: string; token: string } | null>(null);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [report, setReport] = useState('');
  const [undoing, setUndoing] = useState(false);
  const address = api.url || location.origin;
  // The log grows while an agent is at work.
  useEffect(() => {
    const timer = setInterval(load, 15_000);
    return () => clearInterval(timer);
  }, []);
  const send = (path: string, init: Parameters<typeof api.send>[1], message?: string) => api.send(path, init).then(() => {
    load();
    if (message) toast(message);
  }, fail);

  const create = async ({ name, access }: Record<string, string>) => {
    const { agent, token } = await api.json<NewAgent>('/api/agents', { json: { name, access } });
    setMade({ name: agent.name, token });
    setAdding(false);
    load();
  };

  const undoRun = async ({ agent, from, to, left }: AgentRun) => {
    setUndoing(true);
    try {
      const { undone } = await api.json<{ undone: number }>('/api/agents/undo', { json: { agent, from, to } satisfies UndoRun, timeout: 120_000 });
      const stay = left - undone;
      const result = [
        `Took back ${undone} ${undone === 1 ? 'change' : 'changes'} by ${agent}`,
        stay === 1 ? 'One stays, because it was changed since' : stay > 1 && `${stay} stay, because they were changed since`,
      ].filter(Boolean).join('. ');
      setReport(result);
      toast(result);
    } catch (error) {
      fail(error);
    } finally {
      setUndoing(false);
      load();
    }
  };
  const entry = (l: LogEntry) => (
    <div className="entry" key={l.n}>
      <button className="what" disabled={!l.node || !outline.get(l.node) || outline.isDeleted(l.node)} onClick={() => reveal(l.node!)}>
        <span>{l.what}</span>
        <small>{l.agent}  ·  {describeMoment(l.at)}</small>
      </button>
      {l.canUndo ? <button onClick={() => void send(`/api/agents/log/${l.n}/undo`, { method: 'POST' })}>Undo</button> : <small className="undone">Undone</small>}
    </div>
  );
  // A server that is older than this app only has the single entries.
  const runs = !now ? [] : now.runs ?? now.log.map((l): AgentRun => ({ agent: l.agent, from: l.n, to: l.n, since: l.at, at: l.at, count: 1, left: l.canUndo ? 1 : 0, log: [l] }));

  return (
    <>
      <p>Each agent or script gets its own key and signs what it adds. By default all agents can read your outline and open its files, except for the journal, moments and private pages. <i>Private</i> and <i>Newer versions</i> always stay hidden.</p>
      <p id="journal-access">Journal access includes daily plans, check-ins and moments. The same access applies there, including adding entries and recording check-ins for agents that may add. Turning access off cannot take back what they already read.</p>
      {!now ? <NoAnswer now={now} /> : now.agents.map((a) => (
        <div className="entry" key={a.id}>
          <div className="what">
            <span>{a.name}</span>
            <small>{[a.client && `signed in from ${a.client}`, a.seen ? `last used ${day(a.seen)}` : 'not used yet'].filter(Boolean).join('  ·  ')}</small>
            <label><input type="checkbox" aria-describedby="journal-access" checked={a.journal} onChange={(e) => void send(`/api/agents/${a.id}`, { json: { journal: e.target.checked } })} />May see the journal and moments</label>
            <small id={`may-${a.id}`}>{MAY[a.access]} {a.journal ? 'Journal shared.' : 'Journal hidden.'}</small>
          </div>
          <select aria-describedby={`may-${a.id}`} aria-label={`What ${a.name} may do`} value={a.access} onChange={(e) => void send(`/api/agents/${a.id}`, { json: { access: e.target.value } })}>
            {Object.entries(ACCESS).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          </select>
          <button onClick={() => void send(`/api/agents/${a.id}`, { method: 'DELETE' }, `${a.name} has no access any more`)}>Remove</button>
        </div>
      ))}
      {now && now.agents.some((a) => a.access === 'write') && (
        <p>Say “Sort my inbox, and ask me first” to one that may read and change. It suggests a place for each thing, and moves what you agree to.</p>
      )}

      {made && (
        <div className="banner">
          <p><b>{made.name} can connect now.</b> Copy what it needs; the key is not shown again.</p>
          <Copy label="Address (MCP)" text={`${address}/mcp`} />
          <Copy label="Key" text={made.token} />
          <Copy label="Claude Code" text={connectClaude(address, made.token)} />
          <Copy label="Script" text={`curl ${address}/api/v1/add -H "Authorization: Bearer ${made.token}" -H "Content-Type: application/json" -d '{"text":"Hello","kind":"todo"}'`} />
          <div className="buttons"><button onClick={() => setMade(null)}>Done</button></div>
        </div>
      )}
      {adding ? (
        <AskForm isBanner label="Create key" send={create} close={() => setAdding(false)}>
          <p>Give every agent or chat a key of its own: two that share one can overwrite each other’s newer words.</p>
          <label>Name<input name="name" required maxLength={60} autoFocus placeholder="Claude Code on the laptop" /></label>
          <fieldset>
            <legend>It may</legend>
            {(Object.entries(ACCESS) as [Access, string][]).map(([v, label]) => (
              <div key={v}>
                <label><input type="radio" name="access" value={v} aria-describedby={`role-${v}`} defaultChecked={v === 'add'} />{label}</label>
                <small id={`role-${v}`}>{MAY[v]}</small>
              </div>
            ))}
            <p>Journal access starts off. You can turn it on for this key after creating it.</p>
          </fieldset>
        </AskForm>
      ) : <div className="buttons"><button onClick={() => { setMade(null); setAdding(true); }}>New key</button></div>}
      <details className="connectors">
        <summary>Claude and ChatGPT apps</summary>
        <p>Add a custom connector with the address below. It brings you to a page here that asks for your password or a passkey. Claude can also take a key from here instead.</p>
        <Copy label="Address" text={`${address}/mcp`} />
        {!isPublic(address) && <p>They connect from the internet, so your server first needs a public https address. {address} only works for programs on your own network.</p>}
      </details>

      {runs.length > 0 && (
        <>
          <h4>What they did</h4>
          <p>Undo leaves later edits in place. It cannot recall a file or information an agent has already copied.</p>
          {report && <p>{report}</p>}
          {runs.slice(0, all ? undefined : 8).map((r) => (r.count === 1 ? entry(r.log[0]!) : (
            <div key={r.from}>
              <div className="entry">
                <button className="what" aria-expanded={open === r.from} onClick={() => setOpen(open === r.from ? null : r.from)}>
                  <span>{r.count} changes</span>
                  <small>{r.agent}  ·  {describeMoment(r.at)}</small>
                </button>
                {r.left ? <button disabled={undoing} onClick={() => void undoRun(r)}>{undoing ? 'Undoing…' : r.left < r.count ? `Undo the other ${r.left}` : 'Undo all'}</button> : <small className="undone">Undone</small>}
              </div>
              {open === r.from && (
                <div className="run">
                  {r.log.map(entry)}
                  {r.count > r.log.length && <p>and {r.count - r.log.length} before that</p>}
                </div>
              )}
            </div>
          )))}
          {!all && runs.length > 8 && <div className="buttons"><button onClick={() => setAll(true)}>Show more</button></div>}
        </>
      )}
    </>
  );
}

export function Copy({ label, text }: { label: string; text: string }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      setTimeout(() => setDone(false), 1500);
    } catch {
      toast('The browser did not allow copying. Select the text instead.');
    }
  };
  return (
    <div className="copy">
      <small>{label}</small>
      <code>{text}</code>
      <button type="button" onClick={() => void copy()} aria-label={`Copy ${label}`}>{done ? 'Copied' : 'Copy'}</button>
    </div>
  );
}
