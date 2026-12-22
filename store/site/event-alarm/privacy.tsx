import Head from "next/head";

function Clause({ title, children }) {
	return (
		<p className="mt-4 text-gray-500">
			<span className="font-medium text-gray-900">{title}</span> {children}
		</p>
	);
}

export default function EventAlarmPrivacy() {
	return (
		<div className="py-10 lg:px-52 md:px-32 sm:px-16 text-gray-900">
			<Head>
				<title>Event Alarm privacy policy</title>
				<meta
					name="description"
					content="Event Alarm collects nothing: no account, no analytics, no advertising and no tracking."
				/>
			</Head>

			<h1 className="text-xl">Event Alarm privacy policy</h1>
			<p className="mt-1 text-sm text-gray-500">
				Last updated: 21 December 2026
			</p>

			<p className="mt-6 text-gray-500">
				Event Alarm rings an alarm when it is time to leave for a calendar
				event. It is made by Makara Sok (GestionMaktouch).
			</p>

			<Clause title="What Event Alarm collects: nothing.">
				The app has no account, no analytics, no advertising and no tracking.
				Nothing you do in it is sent to its maker.
			</Clause>

			<Clause title="Your calendar.">
				With your permission, the app reads the events on your iPhone to show
				them and to decide which ones ring an alarm. It never changes or deletes
				an event, and your events do not leave your device, except as described
				under Apple Maps below.
			</Clause>

			<Clause title="Where you leave from.">
				If you set it, the place you leave from (your current location, once,
				when you ask, or an address you type) is kept on your device. The app
				does not follow your location.
			</Clause>

			<Clause title="Apple Maps.">
				To estimate travel time, the app asks Apple Maps for the place an
				event’s location names and for the trip from where you leave from to it.
				Those requests go to Apple and carry the event’s location text and the
				coordinates of where you leave from. Apple handles them under its own
				privacy policy (
				<a
					href="https://www.apple.com/legal/privacy"
					className="underline"
					target="_blank"
					rel="noopener noreferrer"
				>
					apple.com/legal/privacy
				</a>
				). The estimates are kept on your device.
			</Clause>

			<Clause title="What stays on your device.">
				Your settings, which events and series you turned on or off, the travel
				times, and the alarms that are set. Deleting the app deletes them.
			</Clause>

			<Clause title="Children.">
				Event Alarm is not directed at children and collects no data from
				anyone.
			</Clause>

			<Clause title="Changes.">
				If this policy changes, the new version is published at the same address
				with a new date.
			</Clause>

			<Clause title="Contact.">
				<a href="mailto:me@maktouch.com" className="underline">
					me@maktouch.com
				</a>
			</Clause>
		</div>
	);
}
