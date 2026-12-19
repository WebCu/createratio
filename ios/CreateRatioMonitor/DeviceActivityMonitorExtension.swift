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

        _ = try? storage.update({ state -> (FocusMode, FamilyActivitySelection, Bool)? in
            guard !state.isLocked,
                  let schedule = state.schedules.first(where: { $0.id == scheduleID && $0.isEnabled }),
                  let mode = state.modes.first(where: { $0.id == schedule.modeID }),
                  let selection = loadSelection(for: mode.id),
                  !selection.applicationTokens.isEmpty || !selection.categoryTokens.isEmpty || !selection.webDomainTokens.isEmpty else {
                return nil
            }
            guard (try? FocusEngine.startSession(modeID: mode.id, origin: .schedule(schedule.id), in: &state)) != nil else {
                return nil
            }
            return (mode, selection, state.settings.strictModeEnabled)
        }, afterPersist: { result in
            if let (mode, selection, strictMode) = result {
                applyShields(for: mode, selection: selection, strictMode: strictMode)
            }
        })
    }

    override func intervalDidEnd(for activity: DeviceActivityName) {
        super.intervalDidEnd(for: activity)
        guard let scheduleID = parseScheduleID(from: activity.rawValue) else { return }

        let clearIfMatched: (Bool) -> Void = { matched in
            if matched {
                self.managedStore.clearAllSettings()
            }
        }
        _ = try? storage.update({ state -> Bool in
            guard let schedule = state.schedules.first(where: { $0.id == scheduleID }),
                  schedule.hasEndTime,
                  let active = state.activeSession,
                  case .schedule(let activeScheduleID) = active.origin,
                  activeScheduleID == scheduleID else {
                return false
            }
            _ = try? FocusEngine.endScheduledSession(in: &state)
            return true
        }, afterPersist: clearIfMatched, onPersistFailure: clearIfMatched)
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
