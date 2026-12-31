import { useEffect } from 'react';
import { Mail, Phone } from 'lucide-react';
import { contactsAt, type Contact } from '@swanflowy/core';
import { known } from '../appointments.ts';
import { ready } from '../contacts.ts';
import { useStore } from '../store.ts';

/** What the address book has of somebody who is mentioned, above the bullets that do. */
export function Person({ mention, moments = false }: { mention: string; moments?: boolean }) {
  const contacts = useStore(known, (s) => s.contacts);
  useEffect(() => void ready(), [mention]);
  return contactsAt(contacts ?? [], mention).map(({ name, phones, mails, birthday }, i) => (
    <section key={i} aria-label={name}>
      <p><b>{name}</b>{birthday && <> <small>Birthday {inWords(birthday)}</small></>}</p>
      <div className="chips">
        {phones.map(({ value, type }) => <a key={value} href={dial(value)}><Phone size={14} />{label(value, type)}</a>)}
        {!moments && mails.map(({ value, type }) => <a key={value} href={`mailto:${encodeURIComponent(value).replace('%40', '@')}`}><Mail size={14} />{label(value, type)}</a>)}
      </div>
    </section>
  ));
}

/** The number for the phone, which dials an extension after a pause. Nothing for one with words in it, such as 1-800-FLOWERS, or other digits. */
function dial(value: string) {
  const [, number = '', extension] = value.toLowerCase().match(/^((?:\d|[^\p{L}\p{N}])*?)(?:(?:extension|ext|x)[^\p{L}\p{N}]*(\d+)[^\p{L}\p{N}]*)?$/u) ?? [];
  const digits = number.replace(/[^\d+*#,;]/g, '');
  return digits ? `tel:${digits}${extension ? `,${extension}` : ''}` : undefined;
}
const label = (value: string, type: string) => (type ? `${value} · ${type}` : value);
const inWords = ({ year, month, day }: NonNullable<Contact['birthday']>) =>
  new Date(year ?? 2024, month - 1, day).toLocaleDateString(undefined, { month: 'long', day: 'numeric', ...(year && { year: 'numeric' }) });
