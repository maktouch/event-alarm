// Travel time by Apple Maps (MKDirections' ETA), the place an event's location text or a
// typed address names (MKLocalSearch, nearest to where the person leaves from), and the
// address of a point (where the person is, as the label of where they leave from). Under the agent
// neither reaches Maps, so a drive repeats and app.ts falls back to its own estimate.
import Foundation
import MapKit

enum Travel {
    static func answer(_ op: String, _ request: [String: Any], context: ExactModuleContext, reply: ExactReply) {
        if context.agent { reply.send(["ok": false, "why": "agent"]); return }
        DispatchQueue.main.async {
            switch op {
            case "locate": locate(request, reply)
            case "eta": eta(request, reply)
            case "name": name(request, reply)
            default: reply.fail("the module answers locate, eta, name and alarms.*")
            }
        }
    }

    private static func item(_ lat: Double, _ lon: Double) -> MKMapItem {
        if #available(iOS 26.0, macOS 26.0, tvOS 26.0, *) {
            return MKMapItem(location: CLLocation(latitude: lat, longitude: lon), address: nil)
        }
        return MKMapItem(placemark: MKPlacemark(coordinate: CLLocationCoordinate2D(latitude: lat, longitude: lon)))
    }

    private static func coordinate(_ item: MKMapItem) -> CLLocationCoordinate2D {
        if #available(iOS 26.0, macOS 26.0, tvOS 26.0, *) { return item.location.coordinate }
        return item.placemark.coordinate
    }

    private static func label(_ item: MKMapItem) -> String? {
        if #available(iOS 26.0, macOS 26.0, tvOS 26.0, *) {
            return item.address?.shortAddress ?? item.address?.fullAddress ?? item.name
        }
        return item.name
    }

    /// `{lat, lon}`: the address Maps gives the point, as `{ok, label}`.
    private static func name(_ request: [String: Any], _ reply: ExactReply) {
        guard let lat = request["lat"] as? Double, let lon = request["lon"] as? Double else { reply.fail("name needs lat and lon"); return }
        guard #available(iOS 26.0, macOS 26.0, tvOS 26.0, *),
              let lookup = MKReverseGeocodingRequest(location: CLLocation(latitude: lat, longitude: lon)) else {
            reply.send(["ok": false, "why": "unsupported"])
            return
        }
        lookup.getMapItems { items, error in
            _ = lookup // kept until Maps answers
            guard let text = items?.first.flatMap(label) else {
                reply.send(["ok": false, "why": error?.localizedDescription ?? "no address"])
                return
            }
            reply.send(["ok": true, "label": text])
        }
    }

    /// `{query, nearLat?, nearLon?}`: the first place Maps finds for the text, searched
    /// around the point given, as `{ok, lat, lon, name, label}`.
    private static func locate(_ request: [String: Any], _ reply: ExactReply) {
        guard let query = request["query"] as? String, !query.isEmpty else { reply.fail("locate needs a query"); return }
        let search = MKLocalSearch.Request()
        search.naturalLanguageQuery = query
        if let lat = request["nearLat"] as? Double, let lon = request["nearLon"] as? Double {
            search.region = MKCoordinateRegion(center: CLLocationCoordinate2D(latitude: lat, longitude: lon),
                                               latitudinalMeters: 150_000, longitudinalMeters: 150_000)
        }
        MKLocalSearch(request: search).start { response, error in
            guard let found = response?.mapItems.first else {
                reply.send(["ok": false, "why": error?.localizedDescription ?? "no place"])
                return
            }
            let at = coordinate(found)
            reply.send(["ok": true, "lat": at.latitude, "lon": at.longitude, "name": found.name ?? query, "label": label(found) ?? query])
        }
    }

    /// `{fromLat, fromLon, toLat, toLon, mode, arrive?}`: the expected trip, for an
    /// arrival at `arrive` (epoch ms) so that hour's traffic counts, as `{ok, seconds, meters}`.
    private static func eta(_ request: [String: Any], _ reply: ExactReply) {
        guard let fromLat = request["fromLat"] as? Double, let fromLon = request["fromLon"] as? Double,
              let toLat = request["toLat"] as? Double, let toLon = request["toLon"] as? Double else {
            reply.fail("eta needs fromLat, fromLon, toLat and toLon")
            return
        }
        let trip = MKDirections.Request()
        trip.source = item(fromLat, fromLon)
        trip.destination = item(toLat, toLon)
        switch request["mode"] as? String {
        case "walk": trip.transportType = .walking
        case "transit": trip.transportType = .transit
        default: trip.transportType = .automobile
        }
        if let arrive = request["arrive"] as? Double, arrive > Date().timeIntervalSince1970 * 1000 {
            trip.arrivalDate = Date(timeIntervalSince1970: arrive / 1000)
        }
        MKDirections(request: trip).calculateETA { response, error in
            guard let response else {
                reply.send(["ok": false, "why": error?.localizedDescription ?? "no route"])
                return
            }
            reply.send(["ok": true, "seconds": response.expectedTravelTime, "meters": response.distance])
        }
    }
}
