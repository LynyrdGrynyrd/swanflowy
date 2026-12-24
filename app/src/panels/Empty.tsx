import type { LucideIcon } from 'lucide-react';

/** What a page says when there is nothing on it. */
export const Empty = ({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: React.ReactNode }) => (
  <div className="empty">
    <Icon size={26} strokeWidth={1.6} aria-hidden />
    <strong>{title}</strong>
    {children && <p>{children}</p>}
  </div>
);
