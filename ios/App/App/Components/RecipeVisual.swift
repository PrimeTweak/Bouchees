// In an allergy app, that is the worst possible place for a mismatch. So: a
// photo only when the recipe is served AS IS.

import SwiftUI
import UIKit

struct RecipeVisual: View {
    let recipe: Recipe
    let result: AdaptedRecipe
    /// Off in the hero, where the drawing sits on its own field.
    var drawingBackground = true

    /// True in a list row, where the 480px twin is enough.
    var compact = false

    @State private var photo: UIImage?
    @State private var failed = false

    /* The rule existed for a real reason — the photo is of the ORIGINAL dish,
     * and showing a milk-and-egg muffin on a page whose whole point is that
     * both were replaced would be a lie in the place it matters most. */
    private var showsPhoto: Bool {
        recipe.image != nil && !failed
    }

    /// What the load depends on: the file, or the id when there is none.
    private var photoKey: String {
        if let t = recipe.thumb { return t }
        if let i = recipe.image { return i }
        return recipe.id
    }

    var body: some View {
        ZStack {
            if let photo, showsPhoto {
                Image(uiImage: photo)
                    .resizable()
                    .scaledToFill()
                    .transition(.opacity)
                    /* Bottom trailing, level with the title: the top corner
                     * sits under the status bar and had to be pulled into
                     * view, and the gradient down here carries the text. */
            } else {
                DishArtwork(showsBackground: drawingBackground,
                            result: result, category: recipe.category)
            }
        }
        /* Keyed on the photo: a card arrives without one and gains one at the
         * next sync. Keyed on the id, the view never looked again. */
        .task(id: photoKey) { await load() }
        .animation(.soft(0.2), value: photo != nil)
    }

    private func load() async {
        /* No `photo == nil` guard: the task runs again when the file name
         * changes, and the old picture has to give way to the new one. */
        guard showsPhoto, let full = recipe.image else { return }
        failed = false
        /* Under 160pt the list only needs the 480px twin; 3 MB for a 60pt
         * thumbnail is what made the first sync cost 45 MB on cellular. */
        let file = (compact && recipe.thumb != nil) ? recipe.thumb! : full
        if let img = await PhotoCache.shared.image(file) {
            photo = img
        } else {
            // No photo available: the drawing stands in, and that is correct.
            failed = true
        }
    }
}

/// Disk cache for photos. They come from the server, never the bundle:
/// batches rotate weekly and embedding images would grow the app for nothing.
actor PhotoCache {
    static let shared = PhotoCache()

    private let fm = FileManager.default
    /* NSCache, not a dictionary: NSCache hands memory back under pressure,
     * which is the whole reason it exists. */
    private let inMemory: NSCache<NSString, UIImage> = {
        let c = NSCache<NSString, UIImage>()
        c.countLimit = 24
        c.totalCostLimit = 80 * 1024 * 1024
        return c
    }()

    private var folder: URL {
        let d = fm.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("photos", isDirectory: true)
        if !fm.fileExists(atPath: d.path) {
            try? fm.createDirectory(at: d, withIntermediateDirectories: true)
        }
        return d
    }

    private func localPath(_ file: String) -> URL {
        // A file name may carry a sub-folder; flattened so nothing is
        // written outside the cache folder.
        let flat = file.replacingOccurrences(of: "/", with: "_")
        return folder.appendingPathComponent(flat)
    }

    func image(_ file: String) async -> UIImage? {
        if let existing = inMemory.object(forKey: file as NSString) { return existing }

        let local = localPath(file)
        if let d = try? Data(contentsOf: local), let img = UIImage(data: d) {
            inMemory.setObject(img, forKey: file as NSString,
                                cost: d.count)
            return img
        }

        guard let url = URL(string: file, relativeTo: Settings.serverBase) else { return nil }
        var request = URLRequest(url: url)
        request.timeoutInterval = 20
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              let http = response as? HTTPURLResponse, http.statusCode == 200,
              let img = UIImage(data: data) else { return nil }

        try? data.write(to: local, options: .atomic)
        inMemory.setObject(img, forKey: file as NSString, cost: data.count)
        return img
    }

    /// Batches rotate: photos from weeks that left the window no longer need
    /// to take up disk space.
    func prune(keeping files: Set<String>) {
        let kept = Set(files.map { $0.replacingOccurrences(of: "/", with: "_") })
        guard let items = try? fm.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil) else { return }
        for f in items where !kept.contains(f.lastPathComponent) {
            try? fm.removeItem(at: f)
        }
        /* Emptying it is correct here: this runs when batches rotate, and
         * whatever is still needed is one disk read away. */
        inMemory.removeAllObjects()
    }
}

// MARK: - Rating control

/// Five stars. Tapping the same star twice removes the rating — a parent has
/// to be able to take it back, not only to correct it.
struct StarRating: View {
    let note: Int?
    var size: CGFloat = 26
    let onChange: (Int?) -> Void

    /* Each star owns its column, edge to edge, and 44 points of height: the
     * columns are as wide as the old star plus its gap, so nothing moves. */
    var body: some View {
        HStack(spacing: 0) {
            ForEach(1...5, id: \.self) { i in
                Button {
                    onChange(note == i ? nil : i)
                } label: {
                    Image(systemName: (note ?? 0) >= i ? "star.fill" : "star")
                        .scaledFont(size)
                        .foregroundStyle((note ?? 0) >= i ? Tone.swap : Tone.text3)
                        .contentTransition(.symbolEffect(.replace))
                        .frame(width: size + 6)
                        .tapArea(size, .vertical)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(i) star\(i > 1 ? "s" : "")")
                .accessibilityAddTraits(note == i ? [.isSelected] : [])
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(note == nil ? String(localized: "Not rated yet") : "Rated \(note!) out of 5")
    }
}

/// The public summary, shown next to the title.
struct RatingBadge: View {
    let votes: Int
    let average: Double?
    var compact = false

    var body: some View {
        if votes > 0, let m = average {
            let shown = m.formatted(.number.precision(.fractionLength(1)))
            HStack(spacing: 3) {
                Image(systemName: "star.fill").scaledFont(compact ? Type.micro : Type.label)
                Text(shown)
                    .scaledFont(compact ? Type.micro : Type.caption, weight: .semibold)
                if !compact {
                    Text("(\(votes))").scaledFont(Type.micro).foregroundStyle(Tone.text3)
                }
            }
            .foregroundStyle(Tone.swap)
            .accessibilityLabel("Rated \(shown) out of 5 by \(votes) \(votes > 1 ? "people" : "person")")
        }
    }
}
