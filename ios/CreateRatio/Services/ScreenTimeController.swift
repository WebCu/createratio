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

    func saveSelection(_ selection: FamilyActivitySelection, for modeID: UUID) throws {
        let data = try encoder.encode(selection)
        try storage.saveRawSelectionData(data, for: modeID)
    }

    func loadRawSelectionData(for modeID: UUID) -> Data? {
        storage.loadRawSelectionData(for: modeID)
    }

    func restoreRawSelectionData(_ data: Data?, for modeID: UUID) {
        if let data {
            try? storage.saveRawSelectionData(data, for: modeID)
        } else {
            storage.deleteRawSelectionData(for: modeID)
        }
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
        let existing = registrationSpecs(for: previous)
        let desired = registrationSpecs(for: schedules)
        let activeNames = Set(activityCenter.activities)

        let toStop = Set(existing.keys).union(activeNames).filter { name in
            name.rawValue.hasPrefix("createratio.schedule.") && (desired[name] == nil || existing[name] != desired[name])
        }
        let toStart = desired.keys.filter { name in
            !activeNames.contains(name) || existing[name] != desired[name]
        }

        let stopList = Array(toStop)
        if !stopList.isEmpty {
            activityCenter.stopMonitoring(stopList)
        }

        var started: [DeviceActivityName] = []
        do {
            for name in toStart {
                if let spec = desired[name] {
                    try activityCenter.startMonitoring(name, during: spec.makeActivitySchedule())
                    started.append(name)
                }
            }
        } catch {
            if !started.isEmpty {
                activityCenter.stopMonitoring(started)
            }
            do {
                for name in stopList {
                    if let oldSpec = existing[name], activeNames.contains(name) {
                        try activityCenter.startMonitoring(name, during: oldSpec.makeActivitySchedule())
                    }
                }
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
    private struct ScheduleRegistrationSpec: Equatable {
        let startHour: Int
        let startMinute: Int
        let endHour: Int
        let endMinute: Int
        let weekday: Int
        let endWeekday: Int

        func makeActivitySchedule() -> DeviceActivitySchedule {
            DeviceActivitySchedule(
                intervalStart: DateComponents(hour: startHour, minute: startMinute, weekday: weekday),
                intervalEnd: DateComponents(hour: endHour, minute: endMinute, weekday: endWeekday),
                repeats: true
            )
        }
    }

    private func registrationSpecs(for schedules: [FocusSchedule]) -> [DeviceActivityName: ScheduleRegistrationSpec] {
        var specs: [DeviceActivityName: ScheduleRegistrationSpec] = [:]
        for schedule in schedules where schedule.isEnabled {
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
            for weekday in schedule.weekdays {
                let endWeekday = isOvernight ? ((weekday.rawValue % 7) + 1) : weekday.rawValue
                let name = DeviceActivityName("createratio.schedule.\(schedule.id.uuidString).\(weekday.rawValue)")
                specs[name] = ScheduleRegistrationSpec(
                    startHour: schedule.startHour,
                    startMinute: schedule.startMinute,
                    endHour: endHour,
                    endMinute: endMinute,
                    weekday: weekday.rawValue,
                    endWeekday: endWeekday
                )
            }
        }
        return specs
    }
    #endif
}
