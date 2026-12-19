import Foundation

public final class SharedFocusStore: @unchecked Sendable {
    public static let appGroupIdentifier = "group.com.createratio.ios"
    public static let managedSettingsStoreName = "createratio.focus"
    private static let stateKey = "createratio.focus.state.v1"

    private let defaults: UserDefaults
    private let encoder: JSONEncoder
    private let decoder: JSONDecoder

    public init(suiteName: String? = SharedFocusStore.appGroupIdentifier) {
        if let suiteName, let grouped = UserDefaults(suiteName: suiteName) {
            self.defaults = grouped
        } else {
            self.defaults = .standard
        }
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        self.encoder = encoder

        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        self.decoder = decoder
    }

    public func load(now: Date = Date(), calendar: Calendar = .current) -> FocusState {
        guard let data = defaults.data(forKey: Self.stateKey),
              var state = try? decoder.decode(FocusState.self, from: data) else {
            return FocusState()
        }
        let prunedSessions = CreationScoreEngine.pruneCompletedSessions(
            state.completedSessions,
            relativeTo: now,
            calendar: calendar
        )
        let prunedStats = CreationScoreEngine.pruneHistory(
            state.dailyStats,
            relativeTo: now,
            calendar: calendar
        )
        if prunedSessions.count != state.completedSessions.count || prunedStats.count != state.dailyStats.count {
            state.completedSessions = prunedSessions
            state.dailyStats = prunedStats
            save(state)
        }
        return state
    }

    public func save(_ state: FocusState) {
        guard let data = try? encoder.encode(state) else { return }
        defaults.set(data, forKey: Self.stateKey)
    }

    public func selectionStorageKey(for modeID: UUID) -> String {
        "createratio.selection.\(modeID.uuidString)"
    }

    public func saveRawSelectionData(_ data: Data, for modeID: UUID) {
        defaults.set(data, forKey: selectionStorageKey(for: modeID))
    }

    public func loadRawSelectionData(for modeID: UUID) -> Data? {
        defaults.data(forKey: selectionStorageKey(for: modeID))
    }

    public func deleteRawSelectionData(for modeID: UUID) {
        defaults.removeObject(forKey: selectionStorageKey(for: modeID))
    }
}
