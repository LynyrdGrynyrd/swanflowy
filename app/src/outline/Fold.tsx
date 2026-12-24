import { useEffect, useState } from 'react';

/** A part of a page that can be folded away. What is in it is only drawn when it is open. */
export function Fold({ title, unfolded = false, className, children }: { title: React.ReactNode; unfolded?: boolean; className?: string; children: () => React.ReactNode }) {
  const [open, setOpen] = useState(unfolded);
  useEffect(() => { if (unfolded) setOpen(true); }, [unfolded]);
  return (
    <details className={className} open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{title}</summary>
      {open && children()}
    </details>
  );
}
