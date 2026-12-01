// The substitution engine runs inside JavaScriptCore. This is not a web view:
// no HTML, no DOM, no WKWebView.

import Foundation
import JavaScriptCore

enum EngineError: LocalizedError {
    case contextUnavailable
    case scriptMissing(String)
    case exception(String)
    case emptyAnswer(String)
    case unreadable(String)

    var errorDescription: String? {
        switch self {
        case .contextUnavailable:
            return String(localized: "The engine could not start.")
        case .scriptMissing(let n):
            return String(localized: "Engine file missing: \(n)")
        case .exception(let m):
            return String(localized: "The engine reported an error: \(m)")
        case .emptyAnswer(let f):
            return String(localized: "The engine returned nothing for \(f).")
        case .unreadable(let m):
            return String(localized: "The engine's answer could not be read: \(m)")
        }
    }
}

@MainActor
final class RecipeEngine {

    private let context: JSContext
    private var bridge: JSValue?
    private var lastException: String?

    /// Cache per profile: recomputing 30 recipes on every redraw would be
    /// waste. The key changes as soon as the age or an allergen changes.
    private var cache: [String: [AdaptedRecipe]] = [:]

    private(set) var isReady = false
    private(set) var catalogue: [String: IngredientDefinition] = [:]
    private(set) var base: ReferenceTables?

    // MARK: - Startup

    init() throws {
        guard let ctx = JSContext() else { throw EngineError.contextUnavailable }
        context = ctx
        context.exceptionHandler = { [weak self] _, exception in
            self?.lastException = exception?.toString() ?? "unknown exception"
        }
        try loadScripts()
    }

    private func loadScripts() throws {
        for name in ["engine", "native-bridge"] {
            guard let url = Resources.url(name, "js") else {
                throw EngineError.scriptMissing("\(name).js")
            }
            let source = try String(contentsOf: url, encoding: .utf8)
            lastException = nil
            context.evaluateScript(source)
            if let e = lastException { throw EngineError.exception("\(name).js — \(e)") }
        }
        guard let p = context.objectForKeyedSubscript("BRIDGE"), !p.isUndefined else {
            throw EngineError.exception("BRIDGE not found after loading")
        }
        bridge = p
    }

    /// Injects the safety tables: until that is done the engine refuses to
    /// answer — never a silent default value. - Parameter lexicon: label
    /// vocabulary for the scanner.
    func loadData(ingredients: Data, substitutions: Data, base baseData: Data,
                        lexicon: Data? = nil) throws {
        let lex = lexicon.map { String(decoding: $0, as: UTF8.self) } ?? "null"
        let payload = """
        {"ingredients":\(String(decoding: ingredients, as: UTF8.self)),\
        "substitutions":\(String(decoding: substitutions, as: UTF8.self)),\
        "lexicon":\(lex),\
        "base":\(String(decoding: baseData, as: UTF8.self))}
        """
        _ = try call("load", [payload])

        let jsonDecoder = JSONDecoder()
        catalogue = try jsonDecoder.decode([String: IngredientDefinition].self, from: ingredients)
        base = try jsonDecoder.decode(ReferenceTables.self, from: baseData)
        cache.removeAll()
        isReady = true
    }

    // MARK: - Calls

    @discardableResult
    private func call(_ method: String, _ arguments: [Any]) throws -> String {
        guard let bridge else { throw EngineError.exception("bridge not initialised") }
        lastException = nil
        let value = bridge.invokeMethod(method, withArguments: arguments)
        if let e = lastException { throw EngineError.exception("\(method) — \(e)") }
        guard let text = value?.toString(), !text.isEmpty, text != "undefined" else {
            throw EngineError.emptyAnswer(method)
        }
        return text
    }

    private func decode<T: Decodable>(_ type: T.Type, _ json: String, _ errorContext: String) throws -> T {
        guard let data = json.data(using: .utf8) else {
            throw EngineError.unreadable("\(errorContext): not UTF-8")
        }
        do {
            return try JSONDecoder().decode(T.self, from: data)
        } catch {
            throw EngineError.unreadable("\(errorContext): \(error)")
        }
    }

    private func key(_ profile: ChildProfile, _ recipeCount: Int) -> String {
        "\(profile.ageMonths)|\(profile.allergens.sorted().joined(separator: ","))|\(recipeCount)"
    }

    // MARK: - Public API

    /// Adapts the whole corpus at once. One round trip into JS instead of
    /// thirty, and the result is cached for this profile.
    func adapt(_ recipes: [Recipe], for profile: ChildProfile) throws -> [AdaptedRecipe] {
        guard isReady else { throw EngineError.exception("data not loaded") }
        let k = key(profile, recipes.count)
        if let existing = cache[k] { return existing }

        let encoder = JSONEncoder()
        let jsonRecipes = String(decoding: try encoder.encode(recipes), as: UTF8.self)
        let jsonProfile = String(decoding: try encoder.encode(
            EngineProfile(ageMonths: profile.ageMonths, allergens: profile.allergens)), as: UTF8.self)

        let raw = try call("adaptBatch", [jsonRecipes, jsonProfile])
        let results = try decode([AdaptedRecipe].self, raw, "adaptBatch")
        cache[k] = results
        return results
    }

    func adapt(_ recipe: Recipe, for profile: ChildProfile) throws -> AdaptedRecipe {
        let encoder = JSONEncoder()
        let jsonRecipe = String(decoding: try encoder.encode(recipe), as: UTF8.self)
        let jsonProfile = String(decoding: try encoder.encode(
            EngineProfile(ageMonths: profile.ageMonths, allergens: profile.allergens)), as: UTF8.self)
        let raw = try call("adapt", [jsonRecipe, jsonProfile])
        return try decode(AdaptedRecipe.self, raw, "adapt")
    }

    func stage(for ageMonths: Int) throws -> TextureStage {
        let raw = try call("stage", [ageMonths])
        return try decode(TextureStage.self, raw, "stage")
    }

    /// The week's shopping list. The engine aggregates; Swift only displays.
    func shoppingList(_ recipes: [Recipe], for profile: ChildProfile) throws -> [ShoppingItem] {
        guard isReady else { throw EngineError.exception("data not loaded") }
        let encoder = JSONEncoder()
        let jsonRecipes = String(decoding: try encoder.encode(recipes), as: UTF8.self)
        let jsonProfile = String(decoding: try encoder.encode(
            EngineProfile(ageMonths: profile.ageMonths,
                             allergens: profile.allergens)), as: UTF8.self)
        let raw = try call("shoppingList", [jsonRecipes, jsonProfile])
        return try decode([ShoppingItem].self, raw, "shoppingList")
    }

    /// Reads the ingredient list printed on a scanned product.
    func evaluateLabel(_ text: String, avoiding: [String]) throws -> ProductVerdict {
        let jsonAvoided = String(decoding: try JSONEncoder().encode(avoiding), as: UTF8.self)
        let raw = try call("evaluateLabel", [text, jsonAvoided])
        return try decode(ProductVerdict.self, raw, "evaluateLabel")
    }

    // MARK: - Conveniences

    func allergenName(_ id: String) -> String {
        base?.allergens.first { $0.id == id }?.name ?? id
    }

    func allergenNames(_ ids: [String]) -> [String] {
        ids.map { allergenName($0).lowercased() }
    }
}

/// The profile as the JS bridge reads it.
private struct EngineProfile: Encodable {
    let ageMonths: Int
    let allergens: [String]
}
