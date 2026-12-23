import { useEffect, useState } from 'react';
import { outline, api } from '../data/engine.ts';
import { reveal } from '../address.ts';
import { toast } from '../ui.ts';

type Access = 'read' | 'add' | 'write';
interface Agent { id: string; name: string; access: Access; client: string | null; created: number; seen: number | null }
interface LogEntry { n: number; at: number; agent: string; what: string; node: string | null; canUndo: boolean }

const ACCESS: Record<Access, string> = { write: 'Read and change', add: 'Read and add', read: 'Only read' };
const fail = (e: unknown) => toast(e instanceof Error ? e.message : 'That didn’t work');
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { dateStyle: 'medium' });

/** Only reachable over https from outside can claude.ai or ChatGPT find the server; programs at home can always. */
const isPublic = (address: string) => {
  const { protocol, hostname } = new URL(address);
  return protocol === 'https:' && !/^(localhost|[\d.]+|\[.*\]|.*\.(local|lan|home|internal|ts\.net))$/.test(hostname);
};

export function Agents() {
  const [state, setState] = useState<{ agents: Agent[]; log: LogEntry[] } | null>(null);
  const [adding, setAdding] = useState(false);
  const [made, setMade] = useState<{ name: string; token: string } | null>(null);
  const [all, setAll] = useState(false);
  const address = api.url || location.origin;
  const load = () => void api.json<{ agents: Agent[]; log: LogEntry[] }>('/api/agents').then(setState, () => setState(null));
  // The log grows while an agent is at work.
  useEffect(() => {
    load();
    const timer = setInterval(load, 15_000);
    return () => clearInterval(timer);
  }, []);
  const send = (path: string, init: Parameters<typeof api.send>[1]) => api.send(path, init).then(load, fail);

  const create = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    try {
      const { agent, token } = await api.json<{ agent: Agent; token: string }>('/api/agents', { json: { name: data.get('name'), access: data.get('access') } });
      setMade({ name: agent.name, token });
      setAdding(false);
      load();
    } catch (error) {
      fail(error);
    }
  };

  return (
    <section>
      <h2>Agents</h2>
      <p>Let AI agents and scripts work with your outline. Each gets access of its own, puts its name on what it adds, and can be undone below.</p>
      {!state && <p>The list is available when the server can be reached.</p>}
      {state?.agents.map((a) => (
        <div className="entry" key={a.id}>
          <div className="what">
            <span>{a.name}</span>
            <small>{[a.client && `signed in from ${a.client}`, a.seen ? `last used ${day(a.seen)}` : 'not used yet'].filter(Boolean).join('  ·  ')}</small>
          </div>
          <select aria-label={`What ${a.name} may do`} value={a.access} onChange={(e) => void send(`/api/agents/${a.id}`, { json: { access: e.target.value } })}>
            {Object.entries(ACCESS).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          </select>
          <button onClick={() => void send(`/api/agents/${a.id}`, { method: 'DELETE' }).then(() => toast(`${a.name} has no access any more`))}>Remove</button>
        </div>
      ))}

      {made && (
        <div className="banner">
          <p><b>{made.name} can connect now.</b> Copy what it needs; the key is not shown again.</p>
          <Copy label="Address (MCP)" text={`${address}/mcp`} />
          <Copy label="Key" text={made.token} />
          <Copy label="Claude Code" text={`claude mcp add --transport http swanflowy ${address}/mcp --header "Authorization: Bearer ${made.token}"`} />
          <Copy label="Script" text={`curl ${address}/api/v1/add -H "Authorization: Bearer ${made.token}" -H "Content-Type: application/json" -d '{"text":"Hello","kind":"todo"}'`} />
          <div className="buttons"><button onClick={() => setMade(null)}>Done</button></div>
        </div>
      )}
      {adding ? (
        <form className="stack banner" onSubmit={(e) => void create(e)}>
          <label>Name<input name="name" required maxLength={60} autoFocus placeholder="Claude Code on the laptop" /></label>
          <fieldset>
            <legend>It may</legend>
            {(Object.entries(ACCESS) as [Access, string][]).map(([v, label]) => <label key={v}><input type="radio" name="access" value={v} defaultChecked={v === 'write'} />{label}</label>)}
          </fieldset>
          <div className="buttons"><button className="primary">Create key</button><button type="button" onClick={() => setAdding(false)}>Cancel</button></div>
        </form>
      ) : <div className="buttons"><button onClick={() => { setMade(null); setAdding(true); }}>New key</button></div>}
      <details className="connectors">
        <summary>Claude and ChatGPT apps</summary>
        <p>These need no key. Add a custom connector with the address below; it brings you to a page here that asks for your password.</p>
        <Copy label="Address" text={`${address}/mcp`} />
        {!isPublic(address) && <p>They connect from the internet, so your server first needs a public https address. {address} only works for programs on your own network.</p>}
      </details>

      {state !== null && state.log.length > 0 && (
        <>
          <h3>What they did</h3>
          {state.log.slice(0, all ? undefined : 8).map((l) => (
            <div className="entry" key={l.n}>
              <button className="what" disabled={!l.node || !outline.get(l.node) || outline.isDeleted(l.node)} onClick={() => reveal(l.node!)}>
                <span>{l.what}</span>
                <small>{l.agent}  ·  {new Date(l.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</small>
              </button>
              {l.canUndo ? <button onClick={() => void send(`/api/agents/log/${l.n}/undo`, { method: 'POST' })}>Undo</button> : <small className="undone">Undone</small>}
            </div>
          ))}
          {!all && state.log.length > 8 && <div className="buttons"><button onClick={() => setAll(true)}>Show more</button></div>}
        </>
      )}
    </section>
  );
}

function Copy({ label, text }: { label: string; text: string }) {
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
