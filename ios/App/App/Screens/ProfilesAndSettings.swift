// ProfilesAndSettings.swift
// Children's profiles stay on the device, which is what the App Store
// privacy labels declare; nothing here sends them anywhere.

import SwiftUI
import StoreKit
import UIKit

// MARK: - Profiles

struct ProfileEditor: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State var profile: ChildProfile
    /// False for a child not saved yet: there is nothing to remove.
    var canRemove = false
    @State private var confirmRemove = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    VStack(alignment: .leading, spacing: 9) {
                        FieldLabel("First name")
                        TextField("First name", text: $profile.name)
                            .textInputAutocapitalization(.words)
                            .autocorrectionDisabled()
                            .scaledFont(Type.title, weight: .semibold)
                            .foregroundStyle(Tone.text)
                            .padding(14)
                            .background(Tone.surface,
                                        in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    }

                    VStack(alignment: .leading, spacing: 9) {
                        FieldLabel("Age")
                        AgePicker(ageMonths: $profile.ageMonths)
                    }

                    VStack(alignment: .leading, spacing: 9) {
                        FieldLabel("Allergens avoided")
                        /* The onboarding's pad, not a second grid: the same
                         * cells, glyphs and brand selection on both screens. */
                        AllergenPad(selected: $profile.allergens, families: app.knownAllergens)
                    }

                    if canRemove {
                        Button(role: .destructive) { confirmRemove = true } label: {
                            Text("Remove this child")
                                .scaledFont(Type.body, weight: .medium)
                                .frame(maxWidth: .infinity)
                                .frame(height: Layout.tapTarget)
                        }
                        .foregroundStyle(Tone.no)
                        .background(Tone.no.opacity(0.08),
                                    in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                        .padding(.top, 8)
                    }
                }
                .padding(.horizontal, Layout.gutter)
                .padding(.vertical, 20)
            }
            .background(Tone.canvas.ignoresSafeArea())
            .alert("Remove this profile?", isPresented: $confirmRemove) {
                Button("Remove", role: .destructive) { app.remove(profile); dismiss() }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("The week and the shopping list will be rebuilt for the children who remain.")
            }
            .navigationTitle(profile.name.isEmpty ? "New child" : profile.name)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        if profile.name.trimmingCharacters(in: .whitespaces).isEmpty {
                            profile.name = String(localized: "My child")
                        }
                        app.save(profile)
                        dismiss()
                    }
                }
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
    }
}

struct FieldLabel: View {
    let text: String
    init(_ text: String) { self.text = text }

    var body: some View {
        Text(text)
            .eyebrow()
    }
}

// MARK: - Settings

struct SettingsScreen: View {
    @Environment(AppState.self) private var app
    @State private var showPaywall = false
    @State private var showSettings = false
    @State private var showDemo = false
    @State private var editing: ChildProfile?
    @State private var settingsHeight: CGFloat = 0
    @State private var reminderOn = WeeklyReminder.enabled
    @State private var email = ""

    /* A single body holding all five defeats the type checker — "unable to
     * type-check in reasonable time" is what a 200-line ViewBuilder earns. */
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                /* Family, not settings: the core object of the app — who the
                 * cooking is for — was filed as a technical preference. */
                HStack(alignment: .center) {
                    Text("Family")
                        .scaledFont(Type.display)
                        .foregroundStyle(Tone.text)
                    Spacer(minLength: 8)
                    /* Settings behind a gear: the tab is about the children,
                     * and its first section used to be the phone's theme. */
                    Button { showSettings = true } label: {
                        Image(systemName: "gearshape")
                            .scaledFont(Type.heading, weight: .semibold)
                            .foregroundStyle(Tone.text)
                            .frame(width: 36, height: 36)
                            .tapArea(36)
                    }
                    .buttonStyle(.plain)
                    .glass(Circle())
                    .accessibilityLabel(Text("Settings"))
                }
                .padding(.top, 8)

                childrenSection
                tableSection
            }
            .padding(.horizontal, Layout.gutter)
            .padding(.bottom, 130)
        }
        .background(Tone.canvas.ignoresSafeArea())
        .toolbar(.hidden, for: .navigationBar)
        .softTopBar { EmptyView() }
        .sheet(isPresented: $showPaywall) { PaywallScreen() }
        .sheet(isPresented: $showSettings) { settingsSheet }
    }

    /// Appearance, subscription, content, the demo, about — one sheet, sized
    /// to its content like About.
    private var settingsSheet: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    /* Same title, same distance from the handle, as About. */
                    Text("Settings").scaledFont(Type.display).foregroundStyle(Tone.text)
                    appearanceSection
                    subscriptionSection
                    contentSection
                    demoSection
                    footnotes
                }
                .padding(.horizontal, Layout.gutter)
                .padding(.top, 26)
                .padding(.bottom, 24)
                .background {
                    GeometryReader { geo in
                        Color.clear.onAppear { settingsHeight = geo.size.height }
                            .onChange(of: geo.size.height) { _, h in settingsHeight = h }
                    }
                }
            }
            .background(Tone.canvas.ignoresSafeArea())
            .toolbar(.hidden, for: .navigationBar)
        }
        /* Sized to its content, like About. */
        .presentationDetents(settingsHeight > 0
            ? [.height(min(max(settingsHeight, 320), UIScreen.main.bounds.height * 0.92)), .large]
            : [.medium, .large])
        .presentationDragIndicator(.visible)
    }

    /// Replay the demo and the week — for a partner, or after skipping it.
    private var demoSection: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("The demo").eyebrow().padding(.top, 26).padding(.bottom, 9)
            Button { showDemo = true } label: {
                SettingRow(title: "Replay the demo", value: "")
            }
            .buttonStyle(.plain)
            .card()
        }
        .fullScreenCover(isPresented: $showDemo) { ReplayDemo(done: { showDemo = false }) }
    }

    private var appearanceSection: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Appearance").eyebrow().padding(.top, 26).padding(.bottom, 9)
            HStack {
                Text("Theme")
                    .scaledFont(Type.secondary)
                    .foregroundStyle(Tone.text)
                Spacer(minLength: 10)
                ThemeSegments(theme: Binding(get: { app.theme },
                                             set: { app.theme = $0 }))
            }
            .padding(.horizontal, 15)
            .padding(.vertical, 14)
            .card()

            Text("Auto follows your iPhone, including the switch at sunset.")
                .scaledFont(Type.note)
                .foregroundStyle(Tone.text3)
                .padding(.horizontal, 5)
                .padding(.top, 9)
        }
    }

    private var childrenSection: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Your children").eyebrow().padding(.top, 26).padding(.bottom, 9)
            ForEach(Array(app.profiles.enumerated()), id: \.element.id) { i, p in
                /* Straight to this child's editor: the list in between
                 * repeated the children and offered "add" a second time. */
                Button { editing = p } label: {
                    ChildCard(profile: p, index: i, figures: app.figures(for: p),
                              allergens: p.allergens.map { (id: $0, name: app.allergenName($0)) })
                }
                .buttonStyle(.plain)
                .padding(.bottom, 12)
            }
            /* A new profile, and a new id, on every tap: a shared one made the
             * second child added replace the first. */
            Button { editing = ChildProfile(name: "", ageMonths: 9, allergens: []) } label: {
                HStack(spacing: 12) {
                    Image(systemName: "plus")
                        .scaledFont(Type.heading, weight: .semibold)
                        .foregroundStyle(Tone.brand)
                        .frame(width: 40, height: 40)
                        .background(Tone.brand.opacity(0.10), in: Circle())
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Add a child")
                            .scaledFont(Type.body, weight: .semibold)
                            .foregroundStyle(Tone.brand)
                        Text("Each child gets their own safe list.")
                            .scaledFont(Type.caption)
                            .foregroundStyle(Tone.text2)
                    }
                    Spacer(minLength: 0)
                }
                .padding(14)
                .background {
                    RoundedRectangle(cornerRadius: Layout.cardRadius, style: .continuous)
                        .strokeBorder(Tone.text.opacity(0.18),
                                      style: StrokeStyle(lineWidth: 1.5, dash: [5, 4]))
                }
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
        }
        .sheet(item: $editing) { p in
            ProfileEditor(profile: p, canRemove: app.profiles.contains { $0.id == p.id })
        }
    }

    /// One week that works for everyone: the youngest age, every allergen,
    /// and the real count of recipes that serve all of them.
    @ViewBuilder
    private var tableSection: some View {
        if app.profiles.count > 1 {
            let t = app.tableFigures
            VStack(alignment: .leading, spacing: 0) {
                Text("Everyone at the table").eyebrow().padding(.top, 26).padding(.bottom, 9)
                VStack(alignment: .leading, spacing: 10) {
                    Toggle(isOn: Binding(get: { app.familyMode }, set: { _ in app.toggleFamilyMode() })) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(String(format: String(localized: "Cook for all %lld"), app.profiles.count))
                                .scaledFont(Type.body, weight: .medium).foregroundStyle(Tone.text)
                            Text("One week that works for everyone: the youngest age, every allergen combined.")
                                .scaledFont(Type.caption).foregroundStyle(Tone.text2)
                        }
                    }
                    .tint(Tone.brand)
                    HStack(spacing: 4) {
                        Chip(text: String(format: String(localized: "%lld MONTHS"), t.youngestMonths), tone: Tone.text, tint: Tone.text.opacity(0.08))
                        ForEach(t.allergens, id: \.self) { a in
                            Chip(text: String(localized: "NO ") + app.allergenName(a).uppercased(), tone: Tone.swapInk, tint: Tone.swap.opacity(0.12))
                        }
                    }
                    .lineLimit(1)
                    HStack(spacing: 6) {
                        Figure(value: t.safeForAll, label: String(localized: "SAFE FOR ALL"), tone: Tone.text)
                        Figure(value: t.needASwap, label: String(localized: "NEED A SWAP"), tone: Tone.swap)
                    }
                }
                .padding(13)
                .card()
            }
        }
    }

    private var subscriptionSection: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Subscription").eyebrow().padding(.top, 26).padding(.bottom, 9)
            Button { showPaywall = true } label: {
                HStack {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(app.subscribed ? "Active" : "Weeks ahead")
                            .scaledFont(Type.body)
                            .foregroundStyle(Tone.text)
                        Text("Fourteen new recipes every Monday")
                            .scaledFont(Type.caption)
                            .foregroundStyle(Tone.text2)
                    }
                    Spacer(minLength: 10)
                    Text(app.subscribed ? "Manage" : "Subscribe")
                        .scaledFont(Type.secondary, weight: .semibold)
                        .foregroundStyle(Tone.brand)
                }
                .padding(15)
            }
            .buttonStyle(.plain)
            .card()
        }
    }

    private var contentSection: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Content").eyebrow().padding(.top, 26).padding(.bottom, 9)
            VStack(spacing: 0) {
                SettingRow(title: "Recipes available", value: "\(app.recipes.count)")
                Divider().overlay(Tone.hairline).padding(.leading, 15)
                Button { Task { await app.sync() } } label: {
                    SettingRow(title: "Refresh", value: app.lastSyncLabel, accent: true)
                }
                .buttonStyle(.plain)
                Divider().overlay(Tone.hairline).padding(.leading, 15)
                /* One local notification, Monday morning. Off until asked. */
                Toggle(isOn: Binding(
                    get: { reminderOn },
                    set: { on in
                        Task {
                            if on {
                                reminderOn = await WeeklyReminder.enable(firstName: app.activeProfile.firstName)
                            } else {
                                WeeklyReminder.disable(); reminderOn = false
                            }
                        }
                    })) {
                    SettingRow(title: "Monday reminder", value: "")
                }
                .tint(Tone.brand)
                .padding(.trailing, 15)
            }
            .card()
        }
    }

    /// One row instead of two paragraphs. The notices live in About, where
    /// the App Store ones will go too.
    private var footnotes: some View {
        VStack(alignment: .leading, spacing: 0) {
            /* Pushed inside the settings sheet, not a second sheet on top:
             * one sheet, two pages. The recipe page still opens About as a
             * sheet, where it is the only one. */
            NavigationLink { AboutScreen(pushed: true) } label: {
                SettingRow(title: "About & notices", value: "")
            }
            .buttonStyle(.plain)
            .card()
        }
        .padding(.top, 20)
    }
}

// MARK: - Paywall

struct PaywallScreen: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Subscription").eyebrow(Tone.brand)
                    Text(app.subscribed ? "Your subscription is active" : "Weeks ahead")
                        .scaledFont(Type.display)
                        .foregroundStyle(Tone.text)
                    Text(app.subscribed
                         ? "Every week is open. The next one arrives Monday."
                         : "Fourteen new recipes every Monday, adapted to your children.")
                        .scaledFont(Type.body)
                        .foregroundStyle(Tone.text2)
                        .fixedSize(horizontal: false, vertical: true)
                }
                /* Clear of the close button. */
                .padding(.trailing, 44)

                comparison

                if !app.subscribed {
                    if app.subscription.products.isEmpty {
                        VStack(alignment: .leading, spacing: 6) {
                            Text("Subscriptions aren’t available here.")
                                .scaledFont(Type.secondary, weight: .semibold)
                                .foregroundStyle(Tone.text)
                            Text("That’s expected on a build installed outside the App Store: in-app purchase requires a profile signed by Apple.")
                                .scaledFont(Type.caption)
                                .foregroundStyle(Tone.text2)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .padding(15)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Tone.swap.opacity(0.08),
                                    in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    } else {
                        VStack(spacing: 10) {
                            ForEach(app.subscription.products, id: \.id) { product in
                                ProductButton(product: product) {
                                    if let jws = await app.subscription.purchase(product) {
                                        await app.linkPurchase(jws)
                                    }
                                }
                            }
                        }
                    }
                }

                Button { Task { await app.subscription.restore() } } label: {
                    Text("Restore purchases")
                        .scaledFont(Type.secondary, weight: .semibold)
                        .foregroundStyle(Tone.brand)
                        .tapArea(18, .vertical)
                }
                .buttonStyle(.plain)

                if let m = app.subscription.message {
                    Text(m)
                        .scaledFont(Type.secondary)
                        .foregroundStyle(Tone.swap)
                        .fixedSize(horizontal: false, vertical: true)
                }

                Text("""
                The subscription renews automatically unless cancelled at least 24 hours before the period ends. \
                Payment is charged to your Apple account on confirmation. Manage or cancel it in your Apple account settings.
                """)
                    .scaledFont(Type.caption)
                    .foregroundStyle(Tone.text2)
                    .fixedSize(horizontal: false, vertical: true)

                HStack(spacing: 8) {
                    Link(destination: Settings.terms) { legalLink("Terms") }
                    Link(destination: Settings.privacy) { legalLink("Privacy") }
                }
                .scaledFont(Type.caption, weight: .semibold)
                .foregroundStyle(Tone.text2)
                .padding(.leading, -6)
            }
            .padding(.horizontal, Layout.gutter)
            .padding(.top, 26)
            .padding(.bottom, 30)
        }
        .background(Tone.canvas.ignoresSafeArea())
        .overlay(alignment: .topTrailing) {
            Button { dismiss() } label: {
                Image(systemName: "xmark")
                    .scaledFont(Type.secondary, weight: .semibold)
                    .foregroundStyle(Tone.text)
                    .frame(width: 36, height: 36)
                    .tapArea(36)
            }
            .buttonStyle(.plain)
            .glass(Circle())
            .padding(.trailing, Layout.gutter - 4)
            .padding(.top, 18)
            .accessibilityLabel(Text("Close"))
        }
        .task { await app.subscription.load() }
    }

    private func legalLink(_ title: LocalizedStringKey) -> some View {
        Text(title)
            .padding(.horizontal, 6)
            .tapArea(16, .vertical)
    }

    /// Two columns: what is free, what the subscription adds.
    private var comparison: some View {
        HStack(alignment: .top, spacing: 10) {
            ComparisonBlock(title: "Free", figure: "28", figureLabel: "recipes",
                            accent: Tone.yes, lines: [
                "A meal and a snack every day",
                "Swaps for every allergen",
                "Age and texture guidance",
                "The product scanner",
                "Shopping list"
            ])
            ComparisonBlock(title: "With a subscription", figure: "14", figureLabel: "new every Monday",
                            accent: Tone.brand, lines: [
                "Everything free has",
                "Last week stays open",
                "Everything you save stays yours",
                "The fifteen best for your child's age"
            ])
        }
    }
}

struct ComparisonBlock: View {
    let title: String
    let figure: String
    let figureLabel: String
    let accent: Color
    let lines: [String]

    /* The title in ink: a verdict green on its own wash is 4.1:1. The accent
     * stays on the ticks and the border. */
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).eyebrow(Tone.text)
            Text(figure)
                .scaledFont(Type.title, weight: .bold)
                .foregroundStyle(Tone.text)
                .padding(.top, 2)
            Text(figureLabel)
                .scaledFont(Type.label)
                .foregroundStyle(Tone.text2)
            VStack(alignment: .leading, spacing: 5) {
                ForEach(lines, id: \.self) { l in
                    HStack(alignment: .top, spacing: 6) {
                        Image(systemName: "checkmark")
                            .scaledFont(Type.micro, weight: .bold)
                            .foregroundStyle(accent)
                            .padding(.top, 3)
                        Text(l)
                            .scaledFont(Type.caption)
                            .foregroundStyle(Tone.text)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            .padding(.top, 8)
        }
        .padding(13)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(accent.opacity(0.08), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(accent.opacity(0.25), lineWidth: 1)
        }
    }
}

struct ProductButton: View {
    let product: Product
    let action: () async -> Void
    @State private var isWorking = false

    var body: some View {
        Button {
            Task {
                isWorking = true
                await action()
                isWorking = false
            }
        } label: {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(product.displayName)
                        .scaledFont(Type.body, weight: .semibold)
                        .foregroundStyle(Tone.text)
                    Text(product.description)
                        .scaledFont(Type.caption)
                        .foregroundStyle(Tone.text2)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 8)
                if isWorking {
                    ProgressView()
                } else {
                    Text(product.displayPrice)
                        .scaledFont(Type.heading, weight: .bold)
                        .foregroundStyle(Tone.brand)
                }
            }
            .padding(15)
            .frame(maxWidth: .infinity, alignment: .leading)
            .card()
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .disabled(isWorking)
    }
}

// MARK: - Settings pieces

/// Three states in one control. A Picker with .segmented brings the system's
/// own chrome, which does not match the rest of the app.
struct ThemeSegments: View {
    @Binding var theme: AppTheme

    var body: some View {
        HStack(spacing: 5) {
            ForEach(AppTheme.allCases, id: \.self) { t in
                Segment(theme: t, selected: theme == t) {
                    withAnimation(.soft(0.22)) { theme = t }
                }
            }
        }
        .padding(4)
        .background(Tone.text.opacity(0.05),
                    in: RoundedRectangle(cornerRadius: 13, style: .continuous))
    }
}

private struct Segment: View {
    let theme: AppTheme
    let selected: Bool
    let tap: () -> Void

    var body: some View {
        Button(action: tap) {
            Text(theme.label)
                .scaledFont(Type.caption, weight: .semibold)
                .foregroundStyle(selected ? Tone.canvas : Tone.text2)
                .padding(.horizontal, 13)
                .padding(.vertical, 7)
                .background {
                    if selected {
                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .fill(Tone.text)
                            .shadow(color: .black.opacity(0.3), radius: 5, y: 2)
                    }
                }
                .tapArea(30, .vertical)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? [.isSelected] : [])
    }
}

// MARK: - Family cards

/// One child: what they avoid, what they can eat today, how the week is
/// going, and what the next milestone opens up.
private struct ChildCard: View {
    let profile: ChildProfile
    let index: Int
    let figures: AppState.ChildFigures
    let allergens: [(id: String, name: String)]

    /* Brand, amber, green, in order of adding: told apart at a glance. Fills,
     * so the white initial holds 5:1 in both appearances. */
    private var avatar: Color { [Tone.brandFill, Tone.swapFill, Tone.yesFill][index % 3] }

    /// Monday first, in the phone's language.
    private static let initials: [String] = {
        let s = Calendar.current.veryShortStandaloneWeekdaySymbols
        return (0..<7).map { s[($0 + 1) % 7] }
    }()

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            identity
            if !allergens.isEmpty {
                allergenChips
            }
            safeToday
            if figures.asIsThisWeek + figures.adaptedThisWeek > 0 {
                weekSplit
            }
            if figures.plannedThisWeek > 0 {
                Divider().overlay(Tone.hairline).padding(.horizontal, -16)
                cookedTracker
            }
            Divider().overlay(Tone.hairline).padding(.horizontal, -16)
            growthPath
        }
        .padding(16)
        .card()
        .shadow(color: .black.opacity(0.06), radius: 14, y: 6)
    }

    private var identity: some View {
        HStack(spacing: 12) {
            Text(String(profile.firstName.prefix(1)).uppercased())
                .scaledFont(Type.title, design: .rounded)
                .foregroundStyle(Tone.onFill)
                .frame(width: 52, height: 52)
                .background(avatar.gradient, in: Circle())
                .shadow(color: avatar.opacity(0.35), radius: 8, y: 4)
            VStack(alignment: .leading, spacing: 1) {
                Text(profile.firstName)
                    .scaledFont(Type.title)
                    .foregroundStyle(Tone.text)
                Text(Format.age(profile.ageMonths))
                    .scaledFont(Type.body)
                    .foregroundStyle(Tone.text2)
            }
            Spacer(minLength: 6)
            Image(systemName: "chevron.right")
                .scaledFont(Type.caption, weight: .semibold)
                .foregroundStyle(Tone.text3)
        }
    }

    /// What this child avoids, with the glyphs the onboarding uses.
    private var allergenChips: some View {
        WrappingRow(spacing: 6, lineSpacing: 6) {
            ForEach(allergens, id: \.id) { a in
                HStack(spacing: 5) {
                    AllergenGlyph(identifier: a.id, size: 14)
                    Text(a.name)
                        .scaledFont(Type.caption, weight: .semibold)
                        .lineLimit(1)
                }
                .foregroundStyle(Tone.no)
                .padding(.horizontal, 10)
                .frame(height: 28)
                .background(Tone.no.opacity(0.09), in: Capsule())
            }
        }
    }

    private var safeToday: some View {
        HStack(alignment: .center, spacing: 10) {
            Text("\(figures.safeToday)")
                .scaledFont(Type.display, design: .rounded)
                .kerning(-0.8)
                .monospacedDigit()
                .foregroundStyle(Tone.text)
            Text("recipes safe today")
                .scaledFont(Type.secondary)
                .foregroundStyle(Tone.text2)
        }
    }

    /// This week in two colours: served as is, and adapted.
    private var weekSplit: some View {
        let asIs = figures.asIsThisWeek
        let adapted = figures.adaptedThisWeek
        return VStack(alignment: .leading, spacing: 7) {
            HStack(spacing: 6) {
                Text("This week")
                    .scaledFont(Type.caption, weight: .semibold)
                    .foregroundStyle(Tone.text)
                Text(String(format: String(localized: "%lld recipes"), asIs + adapted))
                    .scaledFont(Type.caption)
                    .foregroundStyle(Tone.text3)
            }
            GeometryReader { geo in
                let gap: CGFloat = asIs > 0 && adapted > 0 ? 3 : 0
                let unit = (geo.size.width - gap) / CGFloat(asIs + adapted)
                HStack(spacing: gap) {
                    Capsule().fill(Tone.yes).frame(width: unit * CGFloat(asIs))
                    Capsule().fill(Tone.swap).frame(width: unit * CGFloat(adapted))
                }
            }
            .frame(height: 10)
            HStack(spacing: 14) {
                legend(asIs, "as is", Tone.yes)
                legend(adapted, "adapted", Tone.swapInk)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func legend(_ n: Int, _ label: LocalizedStringKey, _ tone: Color) -> some View {
        (Text(verbatim: "\(n) ").fontWeight(.bold).foregroundStyle(tone)
            + Text(label).foregroundStyle(Tone.text2))
            .scaledFont(Type.caption)
    }

    /// Seven days, a dot per dish, filled once it is cooked; today stands out.
    private var cookedTracker: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Cooked this week")
                    .scaledFont(Type.body, weight: .semibold)
                    .foregroundStyle(Tone.text)
                Spacer(minLength: 6)
                Text(String(format: String(localized: "%lld of %lld"),
                            figures.cookedThisWeek, figures.plannedThisWeek))
                    .scaledFont(Type.body, weight: .bold, design: .rounded)
                    .foregroundStyle(Tone.brand)
            }
            .accessibilityElement(children: .combine)
            HStack(spacing: 0) {
                ForEach(0..<7, id: \.self) { d in
                    dayColumn(d).frame(maxWidth: .infinity)
                }
            }
            .accessibilityHidden(true)
        }
    }

    private func dayColumn(_ d: Int) -> some View {
        let today = d == WeekDay.today
        let dishes = d < figures.cookedByDay.count ? figures.cookedByDay[d] : []
        return VStack(spacing: 4) {
            Text(Self.initials[d])
                .scaledFont(Type.label, weight: today ? .bold : .regular)
                .foregroundStyle(today ? Tone.text : Tone.text3)
            ForEach(Array(dishes.enumerated()), id: \.offset) { _, cooked in
                Circle()
                    .fill(cooked ? Tone.brand : Color.clear)
                    .overlay {
                        if !cooked { Circle().strokeBorder(Tone.text.opacity(0.2), lineWidth: 1.5) }
                    }
                    .frame(width: 11, height: 11)
            }
        }
        .padding(.horizontal, 7)
        .padding(.top, 2)
        .padding(.bottom, 5)
        .background(today ? Tone.today : Color.clear, in: Capsule())
    }

    /// Where this child sits between two milestones, in steps from the first.
    private var position: CGFloat {
        let stops = AppState.milestones
        let age = profile.ageMonths
        guard let next = stops.firstIndex(where: { $0 > age }) else { return CGFloat(stops.count - 1) }
        guard next > 0 else { return 0 }
        let low = stops[next - 1], high = stops[next]
        return CGFloat(next - 1) + CGFloat(age - low) / CGFloat(high - low)
    }

    private func stopDot(_ m: Int) -> some View {
        let reached = m <= profile.ageMonths
        let ring: Color = m == figures.nextMilestone ? Tone.brand
                        : (reached ? Color.clear : Tone.text.opacity(0.25))
        return Circle()
            .fill(reached ? Tone.brand : Tone.cardTop)
            .overlay { Circle().strokeBorder(ring, lineWidth: 2) }
            .frame(width: 11, height: 11)
    }

    private func stopLabel(_ m: Int) -> some View {
        let next = m == figures.nextMilestone
        return Text(String(format: String(localized: "%lld mo"), m))
            .scaledFont(Type.label, weight: next ? .bold : .regular)
            .foregroundStyle(next ? Tone.brand : Tone.text3)
            .fixedSize()
    }

    /// The age milestones on a line, this child placed between two of them.
    private var growthPath: some View {
        let stops = AppState.milestones
        return VStack(alignment: .leading, spacing: 8) {
            GeometryReader { geo in
                let step = (geo.size.width - 16) / CGFloat(stops.count - 1)
                ZStack(alignment: .topLeading) {
                    Capsule().fill(Tone.hairline)
                        .frame(width: geo.size.width - 16, height: 3)
                        .position(x: geo.size.width / 2, y: 9)
                    Capsule().fill(Tone.brand)
                        .frame(width: position * step, height: 3)
                        .position(x: 8 + position * step / 2, y: 9)
                    ForEach(Array(stops.enumerated()), id: \.offset) { i, m in
                        stopDot(m).position(x: 8 + CGFloat(i) * step, y: 9)
                        stopLabel(m).position(x: 8 + CGFloat(i) * step, y: 30)
                    }
                    Circle().fill(Tone.brand)
                        .frame(width: 18, height: 18)
                        .overlay { Circle().strokeBorder(Tone.cardTop, lineWidth: 3) }
                        .shadow(color: Tone.brand.opacity(0.35), radius: 4, y: 2)
                        .position(x: 8 + position * step, y: 9)
                }
            }
            .frame(height: 40)
            .accessibilityHidden(true)

            if let m = figures.nextMilestone, figures.unlockedAtMilestone > 0 {
                (Text(String(format: String(localized: "At %lld months, "), m)).foregroundStyle(Tone.text)
                    + Text(String(format: String(localized: "%lld more recipes open up."),
                                  figures.unlockedAtMilestone))
                        .fontWeight(.semibold).foregroundStyle(Tone.brand))
                    .scaledFont(Type.secondary)
            } else if figures.nextMilestone == nil {
                (Text(String(localized: "Every age rule is behind them. ")).foregroundStyle(Tone.text)
                    + Text(String(localized: "Nothing left to unlock.")).foregroundStyle(Tone.text2))
                    .scaledFont(Type.secondary)
            }
        }
    }
}

/// A big number over a small label, the app's tally style.
private struct Figure: View {
    let value: Int
    let label: String
    let tone: Color

    var body: some View {
        VStack(spacing: 2) {
            Text("\(value)").scaledFont(Type.heading, weight: .bold).foregroundStyle(tone).monospacedDigit()
            Text(label).scaledFont(Type.micro, weight: .semibold).foregroundStyle(Tone.text2).kerning(0.4)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 8)
        .background(Tone.canvas.opacity(0.6), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

private struct Chip: View {
    let text: String
    let tone: Color
    let tint: Color

    var body: some View {
        Text(text)
            .scaledFont(Type.micro, weight: .bold)
            .foregroundStyle(tone)
            .padding(.horizontal, 6)
            .padding(.vertical, 3)
            .background(tint, in: RoundedRectangle(cornerRadius: 5, style: .continuous))
    }
}

struct SettingRow: View {
    let title: String
    let value: String
    var accent = false

    var body: some View {
        HStack {
            Text(title)
                .scaledFont(Type.body)
                .foregroundStyle(accent ? Tone.brand : Tone.text)
            Spacer(minLength: 10)
            Text(value)
                .scaledFont(Type.secondary)
                .foregroundStyle(Tone.text2)
        }
        .padding(15)
        .contentShape(Rectangle())
    }
}

/// The notices, in one place: safety, photos, data, licences.
struct AboutScreen: View {
    @Environment(\.dismiss) private var dismiss
    /// True when reached by a push, where the page needs its own way back.
    var pushed = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                if pushed {
                    BackButton { dismiss() }
                        .padding(.bottom, 14)
                }
                Text("About").scaledFont(Type.display).foregroundStyle(Tone.text)

                section("Safety", Settings.medicalDisclaimer)
                section("Photos", String(localized: """
                    Recipe photos are illustrations and may be improved by AI. \
                    They can differ from what you make.

                    The ingredients, the quantities and the allergen verdict never \
                    come from a photo — they come from the recipe itself.
                    """))
                section("Your data", String(localized:
                    "Your children's profiles stay on this device and are never sent anywhere."))
                section("Licences", String(localized: """
                    Product data: Open Food Facts (ODbL) and USDA FoodData Central (CC0).
                    """))

                HStack(spacing: 22) {
                    Link("Terms", destination: Settings.terms)
                    Link("Privacy", destination: Settings.privacy)
                }
                .scaledFont(Type.body, weight: .semibold)
                .foregroundStyle(Tone.brand)
                .padding(.top, 20)
            }
            .padding(.horizontal, Layout.gutter)
            .padding(.top, 26)
            .padding(.bottom, 34)
            .background {
                GeometryReader { geo in
                    Color.clear.onAppear { height = geo.size.height }
                        .onChange(of: geo.size.height) { _, h in height = h }
                }
            }
        }
        .background(Tone.canvas.ignoresSafeArea())
        /* The stack's own back button would double the chevron drawn here. */
        .toolbar(.hidden, for: .navigationBar)
        /* Sized to its content, like the other sheets. */
        .presentationDetents(height > 0
            ? [.height(min(max(height, 320), UIScreen.main.bounds.height * 0.92)), .large]
            : [.medium, .large])
        .presentationDragIndicator(.visible)
    }

    @State private var height: CGFloat = 0

    private func section(_ heading: String, _ body: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(heading).eyebrow()
            Text(body)
                .scaledFont(Type.caption)
                .foregroundStyle(Tone.text2)
                .lineSpacing(3)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(15)
        .background(Tone.text.opacity(0.04),
                    in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .padding(.top, 18)
    }
}
