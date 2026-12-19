import CreateRatioCore
import FamilyControls
import Foundation
import Observation
import SwiftUI

@MainActor
@Observable
final class AppViewModel {
    var state: FocusState
    var screenTimeAuthorized: Bool
    var isSimulatorMode: Bool
    var errorMessage: String?
    var statusBanner: String?

    private let store: SharedFocusStore
    private let screenTime: ScreenTimeController
    private let nfcService: NFCTagService

    init(
        store: SharedFocusStore = SharedFocusStore(),
        screenTime: ScreenTimeController = ScreenTimeController(),
        nfcService: NFCTagService = NFCTagService()
    ) {
        self.store = store
        self.screenTime = screenTime
        self.nfcService = nfcService
        self.state = store.load()
        self.screenTimeAuthorized = screenTime.isAuthorized
        #if targetEnvironment(simulator)
        self.isSimulatorMode = true
        #else
        self.isSimulatorMode = false
        #endif
    }

    var selectedMode: FocusMode {
        state.selectedMode
    }

    var activeSession: ActiveSession? {
        state.activeSession
    }

    var isLocked: Bool {
        state.isLocked
    }

    func requestScreenTimeAuthorization() async {
        do {
            try await screenTime.requestAuthorization()
            screenTimeAuthorized = screenTime.isAuthorized
            statusBanner = "Screen Time access connected."
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func selectMode(_ modeID: UUID) {
        mutate { state in
            try FocusEngine.selectMode(modeID, in: &state)
        }
    }

    func saveMode(_ mode: FocusMode, selection: FamilyActivitySelection? = nil) {
        var updatedMode = mode
        if let selection {
            updatedMode.selectionSummary = SelectionSummary(
                applicationCount: selection.applicationTokens.count,
                categoryCount: selection.categoryTokens.count,
                webDomainCount: selection.webDomainTokens.count,
                sampleApps: mode.selectionSummary.sampleApps
            )
            screenTime.saveSelection(selection, for: updatedMode.id)
        }
        mutate { state in
            try FocusEngine.saveMode(updatedMode, in: &state)
        }
    }

    func loadSelection(for modeID: UUID) -> FamilyActivitySelection {
        screenTime.loadSelection(for: modeID)
    }

    func deleteMode(_ modeID: UUID) {
        mutate { state in
            try FocusEngine.deleteMode(modeID, in: &state)
            try screenTime.syncSchedules(state.schedules)
            screenTime.deleteSelection(for: modeID)
        }
    }

    func startFocusSession(origin: SessionOrigin = .holdToFocus) {
        mutate { state in
            let session = try FocusEngine.startSession(origin: origin, in: &state)
            let mode = state.modes.first(where: { $0.id == session.modeID }) ?? state.selectedMode
            screenTime.applyShields(for: mode, strictMode: session.strictModeActive)
            statusBanner = "\(mode.name) active."
        }
    }

    func scanNFCTagToToggle() {
        nfcService.scanTag(prompt: isLocked ? "Hold iPhone near your CreateRatio tag to unlock." : "Hold iPhone near your CreateRatio tag to focus.") { [weak self] result in
            Task { @MainActor [weak self] in
                guard let self else { return }
                switch result {
                case .success(let tagID):
                    self.handleScannedTag(tagID)
                case .failure(let error):
                    self.errorMessage = error.localizedDescription
                }
            }
        }
    }

    func simulateNFCTap() {
        let tagID = state.pairedTag?.id ?? "sim-createratio-tag"
        handleScannedTag(tagID)
    }

    func pairNFCTag(label: String) {
        let cleanedLabel = label.trimmingCharacters(in: .whitespacesAndNewlines)
        let resolvedLabel = cleanedLabel.isEmpty ? "Desk Tag" : cleanedLabel
        nfcService.scanTag(prompt: "Hold iPhone near any NFC tag to pair it with CreateRatio.") { [weak self] result in
            Task { @MainActor [weak self] in
                guard let self else { return }
                switch result {
                case .success(let tagID):
                    self.mutate { state in
                        try FocusEngine.pairNFCTag(id: tagID, label: resolvedLabel, in: &state)
                        self.statusBanner = "Paired \(resolvedLabel)."
                    }
                case .failure(let error):
                    self.errorMessage = error.localizedDescription
                }
            }
        }
    }

    func unpairNFCTag() {
        mutate { state in
            try FocusEngine.unpairNFCTag(in: &state)
            statusBanner = "NFC tag unpaired."
        }
    }

    func requestIntentionUnlock(intention: String) {
        mutate { state in
            _ = try FocusEngine.requestIntentionUnlock(intention: intention, in: &state)
        }
    }

    func cancelIntentionUnlock() {
        mutate { state in
            try FocusEngine.cancelIntentionUnlock(in: &state)
        }
    }

    func confirmIntentionUnlock() {
        mutate { state in
            _ = try FocusEngine.confirmIntentionUnlock(in: &state)
            screenTime.clearShields()
            statusBanner = "Session unlocked intentionally."
        }
    }

    func useEmergencyUnlock() {
        mutate { state in
            _ = try FocusEngine.useEmergencyUnlock(in: &state)
            screenTime.clearShields()
            statusBanner = "Emergency unlock used. \(state.settings.emergencyUnlocksRemaining) remaining."
        }
    }

    func replenishEmergencyUnlocks() {
        mutate { state in
            try FocusEngine.replenishEmergencyUnlocks(in: &state)
            statusBanner = "Emergency unlocks reset to \(AppSettings.maxEmergencyUnlocks)."
        }
    }

    func saveSchedule(_ schedule: FocusSchedule) {
        mutate { state in
            try FocusEngine.saveSchedule(schedule, in: &state)
            try screenTime.syncSchedules(state.schedules)
        }
    }

    func deleteSchedule(_ scheduleID: UUID) {
        mutate { state in
            try FocusEngine.deleteSchedule(scheduleID, in: &state)
            try screenTime.syncSchedules(state.schedules)
        }
    }

    func toggleSchedule(_ scheduleID: UUID) {
        mutate { state in
            try FocusEngine.toggleSchedule(scheduleID, in: &state)
            try screenTime.syncSchedules(state.schedules)
        }
    }

    func setStrictMode(_ enabled: Bool) {
        mutate { state in
            try FocusEngine.setStrictMode(enabled, in: &state)
        }
    }

    func setIntentionWaitMinutes(_ minutes: Int) {
        mutate { state in
            try FocusEngine.updateIntentionWaitMinutes(minutes, in: &state)
        }
    }

    func refreshFromStore() {
        state = store.load()
        screenTimeAuthorized = screenTime.isAuthorized
    }

    func setSaveIntentions(_ enabled: Bool) {
        mutate { state in
            state.settings.saveIntentions = enabled
        }
    }

    func setDailyScoreTarget(_ target: Double) {
        mutate { state in
            state.settings.dailyScoreTarget = max(0.1, target)
        }
    }

    func logCreating(minutes: Double = 0, posts: Int = 0, replies: Int = 0, comments: Int = 0) {
        mutate { state in
            FocusEngine.logCreation(minutes: minutes, posts: posts, replies: replies, comments: comments, in: &state)
        }
    }

    func logConsuming(minutes: Double) {
        mutate { state in
            FocusEngine.logConsumption(minutes: minutes, in: &state)
        }
    }

    func clearHistory() {
        mutate { state in
            FocusEngine.clearHistory(in: &state)
            statusBanner = "Local history cleared."
        }
    }

    private func handleScannedTag(_ tagID: String) {
        mutate { state in
            let wasLocked = state.isLocked
            _ = try FocusEngine.handleNFCTap(tagID: tagID, in: &state)
            if wasLocked {
                screenTime.clearShields()
                statusBanner = "Unlocked via NFC tag."
            } else if let active = state.activeSession {
                let mode = state.modes.first(where: { $0.id == active.modeID }) ?? state.selectedMode
                screenTime.applyShields(for: mode, strictMode: active.strictModeActive)
                statusBanner = "\(mode.name) started via NFC."
            }
        }
    }

    private func mutate(_ work: (inout FocusState) throws -> Void) {
        do {
            var next = store.load()
            try work(&next)
            state = next
            store.save(next)
            errorMessage = nil
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}
