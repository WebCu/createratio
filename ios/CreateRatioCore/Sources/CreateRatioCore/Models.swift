import Foundation

public enum ModeKind: String, Codable, CaseIterable, Sendable {
    case block
    case allow

    public var title: String {
        switch self {
        case .block:
            return "Block selected"
        case .allow:
            return "Allow only selected"
        }
    }

    public var subtitle: String {
        switch self {
        case .block:
            return "Shield the apps and websites you pick while everything else stays open."
        case .allow:
            return "Keep only essential apps available and shield everything else."
        }
    }
}

public struct SelectionSummary: Codable, Equatable, Sendable {
    public var applicationCount: Int
    public var categoryCount: Int
    public var webDomainCount: Int
    public var sampleApps: [String]

    public init(
        applicationCount: Int = 0,
        categoryCount: Int = 0,
        webDomainCount: Int = 0,
        sampleApps: [String] = []
    ) {
        self.applicationCount = max(0, applicationCount)
        self.categoryCount = max(0, categoryCount)
        self.webDomainCount = max(0, webDomainCount)
        self.sampleApps = sampleApps
    }

    public var totalCount: Int {
        applicationCount + categoryCount + webDomainCount
    }

    public var displayCount: Int {
        totalCount > 0 ? totalCount : sampleApps.count
    }

    public var summaryLabel: String {
        let count = displayCount
        if count == 0 {
            return "No apps selected"
        }
        if totalCount == 0 {
            return "\(count) \(count == 1 ? "app" : "apps")"
        }
        var parts: [String] = []
        if applicationCount > 0 {
            parts.append("\(applicationCount) \(applicationCount == 1 ? "app" : "apps")")
        }
        if categoryCount > 0 {
            parts.append("\(categoryCount) \(categoryCount == 1 ? "category" : "categories")")
        }
        if webDomainCount > 0 {
            parts.append("\(webDomainCount) \(webDomainCount == 1 ? "site" : "sites")")
        }
        return parts.joined(separator: " · ")
    }
}

public struct FocusMode: Identifiable, Codable, Equatable, Sendable {
    public static let maxModes = 10
    public static let maxTokensPerMode = 50

    public var id: UUID
    public var name: String
    public var icon: String
    public var kind: ModeKind
    public var selectionSummary: SelectionSummary
    public var isDefault: Bool
    public var createdAt: Date

    public init(
        id: UUID = UUID(),
        name: String,
        icon: String = "bolt.shield",
        kind: ModeKind = .block,
        selectionSummary: SelectionSummary = SelectionSummary(),
        isDefault: Bool = false,
        createdAt: Date = Date()
    ) {
        self.id = id
        self.name = name
        self.icon = icon
        self.kind = kind
        self.selectionSummary = selectionSummary
        self.isDefault = isDefault
        self.createdAt = createdAt
    }

    public static let deepWorkID = UUID(uuidString: "11111111-1111-1111-1111-111111111101")!
    public static let creativeTimeID = UUID(uuidString: "11111111-1111-1111-1111-111111111102")!
    public static let studyModeID = UUID(uuidString: "11111111-1111-1111-1111-111111111103")!
    public static let familyTimeID = UUID(uuidString: "11111111-1111-1111-1111-111111111104")!
    public static let sleepID = UUID(uuidString: "11111111-1111-1111-1111-111111111105")!

    public static var defaultPresets: [FocusMode] {
        [
            FocusMode(
                id: deepWorkID,
                name: "Deep Work",
                icon: "laptopcomputer",
                kind: .block,
                selectionSummary: SelectionSummary(
                    sampleApps: ["X", "Instagram", "TikTok", "YouTube", "Reddit", "LinkedIn", "Facebook"]
                ),
                isDefault: true
            ),
            FocusMode(
                id: creativeTimeID,
                name: "Creative Time",
                icon: "paintbrush.pointed",
                kind: .block,
                selectionSummary: SelectionSummary(
                    sampleApps: ["X", "Instagram", "TikTok", "YouTube", "Reddit", "News"]
                )
            ),
            FocusMode(
                id: studyModeID,
                name: "Study Mode",
                icon: "book.closed",
                kind: .block,
                selectionSummary: SelectionSummary(
                    sampleApps: ["X", "Instagram", "TikTok", "YouTube", "Reddit", "Discord", "Twitch", "Games"]
                )
            ),
            FocusMode(
                id: familyTimeID,
                name: "Family Time",
                icon: "figure.2.and.child.holdinghands",
                kind: .block,
                selectionSummary: SelectionSummary(
                    sampleApps: ["X", "Instagram", "Slack"]
                )
            ),
            FocusMode(
                id: sleepID,
                name: "Sleep",
                icon: "moon.stars",
                kind: .allow,
                selectionSummary: SelectionSummary(
                    sampleApps: ["Phone", "Clock", "Messages"]
                )
            )
        ]
    }
}

public enum SessionOrigin: Codable, Equatable, Sendable {
    case holdToFocus
    case nfcTap
    case schedule(UUID)
}

public enum SessionEndReason: String, Codable, Equatable, Sendable {
    case nfcTap
    case intentionUnlock
    case emergencyUnlock
    case scheduleEnded
    case manualUnlock

    public var label: String {
        switch self {
        case .nfcTap:
            return "NFC tap"
        case .intentionUnlock:
            return "Intention unlock"
        case .emergencyUnlock:
            return "Emergency unlock"
        case .scheduleEnded:
            return "Schedule ended"
        case .manualUnlock:
            return "Manual unlock"
        }
    }
}

public struct IntentionUnlockRequest: Codable, Equatable, Sendable {
    public static let minimumLength = 20
    public static let maximumLength = 280

    public var intention: String
    public var requestedAt: Date
    public var waitSeconds: Int

    public init(intention: String, requestedAt: Date, waitSeconds: Int) {
        self.intention = intention
        self.requestedAt = requestedAt
        self.waitSeconds = max(0, waitSeconds)
    }

    public var unlocksAt: Date {
        requestedAt.addingTimeInterval(TimeInterval(waitSeconds))
    }

    public func remainingSeconds(at now: Date) -> Int {
        max(0, Int(ceil(unlocksAt.timeIntervalSince(now))))
    }

    public func isReady(at now: Date) -> Bool {
        now >= unlocksAt
    }
}

public struct ActiveSession: Identifiable, Codable, Equatable, Sendable {
    public var id: UUID
    public var modeID: UUID
    public var modeName: String
    public var modeKind: ModeKind
    public var startedAt: Date
    public var origin: SessionOrigin
    public var strictModeActive: Bool
    public var scheduledEndAt: Date?
    public var nfcRequiredToUnlock: Bool
    public var pendingIntention: IntentionUnlockRequest?

    public init(
        id: UUID = UUID(),
        modeID: UUID,
        modeName: String,
        modeKind: ModeKind,
        startedAt: Date,
        origin: SessionOrigin,
        strictModeActive: Bool,
        scheduledEndAt: Date? = nil,
        nfcRequiredToUnlock: Bool = false,
        pendingIntention: IntentionUnlockRequest? = nil
    ) {
        self.id = id
        self.modeID = modeID
        self.modeName = modeName
        self.modeKind = modeKind
        self.startedAt = startedAt
        self.origin = origin
        self.strictModeActive = strictModeActive
        self.scheduledEndAt = scheduledEndAt
        self.nfcRequiredToUnlock = nfcRequiredToUnlock
        self.pendingIntention = pendingIntention
    }

    public func elapsedSeconds(at now: Date) -> TimeInterval {
        max(0, now.timeIntervalSince(startedAt))
    }
}

public struct CompletedSession: Identifiable, Codable, Equatable, Sendable {
    public var id: UUID
    public var modeID: UUID
    public var modeName: String
    public var startedAt: Date
    public var endedAt: Date
    public var origin: SessionOrigin
    public var endReason: SessionEndReason
    public var intentionNote: String?

    public init(
        id: UUID = UUID(),
        modeID: UUID,
        modeName: String,
        startedAt: Date,
        endedAt: Date,
        origin: SessionOrigin,
        endReason: SessionEndReason,
        intentionNote: String? = nil
    ) {
        self.id = id
        self.modeID = modeID
        self.modeName = modeName
        self.startedAt = startedAt
        self.endedAt = endedAt
        self.origin = origin
        self.endReason = endReason
        self.intentionNote = intentionNote
    }

    public var durationSeconds: TimeInterval {
        max(0, endedAt.timeIntervalSince(startedAt))
    }
}

public enum Weekday: Int, Codable, CaseIterable, Hashable, Comparable, Sendable {
    case sunday = 1
    case monday = 2
    case tuesday = 3
    case wednesday = 4
    case thursday = 5
    case friday = 6
    case saturday = 7

    public static func < (lhs: Weekday, rhs: Weekday) -> Bool {
        lhs.rawValue < rhs.rawValue
    }

    public var shortLabel: String {
        switch self {
        case .sunday: return "Sun"
        case .monday: return "Mon"
        case .tuesday: return "Tue"
        case .wednesday: return "Wed"
        case .thursday: return "Thu"
        case .friday: return "Fri"
        case .saturday: return "Sat"
        }
    }

    public var initial: String {
        switch self {
        case .sunday: return "S"
        case .monday: return "M"
        case .tuesday: return "T"
        case .wednesday: return "W"
        case .thursday: return "T"
        case .friday: return "F"
        case .saturday: return "S"
        }
    }

    public static var weekdays: Set<Weekday> {
        [.monday, .tuesday, .wednesday, .thursday, .friday]
    }

    public static var everyDay: Set<Weekday> {
        Set(allCases)
    }
}

public struct FocusSchedule: Identifiable, Codable, Equatable, Sendable {
    public static let minDurationMinutes = 15
    public static let maxMonitoredActivities = 20

    public var id: UUID
    public var name: String
    public var modeID: UUID
    public var startHour: Int
    public var startMinute: Int
    public var endHour: Int?
    public var endMinute: Int?
    public var weekdays: Set<Weekday>
    public var isEnabled: Bool

    public init(
        id: UUID = UUID(),
        name: String,
        modeID: UUID,
        startHour: Int,
        startMinute: Int,
        endHour: Int? = nil,
        endMinute: Int? = nil,
        weekdays: Set<Weekday> = Weekday.weekdays,
        isEnabled: Bool = true
    ) {
        self.id = id
        self.name = name
        self.modeID = modeID
        self.startHour = min(max(0, startHour), 23)
        self.startMinute = min(max(0, startMinute), 59)
        self.endHour = endHour.map { min(max(0, $0), 23) }
        self.endMinute = endMinute.map { min(max(0, $0), 59) }
        self.weekdays = weekdays
        self.isEnabled = isEnabled
    }

    public var hasEndTime: Bool {
        endHour != nil && endMinute != nil
    }

    public var durationMinutes: Int? {
        guard let endHour, let endMinute else { return nil }
        let startTotal = startHour * 60 + startMinute
        let endTotal = endHour * 60 + endMinute
        if endTotal >= startTotal {
            return endTotal - startTotal
        }
        return (24 * 60 - startTotal) + endTotal
    }

    public var formattedTimeRange: String {
        let start = Self.formatTime(hour: startHour, minute: startMinute)
        if let endHour, let endMinute {
            return "\(start) – \(Self.formatTime(hour: endHour, minute: endMinute))"
        }
        return "Starts \(start)"
    }

    public var formattedDays: String {
        if weekdays == Weekday.everyDay {
            return "Every day"
        }
        if weekdays == Weekday.weekdays {
            return "Weekdays"
        }
        if weekdays == [.saturday, .sunday] {
            return "Weekends"
        }
        return weekdays.sorted().map(\.shortLabel).joined(separator: ", ")
    }

    public static func formatTime(hour: Int, minute: Int) -> String {
        let period = hour >= 12 ? "PM" : "AM"
        let displayHour = hour % 12 == 0 ? 12 : hour % 12
        return String(format: "%d:%02d %@", displayHour, minute, period)
    }
}

public struct PairedNFCTag: Codable, Equatable, Sendable {
    public var id: String
    public var label: String
    public var pairedAt: Date

    public init(id: String, label: String, pairedAt: Date = Date()) {
        self.id = id
        self.label = label
        self.pairedAt = pairedAt
    }
}

public struct AppSettings: Codable, Equatable, Sendable {
    public static let maxEmergencyUnlocks = 5
    public static let minIntentionWaitMinutes = 1
    public static let maxIntentionWaitMinutes = 30
    public static let defaultIntentionWaitMinutes = 5

    public var strictModeEnabled: Bool
    public var intentionWaitMinutes: Int
    public var saveIntentions: Bool
    public var dailyScoreTarget: Double
    public var emergencyUnlocksRemaining: Int

    public init(
        strictModeEnabled: Bool = false,
        intentionWaitMinutes: Int = defaultIntentionWaitMinutes,
        saveIntentions: Bool = false,
        dailyScoreTarget: Double = 1.0,
        emergencyUnlocksRemaining: Int = maxEmergencyUnlocks
    ) {
        self.strictModeEnabled = strictModeEnabled
        self.intentionWaitMinutes = min(max(Self.minIntentionWaitMinutes, intentionWaitMinutes), Self.maxIntentionWaitMinutes)
        self.saveIntentions = saveIntentions
        self.dailyScoreTarget = max(0.1, dailyScoreTarget)
        self.emergencyUnlocksRemaining = min(max(0, emergencyUnlocksRemaining), Self.maxEmergencyUnlocks)
    }
}
