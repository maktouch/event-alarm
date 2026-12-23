// Event Alarm's data: the calendar's coming occurrences, the rules that say which of
// them ring, the trip to each one, and the alarms set from that plan.
//
// - An alarm rings at start - travel time - the time to get ready. Travel time is the
//   person's own number for a series, else Apple Maps' estimate from where they leave
//   from (modules/apple/Travel.swift), else a straight-line estimate, else the default.
// - Where they leave from is one place (Settings), which a single event can replace with
//   its own (`from`): a meeting on a trip leaves from the hotel, not from home.
// - A calendar, or a whole account, can be turned off (Settings, Calendars): its events are
//   not shown and set no alarm. What is off is kept, so a calendar added later starts on.
// - `loadAgenda` only reads: it says what should be set and whether that differs from
//   what the last sync set (`dirty`). `syncAlarms` makes the difference up.
// - An alarm that is ringing, snoozed or paused is the person's: a sync leaves it alone.
//   `loadSnoozed` lists the snoozed ones and `stopAlarm` ends one, since the countdown iOS
//   draws for a snooze has no button of its own.
// - The alarms are set by the app's own Swift (modules/apple/Alarms.swift, AlarmKit), not
//   @exact/alarms, which refuses to set one in a background wake. So a wake syncs as an
//   open app does. Where there are no alarms (the web), the ledger alone is kept.
import type { Answer, NativeModule, Result, Sources, Storage } from './app.contract.d.ts';
import { calendarEvents, calendars } from '@exact/calendar';
import { geocode, reverseGeocode } from '@exact/geocoding';
import { showNotification } from '@exact/notifications';

const FILE = 'app:/data/state.json';
export const grants = [
  'device.alarms alarmsPurpose',
  'device.calendar calendarPurpose',
  'device.geolocation locationPurpose',
  'device.notifications notificationsPurpose',
  'device.background-sync',
  'device.periodic-background-sync',
  `fs.read ${FILE}`,
  `fs.write ${FILE}`,
].join('\n');

const MIN = 60_000, DAY = 86_400_000;
/** How far ahead events are read and alarms set. */
const HORIZON_DAYS = 14;
/** The most alarms kept set at once, nearest first. */
const MAX_ALARMS = 40;
/** The most trips one sync asks Maps for: a wake has 30 s. */
const TRIPS_PER_SYNC = 6;
/** A trip is asked again after this long, a failed one sooner. */
const TRIP_AGE = 30 * DAY, FAILED_TRIP_AGE = DAY;
/** How long before a sync that could not set an alarm is tried again. */
const RETRY = 5 * MIN;

type Agenda = Result<'loadAgenda'>;
type Ev = Agenda['days'][number]['events'][number];
type Mode = 'drive' | 'walk' | 'transit';
type Place = { lat: number; lon: number; label: string };
type Trip = { minutes: number; from: 'maps' | 'estimate' | 'failed'; at: number };
type Saved = {
  /** `sound`: `default` (the system's alarm sound) or a file of assets/sounds, by its name. */
  settings: { bufferMin: number; snoozeMin: number; sound: string; defaultTravelMin: number; mode: Mode; auto: boolean; home: Place | null };
  /** The calendars turned off, by id, and the accounts turned off whole, by name. */
  calendarsOff: string[];
  accountsOff: string[];
  /** An occurrence set by hand: its key, and its start so a past one can be dropped. */
  one: Record<string, { on: boolean; at: number }>;
  /** A series (or a single event) set by hand. */
  series: Record<string, boolean>;
  /** A series' travel time in minutes, set by hand. */
  manual: Record<string, number>;
  /** Where one occurrence leaves from instead of `settings.home`, by its key. */
  from: Record<string, Place>;
  /** The places set that way lately, the newest first: an event's choices. */
  places: Place[];
  /** The trip from a place to a location's text, by `tripKey`. */
  trips: Record<string, Trip>;
  /** What the last sync set: an alarm's tag, its time and its snooze. */
  ledger: Record<string, { at: number; snooze: number; title: string; sound?: string }>;
  /** The plan the last sync brought the alarms to. */
  syncedSig: string;
  /** A plan a sync tried and could not finish, and when: it is tried again after `RETRY`, not at once. */
  triedSig: string;
  triedAt: number;
  notifiedSig: string;
};
type Occurrence = { key: string; series: string; calendar: string; title: string; start: number; end: number; allDay: boolean; location: string; recurring: boolean };

const fresh = (): Saved => ({
  settings: { bufferMin: 10, snoozeMin: 5, sound: 'default', defaultTravelMin: 20, mode: 'drive', auto: true, home: null },
  calendarsOff: [], accountsOff: [], one: {}, series: {}, manual: {}, from: {}, places: [], trips: {}, ledger: {}, syncedSig: '', triedSig: '', triedAt: 0, notifiedSig: '',
});

let memory: Saved | null = null; // the file is what survives a launch

async function load(storage: Storage): Promise<Saved> {
  if (!memory) {
    memory = await storage.fs.readFile(FILE).then(
      (bytes) => ({ ...fresh(), ...(JSON.parse(new TextDecoder().decode(bytes)) as Partial<Saved>) }),
      (e) => { if (e.code === 'ENOENT') return fresh(); throw e; }); // no file yet; 'bake' (the build) passes through
    memory.settings = { ...fresh().settings, ...memory.settings };
  }
  return memory;
}
async function save(storage: Storage, next: Saved): Promise<void> {
  await storage.fs.atomicWriteFile(FILE, new TextEncoder().encode(JSON.stringify(next)));
  memory = next;
}

/** A short, URL-safe name for a long identifier (two FNV-1a rounds, base 36). */
function short(text: string): string {
  let a = 0x811c9dc5, b = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193);
    b = Math.imul(b ^ text.charCodeAt(text.length - 1 - i), 0x811c9dc5);
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

const codeOf = (e: unknown) => (e as { code?: string })?.code ?? '';
// A day is the person's: `offset` is their zone's minutes east of UTC, as the view formats with.
const localDayStart = (ms: number, offset: number) => Math.floor((ms + offset * MIN) / DAY) * DAY - offset * MIN;
const dayKey = (ms: number, offset: number) => new Date(ms + offset * MIN).toISOString().slice(0, 10);

// ---- the calendar

type Cal = { id: string; title: string; color: string; account: string };

/** Sample calendars, for a device with none (the web). */
const SAMPLE_CALENDARS: Cal[] = [
  { id: 'home', title: 'Home', color: '#3b82f6', account: 'iCloud' },
  { id: 'fitness', title: 'Fitness', color: '#10b981', account: 'iCloud' },
  { id: 'birthdays', title: 'Birthdays', color: '#8e8e93', account: 'Other' },
];
const SAMPLE_CALENDAR_OF: Record<string, string> = { boxing: 'fitness', gym: 'fitness', birthday: 'birthdays' };

/** Sample occurrences, for a device with no calendar (the web): the same shapes, from `now`'s day. */
function sample(now: number, offset: number): Occurrence[] {
  const day = localDayStart(now, offset);
  const at = (days: number, hour: number, minute = 0) => day + days * DAY + (hour * 60 + minute) * MIN;
  // Keys a person can read, so a test names its row: `gym-3` is the Gym three days on.
  const one = (id: string, title: string, start: number, minutes: number, location: string, days = -1, allDay = false): Occurrence =>
    ({ key: days < 0 ? id : `${id}-${days}`, series: id, calendar: SAMPLE_CALENDAR_OF[id] ?? 'home', title, start, end: start + minutes * MIN, allDay, location, recurring: days >= 0 });
  const list: Occurrence[] = [];
  for (const days of [0, 7]) list.push(one('boxing', 'Boxing', at(days, 18), 90, 'Underdog Boxing Gym, 1 Main St', days));
  for (const days of [1, 3, 5, 8, 10, 12]) list.push(one('gym', 'Gym', at(days, 7), 60, 'City Fitness, 40 Park Ave', days));
  list.push(one('lunch', 'Lunch with Ana', at(1, 12, 30), 60, ''));
  list.push(one('dentist', 'Dentist', at(2, 9, 30), 60, 'Smile Dental, 200 Oak Ave'));
  list.push(one('birthday', 'Mom’s Birthday', at(3, 0), 24 * 60, '', -1, true));
  return list.filter((o) => o.end > now).sort((a, b) => a.start - b.start);
}

/** Sample places, for a device with no geocoder (the web), so a trip is planned there too: two
 * addresses to leave from, and the sample events' locations. */
const SAMPLE_PLACES: Record<string, [lat: number, lon: number]> = {
  '100 queen st w': [43.6529, -79.3849],
  'airport hotel': [43.6777, -79.6248],
  'underdog boxing gym, 1 main st': [43.688, -79.301],
  'city fitness, 40 park ave': [43.665, -79.41],
  'smile dental, 200 oak ave': [43.658, -79.36],
};

/** Every calendar's occurrences, whether its calendar is on or not: `visible` says which are shown. */
type Read = { demo: boolean; calendars: Cal[]; occurrences: Occurrence[] };

/** The calendars iOS has on the phone, each with its account's name (`Other`: Birthdays, a subscription). */
async function listCalendars(): Promise<Cal[]> {
  return (await calendars({})).calendars.map((c) => ({ id: c.id, title: c.title.trim() || 'Calendar', color: c.color, account: c.source.trim() || 'Other' }));
}

/** Every occurrence from `now` for the horizon. A device with no calendar (`has` false) answers samples. */
async function readCalendar(now: number, offset: number, has: boolean): Promise<Read> {
  const occurrences: Occurrence[] = [], samples = (): Read => ({ demo: true, calendars: SAMPLE_CALENDARS, occurrences: sample(now, offset) });
  let list: Cal[] = [];
  if (!has) return samples();
  try {
    list = await listCalendars();
    let after: string | undefined, pages = 0;
    do {
      const page = await calendarEvents({ start: now, end: localDayStart(now, offset) + (HORIZON_DAYS + 1) * DAY, limit: 500, after });
      for (const e of page.events) {
        if (e.status === 'cancelled' || e.utcStart == null || e.utcEnd == null) continue;
        const id = e.uid ?? e.id ?? `${e.title}@${e.utcStart}`;
        occurrences.push({
          key: short(`${id}@${e.recurrenceId ?? ''}`), series: short(`series:${id}`), calendar: e.calendarId ?? '', title: e.title.trim() || 'Event',
          start: e.utcStart, end: e.utcEnd, allDay: e.showWithoutTime,
          location: (e.location ?? '').split('\n').map((l) => l.trim()).filter(Boolean).join(', '),
          recurring: e.recurrenceId != null,
        });
      }
      after = page.next ?? undefined;
      pages++;
    } while (after && pages < 10);
  } catch (e) {
    if (codeOf(e) === 'NotSupportedError') return samples();
    throw e;
  }
  return { demo: false, calendars: list, occurrences: occurrences.filter((o) => o.end > now).sort((a, b) => a.start - b.start) };
}

/** Whether a calendar is on: neither it nor its account is turned off. */
const calendarOn = (c: Cal, saved: Saved) => !saved.accountsOff.includes(c.account) && !saved.calendarsOff.includes(c.id);

/** The occurrences of the calendars that are on. An event two calendars both hold (an invitation
 * sent to two accounts) is one event, the first calendar's. */
function visible(read: Read, saved: Saved): Occurrence[] {
  const off = new Set(read.calendars.filter((c) => !calendarOn(c, saved)).map((c) => c.id)), seen = new Set<string>();
  return read.occurrences.filter((o) => {
    if (off.has(o.calendar) || seen.has(o.key)) return false;
    seen.add(o.key);
    return true;
  });
}

// ---- the plan

const spot = (p: { lat: number; lon: number }) => `${p.lat.toFixed(4)},${p.lon.toFixed(4)}`;
/** A place's name among an event's choices. */
const placeId = (p: Place) => short(spot(p));
const tripKey = (location: string, mode: Mode, from: Place) => short(`${location.toLowerCase()}|${mode}|${spot(from)}`);
const tagOf = (o: Occurrence) => `ev-${o.key}`;
/** Where an occurrence leaves from: its own place, else the person's. */
const originOf = (o: Occurrence, saved: Saved): Place | null => saved.from[o.key] ?? saved.settings.home;

/** Whether the trip from a place to a location should be asked for now. */
function tripDue(saved: Saved, location: string, from: Place, now: number): boolean {
  if (location === '') return false;
  const trip = saved.trips[tripKey(location, saved.settings.mode, from)];
  return !trip || now - trip.at > (trip.from === 'failed' ? FAILED_TRIP_AGE : TRIP_AGE);
}

function planOne(o: Occurrence, saved: Saved, now: number): Ev {
  const s = saved.settings;
  const auto = s.auto && o.location !== '' && !o.allDay;
  const seriesRule = saved.series[o.series], oneRule = saved.one[o.key]?.on;
  const seriesOn = !o.allDay && (seriesRule ?? auto);
  const on = !o.allDay && (oneRule ?? seriesOn);
  const rule = oneRule !== undefined ? 'one' : seriesRule !== undefined ? 'series' : auto ? 'auto' : 'none';
  const manual = saved.manual[o.series], own = saved.from[o.key], origin = originOf(o, saved);
  let travelMin = 0, travelFrom = 'none';
  if (manual !== undefined) { travelMin = manual; travelFrom = 'manual'; }
  else if (o.location !== '') {
    const trip = origin ? saved.trips[tripKey(o.location, s.mode, origin)] : undefined;
    if (trip && trip.from !== 'failed') { travelMin = trip.minutes; travelFrom = trip.from; }
    else { travelMin = s.defaultTravelMin; travelFrom = origin && !trip ? 'pending' : 'default'; }
  }
  const leaveAt = o.start - (travelMin + s.bufferMin) * MIN;
  const set = saved.ledger[tagOf(o)];
  return {
    key: o.key, series: o.series, title: o.title, start: o.start, end: o.end, allDay: o.allDay, location: o.location,
    recurring: o.recurring, on, seriesOn, rule, travelMin, travelFrom, manual: manual === undefined ? 'auto' : `${manual}`,
    fromId: own ? placeId(own) : '', fromLabel: origin?.label ?? '',
    leaveAt, missed: on && leaveAt <= now, scheduled: on && !!set && set.at === leaveAt,
  };
}

type Wanted = { tag: string; at: number; title: string };
/** A trip to ask Maps for: to a location's text from a place, arriving at an event's start. */
type Ask = { id: string; location: string; from: Place; arrive: number };
type Plan = { events: Ev[]; wanted: Wanted[]; pending: Ask[]; sig: string };

function plan(read: Read, saved: Saved, now: number, alarmsReady: boolean): Plan {
  const shown = visible(read, saved);
  const events = shown.map((o) => planOne(o, saved, now));
  const wanted = events.filter((e) => e.on && !e.missed).sort((a, b) => a.leaveAt - b.leaveAt).slice(0, MAX_ALARMS)
    .map((e) => ({ tag: `ev-${e.key}`, at: e.leaveAt, title: `Leave for ${e.title}` }));
  const pending: Ask[] = [];
  shown.forEach((o, i) => {
    const from = originOf(o, saved);
    if (!from || !events[i].on || events[i].travelFrom === 'manual' || !tripDue(saved, o.location, from, now)) return;
    const id = tripKey(o.location, saved.settings.mode, from);
    if (!pending.some((ask) => ask.id === id)) pending.push({ id, location: o.location, from, arrive: o.start });
  });
  const sig = short(JSON.stringify([alarmsReady, saved.settings.snoozeMin, saved.settings.sound, wanted, pending.map((ask) => ask.id)]));
  return { events, wanted, pending, sig };
}

// ---- trips

const toRad = (deg: number) => (deg * Math.PI) / 180;
/** A trip by the straight line: its length, a detour's worth more, at the mode's pace. */
function estimate(from: { lat: number; lon: number }, to: { lat: number; lon: number }, mode: Mode): number {
  const h = Math.sin(toRad(to.lat - from.lat) / 2) ** 2 + Math.cos(toRad(from.lat)) * Math.cos(toRad(to.lat)) * Math.sin(toRad(to.lon - from.lon) / 2) ** 2;
  const km = 2 * 6371 * Math.asin(Math.sqrt(h)) * 1.3;
  const [kmh, fixed] = mode === 'walk' ? [4.8, 0] : mode === 'transit' ? [18, 6] : [32, 3];
  return Math.ceil((km / kmh) * 60 + fixed);
}

/** The place the geocoder finds for a text: null when it finds none, `none` where there is no
 * geocoder to ask (the web, which knows the sample places alone). */
async function geocoded(text: string): Promise<Place | null | 'none'> {
  try {
    const place = (await geocode({ address: text }))[0];
    return place ? { lat: place.latitude, lon: place.longitude, label: place.fullAddress ?? place.name ?? text } : null;
  } catch (e) {
    const at = codeOf(e) === 'NotSupportedError' ? SAMPLE_PLACES[text.toLowerCase()] : undefined;
    return at ? { lat: at[0], lon: at[1], label: text } : 'none';
  }
}

/** Where a location's text is: Maps' search near where the trip starts, else the geocoder. */
async function locate(text: string, near: Place, native?: NativeModule | null): Promise<{ lat: number; lon: number } | null> {
  if (native?.available) {
    try {
      const found = await native.later({ op: 'locate', query: text, nearLat: near.lat, nearLon: near.lon });
      if (found.ok === true) return { lat: found.lat as number, lon: found.lon as number };
    } catch { /* the geocoder answers below */ }
  }
  const place = await geocoded(text);
  return place === 'none' ? null : place;
}

async function tripTo(ask: Ask, mode: Mode, now: number, native?: NativeModule | null): Promise<Trip> {
  const { from } = ask, to = await locate(ask.location, from, native);
  if (!to) return { minutes: 0, from: 'failed', at: now };
  if (native?.available) {
    try {
      const eta = await native.later({ op: 'eta', fromLat: from.lat, fromLon: from.lon, toLat: to.lat, toLon: to.lon, mode, arrive: ask.arrive });
      if (eta.ok === true) return { minutes: Math.ceil((eta.seconds as number) / 60), from: 'maps', at: now };
    } catch { /* the estimate answers below */ }
  }
  return { minutes: estimate(from, to, mode), from: 'estimate', at: now };
}

// ---- places to leave from

/** The place a typed address names (Maps' search, else the geocoder), or why there is none. */
async function findPlace(address: string, native?: NativeModule | null): Promise<Place | string> {
  if (native?.available) {
    try {
      const found = await native.later({ op: 'locate', query: address });
      if (found.ok === true) return { lat: found.lat as number, lon: found.lon as number, label: (found.label as string) || address };
    } catch { /* the geocoder answers below */ }
  }
  const place = await geocoded(address);
  if (place === 'none' && !native?.available) return 'Addresses cannot be looked up on this device.';
  return place && place !== 'none' ? place : 'No place was found for that address.';
}

/** A point as a place, named by its address, else by its coordinates. */
async function placeAt(lat: number, lon: number, native?: NativeModule | null): Promise<Place> {
  let label = '';
  if (native?.available) {
    try {
      const named = await native.later({ op: 'name', lat, lon });
      if (named.ok === true) label = named.label as string;
    } catch { /* the geocoder answers below */ }
  }
  if (!label) {
    try {
      const place = (await reverseGeocode({ latitude: lat, longitude: lon }))[0];
      label = place?.fullAddress ?? place?.name ?? '';
    } catch { /* the coordinates name it */ }
  }
  return { lat, lon, label: label || `${lat.toFixed(3)}, ${lon.toFixed(3)}` };
}

/** The most places kept as an event's choices. */
const MAX_PLACES = 4;

/** The places an event can be set to leave from: the recent ones, and any an event still does. */
function knownPlaces(saved: Saved): Place[] {
  const byId = new Map<string, Place>();
  for (const p of [...saved.places, ...Object.values(saved.from)]) if (!byId.has(placeId(p))) byId.set(placeId(p), p);
  return [...byId.values()];
}

/** `saved` with one occurrence leaving from a place of its own, which joins the recent ones.
 * No place, or the person's usual one, and it leaves from where every other event does. */
function leavingFrom(saved: Saved, key: string, place: Place | null): Saved {
  const from = { ...saved.from }, home = saved.settings.home;
  if (!place || (home && placeId(home) === placeId(place))) {
    delete from[key];
    return { ...saved, from };
  }
  from[key] = place;
  // The same spot read twice (a few metres apart, one address) is listed once.
  const others = saved.places.filter((p) => placeId(p) !== placeId(place) && p.label !== place.label);
  return { ...saved, from, places: [place, ...others].slice(0, MAX_PLACES) };
}

// ---- the alarms

type SystemAlarm = { tag: string; title?: string; at: number; snooze: number; sound?: string; state: string; until?: number };
const SOUNDS = ['default', 'bell', 'chime', 'digital', 'rising', 'custom'];

/** The alarms the app's Swift has set, or null where it sets none (no module, or no AlarmKit). */
async function systemAlarms(now: number, native?: NativeModule | null): Promise<SystemAlarm[] | null> {
  if (!native?.available) return null;
  try {
    const listed = await native.later({ op: 'alarms.list', now });
    return listed.supported === true ? (listed.alarms as SystemAlarm[]) : null;
  } catch { return null; }
}

// ---- the sources

const ok = { ok: true, error: '' };
const EMPTY: Agenda = { demo: false, access: 'prompt', days: [], alarmDays: [], dirty: false, sig: '', count: 0, nextAt: 0, nextTitle: '' };

function byDay(events: Ev[], offset: number): Agenda['days'] {
  const days: Agenda['days'] = [];
  for (const e of events) {
    const key = dayKey(e.start, offset);
    if (days.at(-1)?.key !== key) days.push({ key, at: localDayStart(e.start, offset), events: [] });
    days.at(-1)!.events.push(e);
  }
  return days;
}

const sources: Sources = {
  loadSettings: async (_args, _store, storage, native) => {
    const saved = await load(storage), { home, ...s } = saved.settings;
    // The person's own sound, when the build carries one (tools/custom-sound.sh).
    let customSound = false;
    if (native?.available) { try { customSound = native.call({ op: 'status' }).customSound === true; } catch { /* none */ } }
    const places = knownPlaces(saved).map((p) => ({ id: placeId(p), label: p.label }));
    return { ...s, homeSet: !!home, homeLabel: home?.label ?? '', customSound, places };
  },

  loadAgenda: async ([now, offset, hasCalendar, calendar, alarmsAvailable, alarmState], _store, storage) => {
    if (hasCalendar && (calendar === 'prompt' || calendar === 'denied')) return { ...EMPTY, access: calendar };
    const saved = await load(storage), read = await readCalendar(now, offset, hasCalendar);
    const p = plan(read, saved, now, !alarmsAvailable || alarmState === 'granted');
    const next = p.wanted[0];
    return {
      demo: read.demo, access: 'ok', days: byDay(p.events, offset), alarmDays: byDay(p.events.filter((e) => e.on), offset),
      dirty: p.sig !== saved.syncedSig && !(p.sig === saved.triedSig && now - saved.triedAt < RETRY), sig: p.sig, count: p.wanted.length,
      nextAt: next?.at ?? 0, nextTitle: next?.title.replace(/^Leave for /, '') ?? '',
    };
  },

  // The alarms the person snoozed (or paused), the next to ring first. `visible` only asks again
  // when the app comes back to the front; the module says when AlarmKit changes one.
  loadSnoozed: async ([alarmsReady, now, _visible], _store, _storage, native) => {
    if (!alarmsReady || !native?.available) return [];
    native.watch('alarms');
    const waiting = ((await systemAlarms(now, native)) ?? []).filter((a) => a.state === 'countdown' || a.state === 'paused');
    return waiting.map((a) => ({ tag: a.tag, title: (a.title ?? '').replace(/^Leave for /, '') || 'Alarm', until: a.until ?? 0, paused: a.state === 'paused' }))
      .sort((a, b) => a.until - b.until);
  },

  // Ends an alarm whatever its state. Its event's time to leave has passed, so no sync sets it again.
  stopAlarm: async ([tag], _store, storage, native) => {
    if (!native?.available) return { ok: false, error: 'This device has no alarms.' };
    const ended = await native.later({ op: 'alarms.cancel', tag }).catch(() => ({ ok: false }));
    if (ended.ok !== true) return { ok: false, error: 'The alarm could not be stopped. Try again.' };
    const saved = await load(storage), ledger = { ...saved.ledger };
    delete ledger[tag];
    await save(storage, { ...saved, ledger });
    return ok;
  },

  // The calendars by account, in the order iOS lists the accounts, each account's by title.
  loadCalendars: async ([hasCalendar, calendar], _store, storage) => {
    if (hasCalendar && (calendar === 'prompt' || calendar === 'denied')) return { accounts: [], total: 0, shown: 0 };
    const saved = await load(storage);
    let list = SAMPLE_CALENDARS;
    if (hasCalendar) {
      try { list = await listCalendars(); }
      catch (e) { if (codeOf(e) !== 'NotSupportedError') throw e; }
    }
    const accounts: Result<'loadCalendars'>['accounts'] = [];
    for (const c of list) {
      let account = accounts.find((a) => a.name === c.account);
      if (!account) accounts.push(account = { name: c.account, on: !saved.accountsOff.includes(c.account), calendars: [] });
      account.calendars.push({ id: c.id, title: c.title, color: c.color, on: !saved.calendarsOff.includes(c.id) });
    }
    for (const a of accounts) a.calendars.sort((x, y) => x.title.localeCompare(y.title));
    return { accounts, total: list.length, shown: list.filter((c) => calendarOn(c, saved)).length };
  },

  setCalendar: async ([id, on], _store, storage) => {
    const saved = await load(storage), calendarsOff = saved.calendarsOff.filter((x) => x !== id);
    if (!on) calendarsOff.push(id);
    await save(storage, { ...saved, calendarsOff });
    return ok;
  },

  setAccount: async ([name, on], _store, storage) => {
    const saved = await load(storage), accountsOff = saved.accountsOff.filter((x) => x !== name);
    if (!on) accountsOff.push(name);
    await save(storage, { ...saved, accountsOff });
    return ok;
  },

  // The read asks for the calendar while its permission is `prompt`.
  connectCalendar: async () => {
    try { await calendarEvents({ start: 0, end: DAY, limit: 1 }); return ok; }
    catch (e) { return codeOf(e) === 'NotSupportedError' ? ok : { ok: false, error: 'Calendar access was not allowed.' }; }
  },

  setRule: async ([key, series, scope, on], _store, storage) => {
    const saved = await load(storage);
    const one = { ...saved.one }, rules = { ...saved.series };
    if (scope === 'series') {
      rules[series] = on;
      delete one[key]; // the series' answer is this occurrence's too
    } else {
      one[key] = { on, at: saved.one[key]?.at ?? 0 };
    }
    await save(storage, { ...saved, one, series: rules });
    return ok;
  },

  setTravel: async ([series, value], _store, storage) => {
    const saved = await load(storage), manual = { ...saved.manual };
    const minutes = Number(value);
    if (value === 'auto' || !Number.isFinite(minutes)) delete manual[series];
    else manual[series] = Math.max(0, Math.min(600, Math.round(minutes)));
    await save(storage, { ...saved, manual });
    return ok;
  },

  saveSetting: async ([name, value], _store, storage, native) => {
    const saved = await load(storage), s = { ...saved.settings }, n = Math.round(Number(value));
    if (name === 'mode') { if (value === 'drive' || value === 'walk' || value === 'transit') s.mode = value; }
    else if (name === 'sound') {
      if (!SOUNDS.includes(value)) return { ok: false, error: 'That sound is not in the app.' };
      s.sound = value;
      // The person hears what they picked (the system's own sound cannot be played here).
      if (native?.available) await native.later({ op: 'sound.preview', name: value }).catch(() => undefined);
    }
    else if (name === 'auto') s.auto = value === '1';
    else if (!Number.isFinite(n) || n < 0) return { ok: false, error: 'Enter a number of minutes.' };
    else if (name === 'bufferMin') s.bufferMin = Math.min(n, 240);
    else if (name === 'snoozeMin') s.snoozeMin = Math.max(1, Math.min(n, 60));
    else if (name === 'defaultTravelMin') s.defaultTravelMin = Math.min(n, 240);
    await save(storage, { ...saved, settings: s });
    return ok;
  },

  // The place is found first, the file read after: what was saved meanwhile is kept.
  setHomeAddress: async ([address], _store, storage, native) => {
    const home = await findPlace(address, native);
    if (typeof home === 'string') return { ok: false, error: home };
    const saved = await load(storage);
    await save(storage, { ...saved, settings: { ...saved.settings, home } });
    return ok;
  },

  setHomeHere: async ([lat, lon], _store, storage, native) => {
    const home = await placeAt(lat, lon, native), saved = await load(storage);
    await save(storage, { ...saved, settings: { ...saved.settings, home } });
    return ok;
  },

  // One occurrence's own place to leave from: an address, where the person is, or (`setFromPlace`)
  // one of the places listed, `''` being where every other event leaves from.
  setFromAddress: async ([key, address], _store, storage, native) => {
    const place = await findPlace(address, native);
    if (typeof place === 'string') return { ok: false, error: place };
    await save(storage, leavingFrom(await load(storage), key, place));
    return ok;
  },

  setFromHere: async ([key, lat, lon], _store, storage, native) => {
    const place = await placeAt(lat, lon, native);
    await save(storage, leavingFrom(await load(storage), key, place));
    return ok;
  },

  setFromPlace: async ([key, id], _store, storage) => {
    const saved = await load(storage), place = id === '' ? null : knownPlaces(saved).find((p) => placeId(p) === id);
    if (place === undefined) return { ok: false, error: 'That place is no longer listed.' };
    await save(storage, leavingFrom(saved, key, place));
    return ok;
  },

  syncAlarms: async ([now, offset, hasCalendar, alarmsAvailable, alarmState, wake, pull], _store, storage, native) => {
    let saved = await load(storage);
    // Refresh: iOS fetches the calendar accounts first, so an event just added elsewhere is read.
    if (pull && hasCalendar && native?.available) {
      try { await native.later({ op: 'calendar.pull' }); } catch { /* the copy on the phone is read as it is */ }
    }
    let read: Read;
    try { read = await readCalendar(now, offset, hasCalendar); }
    catch { return { ok: false, scheduled: 0, cancelled: 0, waiting: 0, error: 'The calendar could not be read.' }; }

    // The trips the plan lacks, a few a sync.
    const system = alarmsAvailable ? await systemAlarms(now, native) : null;
    const ready = !alarmsAvailable || alarmState === 'granted';
    const first = plan(read, saved, now, ready);
    const asked: Saved['trips'] = {};
    for (const ask of first.pending.slice(0, TRIPS_PER_SYNC)) asked[ask.id] = await tripTo(ask, saved.settings.mode, now, native);
    saved = { ...saved, trips: { ...saved.trips, ...asked } };
    const p = plan(read, saved, now, ready);

    // What is set now: the system's own list where there are alarms, else the ledger.
    const set = new Map<string, { at: number; snooze: number; sound: string; busy: boolean }>();
    if (system) {
      // Ringing, snoozed or paused: the person's, left alone.
      for (const a of system) set.set(a.tag, { at: a.at, snooze: a.snooze, sound: a.sound ?? 'default', busy: a.state !== 'scheduled' });
    } else {
      for (const [tag, kept] of Object.entries(saved.ledger)) if (kept.at > now) set.set(tag, { at: kept.at, snooze: kept.snooze, sound: kept.sound ?? 'default', busy: false });
    }

    const snooze = saved.settings.snoozeMin * MIN, sound = saved.settings.sound, wanted = new Map(p.wanted.map((w) => [w.tag, w]));
    const ledger: Saved['ledger'] = {};
    let scheduled = 0, cancelled = 0, waiting = 0;
    for (const [tag, has] of set) {
      const want = wanted.get(tag);
      if (has.busy || (want && want.at === has.at && has.snooze === snooze && has.sound === sound)) {
        ledger[tag] = { at: has.at, snooze: has.snooze, sound: has.sound, title: want?.title ?? saved.ledger[tag]?.title ?? '' };
        wanted.delete(tag);
        continue;
      }
      if (system) await native!.later({ op: 'alarms.cancel', tag }).catch(() => undefined);
      cancelled++;
    }
    let full = false; // the system's own limit on alarms: the nearest are set, the rest at a later sync
    for (const want of wanted.values()) {
      if (full) continue;
      if (!ready) { waiting++; continue; }
      if (system) {
        const made = await native!.later({ op: 'alarms.set', tag: want.tag, title: want.title, at: want.at, snooze, sound }).catch(() => ({ ok: false, error: 'failed' }));
        if (made.ok !== true) {
          if (made.error === 'limit') full = true; else waiting++;
          continue;
        }
      }
      ledger[want.tag] = { at: want.at, snooze, sound, title: want.title };
      scheduled++;
    }

    // Trips still to ask keep the plan dirty, so the next sync follows at once; an alarm that could
    // not be set is tried again after `RETRY`.
    const failed = ready && waiting > 0;
    const settled = !failed && plan(read, saved, now, ready).pending.length === 0;
    let notifiedSig = saved.notifiedSig;
    if (wake && waiting > 0 && ready && notifiedSig !== p.sig) {
      notifiedSig = p.sig;
      await showNotification({
        title: 'Alarms need attention', body: 'An alarm could not be set. Open Event Alarm to see why.',
        tag: 'needs-open',
      }).catch(() => undefined);
    }
    // A sync writes what is its own (the trips it asked, the alarms it set) over the file as it is
    // now, so a rule or a place set while it ran is kept; that plan is then not this one, and the
    // next sync follows. Past occurrences' own rules and places go; those of a calendar turned off
    // stay for when it is back on.
    const latest = await load(storage);
    const one = Object.fromEntries(read.occurrences.filter((o) => latest.one[o.key]).map((o) => [o.key, { on: latest.one[o.key].on, at: o.start }]));
    const from = Object.fromEntries(read.occurrences.filter((o) => latest.from[o.key]).map((o) => [o.key, latest.from[o.key]]));
    await save(storage, {
      ...latest, trips: { ...latest.trips, ...asked }, one, from, ledger,
      syncedSig: settled ? p.sig : '', triedSig: failed ? p.sig : '', triedAt: failed ? now : 0, notifiedSig,
    });
    return { ok: true, scheduled, cancelled, waiting, error: '' };
  },
};

export const answer: Answer = (source, args, store, storage, native) => sources[source](args, store, storage, native);
