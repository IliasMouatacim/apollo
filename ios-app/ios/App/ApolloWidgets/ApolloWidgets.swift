import AppIntents
import SwiftUI
import WidgetKit

@main
struct ApolloWidgets: WidgetBundle {
    var body: some Widget {
        OpenWidget()
        SearchWidget()
        FavoritesWidget()
        MixWidget()
        if #available(iOS 18.0, *) {
            OpenControl()
            SearchControl()
            FavoritesControl()
            MixControl()
        }
    }
}

// MARK: Round shortcuts under the clock

struct Entry: TimelineEntry {
    let date: Date
}

/// Shortcuts never change, so one entry lasts forever.
struct Still: TimelineProvider {
    func placeholder(in context: Context) -> Entry { Entry(date: .now) }
    func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) { completion(Entry(date: .now)) }
    func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
        completion(Timeline(entries: [Entry(date: .now)], policy: .never))
    }
}

private func shortcut(
    _ screen: ApolloScreen, name: LocalizedStringKey, about: LocalizedStringKey, @ViewBuilder content: @escaping () -> some View
) -> some WidgetConfiguration {
    StaticConfiguration(kind: "apollo.\(screen.rawValue)", provider: Still()) { _ in
        content()
            .widgetURL(screen.url)
            .accessibilityLabel(Text(name))
            .clearBackground()
    }
    .configurationDisplayName(name)
    .description(about)
    .supportedFamilies([.accessoryCircular])
}

struct OpenWidget: Widget {
    var body: some WidgetConfiguration {
        shortcut(.home, name: "Apollo", about: "Open Apollo.") { ApolloBadge() }
    }
}

struct SearchWidget: Widget {
    var body: some WidgetConfiguration {
        shortcut(.search, name: "Search", about: "Find a song, ready to type.") { SymbolBadge(symbol: "magnifyingglass") }
    }
}

struct FavoritesWidget: Widget {
    var body: some WidgetConfiguration {
        shortcut(.favorites, name: "Favorites", about: "Open the songs you love.") { SymbolBadge(symbol: "heart.fill") }
    }
}

struct MixWidget: Widget {
    var body: some WidgetConfiguration {
        shortcut(.mix, name: "Daily Mix", about: "Play today’s mix.") { SymbolBadge(symbol: "play.fill") }
    }
}

struct SymbolBadge: View {
    let symbol: String

    var body: some View {
        ZStack {
            AccessoryWidgetBackground()
            Image(systemName: symbol).font(.system(size: 24, weight: .semibold))
        }
    }
}

private extension View {
    /// iOS 17 and later want to be told that a widget draws its own background.
    @ViewBuilder func clearBackground() -> some View {
        if #available(iOS 17.0, *) {
            containerBackground(.clear, for: .widget)
        } else {
            self
        }
    }
}

// MARK: Buttons in the bottom corners and Control Center

@available(iOS 18.0, *)
private func control(
    _ screen: ApolloScreen, name: LocalizedStringResource, about: LocalizedStringResource, label: @escaping () -> Label<Text, Image>
) -> some ControlWidgetConfiguration {
    StaticControlConfiguration(kind: "apollo.control.\(screen.rawValue)") {
        ControlWidgetButton(action: OpenApolloIntent(screen), label: label)
    }
    .displayName(name)
    .description(about)
}

@available(iOS 18.0, *)
struct OpenControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        control(.home, name: "Open Apollo", about: "Open Apollo.") { Label("Apollo", image: "apollo") }
    }
}

@available(iOS 18.0, *)
struct SearchControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        control(.search, name: "Search Apollo", about: "Find a song, ready to type.") { Label("Search", systemImage: "magnifyingglass") }
    }
}

@available(iOS 18.0, *)
struct FavoritesControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        control(.favorites, name: "Apollo Favorites", about: "Open the songs you love.") { Label("Favorites", systemImage: "heart.fill") }
    }
}

@available(iOS 18.0, *)
struct MixControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        control(.mix, name: "Apollo Daily Mix", about: "Play today’s mix.") { Label("Daily Mix", systemImage: "play.fill") }
    }
}
