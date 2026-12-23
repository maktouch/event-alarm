// The app's one native module: what app.ts asks with `native.later`. Alarms are
// Alarms.swift's (AlarmKit), places and trips Travel.swift's (MapKit), and the fetch of
// the calendar accounts Pull.swift's (EventKit).
import Foundation

final class Native: ExactModule {
    /// AlarmKit's word that an alarm changed, passed on from the first time the alarms are asked for.
    private var alarmUpdates: Task<Void, Never>?

    override func destroy() { alarmUpdates?.cancel() }

    override func call(_ request: [String: Any]) throws -> [String: Any] {
        switch request["op"] as? String {
        case "status": return ["maps": !context.agent, "customSound": Sounds.has("custom")]
        default: throw ExactNativeRefusal("the module answers status")
        }
    }

    override func later(_ request: [String: Any], reply: ExactReply) {
        let op = request["op"] as? String ?? ""
        if op.hasPrefix("alarms.") {
            if alarmUpdates == nil { alarmUpdates = Alarms.updates(context: context) }
            Alarms.answer(op, request, context: context, reply: reply)
        } else if op == "sound.preview" {
            Sounds.preview(request, context: context, reply: reply)
        } else if op == "calendar.pull" {
            Pull.answer(request, context: context, reply: reply)
        } else {
            Travel.answer(op, request, context: context, reply: reply)
        }
    }
}

let exactModule: ExactModule.Type = Native.self
