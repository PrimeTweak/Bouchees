// No milk on the list — fortified soy beverage instead, with an amber note
// saying what it replaces, so that standing in front of the shelf they know
// why.

import SwiftUI
/* UIImpactFeedbackGenerator. */
import UIKit

struct ShoppingScreen: View {
    @Environment(AppState.self) private var app
    @State private var checked: Set<String> = []

    /// Aisles the shopper has opened or closed by hand: only what was TOUCHED
    /// is stored.
    @State private var aisleOpened: [String: Bool] = [:]
    @State private var loaded = false

    /// The ticked items, folded at the bottom until asked for.
    @State private var cartOpen = false

    /// The whole week, or one day when the strip is narrowed.
    private var items: [ShoppingItem] {
        dayFilter ? app.shoppingList(on: app.selectedDay) : app.shoppingList
    }

    /// Off by default: the week is the normal shopping trip, and a day is the
    /// exception asked for.
    @State private var dayFilter = false

    /// The aisle the chips narrowed the list to; nil shows them all.
    @State private var aisleFilter: String?

    /// The staples — salt, oil, baking powder — sit in their own group at
    /// the end, "Check the pantry", rather than among the things to buy.
    private var byAisle: [(aisle: String, items: [ShoppingItem])] {
        let groups = Dictionary(grouping: items) { Self.group(of: $0) }
        return Self.aisleOrder.compactMap { a in
            guard let list = groups[a], !list.isEmpty else { return nil }
            return (a, list)
        }
    }

    private static let aisleOrder = ["produce", "protein", "refrigerated",
                                     "pantry", "frozen", "other", "staples"]

    /// What is actually bought: everything but the staples.
    private var toBuy: [ShoppingItem] { items.filter { $0.staple != true } }

    /// The chosen aisle while it is still on the list: picking another day
    /// can empty it, and the list then falls back to every aisle.
    private var activeFilter: String? {
        guard let f = aisleFilter, byAisle.contains(where: { $0.aisle == f }) else { return nil }
        return f
    }

    private var shownAisles: [(aisle: String, items: [ShoppingItem])] {
        guard let f = activeFilter else { return byAisle }
        return byAisle.filter { $0.aisle == f }
    }

    /// Ticked items of the aisles on screen, in list order.
    private var inCart: [ShoppingItem] {
        items.filter { checked.contains($0.id) && (activeFilter == nil || Self.group(of: $0) == activeFilter) }
    }

    private static func group(of item: ShoppingItem) -> String {
        item.staple == true ? "staples" : item.aisle
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                header

                scopePicker
                    .padding(.horizontal, Layout.gutter)
                    .padding(.top, 20)

                /* Shown only in day mode. */
                if dayFilter {
                    weekStrip
                        .transition(.move(edge: .top).combined(with: .opacity))
                }
                progress
                if byAisle.count > 1 {
                    aisleChips
                }
                ForEach(shownAisles, id: \.aisle) { group in
                    aisleSection(group)
                }
                if !inCart.isEmpty {
                    cartGroup
                }

                if items.isEmpty {
                    EmptyState(symbol: "cart",
                               title: "Nothing to buy yet",
                               message: "This week's recipes will fill the list.")
                        .padding(.top, 60)
                }
            }
            .padding(.bottom, 24)
        }
        .background(Tone.canvas.ignoresSafeArea())
        .toolbar(.hidden, for: .navigationBar)
        /* The same bar as recipes: the title sits at the height of Family,
         * and the child pill stays top-trailing while the list scrolls. */
        .softTopBar { ChildTopBar() }
        .onAppear {
            guard !loaded else { return }
            checked = app.checkedItems
            loaded = true
        }
    }

    // MARK: - Pieces

    private var header: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text("Shopping")
                .scaledFont(Type.display)
                .foregroundStyle(Tone.text)
            Text(subtitle)
                .scaledFont(Type.label)
                .foregroundStyle(Tone.text2)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, Layout.gutter)
        .padding(.top, 8)
    }

    /// The scale of the job, which is what this screen was missing.
    private var subtitle: String {
        String(format: String(localized: "%lld recipes · %lld items"),
               dayFilter ? app.recipes(on: app.selectedDay).count
                         : app.weekRecipes.count,
               toBuy.count)
    }

    /// Touching a day narrows the list to what that day needs.
    @ViewBuilder
    private var weekStrip: some View {
        @Bindable var e = app
        DayStrip(selected: $e.selectedDay,
                 counts: (0..<7).map { app.recipes(on: $0).count })
            .padding(.horizontal, Layout.gutter)
            .padding(.top, 20)
    }

    /// Scope first, then which day: two segments rather than one toggle, in
    /// the system's own control.
    private var scopePicker: some View {
        Picker("Shopping list", selection: $dayFilter.animation(.soft(0.26))) {
            Text("Whole week").tag(false)
            Text("By day").tag(true)
        }
        .pickerStyle(.segmented)
        .controlSize(.large)
        .onChange(of: dayFilter) {
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
        }
    }

    /// What is LEFT, not what is done: standing at the door of a shop, the
    /// question is how much is left to find. The ring says how far along.
    private var progress: some View {
        let left = toBuy.filter { !checked.contains($0.id) }.count
        return HStack(spacing: 16) {
            ZStack {
                Circle()
                    .stroke(Tone.text.opacity(0.07), lineWidth: 8)
                Circle()
                    .trim(from: 0, to: ratio)
                    .stroke(Tone.brand, style: StrokeStyle(lineWidth: 8, lineCap: .round))
                    .rotationEffect(.degrees(-90))
                Text(Double(ratio), format: .percent.precision(.fractionLength(0)))
                    .scaledFont(Type.caption, weight: .bold, design: .rounded)
                    .foregroundStyle(Tone.brand)
                    .contentTransition(.numericText())
            }
            .frame(width: 60, height: 60)

            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline, spacing: 7) {
                    Text("\(left)")
                        .scaledFont(Type.display, design: .rounded)
                        .kerning(-0.6)
                        .foregroundStyle(Tone.text)
                        .contentTransition(.numericText())
                    Text("left to buy")
                        .scaledFont(Type.body, weight: .semibold)
                        .foregroundStyle(Tone.text)
                }
                Label {
                    Text(String(format: String(localized: "%lld in the cart"),
                                toBuy.count - left))
                } icon: {
                    Image(systemName: "cart")
                }
                .scaledFont(Type.caption)
                .foregroundStyle(Tone.text3)
                .contentTransition(.numericText())
            }
            Spacer(minLength: 0)
        }
        .padding(16)
        .card()
        .shadow(color: .black.opacity(0.06), radius: 14, y: 6)
        .padding(.horizontal, 16)
        .padding(.top, 18)
        .animation(.soft(0.3), value: checked.count)
    }

    private var ratio: CGFloat {
        toBuy.isEmpty ? 0 : CGFloat(toBuy.filter { checked.contains($0.id) }.count) / CGFloat(toBuy.count)
    }

    /// "All", then one chip per aisle: a chip narrows the list to its aisle.
    private var aisleChips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 7) {
                chip(nil, symbol: "list.bullet", label: "All",
                     done: items.filter { checked.contains($0.id) }.count, total: items.count)
                ForEach(byAisle, id: \.aisle) { group in
                    chip(group.aisle, symbol: Self.aisleSymbol(group.aisle),
                         label: Self.aisleLabel(group.aisle),
                         done: group.items.filter { checked.contains($0.id) }.count,
                         total: group.items.count)
                }
            }
            .padding(.horizontal, Layout.gutter)
        }
        .scrollClipDisabled()
        .padding(.top, 16)
    }

    private func chip(_ aisle: String?, symbol: String, label: LocalizedStringKey,
                      done: Int, total: Int) -> some View {
        let on = activeFilter == aisle
        let tone = aisle.map(Self.aisleTone) ?? Tone.text2
        let selected = Self.selectedStyle(aisle)
        return Button {
            withAnimation(.soft(0.25)) {
                aisleFilter = aisle
                if let aisle { aisleOpened[aisle] = true }
            }
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
        } label: {
            HStack(spacing: 5) {
                Image(systemName: symbol)
                    .foregroundStyle(on ? selected.ink : tone)
                Text(label)
                Text(verbatim: "\(done)/\(total)")
                    .monospacedDigit()
                    .foregroundStyle(on ? selected.ink : Tone.text2)
            }
            .scaledFont(Type.caption, weight: .semibold)
            .foregroundStyle(on ? selected.ink : Tone.text)
            .padding(.horizontal, 11)
            .frame(height: 32)
            .background(on ? selected.fill : tone.opacity(0.11), in: Capsule())
            .tapArea(32, .vertical)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? [.isSelected] : [])
    }

    /// A count per aisle, and a way to shut it: "1/6" tells a parent when
    /// they can leave the aisle. Ticked items leave for the cart group.
    @ViewBuilder
    private func aisleSection(_ group: (aisle: String, items: [ShoppingItem])) -> some View {
        let open = isOpen(group)
        let left = group.items.filter { !checked.contains($0.id) }
        let tone = Self.aisleTone(group.aisle)
        Button {
            withAnimation(.soft(0.28)) {
                aisleOpened[group.aisle] = !open
            }
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
        } label: {
            HStack(spacing: 8) {
                Image(systemName: Self.aisleSymbol(group.aisle))
                    .scaledFont(Type.caption, weight: .semibold)
                    .foregroundStyle(tone)
                    .frame(width: 26, height: 26)
                    .background(tone.opacity(0.13),
                                in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                Text(Self.aisleLabel(group.aisle)).eyebrow()
                Spacer(minLength: 0)
                Text("\(group.items.count - left.count)/\(group.items.count)")
                    .scaledFont(Type.caption, weight: .semibold)
                    .monospacedDigit()
                    .foregroundStyle(Tone.text3)
                Image(systemName: "chevron.right")
                    .scaledFont(Type.caption, weight: .semibold)
                    .foregroundStyle(Tone.text3)
                    .rotationEffect(.degrees(open ? 90 : 0))
            }
            .frame(height: Layout.tapTarget)
            .padding(.horizontal, Layout.gutter)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .padding(.top, 14)

        if open && !left.isEmpty {
            rows(left)
                .transition(.opacity)
        }
    }

    /// The rows of one group on a card, each with the photos of the dishes
    /// it goes into.
    private func rows(_ list: [ShoppingItem], done: Bool = false) -> some View {
        let byName = Dictionary(app.weekRecipes.map { ($0.name, $0) },
                                uniquingKeysWith: { first, _ in first })
        return VStack(spacing: 0) {
            ForEach(list) { item in
                ShoppingRow(item: item, done: done, dishes: dishes(of: item, in: byName)) {
                    toggle(item)
                }
                if item.id != list.last?.id {
                    Divider().overlay(Tone.hairline)
                        .padding(.leading, 53)
                }
            }
        }
        .card()
        .padding(.horizontal, 16)
    }

    /// The week's dishes an item goes into, matched by name.
    private func dishes(of item: ShoppingItem,
                        in byName: [String: Recipe]) -> [(recipe: Recipe, result: AdaptedRecipe)] {
        item.recipes.compactMap { name in
            guard let r = byName[name], let v = app.resultFor(r) else { return nil }
            return (recipe: r, result: v)
        }
    }

    /// Ticked items leave their aisle for one folded group at the bottom:
    /// the list shrinks to what is still to find.
    private var cartGroup: some View {
        VStack(spacing: 0) {
            Button {
                withAnimation(.soft(0.28)) { cartOpen.toggle() }
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
            } label: {
                HStack(spacing: 10) {
                    Image(systemName: "checkmark")
                        .scaledFont(Type.label, weight: .bold)
                        .foregroundStyle(Tone.onFill)
                        .frame(width: 24, height: 24)
                        .background(Tone.brandFill, in: Circle())
                    Text("In the cart")
                        .scaledFont(Type.body, weight: .semibold)
                        .foregroundStyle(Tone.text)
                    Text(cartPreview)
                        .scaledFont(Type.caption)
                        .foregroundStyle(Tone.text3)
                        .lineLimit(1)
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.right")
                        .scaledFont(Type.caption, weight: .semibold)
                        .foregroundStyle(Tone.text3)
                        .rotationEffect(.degrees(cartOpen ? 90 : 0))
                }
                .padding(.horizontal, 16)
                .frame(minHeight: Layout.tapTarget + 6)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)

            if cartOpen {
                rows(inCart, done: true)
                    .padding(.horizontal, -16)
                    .padding(.bottom, 4)
                    .transition(.opacity)
            }
        }
        .background(Tone.text.opacity(0.045),
                    in: RoundedRectangle(cornerRadius: Layout.cardRadius, style: .continuous))
        .padding(.horizontal, 16)
        .padding(.top, 22)
    }

    /// "Mango, Onion and 5 more".
    private var cartPreview: String {
        let names = inCart.map(\.name)
        let shown = names.prefix(2).joined(separator: ", ")
        guard names.count > 2 else { return shown }
        return String(format: String(localized: "%@ and %lld more"), shown, names.count - 2)
    }

    /// Whether an aisle shows its rows: a hand-set answer wins, in both
    /// directions — that is what makes a finished aisle re-openable.
    private func isOpen(_ group: (aisle: String, items: [ShoppingItem])) -> Bool {
        if let chosen = aisleOpened[group.aisle] { return chosen }
        return !group.items.allSatisfy { checked.contains($0.id) }
    }

    private func toggle(_ item: ShoppingItem) {
        withAnimation(.soft(0.2)) {
            if checked.contains(item.id) { checked.remove(item.id) }
            else { checked.insert(item.id) }
            /* Ticking clears a hand-set answer: the aisle follows its own
             * state again, and folds when done. */
            aisleOpened[item.aisle] = nil
        }
        app.saveCheckedItems(checked)
    }

    /// One symbol per aisle, mirroring `aisleLabel`: a shop is navigated by
    /// section, and a glyph is read faster than a word while walking.
    private static func aisleSymbol(_ a: String) -> String {
        switch a {
        case "produce": return "carrot.fill"
        case "protein": return "fish.fill"
        case "refrigerated": return "thermometer.snowflake"
        case "pantry": return "cabinet.fill"
        case "staples": return "checkmark.seal"
        case "frozen": return "snowflake"
        default: return "bag.fill"
        }
    }

    /// The aisle's colour, from the app's palette: it tints the symbol and
    /// its chip, never the words.
    private static func aisleTone(_ a: String) -> Color {
        switch a {
        case "produce": return Tone.yes
        case "protein": return Tone.brand
        case "pantry": return Tone.swap
        default: return Tone.text2
        }
    }

    /// A selected chip: the aisle's dark fill under white, or the ink under
    /// the canvas for "All" and the neutral aisles.
    private static func selectedStyle(_ a: String?) -> (fill: Color, ink: Color) {
        switch a ?? "" {
        case "produce": return (Tone.yesFill, Tone.onFill)
        case "protein": return (Tone.brandFill, Tone.onFill)
        case "pantry": return (Tone.swapFill, Tone.onFill)
        default: return (Tone.text, Tone.canvas)
        }
    }

    private static func aisleLabel(_ a: String) -> LocalizedStringKey {
        switch a {
        case "produce": return "Produce"
        case "protein": return "Meat and fish"
        case "refrigerated": return "Refrigerated"
        case "pantry": return "Pantry"
        case "staples": return "Check the pantry"
        case "frozen": return "Frozen"
        default: return "Other"
        }
    }
}

// MARK: - Row

private struct ShoppingRow: View {
    let item: ShoppingItem
    let done: Bool
    /// The week's dishes this ingredient goes into, for their photos.
    var dishes: [(recipe: Recipe, result: AdaptedRecipe)] = []
    let tap: () -> Void

    var body: some View {
        Button {
            /* Confirms without looking: the light tap the scanner uses. */
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            tap()
        } label: {
            HStack(spacing: 13) {
                checkbox

                VStack(alignment: .leading, spacing: 4) {
                    Text(item.name)
                        .scaledFont(Type.body)
                        .foregroundStyle(done ? Tone.text3 : Tone.text)
                        .strikethrough(done, color: Tone.text3)
                        .multilineTextAlignment(.leading)

                    /* The reason, where the parent needs it: in front of the
                     * shelf, not back in the recipe. */
                    if let replaces = item.replaces {
                        HStack(spacing: 5) {
                            Image(systemName: "arrow.triangle.swap")
                                .scaledFont(Type.micro, weight: .bold)
                            Text(String(format: String(localized: "replaces %@"), replaces))
                                .scaledFont(Type.micro, weight: .semibold)
                        }
                        .foregroundStyle(Tone.swapInk)
                        .padding(.horizontal, 9)
                        .padding(.vertical, 3)
                        .background(Tone.swap.opacity(0.10), in: Capsule())
                        .padding(.top, 2)
                    }

                    /* Why there is so much of it, and what is lost by
                     * skipping it. */
                    if item.recipes.count > 1 {
                        recipeLine
                    }
                }

                Spacer(minLength: 8)

                if !item.quantityLabel.isEmpty {
                    Text(item.quantityLabel)
                        .scaledFont(Type.secondary, weight: .semibold)
                        .monospacedDigit()
                        .foregroundStyle(done ? Tone.text3 : Tone.text2)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 4)
                        .background(Tone.text.opacity(0.055), in: Capsule())
                        .fixedSize()
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(done ? [.isSelected] : [])
    }

    /// The dishes' photos, overlapping, then their names — or their count
    /// once the names no longer fit on one line.
    private var recipeLine: some View {
        HStack(spacing: 6) {
            HStack(spacing: -6) {
                ForEach(Array(dishes.prefix(3).enumerated()), id: \.offset) { _, dish in
                    RecipeVisual(recipe: dish.recipe, result: dish.result, compact: true)
                        .frame(width: 18, height: 18)
                        .clipShape(Circle())
                        .overlay { Circle().strokeBorder(Tone.cardTop, lineWidth: 1.5) }
                }
            }
            .accessibilityHidden(true)
            Text(item.recipes.count > 2
                 ? String(format: String(localized: "%lld recipes"), item.recipes.count)
                 : item.recipes.joined(separator: " · "))
                .scaledFont(Type.caption)
                .foregroundStyle(Tone.text3)
                .lineLimit(1)
        }
    }

    /// 24pt and round, drawn in text2 so the outline clears AA; the whole
    /// row is the target, and a tick fills in the brand, like the ring.
    private var checkbox: some View {
        ZStack {
            Circle()
                .strokeBorder(done ? .clear : Tone.text2, lineWidth: 1.8)
            if done {
                Circle()
                    .fill(Tone.brandFill)
                Image(systemName: "checkmark")
                    .scaledFont(Type.label, weight: .bold)
                    .foregroundStyle(Tone.onFill)
            }
        }
        .frame(width: 24, height: 24)
        .animation(.soft(0.18), value: done)
    }
}
