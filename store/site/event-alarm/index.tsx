import Head from "next/head";
import Link from "next/link";

function Clause({ title, children }) {
	return (
		<p className="mt-4 text-gray-500">
			<span className="font-medium text-gray-900">{title}</span> {children}
		</p>
	);
}

export default function EventAlarm() {
	return (
		<div className="py-10 lg:px-52 md:px-32 sm:px-16 text-gray-900">
			<Head>
				<title>Event Alarm</title>
				<meta
					name="description"
					content="Event Alarm rings a real alarm, one you can snooze, when it is time to leave for a calendar event."
				/>
			</Head>

			<h1 className="text-xl">Event Alarm</h1>
			<p className="mt-1 text-sm text-gray-500">For iPhone, iOS 26 or later</p>

			<p className="mt-6 text-gray-500">
				Event Alarm rings a real alarm, one you can snooze, when it is time to
				leave for a calendar event: the event’s start, minus the travel time by
				Apple Maps, minus the time you need to get ready.
			</p>

			<h2 className="mt-8 text-lg">Help</h2>

			<Clause title="No events appear.">
				The app needs calendar access. Open the iPhone’s Settings, then Apps,
				Event Alarm, and allow full access to Calendars.
			</Clause>

			<Clause title="No alarm rings.">
				The app needs permission to set alarms: tap Allow Alarms on the first
				screen, or turn Alarms on for Event Alarm in the iPhone’s Settings. An
				event gets an alarm when it has a location, or when you turn its alarm
				on yourself.
			</Clause>

			<Clause title="The time to leave looks wrong.">
				Set where you leave from in the app’s settings (the gear). Until you do,
				travel time is the default. You can also set an event’s travel time by
				hand.
			</Clause>

			<Clause title="A new event is missing.">
				Tap Refresh, or pull the list down. An event added on another device
				appears once the iPhone’s calendar has synced it.
			</Clause>

			<Clause title="Contact.">
				Questions and problems:{" "}
				<a href="mailto:me@maktouch.com" className="underline">
					me@maktouch.com
				</a>
			</Clause>

			<p className="mt-8 text-gray-500">
				<Link href="/event-alarm/privacy">
					<a className="underline">Privacy policy</a>
				</Link>
			</p>
		</div>
	);
}
