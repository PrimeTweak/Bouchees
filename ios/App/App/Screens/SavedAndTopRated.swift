// If they lose it, they are right to be angry — and the rolling window turns
// against the product. So saving a recipe keeps a COMPLETE COPY on the
// device.

import SwiftUI
import UIKit
import Observation

// MARK: - SavedRecipes

@MainActor
@Observable
final class SavedRecipes {

    private(set) var recipes: [Recipe] = []

    @ObservationIgnored private let fm = FileManager.default

    private var file: URL {
        let base = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Bouchees", isDirectory: true)
        if !fm.fileExists(atPath: base.path) {
            try? fm.createDirectory(at: base, withIntermediateDirectories: true)
        }
        return base.appendingPathComponent("saved.json")
    }

    init() { load() }

    private func load() {
        guard let d = try? Data(contentsOf: file),
              let r = (try? JSONDecoder().decode(LossyArray<Recipe>.self, from: d))?.items else { return }
        recipes = r
    }

    private func persist() {
        guard let d = try? JSONEncoder().encode(recipes) else { return }
        try? d.write(to: file, options: .atomic)
    }

    func contains(_ id: String) -> Bool { recipes.contains { $0.id == id } }

    /// The whole recipe is kept, not only its identifier. That is the entire
    /// point: it has to stay readable once the server stops serving it.
    func toggle(_ recipe: Recipe) {
        if let i = recipes.firstIndex(where: { $0.id == recipe.id }) {
            recipes.remove(at: i)
        } else {
            recipes.append(recipe)
        }
        persist()
    }

    func remove(_ id: String) {
        recipes.removeAll { $0.id == id }
        persist()
    }
}

// MARK: - Save button

struct SaveButton: View {
    let recipe: Recipe
    @Environment(AppState.self) private var app

    private var isOn: Bool { app.saved.contains(recipe.id) }

    var body: some View {
        Button {
            app.saved.toggle(recipe)
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
        } label: {
            Image(systemName: isOn ? "bookmark.fill" : "bookmark")
                .foregroundStyle(isOn ? Tone.brand : Tone.text)
        }
        .accessibilityLabel(isOn ? "Remove from saved" : "Save this recipe")
        .accessibilityHint("A saved recipe stays available even after its week.")
    }
}

// MARK: - Top rated

struct TopRatedScreen: View {
    @Environment(AppState.self) private var app
    @Environment(\.navigate) private var navigate
    /* One shelf, not two behind a switch: the choice is made once, outside,
     * on the two tiles above the week. */
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                ranking
            }
            .padding(.horizontal, Layout.gutter)
            .padding(.bottom, 32)
        }
        .background(Tone.canvas.ignoresSafeArea())
        .navigationTitle("Top rated")
        .navigationBarTitleDisplayMode(.large)
        .refreshable { await app.loadTopRated() }
        .task { await app.loadTopRated() }
    }

    @ViewBuilder
    private var ranking: some View {
        if app.topRated.isEmpty {
            EmptyState(symbol: "star",
                     title: "The ranking is building up",
                     message: "A recipe lands here once \(app.ratingThreshold) people have rated it. Rate the ones you try — that is what brings the good ones up.")
        } else {
            VStack(alignment: .leading, spacing: 14) {
                Text("Recipes rated by at least \(app.ratingThreshold) people. They stay available once their week has passed.")
                    .scaledFont(Type.secondary)
                    .foregroundStyle(Tone.text2)
                    .fixedSize(horizontal: false, vertical: true)

                ForEach(Array(app.topRated.enumerated()), id: \.element.id) { rank, recipe in
                    if let res = app.resultFor(recipe) {
                        Button {
                            navigate(.recipe(recipe.id))
                        } label: {
                            RankRow(rank: rank + 1, recipe: recipe, result: res)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
    }

}

struct RankRow: View {
    let rank: Int
    let recipe: Recipe
    let result: AdaptedRecipe

    private var rankColor: Color {
        switch rank {
        case 1: return Tone.swap
        case 2, 3: return Tone.brand
        default: return Tone.text3
        }
    }

    var body: some View {
        HStack(spacing: 13) {
            Text("\(rank)")
                .scaledFont(Type.heading, weight: .heavy, design: .rounded)
                .monospacedDigit()
                .foregroundStyle(rankColor)
                .frame(width: 28)

            RecipeVisual(recipe: recipe, result: result)
                .frame(width: 76, height: 62)
                .clipShape(RoundedRectangle(cornerRadius: Layout.mediumRadius, style: .continuous))

            VStack(alignment: .leading, spacing: 3) {
                Text(recipe.name)
                    .scaledFont(Type.body, weight: .semibold)
                    .foregroundStyle(Tone.text)
                    .lineLimit(2)
                HStack(spacing: 8) {
                    RatingBadge(votes: recipe.votes ?? 0, average: recipe.average)
                    Text(Verdict.token(result))
                        .scaledFont(Type.note, weight: .semibold)
                        .foregroundStyle(result.status.tone)
                }
            }

            Spacer(minLength: 0)
            Image(systemName: "chevron.right")
                .scaledFont(Type.caption, weight: .semibold)
                .foregroundStyle(Tone.text3)
        }
        .padding(11)
        .background(Tone.surface,
                    in: RoundedRectangle(cornerRadius: Layout.mediumRadius, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Rank \(rank). \(recipe.name).")
    }
}

// MARK: - Rating block, on the recipe page

struct RatingBlock: View {
    let recipe: Recipe
    @Environment(AppState.self) private var app
    @State private var isWorking = false

    private var summary: RatingSummary? { app.ratings[recipe.id] }

    var body: some View {
        VStack(alignment: .leading, spacing: 11) {
            Text("Your rating")
                .eyebrow()

            HStack {
                StarRating(note: summary?.myRating) { rating in
                    Task {
                        isWorking = true
                        await app.rate(recipe.id, note: rating)
                        isWorking = false
                    }
                }
                Spacer()
                if isWorking { ProgressView() }
                else if let a = summary, a.votes > 0 {
                    RatingBadge(votes: a.votes, average: a.average)
                }
            }

            if app.subscription.serverToken == nil && summary?.myRating != nil {
                /* Only once something was rated: before that it explains a
                 * send that has not happened. */
                Text("Kept on this phone. It joins the shared ranking once you sign in with Apple, in the App Store version.")
                    .scaledFont(Type.caption)
                    .foregroundStyle(Tone.text2)
                    .fixedSize(horizontal: false, vertical: true)
            } else if let a = summary, a.votes > 0, a.votes < app.ratingThreshold {
                Text(String(format: String(localized: "%lld more ratings and this recipe can enter the ranking."),
                            app.ratingThreshold - a.votes))
                    .scaledFont(Type.caption)
                    .foregroundStyle(Tone.text2)
            }
        }
        .padding(17)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Tone.surface,
                    in: RoundedRectangle(cornerRadius: Layout.cardRadius, style: .continuous))
    }
}

// MARK: - Saved recipes

/// The screen that was never reachable: `SavedRecipes` has persisted to disk
/// since the first build, and the bookmark on the detail page has always
/// written to it.
struct SavedScreen: View {
    @Environment(AppState.self) private var app
    @Environment(\.navigate) private var navigate

    private var pairs: [(recipe: Recipe, result: AdaptedRecipe)] {
        app.saved.recipes.compactMap { app.pairFor(for: $0.id) }
    }

    var body: some View {
        ScrollView {
            LazyVStack(spacing: 0) {
                if pairs.isEmpty {
                    EmptyState(symbol: "bookmark",
                               title: "Nothing saved yet",
                               message: "Tap the bookmark on a recipe to keep it here.")
                        .padding(.top, 80)
                } else {
                    ForEach(pairs, id: \.recipe.id) { pair in
                        Button { navigate(.recipe(pair.recipe.id)) } label: {
                            RecipeRow(recipe: pair.recipe, result: pair.result)
                        }
                        .buttonStyle(.plain)

                        if pair.recipe.id != pairs.last?.recipe.id {
                            Divider().overlay(Tone.hairline)
                                .padding(.leading, Layout.gutter + Layout.thumb + 15)
                        }
                    }
                }
            }
            .padding(.bottom, 16)
        }
        .background(Tone.canvas.ignoresSafeArea())
        .navigationTitle("Saved")
        .navigationBarTitleDisplayMode(.large)
    }
}
