import CreateRatioCore
import SwiftUI

struct ScoreHistoryView: View {
    @Bindable var viewModel: AppViewModel

    var body: some View {
        let today = viewModel.state.statsForToday()
        let score = CreationScoreEngine.score(for: today)
        let target = viewModel.state.settings.dailyScoreTarget

        NavigationStack {
            ScrollView {
                VStack(spacing: 18) {
                    SurfaceCard(background: CreateRatioTheme.lavender.opacity(0.75)) {
                        VStack(alignment: .leading, spacing: 12) {
                            HStack(alignment: .firstTextBaseline) {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text("TODAY'S CREATION SCORE")
                                        .font(.caption.weight(.bold))
                                        .foregroundStyle(CreateRatioTheme.violet)
                                    Text(CreationScoreEngine.formattedScore(score))
                                        .font(.system(size: 42, weight: .bold, design: .rounded).monospacedDigit())
                                        .foregroundStyle(CreateRatioTheme.ink)
                                }
                                Spacer()
                                VStack(alignment: .trailing, spacing: 4) {
                                    Text("Focus Shielded")
                                        .font(.caption)
                                        .foregroundStyle(CreateRatioTheme.muted)
                                    Text(CreateRatioTheme.formatMinutesSummary(today.focusSeconds))
                                        .font(.title3.weight(.bold))
                                        .foregroundStyle(CreateRatioTheme.violet)
                                }
                            }

                            balanceBar(creating: today.createSeconds, consuming: today.consumeSeconds)

                            HStack {
                                Label("Creating \(CreateRatioTheme.formatMinutesSummary(today.createSeconds))", systemImage: "pencil.and.outline")
                                Spacer()
                                Label("Consuming \(CreateRatioTheme.formatMinutesSummary(today.consumeSeconds))", systemImage: "eye")
                            }
                            .font(.caption)
                            .foregroundStyle(CreateRatioTheme.muted)

                            Text(
                                CreationScoreEngine.aboveDailyTarget(score: score, target: target)
                                    ? "Above your \(String(format: "%.1fx", target)) daily target."
                                    : "Target: \(String(format: "%.1fx", target)) · Score = (creating + 2m × published actions) / consuming."
                            )
                            .font(.caption2)
                            .foregroundStyle(CreateRatioTheme.muted)
                        }
                    }

                    SurfaceCard {
                        VStack(alignment: .leading, spacing: 12) {
                            Text("Quick Log")
                                .font(.headline)
                                .foregroundStyle(CreateRatioTheme.ink)
                            Text("iOS does not let third-party apps read inside other apps. Log creative blocks or published work honestly to keep your Create > Consume ratio accurate.")
                                .font(.caption)
                                .foregroundStyle(CreateRatioTheme.muted)

                            HStack(spacing: 10) {
                                Button("+15m Creating") {
                                    viewModel.logCreating(minutes: 15)
                                }
                                .buttonStyle(.borderedProminent)

                                Button("+1 Post") {
                                    viewModel.logCreating(posts: 1)
                                }
                                .buttonStyle(.bordered)

                                Button("+15m Consuming") {
                                    viewModel.logConsuming(minutes: 15)
                                }
                                .buttonStyle(.bordered)
                            }
                            .font(.caption.weight(.semibold))
                        }
                    }

                    SurfaceCard {
                        VStack(alignment: .leading, spacing: 12) {
                            Text("Recent Focus Sessions")
                                .font(.headline)
                                .foregroundStyle(CreateRatioTheme.ink)

                            if viewModel.state.completedSessions.isEmpty {
                                Text("Completed focus sessions appear here and stay local on your device for 30 days.")
                                    .font(.footnote)
                                    .foregroundStyle(CreateRatioTheme.muted)
                            } else {
                                ForEach(viewModel.state.completedSessions.prefix(20)) { session in
                                    VStack(alignment: .leading, spacing: 4) {
                                        HStack {
                                            Text(session.modeName)
                                                .font(.subheadline.weight(.semibold))
                                                .foregroundStyle(CreateRatioTheme.ink)
                                            Spacer()
                                            Text(CreateRatioTheme.formatDuration(session.durationSeconds))
                                                .font(.subheadline.weight(.bold).monospacedDigit())
                                                .foregroundStyle(CreateRatioTheme.violet)
                                        }
                                        HStack {
                                            Text(session.endReason.label)
                                            Text("·")
                                            Text(session.endedAt, style: .relative)
                                        }
                                        .font(.caption)
                                        .foregroundStyle(CreateRatioTheme.muted)

                                        if let note = session.intentionNote {
                                            Text("“\(note)”")
                                                .font(.caption)
                                                .foregroundStyle(CreateRatioTheme.ink)
                                                .padding(.top, 2)
                                        }
                                    }
                                    .padding(.vertical, 6)
                                    if session.id != viewModel.state.completedSessions.prefix(20).last?.id {
                                        Divider()
                                    }
                                }
                            }
                        }
                    }
                }
                .padding(20)
            }
            .background(CreateRatioTheme.paper.ignoresSafeArea())
            .navigationTitle("Score & History")
        }
    }

    private func balanceBar(creating: Double, consuming: Double) -> some View {
        let total = max(creating + consuming, 1)
        let creatingFraction = min(max(creating / total, 0), 1)
        return GeometryReader { proxy in
            ZStack(alignment: .leading) {
                Capsule()
                    .fill(CreateRatioTheme.consuming)
                Capsule()
                    .fill(CreateRatioTheme.violet)
                    .frame(width: proxy.size.width * creatingFraction)
            }
        }
        .frame(height: 12)
    }
}
