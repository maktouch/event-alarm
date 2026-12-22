// Refresh asks iOS to fetch the calendar accounts (Google, iCloud, Exchange) now, rather
// than wait for its own schedule: EventKit only reads the copy iOS keeps on the phone.
// `calendar.pull` answers `{ok, changed}` once that copy has changed and settled, or after
// six seconds without a change. iOS decides whether a fetch is due; this can ask, not force.
import EventKit
import Foundation

enum Pull {
    private final class Wait: @unchecked Sendable {
        var done = false, changed = false
        var token: NSObjectProtocol?
    }

    nonisolated(unsafe) private static var store: EKEventStore?

    static func answer(_ request: [String: Any], context: ExactModuleContext, reply: ExactReply) {
        if context.agent { reply.send(["ok": true, "changed": false]); return }
        DispatchQueue.main.async {
            guard EKEventStore.authorizationStatus(for: .event) == .fullAccess else {
                reply.send(["ok": false, "why": "no access"])
                return
            }
            let store = self.store ?? EKEventStore()
            self.store = store
            _ = store.calendars(for: .event)
            let wait = Wait()
            let finish = {
                guard !wait.done else { return }
                wait.done = true
                if let token = wait.token { NotificationCenter.default.removeObserver(token) }
                reply.send(["ok": true, "changed": wait.changed])
            }
            wait.token = NotificationCenter.default.addObserver(forName: .EKEventStoreChanged, object: store, queue: .main) { _ in
                guard !wait.changed else { return }
                wait.changed = true
                // An account arrives calendar by calendar: let the rest land.
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.5, execute: finish)
            }
            store.refreshSourcesIfNecessary()
            DispatchQueue.main.asyncAfter(deadline: .now() + 6, execute: finish)
        }
    }
}
