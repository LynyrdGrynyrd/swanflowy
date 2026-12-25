import { GOALS, INBOX, NOTES, PRIVATE, VALUES } from '@swanflowy/core';
import { Book, CalendarRange, ChartColumn, Compass, House, Inbox, Lightbulb, LockKeyhole, NotebookText, Settings, Sun, Target, Trash2, type LucideIcon } from 'lucide-react';

export interface Place {
  name: string;
  to: string;
  icon: LucideIcon;
}

/** The pages there are, by the name in their address. */
export const PLACES = {
  outline: { name: 'Home', to: '#/', icon: House },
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
  [INBOX]: { icon: Inbox, about: 'To-dos that you write down in a hurry wait here, until you move them to a list of your own.' },
  [NOTES]: { icon: NotebookText, about: 'What you write down, say or share as a note comes here, and so do the notes of your agents.' },
  [GOALS]: { icon: Target, about: 'What you want to get done, learn or become. The goals of your check-ins are on top.' },
  [VALUES]: { icon: Compass, about: 'What matters to you, by yourself or together with someone, to come back to when you decide something.' },
  [PRIVATE]: { icon: LockKeyhole, about: 'What your agents never see, whatever you let them see. It is not encrypted, so passwords belong in a password manager.' },
};
export const ADDED = [GOALS, VALUES, PRIVATE];
