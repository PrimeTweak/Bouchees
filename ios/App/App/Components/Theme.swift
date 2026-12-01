// Theme.swift Verdict tones, the short verdict, and the shared empty state.

import SwiftUI

extension AlertLevel {
    /// What the level means, drawn: the colour alone does not carry it.
    var symbol: String {
        switch self {
        case .blocking: return "xmark.octagon.fill"
        case .safety: return "exclamationmark.triangle.fill"
        case .caution: return "info.circle.fill"
        case .info: return "arrow.triangle.swap"
        }
    }

    var color: Color {
        switch self {
        case .blocking: return Tone.no
        case .safety, .caution: return Tone.swap
        case .info: return Tone.brand
        }
    }
}

// MARK: - Verdict

enum Verdict {
    /// The short form on a card: "As is" and "Adapted" describe what the
    /// engine did; "Ready" and "2 swaps" describe what the parent has to do.
    static func token(_ result: AdaptedRecipe) -> String {
        switch result.status {
        case .asIs: return String(localized: "Ready")
        case .adapted:
            let n = result.swapCount
            let format = n > 1
                ? String(localized: "%lld swaps")
                : String(localized: "%lld swap")
            return String(format: format, n)
        case .notAdaptable: return String(localized: "Not this one")
        case .unknown: return String(localized: "Needs checking")
        }
    }
}

// MARK: - Components

/// A screen with nothing to show: what happened, and the one way forward.
/// The texts are looked up as keys: a plain String reaches the screen as is.
struct EmptyState: View {
    let symbol: String
    let title: String
    let message: String
    var actionTitle: String? = nil
    var action: (() -> Void)? = nil

    var body: some View {
        VStack(spacing: 12) {
            Image(systemName: symbol)
                .scaledFont(Type.display)
                .foregroundStyle(Tone.brand.opacity(0.7))
            Text(LocalizedStringKey(title))
                .scaledFont(Type.title)
                .foregroundStyle(Tone.text)
                .multilineTextAlignment(.center)
            Text(LocalizedStringKey(message))
                .scaledFont(Type.body)
                .foregroundStyle(Tone.text2)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, 24)
            if let action, let actionTitle {
                Button(LocalizedStringKey(actionTitle), action: action)
                    .buttonStyle(PrimaryButton(height: 48))
                    .padding(.horizontal, 48)
                    .padding(.top, 8)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 40)
    }
}

// MARK: - Back

/// The way back on a screen that hides the system bar: a glass circle, ink
/// chevron, the size the recipe page's toolbar gives its own.
struct BackButton: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: "chevron.left")
                .scaledFont(Type.heading, weight: .semibold)
                .foregroundStyle(Tone.text)
                .frame(width: 36, height: 36)
                .tapArea(36)
        }
        .buttonStyle(.plain)
        .glass(Circle())
        .accessibilityLabel(Text("Back"))
    }
}
