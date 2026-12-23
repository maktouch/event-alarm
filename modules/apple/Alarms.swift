// The alarms themselves, set straight through AlarmKit (iOS 26 and later).
//
// @exact/alarms refuses `scheduleAlarm` in a background wake: in its design only the
// person sets an alarm. Here the person sets a rule once ("every event with a location",
// "this series") and the alarms follow the calendar, so a wake has to set them too. This
// file is that: `alarms.list`, `alarms.set` and `alarms.cancel`, with no rule about who
// calls. It never asks for the permission; the view does, through @exact/alarms.
//
// - The countdown after Snooze is a Live Activity, drawn by the widget extension the
//   build adds for @exact/alarms. ActivityKit pairs the two by the attributes type's
//   module and name, so the metadata type is that package's own (`ExactPkg_alarms`).
// - AlarmKit reads back an alarm's id, schedule and state, not its title, so a record
//   per tag in the app's defaults keeps the id, the time, the snooze and the title.
//   A record whose alarm AlarmKit no longer has is dropped at the next list.
// - A snoozed alarm is the person's: a sync leaves it alone. Its countdown's Live Activity
//   has no buttons, so the app lists it (`state`, and `until`, the time it rings again) and
//   `alarms.cancel` is how the person ends it there. `updates` tells the app when AlarmKit
//   says an alarm changed, so the list is read again as one rings, is snoozed or ends.
// - Under the agent nothing reaches AlarmKit: the records are a file in the drive's
//   scratch data. An alarm is `scheduled` until its time, then `countdown` (as if the
//   person had pressed Snooze) for its snooze, and then it is gone.
import Foundation
#if os(iOS)
import ActivityKit
import AlarmKit
import ExactPkg_alarms
import SwiftUI
#endif

enum Alarms {
    private static let recordsKey = "eventalarm.alarms"
    private static let lock = NSLock()
    /// AlarmKit's calls wait on the system's alarm service, and that wait has no limit (it
    /// was seen to hold for minutes while the permission was being decided). `later` arrives
    /// on the main thread, so every call to AlarmKit is made on this queue instead, and a
    /// request the service has not answered after `patience` fails rather than hangs.
    private static let queue = DispatchQueue(label: "eventalarm.alarms")
    private static let patience: TimeInterval = 20

    /// A reply that is given once: the answer, or the failure when the wait ran out.
    final class Once: @unchecked Sendable {
        private let reply: ExactReply
        private let lock = NSLock()
        private var done = false
        init(_ reply: ExactReply) { self.reply = reply }
        private func first() -> Bool {
            lock.lock()
            defer { lock.unlock() }
            if done { return false }
            done = true
            return true
        }
        func send(_ value: [String: Any]) { if first() { reply.send(value) } }
        func fail(_ message: String) { if first() { reply.fail(message) } }
    }

    static func answer(_ op: String, _ request: [String: Any], context: ExactModuleContext, reply: ExactReply) {
        if context.agent { return agent(op, request, context: context, reply: reply) }
        #if os(iOS)
        if #available(iOS 26.0, *) {
            let once = Once(reply)
            queue.async {
                switch op {
                case "alarms.list": once.send(list())
                case "alarms.set": set(request, once)
                case "alarms.cancel": once.send(cancel(request["tag"] as? String ?? ""))
                default: once.fail("alarms answers list, set and cancel")
                }
            }
            DispatchQueue.global().asyncAfter(deadline: .now() + patience) { once.fail("AlarmKit did not answer") }
            return
        }
        #endif
        reply.send(["ok": true, "supported": false, "authorized": false, "alarms": [Any]()])
    }

    /// A task that says `alarms` changed whenever AlarmKit reports that an alarm did, for as
    /// long as it is kept: nil where there is no AlarmKit, and under the agent.
    static func updates(context: ExactModuleContext) -> Task<Void, Never>? {
        if context.agent { return nil }
        #if os(iOS)
        if #available(iOS 26.0, *) {
            return Task { for await _ in AlarmManager.shared.alarmUpdates { context.changed("alarms") } }
        }
        #endif
        return nil
    }

    private static var records: [String: [String: Any]] {
        get { UserDefaults.standard.dictionary(forKey: recordsKey) as? [String: [String: Any]] ?? [:] }
        set { UserDefaults.standard.set(newValue, forKey: recordsKey) }
    }

    #if os(iOS)
    /// `{ok, supported, authorized, alarms: [{tag, title, at, snooze, sound, state, until}]}`:
    /// every alarm this module set that AlarmKit still has. `state` is `scheduled`,
    /// `countdown` (snoozed), `paused` or `alerting`. `until` is when a snoozed one rings
    /// again, as its Live Activity counts down to, or 0 when that is not known.
    @available(iOS 26.0, *)
    private static func list() -> [String: Any] {
        let manager = AlarmManager.shared
        let authorized = manager.authorizationState == .authorized
        guard let listed = try? manager.alarms else {
            return ["ok": true, "supported": true, "authorized": authorized, "alarms": [Any]()]
        }
        let byId = Dictionary(listed.map { ($0.id.uuidString, $0) }, uniquingKeysWith: { a, _ in a })
        var rings: [String: Double] = [:]
        for activity in Activity<AlarmAttributes<ExactAlarmMetadata>>.activities {
            if case .countdown(let countdown) = activity.content.state.mode {
                rings[activity.content.state.alarmID.uuidString] = countdown.fireDate.timeIntervalSince1970 * 1000
            }
        }
        lock.lock()
        defer { lock.unlock() }
        var kept = records, out: [[String: Any]] = []
        for (tag, record) in records.sorted(by: { $0.key < $1.key }) {
            guard let id = record["id"] as? String, let alarm = byId[id] else {
                kept[tag] = nil
                continue
            }
            let state: String
            switch alarm.state {
            case .scheduled: state = "scheduled"
            case .countdown: state = "countdown"
            case .paused: state = "paused"
            case .alerting: state = "alerting"
            @unknown default: state = "scheduled"
            }
            var at = record["at"] as? Double ?? 0
            if case .fixed(let date)? = alarm.schedule { at = date.timeIntervalSince1970 * 1000 }
            out.append(["tag": tag, "title": record["title"] as? String ?? "", "at": at, "snooze": record["snooze"] as? Double ?? 0,
                        "sound": record["sound"] as? String ?? "default", "state": state,
                        "until": state == "countdown" ? rings[id] ?? 0 : 0])
        }
        if kept.count != records.count { records = kept }
        return ["ok": true, "supported": true, "authorized": authorized, "alarms": out]
    }

    /// `{tag, title, at, snooze, sound?}`, times in epoch milliseconds: an alarm at `at` whose
    /// alert has Stop and Snooze and rings with `sound` (Sounds.swift), replacing the alarm `tag` named. Answers `{ok}` or
    /// `{ok: false, error}`: `past`, `unauthorized`, `limit` (AlarmKit's own maximum) or `failed`.
    @available(iOS 26.0, *)
    private static func set(_ request: [String: Any], _ reply: Once) {
        guard let tag = request["tag"] as? String, let title = request["title"] as? String, !title.isEmpty,
              let at = request["at"] as? Double else {
            reply.fail("alarms.set needs tag, title and at")
            return
        }
        let snooze = max(60, (request["snooze"] as? Double ?? 300_000) / 1000)
        let sound = request["sound"] as? String ?? "default"
        guard at > Date().timeIntervalSince1970 * 1000 else { reply.send(["ok": false, "error": "past"]); return }
        let manager = AlarmManager.shared
        guard manager.authorizationState == .authorized else { reply.send(["ok": false, "error": "unauthorized"]); return }

        let tint = Color.accentColor
        let text = { (s: String) in LocalizedStringResource(String.LocalizationValue(s)) }
        // The system fills Snooze and Resume with the tint, so their labels are white: in
        // the tint itself they are the fill's own colour and the button shows as a blank pill.
        let snoozeButton = AlarmButton(text: text("Snooze"), textColor: .white, systemImageName: "zzz")
        let alert: AlarmPresentation.Alert
        if #available(iOS 26.1, *) {
            alert = .init(title: text(title), secondaryButton: snoozeButton, secondaryButtonBehavior: .countdown)
        } else {
            // Before 26.1 the alert takes a Stop button, which 26.1 makes the system's.
            alert = .init(title: text(title),
                          stopButton: AlarmButton(text: text("Stop"), textColor: .white, systemImageName: "stop.circle"),
                          secondaryButton: snoozeButton, secondaryButtonBehavior: .countdown)
        }
        let presentation = AlarmPresentation(
            alert: alert,
            countdown: .init(title: text(title)),
            paused: .init(title: text(title),
                          resumeButton: AlarmButton(text: text("Resume"), textColor: .white, systemImageName: "play.fill")))
        let attributes = AlarmAttributes<ExactAlarmMetadata>(presentation: presentation, metadata: ExactAlarmMetadata(), tintColor: tint)
        let configuration = AlarmManager.AlarmConfiguration<ExactAlarmMetadata>(
            countdownDuration: .init(preAlert: nil, postAlert: snooze),
            schedule: .fixed(Date(timeIntervalSince1970: at / 1000)),
            attributes: attributes,
            sound: Sounds.alert(sound))
        let id = UUID()
        Task {
            do {
                _ = try await manager.schedule(id: id, configuration: configuration)
            } catch let error as AlarmManager.AlarmError where error == .maximumLimitReached {
                reply.send(["ok": false, "error": "limit"])
                return
            } catch {
                print("alarms: \(tag) not set: \(error)")
                reply.send(["ok": false, "error": manager.authorizationState == .authorized ? "failed" : "unauthorized"])
                return
            }
            replace(tag, with: ["id": id.uuidString, "title": title, "at": at, "snooze": snooze * 1000, "sound": sound])
            reply.send(["ok": true])
        }
    }

    /// The new alarm is set, so the one the tag named ends and the record names the new one.
    @available(iOS 26.0, *)
    private static func replace(_ tag: String, with record: [String: Any]) {
        lock.lock()
        defer { lock.unlock() }
        if let old = records[tag]?["id"] as? String, let oldId = UUID(uuidString: old) { try? AlarmManager.shared.cancel(id: oldId) }
        records[tag] = record
    }

    /// Ends the alarm `tag` names whatever its state: scheduled, snoozed, or ringing (which
    /// `stop` ends where `cancel` leaves it). `{ok: false, error: "failed"}` when AlarmKit
    /// refused and still has the alarm: its record is kept, so it stays listed and can be
    /// ended again.
    @available(iOS 26.0, *)
    private static func cancel(_ tag: String) -> [String: Any] {
        lock.lock()
        defer { lock.unlock() }
        if let old = records[tag]?["id"] as? String, let id = UUID(uuidString: old) {
            let manager = AlarmManager.shared
            let listed = { (try? manager.alarms)?.first(where: { $0.id == id }) }
            var ended = (try? manager.cancel(id: id)) != nil
            if listed()?.state == .alerting, (try? manager.stop(id: id)) != nil { ended = true }
            if !ended, listed() != nil {
                print("alarms: \(tag) not ended")
                return ["ok": false, "error": "failed"]
            }
        }
        records[tag] = nil
        return ["ok": true]
    }
    #endif

    // MARK: under the agent

    private static func agent(_ op: String, _ request: [String: Any], context: ExactModuleContext, reply: ExactReply) {
        let file = context.data.appendingPathComponent("agent-alarms.json")
        lock.lock()
        defer { lock.unlock() }
        var kept = (try? JSONSerialization.jsonObject(with: Data(contentsOf: file))) as? [String: [String: Any]] ?? [:]
        let write = {
            try? FileManager.default.createDirectory(at: context.data, withIntermediateDirectories: true)
            try? JSONSerialization.data(withJSONObject: kept).write(to: file)
        }
        switch op {
        case "alarms.list":
            let now = request["now"] as? Double ?? 0
            let ends = { (record: [String: Any]) in (record["at"] as? Double ?? 0) + (record["snooze"] as? Double ?? 0) }
            let live = kept.filter { ends($0.value) > now }
            if live.count != kept.count { kept = live; write() }
            let alarms = kept.sorted(by: { $0.key < $1.key }).map { tag, record -> [String: Any] in
                let snoozed = (record["at"] as? Double ?? 0) <= now
                return ["tag": tag, "title": record["title"] ?? "", "at": record["at"] ?? 0, "snooze": record["snooze"] ?? 0,
                        "sound": record["sound"] ?? "default", "state": snoozed ? "countdown" : "scheduled",
                        "until": snoozed ? ends(record) : 0]
            }
            reply.send(["ok": true, "supported": true, "authorized": true, "alarms": alarms])
        case "alarms.set":
            guard let tag = request["tag"] as? String, let at = request["at"] as? Double else {
                reply.fail("alarms.set needs tag, title and at")
                return
            }
            kept[tag] = ["at": at, "snooze": request["snooze"] as? Double ?? 0, "sound": request["sound"] as? String ?? "default", "title": request["title"] as? String ?? ""]
            write()
            reply.send(["ok": true])
        case "alarms.cancel":
            kept[request["tag"] as? String ?? ""] = nil
            write()
            reply.send(["ok": true])
        default:
            reply.fail("alarms answers list, set and cancel")
        }
    }
}
