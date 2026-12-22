import AppIntents
import Foundation

/// The places a lock screen shortcut can open. Shared by the app and its widgets.
enum ApolloScreen: String, CaseIterable {
    case home, search, favorites, mix

    static let scheme = "apolloplayer"

    var url: URL { URL(string: "\(Self.scheme)://\(rawValue)")! }

    init?(url: URL) {
        guard url.scheme == Self.scheme, let host = url.host else { return nil }
        self.init(rawValue: host)
    }
}

/// Where an intent leaves its destination for the app, which may still be launching.
enum ApolloRoute {
    static let requested = Notification.Name("ApolloRouteRequested")
    @MainActor static var pending: ApolloScreen?

    @MainActor static func request(_ screen: ApolloScreen) {
        pending = screen
        NotificationCenter.default.post(name: requested, object: nil)
    }
}

@available(iOS 18.0, *)
extension ApolloScreen: AppEnum {
    static var typeDisplayRepresentation: TypeDisplayRepresentation { "Apollo screen" }
    static var caseDisplayRepresentations: [ApolloScreen: DisplayRepresentation] {
        [.home: "Apollo", .search: "Search", .favorites: "Favorites", .mix: "Daily Mix"]
    }
}

/// Runs inside the app: iOS opens it first because this file belongs to both targets.
@available(iOS 18.0, *)
struct OpenApolloIntent: OpenIntent {
    static var title: LocalizedStringResource { "Open Apollo" }

    @Parameter(title: "Screen")
    var target: ApolloScreen

    init() {}
    init(_ screen: ApolloScreen) { target = screen }

    @MainActor
    func perform() async throws -> some IntentResult {
        ApolloRoute.request(target)
        return .result()
    }
}
