import Foundation

public struct DailyCreationStats: Codable, Equatable, Sendable {
    public var dateKey: String
    public var createSeconds: Double
    public var consumeSeconds: Double
    public var posts: Int
    public var replies: Int
    public var comments: Int
    public var focusSeconds: Double

    public init(
        dateKey: String,
        createSeconds: Double = 0,
        consumeSeconds: Double = 0,
        posts: Int = 0,
        replies: Int = 0,
        comments: Int = 0,
        focusSeconds: Double = 0
    ) {
        self.dateKey = dateKey
        self.createSeconds = max(0, createSeconds)
        self.consumeSeconds = max(0, consumeSeconds)
        self.posts = max(0, posts)
        self.replies = max(0, replies)
        self.comments = max(0, comments)
        self.focusSeconds = max(0, focusSeconds)
    }

    public var totalActions: Int {
        posts + replies + comments
    }
}

public enum CreationScoreEngine {
    public static let actionBonusSeconds: Double = 120
    public static let retainedDays = 30

    public static func score(for stats: DailyCreationStats) -> Double {
        let numerator = stats.createSeconds + actionBonusSeconds * Double(stats.totalActions)
        let denominator = max(stats.consumeSeconds, 1.0)
        return numerator / denominator
    }

    public static func aboveDailyTarget(score: Double, target: Double) -> Bool {
        score > target
    }

    public static func formattedScore(_ value: Double) -> String {
        if value >= 10 {
            return String(format: "%.0fx", value)
        }
        return String(format: "%.2fx", value)
    }

    public static func validateIntention(_ raw: String) -> String? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count >= IntentionUnlockRequest.minimumLength,
              trimmed.count <= IntentionUnlockRequest.maximumLength else {
            return nil
        }
        return trimmed
    }

    public static func localDateKey(for date: Date, calendar: Calendar = .current) -> String {
        var gregorian = Calendar(identifier: .gregorian)
        gregorian.timeZone = calendar.timeZone
        let components = gregorian.dateComponents([.year, .month, .day], from: date)
        let year = components.year ?? 1970
        let month = components.month ?? 1
        let day = components.day ?? 1
        return String(format: "%04d-%02d-%02d", year, month, day)
    }

    public static func pruneHistory(
        _ history: [String: DailyCreationStats],
        keepingDays: Int = retainedDays,
        relativeTo now: Date = Date(),
        calendar: Calendar = .current
    ) -> [String: DailyCreationStats] {
        guard keepingDays > 0 else { return [:] }
        var gregorian = Calendar(identifier: .gregorian)
        gregorian.timeZone = calendar.timeZone
        guard let cutoffDate = gregorian.date(byAdding: .day, value: -(keepingDays - 1), to: now) else {
            return history
        }
        let cutoffKey = localDateKey(for: cutoffDate, calendar: gregorian)
        return history.filter { $0.key >= cutoffKey }
    }

    public static func pruneCompletedSessions(
        _ sessions: [CompletedSession],
        keepingDays: Int = retainedDays,
        relativeTo now: Date = Date(),
        calendar: Calendar = .current
    ) -> [CompletedSession] {
        guard keepingDays > 0 else { return [] }
        let startOfToday = calendar.startOfDay(for: now)
        guard let cutoff = calendar.date(byAdding: .day, value: -(keepingDays - 1), to: startOfToday) else {
            return sessions
        }
        return sessions.filter { $0.endedAt >= cutoff }
    }
}
