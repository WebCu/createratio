import CreateRatioCore
import DeviceActivity
import FamilyControls
import Foundation
import ManagedSettings

final class ScreenTimeController: @unchecked Sendable {
    private let managedStore = ManagedSettingsStore(named: .init(SharedFocusStore.managedSettingsStoreName))
    private let activityCenter = DeviceActivityCenter()
    private let storage: SharedFocusStore
    private let encoder = JSONEncoder()
    private let decoder = JSONDecoder()

    init(storage: SharedFocusStore = SharedFocusStore()) {
        self.storage = storage
    }

    var isAuthorized: Bool {
        #if targetEnvironment(simulator)
        return true
        #else
        return AuthorizationCenter.shared.authorizationStatus == .approved
        #endif
    }

    func requestAuthorization() async throws {
        #if targetEnvironment(simulator)
        return
        #else
        try await AuthorizationCenter.shared.requestAuthorization(for: .individual)
        #endif
    }

    func saveSelection(_ selection: FamilyActivitySelection, for modeID: UUID) {
        guard let data = try? encoder.encode(selection) else { return }
        storage.saveRawSelectionData(data, for: modeID)
    }

    func loadSelection(for modeID: UUID) -> FamilyActivitySelection {
        guard let data = storage.loadRawSelectionData(for: modeID),
              let selection = try? decoder.decode(FamilyActivitySelection.self, from: data) else {
            return FamilyActivitySelection()
        }
        return selection
    }

    func deleteSelection(for modeID: UUID) {
        storage.deleteRawSelectionData(for: modeID)
    }

    func applyShields(for mode: FocusMode, strictMode: Bool) {
        #if !targetEnvironment(simulator)
        let selection = loadSelection(for: mode.id)
        managedStore.clearAllSettings()

        switch mode.kind {
        case .block:
            managedStore.shield.applications = selection.applicationTokens.isEmpty ? nil : selection.applicationTokens
            managedStore.shield.applicationCategories = selection.categoryTokens.isEmpty
                ? nil
                : .specific(selection.categoryTokens)
            managedStore.shield.webDomains = selection.webDomainTokens.isEmpty ? nil : selection.webDomainTokens
            managedStore.shield.webDomainCategories = selection.categoryTokens.isEmpty
                ? nil
                : .specific(selection.categoryTokens)
        case .allow:
            managedStore.shield.applications = nil
            managedStore.shield.applicationCategories = .all(except: selection.applicationTokens)
            managedStore.shield.webDomains = nil
            managedStore.shield.webDomainCategories = .all(except: selection.webDomainTokens)
        }

        managedStore.application.denyAppRemoval = strictMode
        #endif
    }

    func clearShields() {
        #if !targetEnvironment(simulator)
        managedStore.clearAllSettings()
        #endif
    }

    func syncSchedules(_ schedules: [FocusSchedule], previous: [FocusSchedule] = []) throws {
        #if !targetEnvironment(simulator)
        activityCenter.stopMonitoring()
        do {
            try registerSchedules(schedules)
        } catch {
            activityCenter.stopMonitoring()
            do {
                try registerSchedules(previous)
            } catch let recoveryError {
                throw NSError(
                    domain: "com.createratio.ios.screentime",
                    code: 1,
                    userInfo: [
                        NSLocalizedDescriptionKey: "\(error.localizedDescription) Failed to restore previous schedules: \(recoveryError.localizedDescription)"
                    ]
                )
            }
            throw error
        }
        #endif
    }

    #if !targetEnvironment(simulator)
    private func registerSchedules(_ schedules: [FocusSchedule]) throws {
        for schedule in schedules where schedule.isEnabled {
            for weekday in schedule.weekdays {
                let startTotal = schedule.startHour * 60 + schedule.startMinute
                let endTotal: Int
                let isOvernight: Bool
                if let explicitEndHour = schedule.endHour, let explicitEndMinute = schedule.endMinute {
                    endTotal = explicitEndHour * 60 + explicitEndMinute
                    isOvernight = endTotal < startTotal
                } else {
                    let rawEndTotal = startTotal + FocusSchedule.minDurationMinutes
                    endTotal = rawEndTotal % (24 * 60)
                    isOvernight = rawEndTotal >= 24 * 60
                }
                let endHour = endTotal / 60
                let endMinute = endTotal % 60
                let endWeekday = isOvernight ? ((weekday.rawValue % 7) + 1) : weekday.rawValue
                let start = DateComponents(
                    hour: schedule.startHour,
                    minute: schedule.startMinute,
                    weekday: weekday.rawValue
                )
                let end = DateComponents(
                    hour: endHour,
                    minute: endMinute,
                    weekday: endWeekday
                )
                let activitySchedule = DeviceActivitySchedule(
                    intervalStart: start,
                    intervalEnd: end,
                    repeats: true
                )
                let activityName = DeviceActivityName("createratio.schedule.\(schedule.id.uuidString).\(weekday.rawValue)")
                try activityCenter.startMonitoring(activityName, during: activitySchedule)
            }
        }
    }
    #endif
}
