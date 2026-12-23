// The iPhone with the calendar and alarms allowed, which app.test.contract cannot reach: a
// test has no way to answer a permission prompt. Run on a booted simulator:
//   bun ios-check.mjs [--sim <name>]
// 1. In front, on the calendar Exact's agent serves (the calendar package's fixture): an
//    event with a location gets an alarm, a series turned on gets one per event, and a
//    calendar or an account turned off takes its events with it. One event is set to leave
//    from where the person is; no place is named and no trip made there (Maps is not asked
//    under the agent), so the place reads as its coordinates. An alarm whose time has just
//    passed stands in for a snoozed one: it is listed, and Stop ends it.
// 2. A background wake two days later, the app closed, on the simulator's own calendar (an
//    agent's calendar is refused in a wake): the Swift alarm module answers there too, and
//    cancels the alarms whose events that calendar does not have.
// Alarms under the agent are modules/apple/Alarms.swift's records, never AlarmKit's: a
// ringing alarm is checked on a phone.
import { spawnSync } from 'node:child_process';

const sim = process.argv.includes('--sim') ? process.argv[process.argv.indexOf('--sim') + 1] : 'booted';
const STANDUP = 'ev-qkkzft5u1ntl'; // the fixture's Standup on Sep 16
const DENTIST = 'ev-1tw5wlt1ueb36b'; // and its Dentist that day, the third event, at Smile Dental
const base = ['exact.mjs', 'agent', 'ios', '--json', '--storage', 'ios-check', '--time-zone', 'America/Toronto', '--permission', 'alarms=granted'];
if (sim !== 'booted') base.push('--sim', sim);

function drive(flags, ops) {
  const run = spawnSync('bun', [...base, ...flags, ...ops], { encoding: 'utf8' });
  const lines = run.stdout.trim().split('\n');
  if (run.status !== 0 || lines.length < ops.length) throw new Error(`the drive failed:\n${run.stdout}${run.stderr}`);
  return lines.slice(-ops.length).map((line) => JSON.parse(line));
}

let failed = 0;
function expect(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`}`);
}

// The fixture's calendars: Home and Work under the account Fixture, and Holidays.
const picked = drive(
  ['--reset-storage', '--epoch', '2026-09-15T15:00:00Z', '--permission', 'calendar=granted'],
  ['clock data', 'clock +2000', 'clock data', 'state cals.total', 'state agenda.count', 'tap open-settings', 'clock settle',
    'tap open-calendars', 'clock settle', 'tap cal-home', 'clock data', 'state agenda.count', 'state cals.shown',
    'tap cal-home', 'clock data', 'tap account-Fixture', 'clock data', 'state agenda.count', 'state cals.shown'],
);
expect('the calendars are listed', picked[3], 3);
expect('the event with a location is planned', picked[4], 1);
expect('its calendar turned off, it is not', picked[11], 0);
expect('two calendars are left on', picked[12], 2);
expect('an account turned off takes its calendars with it', [picked[17], picked[18]], [0, 1]);

const away = drive(
  ['--reset-storage', '--epoch', '2026-09-15T15:00:00Z', '--permission', 'calendar=granted', '--permission', 'geolocation=granted'],
  ['clock data', 'prefer extension geolocation.watchPosition={"coords":{"latitude":30.2672,"longitude":-97.7431}}', `tap ${DENTIST}`, 'clock settle',
    'tap from-here', 'clock data', 'state agenda.days.0.events.2.fromLabel', 'state cfg.places', "type from ''", 'clock data',
    'state agenda.days.0.events.2.fromId', 'state cfg.places'],
);
expect('an event leaves from where the person is', away[6], '30.267, -97.743');
expect('the place is offered to the other events', away[7].map((place) => place.label), ['30.267, -97.743']);
expect('the event goes back to the usual place', away[10], '');
expect('the place stays offered', away[11].length, 1);

// The Dentist's alarm rings at 12:00 PM on Sep 16; two minutes later it is as if snoozed.
drive(['--reset-storage', '--epoch', '2026-09-15T15:00:00Z', '--permission', 'calendar=granted'], ['clock data', 'clock +2000', 'clock data']);
const snoozed = drive(
  ['--epoch', '2026-09-16T16:02:00Z', '--permission', 'calendar=granted'],
  ['clock data', 'state snoozed', `tap stop-${DENTIST}`, 'clock data', 'state stopped', 'state snoozed', 'clock +2000', 'clock data', 'state synced', 'state snoozed'],
);
expect('a snoozed alarm is listed with when it rings again', snoozed[1], [{ tag: DENTIST, title: 'Dentist', until: Date.parse('2026-09-16T16:05:00Z'), paused: false }]);
expect('Stop ends it', [snoozed[4]?.ok, snoozed[5]], [true, []]);
expect('and no sync sets it again', [snoozed[8]?.scheduled, snoozed[9]], [0, []]);

const front = drive(
  ['--reset-storage', '--epoch', '2026-09-15T15:00:00Z', '--permission', 'calendar=granted'],
  ['clock data', 'clock +2000', 'clock data', 'state synced', 'state agenda.nextTitle', `tap ${STANDUP}`, 'clock settle',
    'tap series-on', 'clock data', 'clock +1000', 'clock data', 'state synced', 'state agenda.count', 'state backgroundSync'],
);
expect('the event with a location gets an alarm', front[3].scheduled, 1);
expect('it is the next alarm', front[4], 'Dentist');
expect('a series turned on sets an alarm for each event in two weeks', front[11].scheduled, 2);
expect('three alarms are planned', front[12], 3);
const registration = front[13].find((entry) => entry.tag === 'refresh');
expect('the background refresh is registered', registration?.kind, 'periodicsync');

if (registration) {
  const udid = sim === 'booted' ? 'booted' : sim;
  spawnSync('xcrun', ['simctl', 'privacy', udid, 'grant', 'calendar', 'com.maktouch.eventalarm']);
  const woke = drive(
    ['--bind', 'calendar', '--epoch', '2026-09-17T15:00:00Z', '--wake', JSON.stringify(registration)],
    ['clock data', 'state wake.outcome', 'state calState.state', 'state synced', 'state agenda.count'],
  );
  expect('the wake completes', woke[1], 'completed');
  expect('the calendar is read in the wake', woke[2], 'granted');
  expect('the Swift alarm module answers in the wake', woke[3]?.ok, true);
  expect('it cancels the alarm whose event is gone', woke[3]?.cancelled, 1);
  expect('no alarm is left', woke[4], 0);
}

console.log(failed ? `ios-check: ${failed} failed` : 'ios-check: all passed');
process.exit(failed ? 1 : 0);
