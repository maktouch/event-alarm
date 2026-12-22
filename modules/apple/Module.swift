// The app's one native module: what app.ts asks with `native.later`. Alarms are
// Alarms.swift's (AlarmKit), places and trips Travel.swift's (MapKit), and the fetch of
// the calendar accounts Pull.swift's (EventKit).
import Foundation

final class Native: ExactModule {
    override func call(_ request: [String: Any]) throws -> [String: Any] {
        switch request["op"] as? String {
        case "status": return ["maps": !context.agent, "customSound": Sounds.has("custom")]
        default: throw ExactNativeRefusal("the module answers status")
        }
    }

    override func later(_ request: [String: Any], reply: ExactReply) {
        let op = request["op"] as? String ?? ""
        if op.hasPrefix("alarms.") {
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
