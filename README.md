# Event Alarm

A real alarm, with snooze, when it is time to leave for a calendar event. A calendar alert
is a banner; this rings through silent mode and Focus (AlarmKit, iOS 26 and later) and on a
paired Apple Watch.

An alarm rings at **the event's start, minus travel time, minus the time to get ready**.

- Every event with a location gets an alarm by itself (Settings, Automatic). Any event, or a
  whole recurring series, can be turned on or off by hand.
- A calendar, or a whole account, can be turned off (Settings, Calendars): its events are not
  shown and set no alarm. A calendar added later starts on.
- Travel time is Apple Maps' estimate from where you leave from to the event's location, for
  the hour you would arrive. A series can take a travel time set by hand. With no estimate, the
  default in Settings is used.
- One event can leave from a place of its own (the event, Leaving From): a meeting on a trip is
  timed from the hotel, not from home. The place is then offered to every other event.
- Built on [Exact](https://github.com/expo/exact): one `app.contract` for the screens, `app.ts`
  for the data.

## Files

| File | What it is |
|---|---|
| `app.contract` | The screens: the upcoming events, an event's alarm, Settings and its Calendars |
| `app.ts` | The data module: reads the calendar, keeps the rules, plans leave times, sets the alarms |
| `modules/apple/Alarms.swift` | The alarms themselves, set through AlarmKit: list, set, cancel |
| `modules/apple/Travel.swift` | Apple Maps: the place an event's location or a typed address names, a point's address, and the trip's expected time |
| `modules/apple/Sounds.swift` | The alarm's sound: hands AlarmKit a file of `assets/sounds`, and plays one when it is picked in Settings |
| `assets/sounds/*.wav` | The sounds Settings offers, synthesized by `tools/make-sounds.py` |
| `tools/custom-sound.sh` | Your own sound: converts an audio file to `assets/sounds/custom.wav`, which Settings then lists as Lucia |
| `modules/apple/Pull.swift` | Refresh's request that iOS fetch the calendar accounts now |
| `modules/apple/Module.swift` | The app's one native module, which hands `app.ts`'s requests to the two above |
| `strings/en.json` | The purpose shown with each permission prompt |
| `app.test.contract` | The tests (`bun exact.mjs test web`, `test ios`) |
| `ios-check.mjs` | The iPhone with the calendar and alarms allowed, and a background wake (`bun ios-check.mjs`) |
| `assets/logo.svg` | The logo; `assets/icon-1024.png` is the app icon rendered from it (`rsvg-convert -w 1024 -h 1024 assets/logo.svg -o assets/icon-1024.png`) |
| `app.json` | The manifest: name, bundle id, platforms, icon |

## Run

Exact has no packaged CLI; the app uses the checkout at `../exact` (`EXACT2` overrides it).

```sh
export PATH="$HOME/.bun-1.4.2/bin:$HOME/.cargo/bin:$PATH"
bun exact.mjs web            # the dev loop in a browser, on sample events
bun exact.mjs verify         # tests, screen checks, relaunch; clean means done
bun exact.mjs ios --run      # an iOS Simulator
bun exact.mjs ios --device --run   # a connected iPhone
```

The browser has no calendar and no alarms, so there the app shows sample events and only
plans. Alarms ring on an iPhone.

## Checks

| Command | What it covers |
|---|---|
| `bun exact.mjs verify` | The planning, on sample events in a browser: leave times, rules for one event and a series, travel set by hand, an event leaving from its own place, calendars and accounts turned off, settings |
| `bun exact.mjs verify ios` | The app on a simulator up to its permission prompts, which a test cannot answer, and its settings |
| `bun ios-check.mjs` | A simulator with both permissions given: calendar events become alarms, an event leaves from where the person is, a snoozed alarm is listed and stopped, and a background wake reads the calendar and changes alarms with the app closed |

Under Exact's test driver the alarms are `Alarms.swift`'s own records, never AlarmKit's (an
alarm whose time has passed stands in for a snoozed one, for as long as its snooze). So an
alarm that rings, Snooze, Stop on a snoozed alarm, and the Apple Watch are checked on a
phone, by hand.

A phone build needs a development provisioning profile on this Mac for
`com.maktouch.eventalarm` and one for `com.maktouch.eventalarm.widgets` (the Live Activity
that draws a snoozed alarm's countdown), each with the App Group
`group.com.maktouch.eventalarm`.

## How alarms are kept in step with the calendar

`loadAgenda` reads the next two weeks and says which alarms should be set; `syncAlarms`
cancels and sets alarms until that is so. A sync runs whenever the plan changes while the app
is open: at launch, every five minutes, when the calendar changes, and after any setting.

The alarms are set by the app's own Swift, not by `@exact/alarms`: that package refuses to
set an alarm in a background wake, because in its design only the person sets one. Here the
person sets a rule once and the alarms follow the calendar, so a background refresh (iOS
chooses when, no more often than every 15 minutes) syncs exactly as the open app does.
`@exact/alarms` stays a dependency for the permission, its status, and the Live Activity that
draws the countdown after Snooze; `Alarms.swift` uses that package's metadata type so the two
pair up. If an alarm cannot be set in the background, one notification says so.

Alarms already set, two weeks' worth, ring whether or not the app runs.

A snoozed alarm is the person's, so a sync leaves it alone, and the countdown iOS draws for
it on the Lock Screen has no buttons (Exact's widget extension draws none). The list
therefore opens with a Snoozed section while one counts down: the event, when it rings
again, and Stop, which ends the alarm.

The app reads the copy of the calendar iOS keeps on the phone. An event added elsewhere
(Google Calendar on the web, say) reaches that copy when iOS next fetches the account.
Refresh (the button, or pulling the list down) asks iOS to fetch now, waits up to six
seconds for the copy to change, then reads it. iOS decides whether a fetch is due, so this
asks and cannot force; an account that is not added in iOS Settings is never read.

## The alarm's sound

Settings, Sound: the system's alarm sound (Default), or one of the app's own. AlarmKit rings
only the system's sound or a file the app brings, so an iPhone's built-in ringtones cannot
be offered. Changing the sound sets every alarm again.

`tools/custom-sound.sh <an audio file>` writes `assets/sounds/custom.wav`, listed as Lucia. It
ships with every build, the release too, so it has to be a sound you have the right to
distribute. Lucia is the GTA 6 trailer's ringtone, Rockstar's: keep the record of your right to ship it
where App Review can be shown it.

## Release

`tools/release.sh <version> <build number>` writes `dist/EventAlarm-<version>-<build>.ipa`,
signed for TestFlight and the App Store, with the privacy manifest
(`store/PrivacyInfo.xcprivacy`). Upload it with Transporter, or
`xcrun altool --upload-app -f <ipa> -t ios --apiKey <key id> --apiIssuer <issuer id>`.
`store/listing.md` has the text for App Store Connect. `PRIVACY.md` is the privacy policy;
`store/site/event-alarm/` holds it and the support page as they are published on maktouch.com
(the `maktouch/home` repo, `pages/event-alarm/`).

The store screenshots come from a simulator. AlarmKit's service does not answer there (the
permission prompt never appears), so they are taken through the agent, which stands in for the
alarms, on the simulator's own calendar with travel times a normal run got from Maps:
`bun exact.mjs agent ios --sim "iPhone 18 Pro Max" --chrome platform --scale 3 --storage shots
--epoch now --bind calendar --permission alarms=granted --permission calendar=granted … "screenshot <png> window"`.
The agent's window has no status bar; the strip is added from a normal run's capture.

Every call to AlarmKit is made off the main thread, with a time limit (`modules/apple/Alarms.swift`):
its calls wait on the system's alarm service with no limit of their own, and on the main
thread that froze the app.

## Not done yet

- **A Watch app.** Exact's watchOS build is simulator-only and omits TypeScript apps. The alarm
  itself already rings on a paired Watch, with Stop and Snooze.
