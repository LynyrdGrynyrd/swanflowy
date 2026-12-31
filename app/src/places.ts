import { GOALS, INBOX, NOTES, PRIVATE, VALUES } from '@swanflowy/core';
import { Book, CalendarRange, ChartColumn, Compass, Inbox, Lightbulb, LockKeyhole, NotebookText, Settings, Sun, Target, Trash2, type LucideIcon } from 'lucide-react';

export interface Place {
  name: string;
  to: string;
  icon: LucideIcon;
}

/** The pages there are, by the name in their address. */
export const PLACES = {
  outline: { name: 'Notes', to: '#/', icon: NotebookText },
  today: { name: 'Today', to: '#/today', icon: Sun },
  upcoming: { name: 'Upcoming', to: '#/upcoming', icon: CalendarRange },
  ideas: { name: 'Ideas', to: '#/ideas', icon: Lightbulb },
  journal: { name: 'Journal', to: '#/journal', icon: Book },
  trends: { name: 'Trends', to: '#/trends', icon: ChartColumn },
  trash: { name: 'Trash', to: '#/trash', icon: Trash2 },
  settings: { name: 'Settings', to: '#/settings', icon: Settings },
} satisfies Record<string, Place>;
export type Page = keyof typeof PLACES;

/** Lists with a place in the menu, and what they are for. The last ones are only there for who adds them. */
export const FIXED: Record<string, { icon: LucideIcon; about: string }> = {
  [INBOX]: { icon: Inbox, about: 'Quick notes and to-dos wait here until you move them to a list.' },
  [NOTES]: { icon: NotebookText, about: 'Start a list with a bullet. Open its dot to write inside it.' },
  [GOALS]: { icon: Target, about: 'What you want to get done, learn or become. The goals of your check-ins are on top.' },
  [VALUES]: { icon: Compass, about: 'What matters to you, by yourself or together with someone, to come back to when you decide something.' },
  [PRIVATE]: { icon: LockKeyhole, about: 'What your agents never see, whatever you let them see. It is not encrypted, so passwords belong in a password manager.' },
};
export const ADDED = [GOALS, VALUES, PRIVATE];
