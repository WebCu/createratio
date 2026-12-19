import CreateRatioCore
import SwiftUI

struct FocusView: View {
    @Bindable var viewModel: AppViewModel
    @State private var showingModes = false
    @State private var showingEmergencyConfirm = false
    @State private var intentionText = ""
    @State private var holdProgress: Double = 0
    @State private var isHolding = false
    @State private var holdTask: Task<Void, Never>?

    private let holdDurationSeconds = 3.0

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 22) {
                    headerCard

                    if let session = viewModel.activeSession {
                        activeSessionCard(session)
                        unlockSection(session)
                    } else {
                        idleActionSection
                        modeSelectorCard
                    }

                    if let banner = viewModel.statusBanner {
                        Text(banner)
                            .font(.footnote.weight(.medium))
                            .foregroundStyle(CreateRatioTheme.violet)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 8)
                            .background(CreateRatioTheme.lavender)
                            .clipShape(Capsule())
                    }
                }
                .padding(20)
            }
            .background(CreateRatioTheme.paper.ignoresSafeArea())
            .navigationTitle("CreateRatio")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    HStack(spacing: 8) {
                        BrandMarkView(size: 28)
                        Text("Create > Consume")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(CreateRatioTheme.ink)
                    }
                }
            }
            .sheet(isPresented: $showingModes) {
                ModesSheet(viewModel: viewModel)
            }
            .confirmationDialog(
                "Use an Emergency Unlock?",
                isPresented: $showingEmergencyConfirm,
                titleVisibility: .visible
            ) {
                Button("Use Emergency Unlock (\(viewModel.state.settings.emergencyUnlocksRemaining) left)", role: .destructive) {
                    viewModel.useEmergencyUnlock()
                }
                Button("Keep Focusing", role: .cancel) {}
            } message: {
                Text("Emergency unlocks immediately lift all shields without your tag or waiting period. Save them for genuine emergencies.")
            }
        }
    }

    private var headerCard: some View {
        SurfaceCard(background: CreateRatioTheme.lavender.opacity(0.75)) {
            HStack(spacing: 14) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(viewModel.isLocked ? "FOCUS ACTIVE" : "READY TO CREATE")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(CreateRatioTheme.violet)
                    Text(viewModel.isLocked ? (viewModel.activeSession?.modeName ?? "Focused") : viewModel.selectedMode.name)
                        .font(.title2.weight(.bold))
                        .foregroundStyle(CreateRatioTheme.ink)
                    Text(viewModel.selectedMode.selectionSummary.summaryLabel)
                        .font(.footnote)
                        .foregroundStyle(CreateRatioTheme.muted)
                }
                Spacer()
                VStack(alignment: .trailing, spacing: 4) {
                    Text("Today's Score")
                        .font(.caption)
                        .foregroundStyle(CreateRatioTheme.muted)
                    Text(CreationScoreEngine.formattedScore(viewModel.state.scoreForToday()))
                        .font(.title3.weight(.bold).monospacedDigit())
                        .foregroundStyle(CreateRatioTheme.violet)
                }
            }
        }
    }

    private var idleActionSection: some View {
        VStack(spacing: 16) {
            ZStack {
                Circle()
                    .stroke(CreateRatioTheme.lavender, lineWidth: 12)
                    .frame(width: 210, height: 210)

                Circle()
                    .trim(from: 0, to: holdProgress)
                    .stroke(
                        CreateRatioTheme.violet,
                        style: StrokeStyle(lineWidth: 12, lineCap: .round)
                    )
                    .rotationEffect(.degrees(-90))
                    .frame(width: 210, height: 210)
                    .animation(.linear(duration: 0.05), value: holdProgress)

                Circle()
                    .fill(isHolding ? CreateRatioTheme.violet : CreateRatioTheme.ink)
                    .frame(width: 176, height: 176)
                    .shadow(color: CreateRatioTheme.violet.opacity(0.22), radius: 18, y: 8)
                    .overlay {
                        VStack(spacing: 8) {
                            Image(systemName: viewModel.selectedMode.icon)
                                .font(.system(size: 34, weight: .semibold))
                                .foregroundStyle(.white)
                            Text(isHolding ? "Keep Holding…" : "Hold to Focus")
                                .font(.headline)
                                .foregroundStyle(.white)
                            Text("3 sec without tag")
                                .font(.caption2)
                                .foregroundStyle(.white.opacity(0.75))
                        }
                    }
                    .onLongPressGesture(minimumDuration: holdDurationSeconds, maximumDistance: 40, pressing: { pressing in
                        handleHoldState(pressing)
                    }, perform: {
                        holdTask?.cancel()
                        isHolding = false
                        holdProgress = 0
                        viewModel.startFocusSession(origin: .holdToFocus)
                    })
            }
            .accessibilityElement(children: .ignore)
            .accessibilityAddTraits(.isButton)
            .accessibilityLabel("Hold for 3 seconds to start \(viewModel.selectedMode.name)")
            .accessibilityHint("Starts focus mode")
            .accessibilityAction {
                viewModel.startFocusSession(origin: .holdToFocus)
            }

            if viewModel.state.pairedTag != nil {
                Button {
                    if viewModel.isSimulatorMode {
                        viewModel.simulateNFCTap()
                    } else {
                        viewModel.scanNFCTagToToggle()
                    }
                } label: {
                    Label(
                        viewModel.isSimulatorMode ? "Simulate NFC Tap to Lock" : "Tap Paired NFC Tag to Lock",
                        systemImage: "wave.3.right.circle.fill"
                    )
                    .font(.subheadline.weight(.semibold))
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 12)
                }
                .buttonStyle(.borderedProminent)
            }
        }
        .padding(.vertical, 8)
    }

    private var modeSelectorCard: some View {
        Button {
            showingModes = true
        } label: {
            SurfaceCard {
                HStack(spacing: 14) {
                    Image(systemName: viewModel.selectedMode.icon)
                        .font(.title3)
                        .foregroundStyle(CreateRatioTheme.violet)
                        .frame(width: 40, height: 40)
                        .background(CreateRatioTheme.lavender)
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))

                    VStack(alignment: .leading, spacing: 2) {
                        Text(viewModel.selectedMode.name)
                            .font(.headline)
                            .foregroundStyle(CreateRatioTheme.ink)
                        Text("\(viewModel.selectedMode.kind.title) · \(viewModel.selectedMode.selectionSummary.summaryLabel)")
                            .font(.caption)
                            .foregroundStyle(CreateRatioTheme.muted)
                    }
                    Spacer()
                    Image(systemName: "chevron.right")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(CreateRatioTheme.muted)
                }
            }
        }
        .buttonStyle(.plain)
    }

    private func activeSessionCard(_ session: ActiveSession) -> some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            SurfaceCard(background: CreateRatioTheme.ink) {
                VStack(spacing: 14) {
                    HStack {
                        Label(session.modeKind.title, systemImage: "lock.shield.fill")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(CreateRatioTheme.creating)
                        Spacer()
                        if session.strictModeActive {
                            Text("STRICT MODE")
                                .font(.caption2.weight(.bold))
                                .padding(.horizontal, 8)
                                .padding(.vertical, 4)
                                .background(CreateRatioTheme.violet)
                                .foregroundStyle(.white)
                                .clipShape(Capsule())
                        }
                    }

                    Text(CreateRatioTheme.formatDuration(session.elapsedSeconds(at: context.date)))
                        .font(.system(size: 46, weight: .bold, design: .rounded).monospacedDigit())
                        .foregroundStyle(.white)
                        .frame(maxWidth: .infinity)

                    Text("Distracting apps are shielded. Edit modes and schedules once you unlock.")
                        .font(.footnote)
                        .foregroundStyle(.white.opacity(0.8))
                        .multilineTextAlignment(.center)
                }
            }
        }
    }

    @ViewBuilder
    private func unlockSection(_ session: ActiveSession) -> some View {
        VStack(spacing: 14) {
            if session.nfcRequiredToUnlock {
                SurfaceCard {
                    VStack(alignment: .leading, spacing: 12) {
                        Text("Physical Tag Required")
                            .font(.headline)
                            .foregroundStyle(CreateRatioTheme.ink)
                        Text("Walk back to \(viewModel.state.pairedTag?.label ?? "your NFC tag") and tap your iPhone to end this session.")
                            .font(.subheadline)
                            .foregroundStyle(CreateRatioTheme.muted)
                        Button {
                            if viewModel.isSimulatorMode {
                                viewModel.simulateNFCTap()
                            } else {
                                viewModel.scanNFCTagToToggle()
                            }
                        } label: {
                            Label(
                                viewModel.isSimulatorMode ? "Simulate NFC Tag Unlock" : "Scan NFC Tag to Unlock",
                                systemImage: "wave.3.right"
                            )
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 10)
                        }
                        .buttonStyle(.borderedProminent)
                    }
                }
            } else if let pending = session.pendingIntention {
                pendingIntentionCard(pending)
            } else {
                SurfaceCard {
                    VStack(alignment: .leading, spacing: 12) {
                        Text("Unlock with Intention")
                            .font(.headline)
                            .foregroundStyle(CreateRatioTheme.ink)
                        Text("State what you are opening your phone to create or do (\(IntentionUnlockRequest.minimumLength)–\(IntentionUnlockRequest.maximumLength) chars). Then wait \(viewModel.state.settings.intentionWaitMinutes) min before confirming.")
                            .font(.footnote)
                            .foregroundStyle(CreateRatioTheme.muted)

                        TextField("I am opening my phone to…", text: $intentionText, axis: .vertical)
                            .lineLimit(2...4)
                            .padding(12)
                            .background(CreateRatioTheme.paper)
                            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 12, style: .continuous)
                                    .stroke(CreateRatioTheme.lavender, lineWidth: 1)
                            )

                        HStack {
                            let count = intentionText.trimmingCharacters(in: .whitespacesAndNewlines).count
                            Text("\(count)/\(IntentionUnlockRequest.minimumLength)+ chars")
                                .font(.caption)
                                .foregroundStyle(count >= IntentionUnlockRequest.minimumLength ? CreateRatioTheme.violet : CreateRatioTheme.muted)
                            Spacer()
                            Button("Request Unlock") {
                                viewModel.requestIntentionUnlock(intention: intentionText)
                                intentionText = ""
                            }
                            .buttonStyle(.borderedProminent)
                            .disabled(CreationScoreEngine.validateIntention(intentionText) == nil)
                        }
                    }
                }
            }

            Button(role: .destructive) {
                showingEmergencyConfirm = true
            } label: {
                Text("Emergency Unlock (\(viewModel.state.settings.emergencyUnlocksRemaining) remaining)")
                    .font(.footnote.weight(.semibold))
            }
            .disabled(viewModel.state.settings.emergencyUnlocksRemaining == 0)
            .padding(.top, 4)
        }
    }

    private func pendingIntentionCard(_ pending: IntentionUnlockRequest) -> some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let remaining = pending.remainingSeconds(at: context.date)
            let isReady = remaining == 0
            SurfaceCard(background: CreateRatioTheme.lavender.opacity(0.6)) {
                VStack(alignment: .leading, spacing: 12) {
                    Text(isReady ? "Ready to Confirm Access" : "Deliberate Pause Active")
                        .font(.headline)
                        .foregroundStyle(CreateRatioTheme.ink)
                    Text("“\(pending.intention)”")
                        .font(.subheadline)
                        .foregroundStyle(CreateRatioTheme.muted)

                    if !isReady {
                        Text("Unlocks in \(CreateRatioTheme.formatDuration(TimeInterval(remaining)))")
                            .font(.title3.weight(.bold).monospacedDigit())
                            .foregroundStyle(CreateRatioTheme.violet)
                    }

                    HStack(spacing: 12) {
                        Button("Keep Focusing") {
                            viewModel.cancelIntentionUnlock()
                        }
                        .buttonStyle(.bordered)

                        Spacer()

                        Button("Confirm Unlock") {
                            viewModel.confirmIntentionUnlock()
                        }
                        .buttonStyle(.borderedProminent)
                        .disabled(!isReady)
                    }
                }
            }
        }
    }

    private func handleHoldState(_ pressing: Bool) {
        holdTask?.cancel()
        isHolding = pressing
        guard pressing else {
            holdProgress = 0
            return
        }
        let startedAt = Date()
        holdTask = Task {
            while !Task.isCancelled {
                let elapsed = Date().timeIntervalSince(startedAt)
                let progress = min(1.0, elapsed / holdDurationSeconds)
                await MainActor.run {
                    holdProgress = progress
                }
                if progress >= 1.0 {
                    break
                }
                try? await Task.sleep(for: .milliseconds(40))
            }
        }
    }
}
