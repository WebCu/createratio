import Foundation

public enum FocusEngineError: Error, Equatable, LocalizedError, Sendable {
    case lockedWhileSessionActive
    case modeLimitReached
    case cannotDeleteLastMode
    case modeNotFound
    case scheduleNotFound
    case invalidName
    case invalidWeekdays
    case scheduleTooShort
    case scheduleActivityLimitReached
    case sessionAlreadyActive
    case noActiveSession
    case invalidIntention
    case intentionWaitNotElapsed(remainingSeconds: Int)
    case noPendingIntention
    case noEmergencyUnlocksRemaining
    case emergencyUnlocksNotDepleted
    case nfcTagMismatch
    case nfcTagRequired

    public var errorDescription: String? {
        switch self {
        case .lockedWhileSessionActive:
            return "End your active focus session before editing modes, schedules, or strict settings."
        case .modeLimitReached:
            return "You can create up to \(FocusMode.maxModes) focus modes."
        case .cannotDeleteLastMode:
            return "Keep at least one focus mode."
        case .modeNotFound:
            return "That focus mode could not be found."
        case .scheduleNotFound:
            return "That schedule could not be found."
        case .invalidName:
            return "Enter a short name first."
        case .invalidWeekdays:
            return "Pick at least one day of the week."
        case .scheduleTooShort:
            return "Schedules with an end time must last at least \(FocusSchedule.minDurationMinutes) minutes."
        case .scheduleActivityLimitReached:
            return "iOS supports up to \(FocusSchedule.maxMonitoredActivities) scheduled day slots across enabled schedules."
        case .sessionAlreadyActive:
            return "A focus session is already active."
        case .noActiveSession:
            return "No focus session is active."
        case .invalidIntention:
            return "Write a clear intention between \(IntentionUnlockRequest.minimumLength) and \(IntentionUnlockRequest.maximumLength) characters."
        case .intentionWaitNotElapsed(let remainingSeconds):
            return "Wait \(remainingSeconds) more seconds before confirming access."
        case .noPendingIntention:
            return "Write an intention first."
        case .noEmergencyUnlocksRemaining:
            return "No emergency unlocks left."
        case .emergencyUnlocksNotDepleted:
            return "Emergency unlocks can only be replenished once all \(AppSettings.maxEmergencyUnlocks) have been used."
        case .nfcTagMismatch:
            return "That NFC tag does not match your paired CreateRatio tag."
        case .nfcTagRequired:
            return "Tap your paired NFC tag to unlock, or use an emergency unlock."
        }
    }
}

public struct FocusState: Codable, Equatable, Sendable {
    public var modes: [FocusMode]
    public var selectedModeID: UUID
    public var activeSession: ActiveSession?
    public var schedules: [FocusSchedule]
    public var completedSessions: [CompletedSession]
    public var pairedTag: PairedNFCTag?
    public var settings: AppSettings
    public var dailyStats: [String: DailyCreationStats]

    public init(
        modes: [FocusMode] = FocusMode.defaultPresets,
        selectedModeID: UUID? = nil,
        activeSession: ActiveSession? = nil,
        schedules: [FocusSchedule] = [],
        completedSessions: [CompletedSession] = [],
        pairedTag: PairedNFCTag? = nil,
        settings: AppSettings = AppSettings(),
        dailyStats: [String: DailyCreationStats] = [:]
    ) {
        let resolvedModes = modes.isEmpty ? FocusMode.defaultPresets : modes
        self.modes = resolvedModes
        if let selectedModeID, resolvedModes.contains(where: { $0.id == selectedModeID }) {
            self.selectedModeID = selectedModeID
        } else {
            self.selectedModeID = resolvedModes[0].id
        }
        self.activeSession = activeSession
        self.schedules = schedules
        self.completedSessions = completedSessions
        self.pairedTag = pairedTag
        self.settings = settings
        self.dailyStats = dailyStats
    }

    public var selectedMode: FocusMode {
        modes.first(where: { $0.id == selectedModeID }) ?? modes[0]
    }

    public var isLocked: Bool {
        activeSession != nil
    }

    public func statsForToday(now: Date = Date(), calendar: Calendar = .current) -> DailyCreationStats {
        let key = CreationScoreEngine.localDateKey(for: now, calendar: calendar)
        return dailyStats[key] ?? DailyCreationStats(dateKey: key)
    }

    public func scoreForToday(now: Date = Date(), calendar: Calendar = .current) -> Double {
        CreationScoreEngine.score(for: statsForToday(now: now, calendar: calendar))
    }
}

public enum FocusEngine {
    public static let maxStoredSessions = 200

    public static func selectMode(_ modeID: UUID, in state: inout FocusState) throws {
        guard !state.isLocked else { throw FocusEngineError.lockedWhileSessionActive }
        guard state.modes.contains(where: { $0.id == modeID }) else { throw FocusEngineError.modeNotFound }
        state.selectedModeID = modeID
    }

    public static func saveMode(_ mode: FocusMode, in state: inout FocusState) throws {
        guard !state.isLocked else { throw FocusEngineError.lockedWhileSessionActive }
        let trimmed = mode.name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw FocusEngineError.invalidName }

        var cleaned = mode
        cleaned.name = trimmed

        if let index = state.modes.firstIndex(where: { $0.id == cleaned.id }) {
            state.modes[index] = cleaned
        } else {
            guard state.modes.count < FocusMode.maxModes else { throw FocusEngineError.modeLimitReached }
            state.modes.append(cleaned)
        }
    }

    public static func deleteMode(_ modeID: UUID, in state: inout FocusState) throws {
        guard !state.isLocked else { throw FocusEngineError.lockedWhileSessionActive }
        guard state.modes.count > 1 else { throw FocusEngineError.cannotDeleteLastMode }
        guard let index = state.modes.firstIndex(where: { $0.id == modeID }) else {
            throw FocusEngineError.modeNotFound
        }
        state.modes.remove(at: index)
        state.schedules.removeAll { $0.modeID == modeID }
        if state.selectedModeID == modeID {
            state.selectedModeID = state.modes[0].id
        }
    }

    public static func saveSchedule(_ schedule: FocusSchedule, in state: inout FocusState) throws {
        guard !state.isLocked else { throw FocusEngineError.lockedWhileSessionActive }
        let trimmed = schedule.name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw FocusEngineError.invalidName }
        guard !schedule.weekdays.isEmpty else { throw FocusEngineError.invalidWeekdays }
        if let duration = schedule.durationMinutes, duration < FocusSchedule.minDurationMinutes {
            throw FocusEngineError.scheduleTooShort
        }
        guard state.modes.contains(where: { $0.id == schedule.modeID }) else {
            throw FocusEngineError.modeNotFound
        }

        var cleaned = schedule
        cleaned.name = trimmed

        var candidateSchedules = state.schedules
        if let index = candidateSchedules.firstIndex(where: { $0.id == cleaned.id }) {
            candidateSchedules[index] = cleaned
        } else {
            candidateSchedules.append(cleaned)
        }
        let enabledSlots = candidateSchedules
            .filter(\.isEnabled)
            .reduce(0) { $0 + $1.weekdays.count }
        guard enabledSlots <= FocusSchedule.maxMonitoredActivities else {
            throw FocusEngineError.scheduleActivityLimitReached
        }
        state.schedules = candidateSchedules
    }

    public static func deleteSchedule(_ scheduleID: UUID, in state: inout FocusState) throws {
        guard !state.isLocked else { throw FocusEngineError.lockedWhileSessionActive }
        guard let index = state.schedules.firstIndex(where: { $0.id == scheduleID }) else {
            throw FocusEngineError.scheduleNotFound
        }
        state.schedules.remove(at: index)
    }

    public static func toggleSchedule(_ scheduleID: UUID, in state: inout FocusState) throws {
        guard !state.isLocked else { throw FocusEngineError.lockedWhileSessionActive }
        guard let index = state.schedules.firstIndex(where: { $0.id == scheduleID }) else {
            throw FocusEngineError.scheduleNotFound
        }
        var candidate = state.schedules
        candidate[index].isEnabled.toggle()
        if candidate[index].isEnabled {
            let enabledSlots = candidate.filter(\.isEnabled).reduce(0) { $0 + $1.weekdays.count }
            guard enabledSlots <= FocusSchedule.maxMonitoredActivities else {
                throw FocusEngineError.scheduleActivityLimitReached
            }
        }
        state.schedules = candidate
    }

    public static func pairNFCTag(id: String, label: String, at now: Date = Date(), in state: inout FocusState) throws {
        guard !state.isLocked else { throw FocusEngineError.lockedWhileSessionActive }
        let trimmedID = id.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedLabel = label.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedID.isEmpty, !trimmedLabel.isEmpty else { throw FocusEngineError.invalidName }
        state.pairedTag = PairedNFCTag(id: trimmedID, label: trimmedLabel, pairedAt: now)
    }

    public static func unpairNFCTag(in state: inout FocusState) throws {
        guard !state.isLocked else { throw FocusEngineError.lockedWhileSessionActive }
        state.pairedTag = nil
    }

    public static func setStrictMode(_ enabled: Bool, in state: inout FocusState) throws {
        guard !state.isLocked else { throw FocusEngineError.lockedWhileSessionActive }
        state.settings.strictModeEnabled = enabled
    }

    public static func updateIntentionWaitMinutes(_ minutes: Int, in state: inout FocusState) throws {
        guard !state.isLocked else { throw FocusEngineError.lockedWhileSessionActive }
        state.settings.intentionWaitMinutes = min(
            max(AppSettings.minIntentionWaitMinutes, minutes),
            AppSettings.maxIntentionWaitMinutes
        )
    }

    @discardableResult
    public static func startSession(
        modeID: UUID? = nil,
        origin: SessionOrigin,
        at now: Date = Date(),
        scheduledEndAt: Date? = nil,
        in state: inout FocusState
    ) throws -> ActiveSession {
        guard state.activeSession == nil else { throw FocusEngineError.sessionAlreadyActive }
        let targetID = modeID ?? state.selectedModeID
        guard let mode = state.modes.first(where: { $0.id == targetID }) else {
            throw FocusEngineError.modeNotFound
        }
        let session = ActiveSession(
            modeID: mode.id,
            modeName: mode.name,
            modeKind: mode.kind,
            startedAt: now,
            origin: origin,
            strictModeActive: state.settings.strictModeEnabled,
            scheduledEndAt: scheduledEndAt,
            nfcRequiredToUnlock: state.pairedTag != nil
        )
        state.selectedModeID = mode.id
        state.activeSession = session
        return session
    }

    @discardableResult
    public static func handleNFCTap(
        tagID: String,
        at now: Date = Date(),
        calendar: Calendar = .current,
        in state: inout FocusState
    ) throws -> CompletedSession? {
        if let pairedTag = state.pairedTag, pairedTag.id != tagID {
            throw FocusEngineError.nfcTagMismatch
        }
        if state.activeSession != nil {
            return try finishSession(reason: .nfcTap, intentionNote: nil, at: now, calendar: calendar, in: &state)
        }
        try startSession(origin: .nfcTap, at: now, in: &state)
        return nil
    }

    public static func requestIntentionUnlock(
        intention rawIntention: String,
        at now: Date = Date(),
        in state: inout FocusState
    ) throws -> IntentionUnlockRequest {
        guard var session = state.activeSession else { throw FocusEngineError.noActiveSession }
        guard !session.nfcRequiredToUnlock else { throw FocusEngineError.nfcTagRequired }
        guard let validated = CreationScoreEngine.validateIntention(rawIntention) else {
            throw FocusEngineError.invalidIntention
        }
        let request = IntentionUnlockRequest(
            intention: validated,
            requestedAt: now,
            waitSeconds: state.settings.intentionWaitMinutes * 60
        )
        session.pendingIntention = request
        state.activeSession = session
        return request
    }

    public static func cancelIntentionUnlock(in state: inout FocusState) throws {
        guard var session = state.activeSession else { throw FocusEngineError.noActiveSession }
        session.pendingIntention = nil
        state.activeSession = session
    }

    @discardableResult
    public static func confirmIntentionUnlock(
        at now: Date = Date(),
        calendar: Calendar = .current,
        in state: inout FocusState
    ) throws -> CompletedSession {
        guard let session = state.activeSession else { throw FocusEngineError.noActiveSession }
        guard let pending = session.pendingIntention else { throw FocusEngineError.noPendingIntention }
        let remaining = pending.remainingSeconds(at: now)
        guard remaining == 0 else {
            throw FocusEngineError.intentionWaitNotElapsed(remainingSeconds: remaining)
        }
        let note = state.settings.saveIntentions ? pending.intention : nil
        return try finishSession(reason: .intentionUnlock, intentionNote: note, at: now, calendar: calendar, in: &state)
    }

    @discardableResult
    public static func useEmergencyUnlock(
        at now: Date = Date(),
        calendar: Calendar = .current,
        in state: inout FocusState
    ) throws -> CompletedSession {
        guard state.activeSession != nil else { throw FocusEngineError.noActiveSession }
        guard state.settings.emergencyUnlocksRemaining > 0 else {
            throw FocusEngineError.noEmergencyUnlocksRemaining
        }
        state.settings.emergencyUnlocksRemaining -= 1
        return try finishSession(reason: .emergencyUnlock, intentionNote: nil, at: now, calendar: calendar, in: &state)
    }

    public static func replenishEmergencyUnlocks(in state: inout FocusState) throws {
        guard !state.isLocked else { throw FocusEngineError.lockedWhileSessionActive }
        guard state.settings.emergencyUnlocksRemaining == 0 else {
            throw FocusEngineError.emergencyUnlocksNotDepleted
        }
        state.settings.emergencyUnlocksRemaining = AppSettings.maxEmergencyUnlocks
    }

    @discardableResult
    public static func endScheduledSession(
        at now: Date = Date(),
        calendar: Calendar = .current,
        in state: inout FocusState
    ) throws -> CompletedSession {
        try finishSession(reason: .scheduleEnded, intentionNote: nil, at: now, calendar: calendar, in: &state)
    }

    public static func logCreation(
        minutes: Double = 0,
        posts: Int = 0,
        replies: Int = 0,
        comments: Int = 0,
        at now: Date = Date(),
        calendar: Calendar = .current,
        in state: inout FocusState
    ) {
        let key = CreationScoreEngine.localDateKey(for: now, calendar: calendar)
        var stats = state.dailyStats[key] ?? DailyCreationStats(dateKey: key)
        stats.createSeconds += max(0, minutes) * 60
        stats.posts += max(0, posts)
        stats.replies += max(0, replies)
        stats.comments += max(0, comments)
        state.dailyStats[key] = stats
        state.dailyStats = CreationScoreEngine.pruneHistory(state.dailyStats, relativeTo: now, calendar: calendar)
    }

    public static func logConsumption(
        minutes: Double,
        at now: Date = Date(),
        calendar: Calendar = .current,
        in state: inout FocusState
    ) {
        let key = CreationScoreEngine.localDateKey(for: now, calendar: calendar)
        var stats = state.dailyStats[key] ?? DailyCreationStats(dateKey: key)
        stats.consumeSeconds += max(0, minutes) * 60
        state.dailyStats[key] = stats
        state.dailyStats = CreationScoreEngine.pruneHistory(state.dailyStats, relativeTo: now, calendar: calendar)
    }

    public static func clearHistory(in state: inout FocusState) {
        state.completedSessions.removeAll()
        state.dailyStats.removeAll()
    }

    private static func finishSession(
        reason: SessionEndReason,
        intentionNote: String?,
        at now: Date,
        calendar: Calendar,
        in state: inout FocusState
    ) throws -> CompletedSession {
        guard let active = state.activeSession else { throw FocusEngineError.noActiveSession }
        let completed = CompletedSession(
            id: active.id,
            modeID: active.modeID,
            modeName: active.modeName,
            startedAt: active.startedAt,
            endedAt: max(active.startedAt, now),
            origin: active.origin,
            endReason: reason,
            intentionNote: intentionNote
        )
        state.activeSession = nil
        state.completedSessions.insert(completed, at: 0)
        state.completedSessions = CreationScoreEngine.pruneCompletedSessions(
            state.completedSessions,
            relativeTo: now,
            calendar: calendar
        )
        if state.completedSessions.count > maxStoredSessions {
            state.completedSessions = Array(state.completedSessions.prefix(maxStoredSessions))
        }
        creditFocusSeconds(from: completed.startedAt, to: completed.endedAt, calendar: calendar, in: &state.dailyStats)
        state.dailyStats = CreationScoreEngine.pruneHistory(state.dailyStats, relativeTo: now, calendar: calendar)
        return completed
    }

    private static func creditFocusSeconds(
        from start: Date,
        to end: Date,
        calendar: Calendar,
        in dailyStats: inout [String: DailyCreationStats]
    ) {
        var cursor = start
        while cursor < end {
            let startOfDay = calendar.startOfDay(for: cursor)
            let nextDay = calendar.date(byAdding: .day, value: 1, to: startOfDay) ?? end
            let segmentEnd = min(end, nextDay)
            let seconds = segmentEnd.timeIntervalSince(cursor)
            if seconds > 0 {
                let key = CreationScoreEngine.localDateKey(for: cursor, calendar: calendar)
                var stats = dailyStats[key] ?? DailyCreationStats(dateKey: key)
                stats.focusSeconds += seconds
                dailyStats[key] = stats
            }
            if segmentEnd <= cursor { break }
            cursor = segmentEnd
        }
    }
}
