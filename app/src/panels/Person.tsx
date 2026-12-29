import { useEffect, useState } from 'react';
import { Mail, Phone } from 'lucide-react';
import type { Contact } from '@swanflowy/core';
import { whoIs } from '../contacts.ts';

/** What the address book has of somebody who is mentioned, above the bullets that do. */
export function Person({ mention }: { mention: string }) {
  const [people, setPeople] = useState<Contact[]>([]);
  useEffect(() => void whoIs(mention).then(setPeople), [mention]);
  return people.map(({ name, phones, mails, birthday }, i) => (
    <section key={i} aria-label={name}>
      <p><b>{name}</b>{birthday && <> <small>Birthday {inWords(birthday)}</small></>}</p>
      <div className="chips">
        {phones.map(({ value, type }) => <a key={value} href={`tel:${value.replace(/[^\d+*#,;]/g, '')}`}><Phone size={14} />{label(value, type)}</a>)}
        {mails.map(({ value, type }) => <a key={value} href={`mailto:${encodeURIComponent(value).replace('%40', '@')}`}><Mail size={14} />{label(value, type)}</a>)}
      </div>
    </section>
  ));
}

const label = (value: string, type: string) => (type ? `${value} · ${type}` : value);
const inWords = ({ year, month, day }: NonNullable<Contact['birthday']>) =>
  new Date(year ?? 2024, month - 1, day).toLocaleDateString(undefined, { month: 'long', day: 'numeric', ...(year && { year: 'numeric' }) });
