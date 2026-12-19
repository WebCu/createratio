import CreateRatioCore
import SwiftUI

struct SettingsView: View {
    @Bindable var viewModel: AppViewModel
    @State private var tagLabel = "Desk Tag"
    @State private var showingClearConfirm = false

    var body: some View {
        NavigationStack {
            Form {
                Section("Screen Time Enforcement") {
                    HStack {
                        Label("Family Controls", systemImage: "hourglass.circle")
                        Spacer()
                        Text(viewModel.isSimulatorMode ? "Simulator Demo" : (viewModel.screenTimeAuthorized ? "Connected" : "Not Connected"))
                            .foregroundStyle(viewModel.screenTimeAuthorized ? CreateRatioTheme.violet : CreateRatioTheme.muted)
                    }

                    if !viewModel.isSimulatorMode && !viewModel.screenTimeAuthorized {
                        Button("Connect Screen Time") {
                            Task {
                                await viewModel.requestScreenTimeAuthorization()
                            }
                        }
                    }
                }

                Section {
                    if let paired = viewModel.state.pairedTag {
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(paired.label)
                                    .font(.headline)
                                Text("Paired \(paired.pairedAt, style: .date)")
                                    .font(.caption)
                                    .foregroundStyle(CreateRatioTheme.muted)
                            }
                            Spacer()
                            Button("Unpair", role: .destructive) {
                                viewModel.unpairNFCTag()
                            }
                            .disabled(viewModel.isLocked)
                        }
                    } else {
                        TextField("Tag label (e.g. Desk Tag, Fridge)", text: $tagLabel)
                        Button(viewModel.isSimulatorMode ? "Pair Simulated NFC Tag" : "Scan & Pair Any NFC Tag") {
                            if viewModel.isSimulatorMode {
                                viewModel.pairNFCTag(label: tagLabel)
                            } else {
                                viewModel.pairNFCTag(label: tagLabel)
                            }
                        }
                        .disabled(viewModel.isLocked)
                    }
                } header: {
                    Text("Physical NFC Tag")
                } footer: {
                    Text("Pair any standard NDEF NFC sticker or tag to require physical separation before unlocking. Leave unpaired to use CreateRatio's intention-and-wait unlock.")
                }

                Section {
                    Toggle("Strict Mode", isOn: Binding(
                        get: { viewModel.state.settings.strictModeEnabled },
                        set: { viewModel.setStrictMode($0) }
                    ))
                    .disabled(viewModel.isLocked)

                    VStack(alignment: .leading, spacing: 6) {
                        Text("Optional iOS Hardening")
                            .font(.subheadline.weight(.semibold))
                        Text("1. Enable Strict Mode to block deleting CreateRatio while a session is active.\n2. Set a Screen Time Passcode in iOS Settings > Screen Time.\n3. Add an iOS Shortcut automation to redirect Settings back to CreateRatio during focus.")
                            .font(.caption)
                            .foregroundStyle(CreateRatioTheme.muted)
                    }
                    .padding(.vertical, 4)
                } header: {
                    Text("Strict Mode")
                }

                Section {
                    Stepper(
                        "Intention wait: \(viewModel.state.settings.intentionWaitMinutes) min",
                        value: Binding(
                            get: { viewModel.state.settings.intentionWaitMinutes },
                            set: { viewModel.setIntentionWaitMinutes($0) }
                        ),
                        in: AppSettings.minIntentionWaitMinutes...AppSettings.maxIntentionWaitMinutes
                    )
                    .disabled(viewModel.isLocked)

                    Toggle("Save unlock intentions locally", isOn: Binding(
                        get: { viewModel.state.settings.saveIntentions },
                        set: { viewModel.setSaveIntentions($0) }
                    ))
                } header: {
                    Text("Intentional Friction")
                } footer: {
                    Text("Matches CreateRatio's browser defaults: 5-minute pause before access, and intention saving off by default.")
                }

                Section {
                    HStack {
                        Text("Emergency Unlocks Left")
                        Spacer()
                        Text("\(viewModel.state.settings.emergencyUnlocksRemaining) / \(AppSettings.maxEmergencyUnlocks)")
                            .font(.headline.monospacedDigit())
                            .foregroundStyle(CreateRatioTheme.violet)
                    }

                    Button("Replenish Emergency Unlocks") {
                        viewModel.replenishEmergencyUnlocks()
                    }
                    .disabled(viewModel.isLocked || viewModel.state.settings.emergencyUnlocksRemaining > 0)
                } header: {
                    Text("Emergency Unlocks")
                } footer: {
                    Text("You start with \(AppSettings.maxEmergencyUnlocks) emergency unlocks in case you lose your NFC tag. Replenishing is only available once all \(AppSettings.maxEmergencyUnlocks) are used and no session is active.")
                }

                Section {
                    Text("All modes, schedules, sessions, and creation stats stay strictly on your device. No accounts, analytics, or cloud uploads.")
                        .font(.caption)
                        .foregroundStyle(CreateRatioTheme.muted)

                    Button("Clear Local History", role: .destructive) {
                        showingClearConfirm = true
                    }
                } header: {
                    Text("Privacy")
                }
            }
            .navigationTitle("Settings")
            .confirmationDialog("Clear Local History?", isPresented: $showingClearConfirm, titleVisibility: .visible) {
                Button("Clear History", role: .destructive) {
                    viewModel.clearHistory()
                }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("Deletes recorded sessions and daily creation stats. Your modes, schedules, and settings stay intact.")
            }
        }
    }
}
