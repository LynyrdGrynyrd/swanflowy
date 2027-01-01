import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ExternalLink, FileText, X } from 'lucide-react';
import { nodeLink } from '@swanflowy/core';
import { linkProps } from '../address.ts';
import { outline, sync, useOutlineVersion } from '../data/engine.ts';
import { hasMod } from '../keys.ts';
import { openLink } from '../outline/links.ts';
import { nameOf, pathOf } from '../outline/names.ts';
import { inPieces } from '../pieces.ts';
import { ui, usesTouch } from '../ui.ts';
import { Veil } from '../Veil.tsx';
import { findingLinks, type LinkKind, type WrittenLink } from './findLinks.ts';
import './AllLinks.css';

const close = () => ui.set({ allLinks: false });
const sourceOf = (id: string) => [pathOf(id), nameOf(id)].filter(Boolean).join(' › ');

export function AllLinks() {
  const [kind, setKind] = useState<LinkKind>('web');
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const version = useOutlineVersion();
  useEffect(() => sync.subscribe(() => { if (sync.get().state === 'signed-out') close(); }), []);
  return (
    <Veil close={close}>
      <div className="dialog all-links" role="dialog" aria-label="Links" onKeyDown={(e) => {
        if (hasMod(e) && e.key.toLowerCase() === 'f') {
          e.preventDefault();
          e.stopPropagation();
          input.current?.focus();
          input.current?.select();
        }
      }}>
        <div className="heading">
          <h2>Links</h2>
          <button className="icon" aria-label="Close" onClick={close}><X size={19} /></button>
        </div>
        <div role="group" aria-label="Link type">
          <button aria-pressed={kind === 'web'} onClick={() => setKind('web')}>Web</button>
          <button aria-pressed={kind === 'outline'} onClick={() => setKind('outline')}>In this outline</button>
        </div>
        <input ref={input} type="search" aria-label="Search links" placeholder={kind === 'web' ? 'Label, site or bullet' : 'Label or bullet'}
          autoFocus={!usesTouch()} autoCapitalize="none" value={query} onChange={(e) => setQuery(e.target.value)} />
        {/* Discard the previous list immediately, including words just moved to Private. */}
        <Results key={version + kind + query} kind={kind} query={query} />
      </div>
    </Veil>
  );
}

const BATCH = 60;

function Results({ kind, query }: { kind: LinkKind; query: string }) {
  const [links, setLinks] = useState<WrittenLink[]>();
  const [limit, setLimit] = useState(BATCH);
  useEffect(() => inPieces(findingLinks(outline, kind, query, sourceOf), setLinks), [kind, query]);
  const empty = query.trim() ? 'No matching links.' : kind === 'web' ? 'No web links yet.' : 'No links in this outline yet.';
  return <>
    <p className="hint" role="status">{!links ? 'Looking…' : !links.length ? empty : links.length === 1 ? '1 link' : links.length + ' links'}</p>
    {!!links?.length && (
      <div className="matches">
        <ul>{links.slice(0, limit).map((row, i) => <Result key={i} {...row} />)}</ul>
        {links.length > limit && <button className="plain" onClick={() => setLimit(limit + BATCH)}>Show more</button>}
      </div>
    )}
  </>;
}

function Result({ id, label, host, source, note, href, count }: WrittenLink) {
  const name = <><b>{label}</b>{count > 1 && <small>×{count}</small>}{host && host !== label && <small>{host}</small>}</>;
  const action = <><span className="unseen">Open link </span>{name}<span className="unseen"> from {source}</span></>;
  return (
    <li>
      {!href ? <div className="destination">{name}<small>Unavailable</small></div> : host
        ? <button className="destination" onClick={() => openLink(href)}>{action}<ExternalLink size={16} /></button>
        : <a className="destination" {...linkProps(href)}>{action}<ArrowRight size={16} /></a>}
      <a className="source" {...linkProps(nodeLink(id))}>
        <FileText size={15} />
        <span>
          <span className="unseen">Open source </span>{source}
          {note && <small>{note}</small>}
          <span className="unseen"> for {label}</span>
        </span>
      </a>
    </li>
  );
}
