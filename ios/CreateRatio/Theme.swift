import SwiftUI

enum CreateRatioTheme {
    static let paper = Color(red: 0xF9 / 255, green: 0xF9 / 255, blue: 0xFC / 255)
    static let ink = Color(red: 0x30 / 255, green: 0x26 / 255, blue: 0x3F / 255)
    static let muted = Color(red: 0x62 / 255, green: 0x59 / 255, blue: 0x6F / 255)
    static let violet = Color(red: 0x60 / 255, green: 0x43 / 255, blue: 0xB5 / 255)
    static let lavender = Color(red: 0xEC / 255, green: 0xE8 / 255, blue: 0xFA / 255)
    static let creating = Color(red: 0xC3 / 255, green: 0xB1 / 255, blue: 0xE8 / 255)
    static let consuming = Color(red: 0xDF / 255, green: 0xD4 / 255, blue: 0xF1 / 255)
    static let crimson = Color(red: 0xC8 / 255, green: 0x2A / 255, blue: 0x3D / 255)

    static func formatDuration(_ seconds: TimeInterval) -> String {
        let total = max(0, Int(seconds))
        let hours = total / 3600
        let minutes = (total % 3600) / 60
        let secs = total % 60
        if hours > 0 {
            return String(format: "%d:%02d:%02d", hours, minutes, secs)
        }
        return String(format: "%02d:%02d", minutes, secs)
    }

    static func formatMinutesSummary(_ seconds: TimeInterval) -> String {
        let totalMinutes = Int(seconds / 60)
        if totalMinutes < 60 {
            return "\(totalMinutes)m"
        }
        let hours = totalMinutes / 60
        let minutes = totalMinutes % 60
        return minutes == 0 ? "\(hours)h" : "\(hours)h \(minutes)m"
    }
}

struct BrandMarkView: View {
    var size: CGFloat = 34

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: size * 0.28, style: .continuous)
                .fill(CreateRatioTheme.violet)
            Image(systemName: "chevron.right")
                .font(.system(size: size * 0.48, weight: .bold, design: .rounded))
                .foregroundStyle(.white)
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

struct SurfaceCard<Content: View>: View {
    let background: Color
    let content: Content

    init(background: Color = .white, @ViewBuilder content: () -> Content) {
        self.background = background
        self.content = content()
    }

    var body: some View {
        content
            .padding(18)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(background)
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .stroke(CreateRatioTheme.lavender, lineWidth: 1)
            )
    }
}
