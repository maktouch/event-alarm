# TestFlight and App Store listing

Everything here is filled in App Store Connect except App privacy, which only its website takes.

**Name:** Event Alarm (if taken: Event Alarm: Time to Leave)
**Bundle ID:** com.maktouch.eventalarm
**SKU:** eventalarm
**Primary language:** English (U.S.)
**Subtitle (30):** A real alarm for your events
**Category:** Productivity (secondary: Utilities)
**Age rating:** 4+
**Price:** US$1.99 (base country United States; Apple converts the others, CA$2.99 in Canada), no in-app purchases
**Availability:** every country
**Privacy policy URL:** https://maktouch.com/event-alarm/privacy (PRIVACY.md, published from store/site/ in the maktouch/home repo)
**Support URL:** https://maktouch.com/event-alarm
**Content rights:** uses third-party content (the Lucia sound), with the rights to it
**Screenshots:** four, 1320 x 2868 (6.9-inch iPhone): the list, alarms only, an event, Settings

## App privacy (the "nutrition label")

Data Not Collected. The app sends nothing to its maker. Location text and the leave-from
coordinates go to Apple Maps for travel time, which Apple's label covers, not the app's.

## Export compliance

The build declares `ITSAppUsesNonExemptEncryption = false`: it uses only the system's HTTPS.

## TestFlight

**Beta App Description:**
Event Alarm rings a real alarm, the kind you can snooze, when it is time to leave for a
calendar event: the event's start, minus travel time by Apple Maps, minus the time you need to
get ready. Every event with a location gets one by itself; any event or recurring series can be
turned on or off.

**What to Test:**
1. Allow the calendar and alarms, and set where you leave from in Settings.
2. Check that events with a location show a "Leave" time that makes sense.
3. Let an alarm ring: does it ring on time, through silent mode, and on your Apple Watch? Does
   Snooze come back after the time set in Settings?
4. Add or move an event in your calendar, then tap Refresh: does the alarm follow?
5. Try the sounds in Settings.

**Feedback email:** the same address as Curzi's
**Beta App Review notes (external testers only):**
Needs iOS 26 or later. The app reads the calendar (EventKit) and sets alarms (AlarmKit); it
needs both permissions to do anything. No sign-in. To see an alarm, add a calendar event with
a location about 40 minutes ahead and open the app.

## App Store

**Promotional text (170):**
A calendar alert is a banner. Event Alarm is an alarm: it rings when it is time to leave,
through silent mode and Focus, with Snooze, on your iPhone and Apple Watch.

**Description:**
Your calendar tells you when an event starts. Event Alarm tells you when to leave for it, with
a real alarm you can snooze.

An alarm rings at the event's start, minus the travel time, minus the time you need to get
ready. Travel time is Apple Maps' estimate from where you leave from, for the hour you travel.

Every event with a location gets an alarm by itself. Turn any event on or off, or a whole
recurring series at once: your boxing class, the gym, the barber. Set a travel time by hand
when you know better than Maps.

Alarms follow your calendar. Move an event and its alarm moves with it, even when the app is
closed. They ring through silent mode and Focus, and on a paired Apple Watch.

No account, no ads, no tracking. Your calendar stays on your device.

**Keywords (100):**
alarm,calendar,event,leave,travel time,reminder,snooze,commute,appointment,gym,class,schedule

**What's new (1.0.0):**
First release.
