import Foundation
#if canImport(Darwin)
import Darwin
#elseif canImport(Glibc)
import Glibc
#endif

public final class SharedFocusStore: @unchecked Sendable {
    public static let appGroupIdentifier = "group.com.createratio.ios"
    public static let managedSettingsStoreName = "createratio.focus"
    private static let stateKey = "createratio.focus.state.v1"

    private let defaults: UserDefaults
    private let suiteName: String?
    private let lock = NSLock()
    private let encoder: JSONEncoder
    private let decoder: JSONDecoder

    public init(suiteName: String? = SharedFocusStore.appGroupIdentifier) {
        self.suiteName = suiteName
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
        withProcessLock {
            let loaded = decodeState()
            return prune(loaded, now: now, calendar: calendar)
        }
    }

    public func loadAndPrune(now: Date = Date(), calendar: Calendar = .current) -> FocusState {
        withProcessLock {
            let loaded = decodeState()
            let pruned = prune(loaded, now: now, calendar: calendar)
            if pruned.completedSessions.count != loaded.completedSessions.count ||
                pruned.dailyStats.count != loaded.dailyStats.count {
                try? encodeState(pruned)
            }
            return pruned
        }
    }

    public func save(_ state: FocusState, now: Date = Date(), calendar: Calendar = .current) {
        withProcessLock {
            try? encodeState(prune(state, now: now, calendar: calendar))
        }
    }

    @discardableResult
    public func update<T>(
        now: Date = Date(),
        calendar: Calendar = .current,
        _ work: (inout FocusState) throws -> T,
        afterPersist: ((T) -> Void)? = nil,
        onPersistFailure: ((T) -> Void)? = nil
    ) throws -> T {
        try withProcessLock {
            let loaded = decodeState()
            var state = prune(loaded, now: now, calendar: calendar)
            let result = try work(&state)
            let finalState = prune(state, now: now, calendar: calendar)
            if finalState != loaded {
                do {
                    try encodeState(finalState)
                } catch {
                    onPersistFailure?(result)
                    throw error
                }
            }
            afterPersist?(result)
            return result
        }
    }

    private func stateFileURL() -> URL? {
        guard let suiteName,
              let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: suiteName) else {
            return nil
        }
        return container.appendingPathComponent("createratio.state.v1.json")
    }

    private func selectionFileURL(for modeID: UUID) -> URL? {
        guard let suiteName,
              let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: suiteName) else {
            return nil
        }
        return container.appendingPathComponent("createratio.selection.\(modeID.uuidString).bin")
    }

    private func decodeState() -> FocusState {
        if let url = stateFileURL(),
           let data = try? Data(contentsOf: url),
           let state = try? decoder.decode(FocusState.self, from: data) {
            return state
        }
        guard let data = defaults.data(forKey: Self.stateKey),
              let state = try? decoder.decode(FocusState.self, from: data) else {
            return FocusState()
        }
        return state
    }

    private func encodeState(_ state: FocusState) throws {
        let data = try encoder.encode(state)
        if let url = stateFileURL() {
            try data.write(to: url, options: .atomic)
        } else {
            defaults.set(data, forKey: Self.stateKey)
        }
    }

    private func prune(_ state: FocusState, now: Date, calendar: Calendar) -> FocusState {
        var copy = state
        copy.completedSessions = CreationScoreEngine.pruneCompletedSessions(
            copy.completedSessions,
            relativeTo: now,
            calendar: calendar
        )
        copy.dailyStats = CreationScoreEngine.pruneHistory(
            copy.dailyStats,
            relativeTo: now,
            calendar: calendar
        )
        return copy
    }

    private func withProcessLock<T>(_ body: () throws -> T) rethrows -> T {
        lock.lock()
        defer { lock.unlock() }

        guard let suiteName,
              let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: suiteName) else {
            return try body()
        }

        let lockURL = container.appendingPathComponent("createratio.state.lock")
        let fd = open(lockURL.path, O_CREAT | O_RDWR, S_IRUSR | S_IWUSR)
        guard fd >= 0 else {
            return try body()
        }
        defer {
            flock(fd, LOCK_UN)
            close(fd)
        }
        flock(fd, LOCK_EX)
        return try body()
    }

    public func selectionStorageKey(for modeID: UUID) -> String {
        "createratio.selection.\(modeID.uuidString)"
    }

    public func saveRawSelectionData(_ data: Data, for modeID: UUID) throws {
        if let url = selectionFileURL(for: modeID) {
            try data.write(to: url, options: .atomic)
        } else {
            defaults.set(data, forKey: selectionStorageKey(for: modeID))
        }
    }

    public func loadRawSelectionData(for modeID: UUID) -> Data? {
        if let url = selectionFileURL(for: modeID),
           let data = try? Data(contentsOf: url) {
            return data
        }
        return defaults.data(forKey: selectionStorageKey(for: modeID))
    }

    public func deleteRawSelectionData(for modeID: UUID) {
        if let url = selectionFileURL(for: modeID) {
            try? FileManager.default.removeItem(at: url)
        }
        defaults.removeObject(forKey: selectionStorageKey(for: modeID))
    }
}
