import CreateRatioCore
import DeviceActivity
import FamilyControls
import Foundation
import ManagedSettings

final class DeviceActivityMonitorExtension: DeviceActivityMonitor {
    private let managedStore = ManagedSettingsStore(named: .init(SharedFocusStore.managedSettingsStoreName))
    private let storage = SharedFocusStore()
    private let decoder = JSONDecoder()

    override func intervalDidStart(for activity: DeviceActivityName) {
        super.intervalDidStart(for: activity)
        guard let scheduleID = parseScheduleID(from: activity.rawValue) else { return }

        var state = storage.load()
        guard !state.isLocked,
              let schedule = state.schedules.first(where: { $0.id == scheduleID && $0.isEnabled }),
              let mode = state.modes.first(where: { $0.id == schedule.modeID }) else {
            return
        }

        guard let selection = loadSelection(for: mode.id),
              !selection.applicationTokens.isEmpty || !selection.categoryTokens.isEmpty || !selection.webDomainTokens.isEmpty else {
            return
        }
        guard (try? FocusEngine.startSession(modeID: mode.id, origin: .schedule(schedule.id), in: &state)) != nil else {
            return
        }
        storage.save(state)
        applyShields(for: mode, selection: selection, strictMode: state.settings.strictModeEnabled)
    }

    override func intervalDidEnd(for activity: DeviceActivityName) {
        super.intervalDidEnd(for: activity)
        guard let scheduleID = parseScheduleID(from: activity.rawValue) else { return }

        var state = storage.load()
        guard let schedule = state.schedules.first(where: { $0.id == scheduleID }), schedule.hasEndTime else {
            return
        }
        if let active = state.activeSession, case .schedule(let activeScheduleID) = active.origin, activeScheduleID == scheduleID {
            _ = try? FocusEngine.endScheduledSession(in: &state)
            storage.save(state)
            managedStore.clearAllSettings()
        }
    }

    private func parseScheduleID(from rawValue: String) -> UUID? {
        let parts = rawValue.split(separator: ".")
        guard parts.count >= 3 else { return nil }
        return UUID(uuidString: String(parts[2]))
    }

    private func loadSelection(for modeID: UUID) -> FamilyActivitySelection? {
        guard let data = storage.loadRawSelectionData(for: modeID),
              let selection = try? decoder.decode(FamilyActivitySelection.self, from: data) else {
            return nil
        }
        return selection
    }

    private func applyShields(for mode: FocusMode, selection: FamilyActivitySelection, strictMode: Bool) {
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
    }
}
