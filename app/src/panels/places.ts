import { Book, CalendarRange, House, Lightbulb, Settings, Sun, Trash2, type LucideIcon } from 'lucide-react';
import type { Page } from '../ui.ts';

export interface Place {
  name: string;
  to: string;
  icon: LucideIcon;
}

/** The pages there are, by the name in their address. */
export const PLACES: Record<Page, Place> = {
  outline: { name: 'Home', to: '#/', icon: House },
  today: { name: 'Today', to: '#/today', icon: Sun },
  upcoming: { name: 'Upcoming', to: '#/upcoming', icon: CalendarRange },
  ideas: { name: 'Ideas', to: '#/ideas', icon: Lightbulb },
  journal: { name: 'Journal', to: '#/journal', icon: Book },
  trash: { name: 'Trash', to: '#/trash', icon: Trash2 },
  settings: { name: 'Settings', to: '#/settings', icon: Settings },
};
