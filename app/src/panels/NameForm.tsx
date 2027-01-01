import { useState } from 'react';

interface Props {
  /** What a screen reader calls the field, and what else it needs. */
  label: string;
  field?: React.ComponentProps<'input'>;
  recovery?: React.ReactNode;
  /** Claim a saved name before opening its field. */
  resume?: () => Promise<boolean>;
  /** What the button says that ends it. */
  act: string;
  done: (name: string) => void;
  cancel?: () => void;
  /** What is on the button that asks for the name. */
  children: React.ReactNode;
}

/** A button that asks for a name before it does something. Escape takes that back. */
export function NameForm({ label, field, act, done, cancel, recovery, resume, children }: Props) {
  const [isNaming, setNaming] = useState(false);
  const open = async () => {
    if (!resume || await resume()) setNaming(true);
  };
  if (!isNaming) return <button onClick={() => void open()}>{children}</button>;
  return (
    <>
      <form onSubmit={(e) => { e.preventDefault(); done(String(new FormData(e.currentTarget).get('name')).trim()); }}>
        <input name="name" required pattern=".*\S.*" title="A name" maxLength={60} autoFocus autoComplete="off" aria-label={label} onFocus={(e) => e.target.select()}
          onKeyDown={(e) => { if (e.key === 'Escape') { cancel?.(); setNaming(false); } }} {...field} />
        <button className="primary">{act}</button>
      </form>
      {recovery}
    </>
  );
}
