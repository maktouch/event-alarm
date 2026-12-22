// The alarm's sound. AlarmKit rings the system's own alarm sound, or a file the app
// brings: one in the main bundle, or in Library/Sounds of the app's container. Exact ships
// assets/ as a folder of the bundle, so a sound is copied to Library/Sounds the first time
// it is asked for. `default` is the system's; the others are assets/sounds/<name>.wav
// (tools/make-sounds.py writes them), and `custom` the person's own file where the build
// has one (tools/custom-sound.sh).
import AVFoundation
import Foundation
#if os(iOS)
import ActivityKit
#endif

enum Sounds {
    nonisolated(unsafe) private static var player: AVAudioPlayer?
    nonisolated(unsafe) private static var plays = 0

    private static func bundled(_ name: String) -> URL? {
        guard name != "default", name.allSatisfy({ $0.isLetter }) else { return nil }
        return Bundle.main.url(forResource: name, withExtension: "wav", subdirectory: "assets/sounds")
    }

    static func has(_ name: String) -> Bool { bundled(name) != nil }

    /// The file's name for AlarmKit, in Library/Sounds: nil for the system's sound, or when
    /// the app has no such file.
    private static func installed(_ name: String) -> String? {
        guard let source = bundled(name), let library = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask).first else { return nil }
        let folder = library.appendingPathComponent("Sounds"), file = "eventalarm-\(name).wav", target = folder.appendingPathComponent(file)
        let size = { (url: URL) in (try? FileManager.default.attributesOfItem(atPath: url.path)[.size]) as? Int }
        if size(target) != size(source) { // absent, or a build brought another file by that name
            try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try? FileManager.default.removeItem(at: target)
            do { try FileManager.default.copyItem(at: source, to: target) } catch { return nil }
        }
        return file
    }

    #if os(iOS)
    @available(iOS 26.0, *)
    static func alert(_ name: String) -> AlertConfiguration.AlertSound {
        installed(name).map { .named($0) } ?? .default
    }
    #endif

    /// `{name}`: plays the first seconds of a sound, in place of the one playing; `default`
    /// only stops it. Answers at once.
    static func preview(_ request: [String: Any], context: ExactModuleContext, reply: ExactReply) {
        let name = request["name"] as? String ?? "default"
        if context.agent { reply.send(["ok": true]); return }
        DispatchQueue.main.async {
            player?.stop()
            player = nil
            plays += 1
            let play = plays
            guard let file = bundled(name), let next = try? AVAudioPlayer(contentsOf: file) else {
                #if os(iOS)
                try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
                #endif
                reply.send(["ok": true, "played": false])
                return
            }
            #if os(iOS)
            // As an alarm does, it sounds with the silent switch on.
            try? AVAudioSession.sharedInstance().setCategory(.playback, options: .duckOthers)
            try? AVAudioSession.sharedInstance().setActive(true)
            #endif
            player = next
            next.play()
            DispatchQueue.main.asyncAfter(deadline: .now() + 5) {
                guard plays == play else { return }
                player?.setVolume(0, fadeDuration: 0.4)
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                    guard plays == play else { return }
                    player?.stop()
                    player = nil
                    #if os(iOS)
                    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
                    #endif
                }
            }
            reply.send(["ok": true, "played": true])
        }
    }
}
