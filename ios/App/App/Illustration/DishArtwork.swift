// What matters here: the drawing is derived from the ingredients AFTER
// adaptation. An image can therefore never contradict the recipe card, which
// is the fatal flaw of a stock photo in an allergy app.

import SwiftUI

// MARK: - Visual vocabulary

enum FoodShape: String, Sendable {
    case powder, grain, strand, chunk, round, arc, drop, leaf
}

struct IngredientVisual: Sendable {
    let color: Color
    let shape: FoodShape
    /// 3 = the base of the dish, 2 = a garnish, 1 = a touch
    let weight: Int
    /// Stable key for deduplication and for seeding the randomness. Color has
    /// no reliable representation, and hashValue changes on every launch.
    let key: String

    init(_ hex: UInt32, _ shape: FoodShape, _ weight: Int, _ key: String = "") {
        self.color = Color(red: Double((hex >> 16) & 0xFF) / 255,
                             green: Double((hex >> 8) & 0xFF) / 255,
                             blue: Double(hex & 0xFF) / 255)
        self.shape = shape
        self.weight = weight
        self.key = key.isEmpty ? String(format: "%06X-%@", hex, shape.rawValue) : key
    }
}

enum Palette {

    static func c(_ hex: UInt32) -> Color {
        Color(red: Double((hex >> 16) & 0xFF) / 255,
              green: Double((hex >> 8) & 0xFF) / 255,
              blue: Double(hex & 0xFF) / 255)
    }

    /// Keyed by ingredient identifier. Anything missing falls back to the role.
    static let byIngredient: [String: IngredientVisual] = [
        "wheat_flour": .init(0xE6CB93, .powder, 3),
        "oat_flour": .init(0xDEC49B, .powder, 3),
        "rice_flour": .init(0xEDE3CE, .powder, 3),
        "chickpea_flour": .init(0xE0C583, .powder, 3),
        "gf_flour_blend": .init(0xE9DCBE, .powder, 3),
        "breadcrumbs": .init(0xDBB782, .grain, 2),
        "gf_breadcrumbs": .init(0xE4CDA6, .grain, 2),
        "rolled_oats": .init(0xD9C49A, .grain, 3),
        "wheat_pasta": .init(0xE9C97F, .strand, 3),
        "rice_pasta": .init(0xEFE2CB, .strand, 3),
        "rice": .init(0xF1EADB, .grain, 3),
        "couscous": .init(0xE6CE9B, .grain, 3),
        "quinoa": .init(0xD8C6A4, .grain, 3),
        "flour_tortillas": .init(0xE7CE9C, .powder, 3),
        "corn_tortillas": .init(0xEFCF80, .powder, 3),
        "cornstarch": .init(0xF2ECDE, .powder, 1),

        "egg": .init(0xF2C64E, .round, 2),
        "applesauce": .init(0xE3CE93, .arc, 2),
        "mashed_banana": .init(0xEBD588, .arc, 2),
        "ground_flaxseed": .init(0x9E7A50, .powder, 1),
        "chia_seeds": .init(0x4C4237, .powder, 1),
        "aquafaba": .init(0xEDE6D3, .arc, 1),

        "cow_milk": .init(0xF6F1E4, .arc, 2),
        "soy_beverage": .init(0xEFE7D2, .arc, 2),
        "oat_beverage": .init(0xEDE2CC, .arc, 2),
        "coconut_milk": .init(0xF8F5EC, .arc, 2),
        "butter": .init(0xF0D479, .drop, 1),
        "dairy_free_margarine": .init(0xF2DA92, .drop, 1),
        "heavy_cream": .init(0xF7F2E5, .arc, 2),
        "plain_yogurt": .init(0xF6F2E8, .arc, 2),
        "greek_yogurt": .init(0xF4F0E6, .arc, 2),
        "soy_yogurt": .init(0xEFE8D6, .arc, 2),
        "coconut_yogurt": .init(0xF8F5EC, .arc, 2),
        "cheddar": .init(0xE79B33, .chunk, 2),
        "mozzarella": .init(0xF4EEDD, .chunk, 2),
        "parmesan": .init(0xEBD9A8, .powder, 1),
        "nutritional_yeast": .init(0xE0B84E, .powder, 1),

        "olive_oil": .init(0xB7A03C, .drop, 1),
        "canola_oil": .init(0xE2C558, .drop, 1),
        "mashed_avocado": .init(0x7E9B4E, .arc, 2),
        "peanut_butter": .init(0xBE8347, .drop, 2),
        "sunflower_seed_butter": .init(0xA98A55, .drop, 2),
        "soy_butter": .init(0xB79A62, .drop, 2),
        "tahini": .init(0xD3BC86, .drop, 2),
        "almond_butter": .init(0xB98D5E, .drop, 2),
        "walnuts": .init(0x9C7248, .round, 1),

        "chicken": .init(0xD8A778, .chunk, 3),
        "ground_turkey": .init(0xC99672, .chunk, 3),
        "white_fish": .init(0xEBDCC6, .chunk, 3),
        "salmon": .init(0xE8926B, .chunk, 3),
        "shrimp": .init(0xEE9F80, .chunk, 2),
        "firm_tofu": .init(0xF1EBDA, .chunk, 3),
        "lentils": .init(0x9A7A4E, .round, 3),
        "chickpeas": .init(0xD8BC7E, .round, 3),

        "honey": .init(0xE0A32C, .drop, 1),
        "maple_syrup": .init(0xB5722C, .drop, 1),
        "sugar": .init(0xF4EFE3, .powder, 1),
        "dates": .init(0x7A5136, .round, 2),

        "banana": .init(0xEDD264, .round, 2),
        "apple": .init(0xC5533A, .round, 2),
        "mango": .init(0xEFA22F, .round, 2),
        "blueberries": .init(0x5A5A93, .round, 1),
        "raisins": .init(0x7B5340, .round, 1),
        "dried_apricots": .init(0xDE9440, .round, 1),
        "lemon_juice": .init(0xEFDD73, .drop, 1),

        "sweet_potato": .init(0xDE8B41, .chunk, 3),
        "butternut_squash": .init(0xE5A03F, .chunk, 3),
        "carrot": .init(0xDE7F32, .chunk, 2),
        "raw_carrot": .init(0xE88A38, .chunk, 2),
        "cucumber": .init(0x8FAE5E, .round, 2),
        "zucchini": .init(0x7C9E4F, .round, 2),
        "spinach": .init(0x4F7A3E, .leaf, 2),
        "green_peas": .init(0x6E9B45, .round, 2),
        "bell_pepper": .init(0xCE4C39, .chunk, 2),
        "broccoli": .init(0x557F42, .leaf, 2),
        "onion": .init(0xE8DFC9, .arc, 1),
        "garlic": .init(0xEFE8D6, .round, 1),
        "crushed_tomatoes": .init(0xC24A2E, .arc, 3),

        "dijon_mustard": .init(0xD8B23F, .drop, 1),
        "salt": .init(0xF5F2EA, .powder, 1),
        "cinnamon": .init(0x9A6238, .powder, 1),
        "vanilla": .init(0xC4A578, .drop, 1),
        "basil": .init(0x4E7B3C, .leaf, 1),
        "ginger": .init(0xD7B36A, .powder, 1),
        "soy_sauce": .init(0x4A3226, .arc, 1),
        "tamari": .init(0x4A3226, .arc, 1),
        "coconut_aminos": .init(0x6B4A33, .arc, 1),
        "fish_sauce": .init(0x8A6437, .drop, 1),
        "baking_powder": .init(0xF5F2EA, .powder, 1),
        "baking_soda": .init(0xF5F2EA, .powder, 1),
        "unsalted_broth": .init(0xE4D7B4, .arc, 2),
        "water": .init(0xEDF1EE, .arc, 1)
    ]

    /// Fallback by role: no ingredient is ever left without a colour.
    static let byRole: [String: IngredientVisual] = [
        "flour": .init(0xE6CB93, .powder, 3),
        "protein": .init(0xD8A778, .chunk, 3),
        "vegetable": .init(0x7C9E4F, .round, 2),
        "fruit": .init(0xD98A50, .round, 2),
        "dairy": .init(0xF5F0E3, .arc, 2),
        "liquid": .init(0xEAE3D0, .arc, 2),
        "fat": .init(0xE2C558, .drop, 1),
        "binder": .init(0xE3CE93, .arc, 1),
        "sweetener": .init(0xC98A34, .drop, 1),
        "topping": .init(0x9C7248, .round, 1),
        "seasoning": .init(0xC8B994, .powder, 1),
        "leavening": .init(0xF5F2EA, .powder, 1)
    ]

    static func visual(_ id: String, role: String) -> IngredientVisual {
        byIngredient[id] ?? byRole[role] ?? byRole["seasoning"]!
    }

    /// Background tints per category — the cloth under the bowl.
    static func background(_ category: String) -> (Color, Color) {
        switch category {
        case "Breakfast":  return (c(0xF7F1E4), c(0xEFE4CE))
        case "Snack": return (c(0xF8EFF3), c(0xF0E1E9))
        case "Dessert":   return (c(0xF4EFF6), c(0xE8E0EF))
        default:          return (c(0xEDF2EA), c(0xDFEAD9))   // Meal
        }
    }
}

// MARK: - Unambiguous trigonometry

// CoreGraphics exposes cos(CGFloat) and the standard library cos(Double). Mix
// the two in a CGPoint expression and the compiler refuses to choose. These
// wrappers settle it: Double in, CGFloat out.

@inline(__always)
private func cosine(_ angleRadians: Double) -> CGFloat {
    let v: Double = Foundation.cos(angleRadians)
    return CGFloat(v)
}

@inline(__always)
private func sine(_ angleRadians: Double) -> CGFloat {
    let v: Double = Foundation.sin(angleRadians)
    return CGFloat(v)
}

/// Degrees to radians, in Double, to avoid the same ambiguity.
@inline(__always)
private func radians(_ degrees: Double) -> Double { degrees * Double.pi / 180 }

// MARK: - Deterministic randomness

/// The same recipe and the same profile always give the same image. A drawing
/// that changed on every scroll would make the app look like it improvises.
struct SeededRandom {
    private var state: UInt32

    init(_ seed: String) {
        var h: UInt32 = 2166136261
        for byte in seed.utf8 {
            h ^= UInt32(byte)
            h = h &* 16777619
        }
        state = h
    }

    mutating func next() -> Double {
        state = state &+ 0x6D2B79F5
        var t = state
        t = (t ^ (t >> 15)) &* (1 | t)
        t = t &+ ((t ^ (t >> 7)) &* (61 | t)) ^ t
        return Double((t ^ (t >> 14)) & 0x7FFFFFFF) / Double(0x7FFFFFFF)
    }

    mutating func between(_ a: Double, _ b: Double) -> Double { a + (b - a) * next() }

    /// The same value as CGFloat: the drawing works in CGFloat, and mixed
    /// Double/CGFloat expressions are ambiguous to the compiler.
    mutating func betweenCG(_ a: Double, _ b: Double) -> CGFloat { CGFloat(between(a, b)) }
}

// MARK: - The view

struct DishArtwork: View {
    /* The drawing carries its own tinted backdrop, which is right in a
     * thumbnail and wrong anywhere it sits on something else — in the hero it
     * rendered as a pale rectangle floating on the warm field. */
    var showsBackground = true

    let result: AdaptedRecipe
    let category: String

    var body: some View {
        Canvas { context, size in
            draw(context: &context, size: size)
        }
        .background(showsBackground ? AnyShapeStyle(backgroundGradient) : AnyShapeStyle(.clear))
        .accessibilityHidden(true)   // decorative: the verdict is read elsewhere
    }

    /* Typed as LinearGradient, not `some View`: a gradient IS a ShapeStyle,
     * but `some View` erases that: the opaque type only promises View, so
     * AnyShapeStyle cannot take it. */
    private var backgroundGradient: LinearGradient {
        /* One neutral field for every category. Tinting the backdrop pink for
         * snacks and green for meals made the grid look like a colour-coded
         * chart, and once real photos land the tint has nothing to say. */
        _ = category
        return LinearGradient(colors: [Tone.cardTop, Tone.cardBottom],
                              startPoint: .topLeading, endPoint: .bottomTrailing)
    }

    /// Visible ingredients = those left after adaptation.
    private var items: [IngredientVisual] {
        result.ingredients
            .filter { $0.status != .omitted && $0.status != .blocked }
            .map { Palette.visual($0.to ?? $0.id, role: $0.role) }
    }

    private var seed: String {
        result.id + "|" + result.ingredients.map { $0.to ?? $0.id }.joined(separator: ",")
    }

    private func draw(context: inout GraphicsContext, size: CGSize) {
        let sorted = items.sorted { $0.weight > $1.weight }
        guard let base = sorted.first else { return }

        var accents: [IngredientVisual] = []
        var seen = Set<String>()
        for v in sorted.dropFirst() {
            if seen.contains(v.key) || accents.count >= 6 { continue }
            seen.insert(v.key)
            accents.append(v)
        }

        var rng = SeededRandom(seed)

        // The bowl takes a fixed share of the canvas, whatever its size.
        let side = min(size.width, size.height)
        let center = CGPoint(x: size.width / 2, y: size.height / 2)
        let bowlRadius = side * 0.38
        let innerRadius = bowlRadius * 0.845

        // Crumbs on the cloth: deliberate asymmetry.
        for (i, a) in accents.prefix(3).enumerated() {
            let angle: Double = rng.between(0, 2 * Double.pi) + Double(i) * 2.1
            let distance = bowlRadius * rng.betweenCG(1.22, 1.45)
            let p = CGPoint(x: center.x + cosine(angle) * distance,
                            y: center.y + sine(angle) * distance * 0.78)
            guard p.x > 12, p.x < size.width - 12, p.y > 12, p.y < size.height - 12 else { continue }
            var faded = context
            faded.opacity = 0.6
            shape(a.shape, in: &faded, center: p, size: side * 0.028, color: a.color, rng: &rng)
        }

        // Drop shadow
        context.fill(
            Path(ellipseIn: CGRect(x: center.x - bowlRadius * 0.95, y: center.y + bowlRadius * 0.86,
                                   width: bowlRadius * 1.9, height: bowlRadius * 0.22)),
            with: .color(.black.opacity(0.08)))

        // The bowl
        let bowl = Path(ellipseIn: CGRect(x: center.x - bowlRadius, y: center.y - bowlRadius,
                                         width: bowlRadius * 2, height: bowlRadius * 2))
        context.fill(bowl, with: .color(Color(red: 0.988, green: 0.984, blue: 0.965)))
        context.stroke(bowl, with: .color(.black.opacity(0.12)), lineWidth: 1.5)

        let inner = Path(ellipseIn: CGRect(x: center.x - innerRadius, y: center.y - innerRadius,
                                               width: innerRadius * 2, height: innerRadius * 2))
        context.fill(inner, with: .color(Color(red: 0.973, green: 0.961, blue: 0.925)))

        // Contents, clipped to the bowl
        context.drawLayer { layer in
            layer.clip(to: inner)
            drawContents(&layer, center: center, radius: innerRadius,
                            base: base, accents: accents, rng: &rng)
        }

        context.stroke(inner, with: .color(.black.opacity(0.1)), lineWidth: 1)

        // Highlight on the rim
        var highlight = Path()
        highlight.addArc(center: center, radius: bowlRadius * 0.92,
                      startAngle: .degrees(198), endAngle: .degrees(248), clockwise: false)
        context.stroke(highlight, with: .color(.white.opacity(0.8)),
                        style: StrokeStyle(lineWidth: side * 0.014, lineCap: .round))
    }

    /// The base follows the dish: a soup fills the bowl, a baked one sits on
    private func drawContents(_ context: inout GraphicsContext, center: CGPoint, radius: CGFloat,
                                 base: IngredientVisual, accents: [IngredientVisual],
                                 rng: inout SeededRandom) {
        switch base.shape {
        case .arc:
            context.fill(
                Path(ellipseIn: CGRect(x: center.x - radius, y: center.y - radius,
                                       width: radius * 2, height: radius * 2)),
                with: .color(base.color))
            var wave = Path()
            wave.move(to: CGPoint(x: center.x - radius * 0.62, y: center.y + radius * 0.08))
            wave.addQuadCurve(to: CGPoint(x: center.x, y: center.y + radius * 0.08),
                               control: CGPoint(x: center.x - radius * 0.31, y: center.y - radius * 0.2))
            wave.addQuadCurve(to: CGPoint(x: center.x + radius * 0.62, y: center.y + radius * 0.08),
                               control: CGPoint(x: center.x + radius * 0.31, y: center.y + radius * 0.34))
            context.stroke(wave, with: .color(.white.opacity(0.3)),
                            style: StrokeStyle(lineWidth: radius * 0.07, lineCap: .round))

        case .chunk:
            context.fill(
                Path(ellipseIn: CGRect(x: center.x - radius * 0.95, y: center.y - radius * 0.95,
                                       width: radius * 1.9, height: radius * 1.9)),
                with: .color(base.color.opacity(0.3)))
            for i in 0..<5 {
                let angle: Double = Double(i) * 72 + rng.between(0, 26)
                let d = radius * rng.betweenCG(0.2, 0.55)
                let p = CGPoint(x: center.x + cosine(radians(angle)) * d,
                                y: center.y + sine(radians(angle)) * d)
                shape(.chunk, in: &context, center: p,
                      size: radius * rng.betweenCG(0.19, 0.27), color: base.color, rng: &rng)
            }

        default:
            let shadow = blob(center: CGPoint(x: center.x, y: center.y + radius * 0.12),
                             radius: radius * 0.86, rng: &rng)
            context.fill(shadow, with: .color(darken(base.color, 0.86)))
            let dome = blob(center: CGPoint(x: center.x, y: center.y + radius * 0.01),
                            radius: radius * 0.87, rng: &rng)
            context.fill(dome, with: .color(base.color))

            if base.shape == .strand || base.shape == .grain {
                for i in 0..<8 {
                    let angle: Double = Double(i) * 45 + rng.between(0, 22)
                    let d = radius * rng.betweenCG(0.24, 0.56)
                    let p = CGPoint(x: center.x + cosine(radians(angle)) * d,
                                    y: center.y + sine(radians(angle)) * d)
                    shape(base.shape, in: &context, center: p, size: radius * 0.15,
                          color: darken(base.color, 0.84), rng: &rng)
                }
            }
        }

        // Toppings, laid out on a golden spiral to avoid clumping.
        let n = max(accents.count, 1)
        for (i, a) in accents.enumerated() {
            let repetitions = n <= 2 ? 3 : (n <= 4 ? 2 : 1)
            for j in 0..<repetitions {
                let index = Double(i + j * n)
                let angle: Double = index * 137.508 + stableOffset(a.key)
                let proportion: Double = 0.17 + 0.55 * (index + 0.55).squareRoot()
                    / Double(n * repetitions).squareRoot()
                let r = radius * CGFloat(proportion)
                let p = CGPoint(x: center.x + cosine(radians(angle)) * r,
                                y: center.y + sine(radians(angle)) * r * 0.93)
                shape(a.shape, in: &context, center: p,
                      size: radius * rng.betweenCG(0.15, 0.22), color: a.color, rng: &rng)
            }
        }
    }

    // MARK: - Shapes

    private func blob(center: CGPoint, radius: CGFloat, rng: inout SeededRandom) -> Path {
        var p = Path()
        let points = 11
        for i in 0..<points {
            let angle: Double = Double(i) / Double(points) * 2 * Double.pi
            let r = radius * rng.betweenCG(0.9, 1.1)
            let point = CGPoint(x: center.x + cosine(angle) * r, y: center.y + sine(angle) * r * 0.94)
            if i == 0 { p.move(to: point) } else { p.addLine(to: point) }
        }
        p.closeSubpath()
        return p
    }

    private func shape(_ shape: FoodShape, in context: inout GraphicsContext,
                       center: CGPoint, size t: CGFloat, color: Color, rng: inout SeededRandom) {
        switch shape {
        case .chunk:
            let rect = CGRect(x: center.x - t, y: center.y - t * 0.78, width: t * 2, height: t * 1.56)
            var path = Path(roundedRect: rect, cornerRadius: t * 0.42)
            path = path.applying(rotation(rng.between(-12, 12), around: center))
            context.fill(path, with: .color(color))

        case .round:
            let start = rng.between(0, 360)
            for i in 0..<3 {
                let angle: Double = radians(start + Double(i) * 118)
                let d = t * 0.72
                let c = CGPoint(x: center.x + cosine(angle) * d, y: center.y + sine(angle) * d * 0.9)
                context.fill(
                    Path(ellipseIn: CGRect(x: c.x - t * 0.6, y: c.y - t * 0.6, width: t * 1.2, height: t * 1.2)),
                    with: .color(color))
            }

        case .grain:
            let start = rng.between(0, 360)
            for i in 0..<5 {
                let angle: Double = radians(start + Double(i) * 72)
                let c = CGPoint(x: center.x + cosine(angle) * t * 0.8, y: center.y + sine(angle) * t * 0.7)
                var path = Path(ellipseIn: CGRect(x: c.x - t * 0.46, y: c.y - t * 0.26,
                                                    width: t * 0.92, height: t * 0.52))
                path = path.applying(rotation(Double(i) * 40, around: c))
                context.fill(path, with: .color(color))
            }

        case .strand:
            for i in 0..<3 {
                let dy = CGFloat(i - 1) * t * 0.62
                var path = Path()
                path.move(to: CGPoint(x: center.x - t * 1.5, y: center.y + dy))
                path.addQuadCurve(to: CGPoint(x: center.x, y: center.y + dy),
                                    control: CGPoint(x: center.x - t * 0.75, y: center.y + dy - t * 0.5))
                path.addQuadCurve(to: CGPoint(x: center.x + t * 1.5, y: center.y + dy),
                                    control: CGPoint(x: center.x + t * 0.75, y: center.y + dy + t * 0.5))
                context.stroke(path, with: .color(color),
                                style: StrokeStyle(lineWidth: t * 0.42, lineCap: .round))
            }

        case .arc:
            var path = Path()
            path.addArc(center: center, radius: t * 1.2,
                          startAngle: .degrees(200), endAngle: .degrees(340), clockwise: false)
            context.stroke(path, with: .color(color),
                            style: StrokeStyle(lineWidth: t * 0.6, lineCap: .round))

        case .drop:
            var path = Path()
            path.move(to: CGPoint(x: center.x, y: center.y - t))
            path.addCurve(to: CGPoint(x: center.x, y: center.y + t),
                            control1: CGPoint(x: center.x + t * 0.85, y: center.y - t * 0.15),
                            control2: CGPoint(x: center.x + t * 0.6, y: center.y + t))
            path.addCurve(to: CGPoint(x: center.x, y: center.y - t),
                            control1: CGPoint(x: center.x - t * 0.6, y: center.y + t),
                            control2: CGPoint(x: center.x - t * 0.85, y: center.y - t * 0.15))
            path.closeSubpath()
            context.fill(path, with: .color(color))

        case .leaf:
            var path = Path()
            path.move(to: CGPoint(x: center.x - t * 1.15, y: center.y))
            path.addQuadCurve(to: CGPoint(x: center.x + t * 1.15, y: center.y),
                                control: CGPoint(x: center.x, y: center.y - t * 1.1))
            path.addQuadCurve(to: CGPoint(x: center.x - t * 1.15, y: center.y),
                                control: CGPoint(x: center.x, y: center.y + t * 1.1))
            path.closeSubpath()
            path = path.applying(rotation(rng.between(-40, 20), around: center))
            context.fill(path, with: .color(color))

        case .powder:
            for _ in 0..<7 {
                let p = CGPoint(x: center.x + t * rng.betweenCG(-1.3, 1.3),
                                y: center.y + t * rng.betweenCG(-1.1, 1.1))
                let r = t * rng.betweenCG(0.19, 0.29)
                context.fill(
                    Path(ellipseIn: CGRect(x: p.x - r, y: p.y - r, width: r * 2, height: r * 2)),
                    with: .color(color))
            }
        }
    }

    /// Angular offset derived from the key, identical on every launch.
    private func stableOffset(_ key: String) -> Double {
        var sum: UInt32 = 0
        for byte in key.utf8 { sum = (sum &* 31 &+ UInt32(byte)) % 1000 }
        return Double(sum % 60)
    }

    private func rotation(_ degrees: Double, around p: CGPoint) -> CGAffineTransform {
        CGAffineTransform(translationX: p.x, y: p.y)
            .rotated(by: CGFloat(radians(degrees)))
            .translatedBy(x: -p.x, y: -p.y)
    }

    private func darken(_ color: Color, _ factor: Double) -> Color {
        color.mix(with: .black, amount: 1 - factor)
    }
}

extension Color {
    /// Simple shuffle, without depending on recent API.
    func mix(with other: Color, amount: Double) -> Color {
        let q = max(0, min(1, amount))
        #if canImport(UIKit)
        let a = UIColor(self), b = UIColor(other)
        var r1: CGFloat = 0, g1: CGFloat = 0, b1: CGFloat = 0, a1: CGFloat = 0
        var r2: CGFloat = 0, g2: CGFloat = 0, b2: CGFloat = 0, a2: CGFloat = 0
        a.getRed(&r1, green: &g1, blue: &b1, alpha: &a1)
        b.getRed(&r2, green: &g2, blue: &b2, alpha: &a2)
        return Color(red: Double(r1 + (r2 - r1) * q),
                     green: Double(g1 + (g2 - g1) * q),
                     blue: Double(b1 + (b2 - b1) * q))
        #else
        return self
        #endif
    }
}
