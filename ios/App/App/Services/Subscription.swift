// Stripe stays in place for the web; both meet on the server, the only judge
// of access. Access is never granted on the client's word.

import Foundation
import StoreKit
import Observation

/// StoreKit and SwiftUI both define a type named Transaction.
/// One alias, so the two names never drift apart.
typealias PurchaseTransaction = StoreKit.Transaction

@MainActor
@Observable
final class Subscription {

    private(set) var products: [Product] = []

    /// The price as the App Store gives it, in the user's currency and store.
    /// A hard-coded "$4.99" is wrong the moment a price differs by country,
    /// a promotion runs, or the price changes — and Apple refuses that.
    var displayPrice: String? { products.first?.displayPrice }

    /// "7 days free, then $4.99/month" — one sentence for the week card and
    /// the onboarding; nil until StoreKit answers, so no screen repeats the
    /// trial line the button already carries.
    var priceLine: String? {
        guard let price = displayPrice else { return nil }
        let period = displayPeriod ?? String(localized: "month")
        return String(format: String(localized: "7 days free, then %@/%@"), price, period)
    }

    /// The renewal period, spelled by StoreKit rather than by us.
    var displayPeriod: String? {
        guard let unit = products.first?.subscription?.subscriptionPeriod.unit else { return nil }
        switch unit {
        case .day: return String(localized: "day")
        case .week: return String(localized: "week")
        case .month: return String(localized: "month")
        case .year: return String(localized: "year")
        @unknown default: return nil
        }
    }
    private(set) var activeOnDevice = false
    var message: String?

    private(set) var serverToken: String?
    private(set) var email: String?

    @ObservationIgnored private var listener: Task<Void, Never>?
    @ObservationIgnored private let tokenKey = "bouchees.token"
    @ObservationIgnored private let emailKey = "bouchees.email"

    /// Identifiers declared in App Store Connect.
    static let productIDs = ["ca.bouchees.abo.mensuel", "ca.bouchees.abo.annuel"]

    init() {
        /* The token moved to the keychain; one left in UserDefaults by an
         * earlier build is carried over once, then wiped from there. */
        if let legacyToken = UserDefaults.standard.string(forKey: tokenKey) {
            Keychain.write(legacyToken, for: tokenKey)
            UserDefaults.standard.removeObject(forKey: tokenKey)
        }
        serverToken = Keychain.read(tokenKey)
        email = UserDefaults.standard.string(forKey: emailKey)
        listener = Task { [weak self] in
            // Renewals and refunds arrive here, outside a purchase.
            for await update in PurchaseTransaction.updates {
                await self?.handle(update)
            }
        }
    }

    // MARK: - Account

    func setToken(_ token: String, email address: String) {
        serverToken = token
        email = address
        Keychain.write(token, for: tokenKey)
        UserDefaults.standard.set(address, forKey: emailKey)
    }

    func clearToken() {
        serverToken = nil
        email = nil
        Keychain.delete(tokenKey)
        UserDefaults.standard.removeObject(forKey: emailKey)
    }

    // MARK: - Catalogue

    func load() async {
        do {
            products = try await Product.products(for: Self.productIDs)
                .sorted { $0.price < $1.price }
        } catch {
            // Sideloaded with a resigned certificate, StoreKit does not answer.
            // That is not a bug: the screen says so to the user.
            products = []
        }
        await refreshEntitlements()
    }

    // MARK: - Purchase

    /// Returns the JWS representation signed by Apple, to be passed to the
    /// server for independent verification.
    func purchase(_ product: Product) async -> String? {
        do {
            let result = try await product.purchase()
            switch result {
            case .success(let verification):
                let jws = await handle(verification)
                return jws
            case .userCancelled:
                message = nil
                return nil
            case .pending:
                message = String(localized: "Purchase awaiting approval. Access opens as soon as it’s confirmed.")
                return nil
            @unknown default:
                message = String(localized: "Unexpected purchase result.")
                return nil
            }
        } catch {
            message = String(localized: "The purchase didn’t go through. Nothing was charged.")
            return nil
        }
    }

    /// Apple requires an explicit restore button (rule 3.1.1).
    func restore() async {
        do {
            try await AppStore.sync()
            await refreshEntitlements()
            message = activeOnDevice ? String(localized: "Subscription restored.")
                                     : String(localized: "No active subscription on this Apple account.")
        } catch {
            message = String(localized: "Restore failed. Try again in a moment.")
        }
    }

    // MARK: - Verification

    @discardableResult
    private func handle(_ v: VerificationResult<PurchaseTransaction>) async -> String? {
        guard case .verified(let transaction) = v else {
            message = String(localized: "Transaction can’t be verified on this device.")
            return nil
        }
        await transaction.finish()
        await refreshEntitlements()
        return v.jwsRepresentation
    }

    func refreshEntitlements() async {
        var isOn = false
        for await entitlement in PurchaseTransaction.currentEntitlements {
            guard case .verified(let t) = entitlement else { continue }
            guard Self.productIDs.contains(t.productID) else { continue }
            guard t.revocationDate == nil else { continue }
            if (t.expirationDate ?? .distantFuture) > Date() { isOn = true }
        }
        // Local state drives the display. The server keeps the authority to
        // deliver content: a device that lies receives nothing extra.
        activeOnDevice = isOn
    }

    /// The current transaction, used to link the account at startup.
    func currentTransaction() async -> String? {
        for await entitlement in PurchaseTransaction.currentEntitlements {
            guard case .verified(let t) = entitlement, Self.productIDs.contains(t.productID) else { continue }
            return entitlement.jwsRepresentation
        }
        return nil
    }
}
