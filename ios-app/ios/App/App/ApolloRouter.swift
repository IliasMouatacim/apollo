import Capacitor
import UIKit

/// Hands a lock screen shortcut to the web app, without reloading it, so music keeps playing.
@MainActor
final class ApolloRouter {
    static let shared = ApolloRouter()

    private weak var controller: CAPBridgeViewController?
    private var delivery: Task<Void, Never>?

    func attach(_ controller: CAPBridgeViewController) {
        self.controller = controller
        NotificationCenter.default.removeObserver(self)
        NotificationCenter.default.addObserver(self, selector: #selector(deliver), name: ApolloRoute.requested, object: nil)
        deliver()
    }

    func open(_ urls: [URL]) {
        if let screen = urls.lazy.compactMap(ApolloScreen.init(url:)).first { ApolloRoute.request(screen) }
    }

    /// The page may still be loading or signing in, so ask until it answers.
    @objc private func deliver() {
        guard controller != nil, let screen = ApolloRoute.pending else { return }
        ApolloRoute.pending = nil
        delivery?.cancel()
        guard screen != .home else { return }
        delivery = Task { [weak self] in
            for _ in 0..<75 {
                if Task.isCancelled { return }
                let script = "Boolean(window.apolloOpen && window.apolloOpen('\(screen.rawValue)'))"
                if let done = try? await self?.controller?.webView?.evaluateJavaScript(script) as? Bool, done { return }
                try? await Task.sleep(nanoseconds: 400_000_000)
            }
        }
    }
}
