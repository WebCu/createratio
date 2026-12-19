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
        self.state = store.loadAndPrune()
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

    enum EnforcementError: LocalizedError {
        case screenTimeNotAuthorized
        case modeHasNoSelection(String)
        case allowModeCategoriesUnsupported

        var errorDescription: String? {
            switch self {
            case .screenTimeNotAuthorized:
                return "Connect Screen Time in Settings before starting a focus session."
            case .modeHasNoSelection(let modeName):
                return "Choose apps or websites in \(modeName) before starting a focus session."
            case .allowModeCategoriesUnsupported:
                return "In Allow mode, pick individual apps or websites instead of whole categories — Apple Screen Time cannot exempt categories from Allow-only shielding."
            }
        }
    }

    @discardableResult
    func saveMode(_ mode: FocusMode, selection: FamilyActivitySelection? = nil) -> Bool {
        var updatedMode = mode
        if let selection {
            if updatedMode.kind == .allow && !selection.categoryTokens.isEmpty {
                errorMessage = EnforcementError.allowModeCategoriesUnsupported.localizedDescription
                return false
            }
            updatedMode.selectionSummary = SelectionSummary(
                applicationCount: selection.applicationTokens.count,
                categoryCount: selection.categoryTokens.count,
                webDomainCount: selection.webDomainTokens.count,
                sampleApps: mode.selectionSummary.sampleApps
            )
        }
        var previousSelectionData: Data?
        var wroteSelection = false
        return mutate({ state in
            try FocusEngine.saveMode(updatedMode, in: &state)
            if let selection {
                previousSelectionData = screenTime.loadRawSelectionData(for: updatedMode.id)
                try screenTime.saveSelection(selection, for: updatedMode.id)
                wroteSelection = true
            }
        }, onPersistFailure: {
            if wroteSelection {
                screenTime.restoreRawSelectionData(previousSelectionData, for: updatedMode.id)
            }
        })
    }

    func loadSelection(for modeID: UUID) -> FamilyActivitySelection {
        screenTime.loadSelection(for: modeID)
    }

    func deleteMode(_ modeID: UUID) {
        mutate({ state in
            try FocusEngine.deleteMode(modeID, in: &state)
        }, afterSave: { previous, next in
            try screenTime.syncSchedules(next.schedules, previous: previous.schedules)
            screenTime.deleteSelection(for: modeID)
        })
    }

    func startFocusSession(origin: SessionOrigin = .holdToFocus) {
        var appliedMode: FocusMode?
        var strictMode = false
        mutate({ state in
            try validateDeviceEnforcement(for: state.selectedMode)
            let session = try FocusEngine.startSession(origin: origin, in: &state)
            let mode = state.modes.first(where: { $0.id == session.modeID }) ?? state.selectedMode
            appliedMode = mode
            strictMode = session.strictModeActive
        }, afterPersist: {
            if let mode = appliedMode {
                screenTime.applyShields(for: mode, strictMode: strictMode)
                statusBanner = "\(mode.name) active."
            }
        })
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
        mutate({ state in
            _ = try FocusEngine.confirmIntentionUnlock(in: &state)
        }, afterPersist: {
            screenTime.clearShields()
            statusBanner = "Session unlocked intentionally."
        })
    }

    func useEmergencyUnlock() {
        var remaining = 0
        var unlockAuthorized = false
        mutate({ state in
            _ = try FocusEngine.useEmergencyUnlock(in: &state)
            remaining = state.settings.emergencyUnlocksRemaining
            unlockAuthorized = true
        }, afterPersist: {
            screenTime.clearShields()
            statusBanner = "Emergency unlock used. \(remaining) remaining."
        }, onPersistFailure: {
            if unlockAuthorized {
                screenTime.clearShields()
            }
        })
    }

    func replenishEmergencyUnlocks() {
        mutate { state in
            try FocusEngine.replenishEmergencyUnlocks(in: &state)
            statusBanner = "Emergency unlocks reset to \(AppSettings.maxEmergencyUnlocks)."
        }
    }

    @discardableResult
    func saveSchedule(_ schedule: FocusSchedule) -> Bool {
        mutate({ state in
            if schedule.isEnabled, let mode = state.modes.first(where: { $0.id == schedule.modeID }) {
                try validateDeviceEnforcement(for: mode)
            }
            try FocusEngine.saveSchedule(schedule, in: &state)
        }, afterSave: { previous, next in
            try screenTime.syncSchedules(next.schedules, previous: previous.schedules)
        })
    }

    func deleteSchedule(_ scheduleID: UUID) {
        mutate({ state in
            try FocusEngine.deleteSchedule(scheduleID, in: &state)
        }, afterSave: { previous, next in
            try screenTime.syncSchedules(next.schedules, previous: previous.schedules)
        })
    }

    func toggleSchedule(_ scheduleID: UUID) {
        mutate({ state in
            try FocusEngine.toggleSchedule(scheduleID, in: &state)
            if let toggled = state.schedules.first(where: { $0.id == scheduleID }),
               toggled.isEnabled,
               let mode = state.modes.first(where: { $0.id == toggled.modeID }) {
                try validateDeviceEnforcement(for: mode)
            }
        }, afterSave: { previous, next in
            try screenTime.syncSchedules(next.schedules, previous: previous.schedules)
        })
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
        let latest = store.loadAndPrune()
        if latest != state {
            state = latest
        }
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
        var unlocked = false
        var startedMode: FocusMode?
        var strictMode = false
        mutate({ state in
            let wasLocked = state.isLocked
            if !wasLocked {
                try validateDeviceEnforcement(for: state.selectedMode)
            }
            _ = try FocusEngine.handleNFCTap(tagID: tagID, in: &state)
            if wasLocked {
                unlocked = true
            } else if let active = state.activeSession {
                startedMode = state.modes.first(where: { $0.id == active.modeID }) ?? state.selectedMode
                strictMode = active.strictModeActive
            }
        }, afterPersist: {
            if unlocked {
                screenTime.clearShields()
                statusBanner = "Unlocked via NFC tag."
            } else if let mode = startedMode {
                screenTime.applyShields(for: mode, strictMode: strictMode)
                statusBanner = "\(mode.name) started via NFC."
            }
        })
    }

    private func validateDeviceEnforcement(for mode: FocusMode) throws {
        guard !isSimulatorMode else { return }
        screenTimeAuthorized = screenTime.isAuthorized
        guard screenTimeAuthorized else {
            throw EnforcementError.screenTimeNotAuthorized
        }
        guard mode.selectionSummary.totalCount > 0 else {
            throw EnforcementError.modeHasNoSelection(mode.name)
        }
    }

    @discardableResult
    private func mutate(
        _ work: (inout FocusState) throws -> Void,
        afterPersist: (() -> Void)? = nil,
        onPersistFailure: (() -> Void)? = nil,
        afterSave: ((FocusState, FocusState) throws -> Void)? = nil
    ) -> Bool {
        do {
            let (previous, next): (FocusState, FocusState) = try store.update({ current in
                let before = current
                try work(&current)
                return (before, current)
            }, afterPersist: { _ in
                afterPersist?()
            }, onPersistFailure: { _ in
                onPersistFailure?()
            })
            if let afterSave {
                do {
                    try afterSave(previous, next)
                } catch {
                    let rolledBack: FocusState = (try? store.update { current in
                        var rollback = previous
                        if rollback.activeSession == nil, let startedByMonitor = current.activeSession {
                            rollback.activeSession = startedByMonitor
                        }
                        current = rollback
                        return rollback
                    }) ?? previous
                    state = rolledBack
                    throw error
                }
                state = store.load()
            } else {
                state = next
            }
            errorMessage = nil
            return true
        } catch {
            errorMessage = error.localizedDescription
            return false
        }
    }
}
