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

    public func load() -> FocusState {
        guard let data = defaults.data(forKey: Self.stateKey),
              let state = try? decoder.decode(FocusState.self, from: data) else {
            return FocusState()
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
