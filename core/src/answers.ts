// What the server tells the app, besides the outline itself. Both sides use these, so they cannot drift apart.

/**
 * Which edits this version knows. Goes up when an older server would not understand a new one, or would show agents what
 * they are not to see. Version 7 adds tables.
 */
export const SYNC_VERSION = 7;

export const MIN_PASSWORD = 10;

/** GET /api/status, the only answer that needs no sign-in. */
export interface ServerStatus {
  app: string;
  version: string;
  /** The SYNC_VERSION of the server; absent in the first version. */
  sync?: number;
  setUp: boolean;
  signedIn: boolean;
  /** Whether a passkey belongs to the address that was asked. An older server does not say. */
  passkey?: boolean;
  /** Whether the password is not taken any more. */
  onlyPasskeys?: boolean;
}

/** A signed-in device. */
export interface Session {
  id: string;
  name: string;
  created: number;
  seen: number;
}
/** GET /api/sessions */
export type SessionList = (Session & { current: boolean })[];

/** A passkey, which signs in at the address where it was made. */
export interface Passkey {
  id: string;
  name: string;
  /** Such as "https://notes.example.com". */
  address: string;
  created: number;
  /** When it last signed in. */
  seen: number | null;
}
/** GET /api/passkeys, and what changing them answers. */
export interface PasskeyList {
  passkeys: Passkey[];
  /** Whether only passkeys are allowed. */
  only: boolean;
}
/** POST /api/passkeys/new: what the browser needs to make one. Bytes are in base64url. */
export interface PasskeyInvite {
  challenge: string;
  user: string;
  /** Numbers from the COSE registry, the best one first. */
  algorithms: number[];
  /** Those that are there already for this address. */
  exclude: string[];
}

/** What an agent may do. Each level includes the ones before it. */
export type Access = 'read' | 'add' | 'write';

/** What connects Claude Code: in every folder, not only in the one where it is run. */
export const connectClaude = (address: string, key: string) =>
  `claude mcp add --scope user --transport http swanflowy ${address}/mcp --header "Authorization: Bearer ${key}"`;

export interface Agent {
  id: string;
  name: string;
  access: Access;
  /** Whether it can see the journal, which is hidden from agents otherwise. */
  journal: boolean;
  /** Where it signed in from, such as "claude.ai"; null when it was given a key. */
  client: string | null;
  created: number;
  seen: number | null;
}

/** Something an agent did. */
export interface LogEntry {
  n: number;
  at: number;
  agent: string;
  what: string;
  node: string | null;
  canUndo: boolean;
}

/** What one agent did without a long pause. */
export interface AgentRun {
  agent: string;
  /** The first and the last of its entries in the log, and when they were. */
  from: number;
  to: number;
  since: number;
  at: number;
  count: number;
  /** How many of them can still be undone. */
  left: number;
  /** The latest ones, newest first. */
  log: LogEntry[];
}

/** GET /api/agents. Servers before 0.9.1 have no `runs`, and apps before it only know the `log`. */
export interface AgentList {
  agents: Agent[];
  log: LogEntry[];
  runs?: AgentRun[];
}
/** POST /api/agents/undo: takes back all that is left of one run. */
export type UndoRun = Pick<AgentRun, 'agent' | 'from' | 'to'>;
/** POST /api/agents. The key is shown once, and never again. */
export interface NewAgent {
  agent: Agent;
  token: string;
}

/** A service that turns speech into text, without the key itself. */
export interface VoiceService {
  id: string;
  /** What the owner calls it, to tell two keys for the same service apart. */
  name: string;
  url: string;
  model: string;
  hasKey: boolean;
  /** What went wrong the last time. */
  problem?: string;
}

/**
 * GET and POST /api/voice: the services in the order in which they are tried. Before version 0.12 there was only one;
 * what it was is still there, for older apps.
 */
export interface VoiceSettings {
  url: string;
  model: string;
  hasKey: boolean;
  /** Whether there is one that can be used. */
  ready: boolean;
  services?: VoiceService[];
}

/** The apps of the owner in which something is looked up, to link it. */
export const LOOK_UPS = { paperless: 'Paperless', mealie: 'Mealie', homebox: 'Homebox', linkding: 'Linkding' } as const;
export type LookUpId = keyof typeof LOOK_UPS;
export const LOOK_UP_IDS = Object.keys(LOOK_UPS) as LookUpId[];

/**
 * GET and POST /api/services: what the server may open that is not its own. Servers before version 0.17 don't have
 * Paperless, and those before 0.26 none of the other look-ups.
 */
export interface Services extends Partial<Record<LookUpId, LookUpSettings>> {
  /** Whether it looks up what the pages are called that are saved as ideas. */
  titles: boolean;
  /** Whether it then has OpenAI write a tag and a line about the page, and whether there is a key for that. */
  tags?: boolean;
  canTag?: boolean;
  /** What went wrong with that the last time. */
  problem?: string;
  weather?: WeatherSettings;
  /** POST takes `{ url, key }`, or null to forget it. Without a key the one that is there stays. The look-ups are the same. */
  lubelogger?: LubeLoggerSettings;
}

export interface LookUpSettings {
  /** Empty when there is none. */
  url: string;
  hasKey: boolean;
}

/** GET /api/services/documents?in=mealie&q=… has a list of these: what is found there. Without `in`, and before version 0.26, that is Paperless. */
export interface FoundThing {
  title: string;
  /** The day that is on it, "2026-12-25", or empty. */
  created: string;
  /** Its page there. For a bookmark, the page that it is of. */
  url: string;
}

/**
 * GET /api/push, and POST with what the browser's `PushSubscription` says, the time zone as `zone`, and `ahead`, how many
 * minutes earlier it reminds as well.
 */
export interface PushStatus {
  /** What a browser has to ask for, so that only this server can send it something. */
  key: string;
  /** Whether this device gets its reminders from the server too. */
  on: boolean;
  /** Why the last one did not arrive. */
  problem?: string;
}

/** The LubeLogger that fill-ups are handed on to. */
export interface LubeLoggerSettings {
  /** Empty when there is none. */
  url: string;
  hasKey: boolean;
  /** The cars there. */
  vehicles: { id: number; name: string }[];
  /** What went wrong the last time. */
  problem?: string;
}

export interface WeatherSettings {
  /** The place of which the journal gets the weather; null while that is off. */
  place: string | null;
  /** What went wrong the last time. */
  problem?: string;
}

/** GET /api/services/places?name=… has a list of these, and POST /api/services takes one as `weather`, or null to turn it off. */
export interface Place {
  /** "Springfield, Illinois, United States" */
  name: string;
  latitude: number;
  longitude: number;
  /** "America/Chicago" */
  timezone: string;
}

/** A calendar that is read, without its address: whoever has that sees all of it. */
export interface CalendarSource {
  id: string;
  name: string;
  /** Where it is. */
  host: string;
  /** When it was read last; null when it was not since the server started. */
  read: number | null;
  /** What went wrong the last time. */
  problem?: string;
}
/** GET and POST /api/calendars: `{ name, address }` adds one, `{ remove }` takes one away. */
export type CalendarList = CalendarSource[];

export interface Appointment {
  /** The calendar it is in. */
  calendar: string;
  title: string;
  place?: string;
  /** A moment, or a day like "2026-12-25" when it has no time. One like "2026-12-25 09:00" is at that time wherever you are. */
  start: number | string;
  /** The first moment, or the first day, on which it is over. */
  end: number | string;
}
/** GET /api/appointments?from=2026-12-25&to=2027-01-22: at least what is on from one day to the other, in any time zone, and in no order. */
export interface Appointments {
  calendars: CalendarList;
  appointments: Appointment[];
  /** Whether events can be added to the owner's Google Calendar. False when they did not allow that there; missing without Google, and from a server before version 0.23. */
  adds?: boolean;
}

/**
 * How the sign-in with Google is. POST /api/google with `{ id, secret }` answers with the `{ address }` at Google that goes on
 * with it; DELETE ends it. The secret and the key never come back.
 */
export interface GoogleSettings {
  /** Where Google has to send the owner back to, when it is set up from the address that is open. */
  back: string;
  /** The same of the last time that it worked; missing when it is not connected. */
  connected?: string;
  /** Whether there is a client ID with its secret. */
  hasClient: boolean;
  /** How many contacts there are, and when they were read last; null when they were not since the server started. */
  count: number;
  read: number | null;
  problem?: string;
  /** What the owner allowed at Google: nothing while it is not connected. Missing from a server before version 0.23, which knows only contacts. */
  may?: GoogleMay[];
}
/** What Swanflowy may do at Google: read the contacts, add events to the calendar. */
export type GoogleMay = 'contacts' | 'events';

/** POST /api/google/events: adds an event to the owner's main calendar there. */
export interface NewEvent {
  /** Made on the device: 32 of 0-9 and a-f. Asking again with the same one makes no second event, but changes the first to what is asked for then. */
  id: string;
  title: string;
  /** Moments or days, as in an appointment. */
  start: number | string;
  end: number | string;
  /** The time zone of the device, such as "America/New_York". */
  zone: string;
}

/** Somebody in the owner's address book. */
export interface Contact {
  name: string;
  /** The first name, when that is known apart. It can be two words. */
  first?: string;
  phones: Reach[];
  mails: Reach[];
  /** Without the year when nobody told it. */
  birthday?: { year?: number; month: number; day: number };
}
/** A number or an address, and what for, such as "Work". */
export interface Reach { value: string; type: string }
/** GET /api/contacts: null without Google. When `read` is null, the server could not read them since it started, and does not know them. */
export type Contacts = { read: number | null; contacts: Contact[] } | null;

/** "Done" on a notification, while the app was closed. */
export interface Answered {
  /** The reminder: its bullet and its time. */
  id: string;
  at: string;
  /** When it was pressed, and what the clock said there: the server may be in another time zone. */
  time: number;
  now: string;
}

/** GET /api/versions/<bullet>: what it has said, the newest first. */
export interface Version {
  /** When it was written. */
  at: number;
  text: string;
  note: string;
}

/** GET /api/backups */
export interface BackupStatus {
  /** When the last one was made on the server itself. */
  made: number | null;
  /** The second place, and when it last had everything. */
  second: { copied: number | null } | null;
  /** What the owner has to look at; null when all is well. */
  problem: string | null;
}
