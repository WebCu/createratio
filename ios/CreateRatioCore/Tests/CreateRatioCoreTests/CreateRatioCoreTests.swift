import Foundation
import XCTest
@testable import CreateRatioCore

final class CreateRatioCoreTests: XCTestCase {
    func testModeLimitAndActiveSessionEditLock() throws {
        var state = FocusState()
        while state.modes.count < FocusMode.maxModes {
            try FocusEngine.saveMode(FocusMode(name: "Custom \(state.modes.count + 1)"), in: &state)
        }
        XCTAssertThrowsError(try FocusEngine.saveMode(FocusMode(name: "Overflow"), in: &state)) { error in
            XCTAssertEqual(error as? FocusEngineError, .modeLimitReached)
        }

        let start = Date(timeIntervalSince1970: 1_700_000_000)
        try FocusEngine.startSession(origin: .holdToFocus, at: start, in: &state)

        XCTAssertThrowsError(try FocusEngine.saveMode(FocusMode(name: "Blocked Edit"), in: &state)) { error in
            XCTAssertEqual(error as? FocusEngineError, .lockedWhileSessionActive)
        }
        XCTAssertThrowsError(try FocusEngine.setStrictMode(true, in: &state)) { error in
            XCTAssertEqual(error as? FocusEngineError, .lockedWhileSessionActive)
        }
    }

    func testIntentionValidationAndWaitGate() throws {
        var state = FocusState()
        let start = Date(timeIntervalSince1970: 1_700_000_000)
        try FocusEngine.startSession(origin: .holdToFocus, at: start, in: &state)

        XCTAssertThrowsError(
            try FocusEngine.requestIntentionUnlock(intention: "too short", at: start, in: &state)
        ) { error in
            XCTAssertEqual(error as? FocusEngineError, .invalidIntention)
        }

        let validIntention = "Publishing my weekly essay draft and replying to two comments."
        let request = try FocusEngine.requestIntentionUnlock(intention: validIntention, at: start, in: &state)
        XCTAssertEqual(request.waitSeconds, 300)

        let tooEarly = start.addingTimeInterval(120)
        XCTAssertThrowsError(try FocusEngine.confirmIntentionUnlock(at: tooEarly, in: &state)) { error in
            XCTAssertEqual(error as? FocusEngineError, .intentionWaitNotElapsed(remainingSeconds: 180))
        }

        let ready = start.addingTimeInterval(300)
        let completed = try FocusEngine.confirmIntentionUnlock(at: ready, in: &state)
        XCTAssertEqual(completed.endReason, .intentionUnlock)
        XCTAssertNil(completed.intentionNote)
        XCTAssertFalse(state.isLocked)
    }

    func testNFCPairingAndTapLifecycle() throws {
        var state = FocusState()
        let t0 = Date(timeIntervalSince1970: 1_700_000_000)
        try FocusEngine.pairNFCTag(id: "tag-desk-1", label: "Desk Brick", at: t0, in: &state)

        let started = try FocusEngine.handleNFCTap(tagID: "tag-desk-1", at: t0, in: &state)
        XCTAssertNil(started)
        XCTAssertTrue(state.isLocked)
        XCTAssertEqual(state.activeSession?.nfcRequiredToUnlock, true)

        XCTAssertThrowsError(
            try FocusEngine.requestIntentionUnlock(
                intention: "Trying to bypass the paired physical NFC tag right now.",
                at: t0.addingTimeInterval(10),
                in: &state
            )
        ) { error in
            XCTAssertEqual(error as? FocusEngineError, .nfcTagRequired)
        }

        XCTAssertThrowsError(try FocusEngine.handleNFCTap(tagID: "wrong-tag", at: t0.addingTimeInterval(60), in: &state)) { error in
            XCTAssertEqual(error as? FocusEngineError, .nfcTagMismatch)
        }

        let completed = try FocusEngine.handleNFCTap(tagID: "tag-desk-1", at: t0.addingTimeInterval(1800), in: &state)
        XCTAssertEqual(completed?.endReason, .nfcTap)
        XCTAssertEqual(completed?.durationSeconds, 1800)
        XCTAssertFalse(state.isLocked)
    }

    func testEmergencyUnlocksAndReplenishmentRule() throws {
        var state = FocusState()
        var now = Date(timeIntervalSince1970: 1_700_000_000)

        for remaining in stride(from: 4, through: 0, by: -1) {
            try FocusEngine.startSession(origin: .holdToFocus, at: now, in: &state)
            let completed = try FocusEngine.useEmergencyUnlock(at: now.addingTimeInterval(60), in: &state)
            XCTAssertEqual(completed.endReason, .emergencyUnlock)
            XCTAssertEqual(state.settings.emergencyUnlocksRemaining, remaining)
            now = now.addingTimeInterval(120)
        }

        try FocusEngine.startSession(origin: .holdToFocus, at: now, in: &state)
        XCTAssertThrowsError(try FocusEngine.useEmergencyUnlock(at: now.addingTimeInterval(30), in: &state)) { error in
            XCTAssertEqual(error as? FocusEngineError, .noEmergencyUnlocksRemaining)
        }

        try FocusEngine.endScheduledSession(at: now.addingTimeInterval(60), in: &state)
        try FocusEngine.replenishEmergencyUnlocks(in: &state)
        XCTAssertEqual(state.settings.emergencyUnlocksRemaining, AppSettings.maxEmergencyUnlocks)
    }

    func testScheduleDurationAndActivityLimits() throws {
        var state = FocusState()
        let tooShort = FocusSchedule(
            name: "Ten Min",
            modeID: FocusMode.deepWorkID,
            startHour: 9,
            startMinute: 0,
            endHour: 9,
            endMinute: 10,
            weekdays: [.monday]
        )
        XCTAssertThrowsError(try FocusEngine.saveSchedule(tooShort, in: &state)) { error in
            XCTAssertEqual(error as? FocusEngineError, .scheduleTooShort)
        }

        for index in 0..<2 {
            let valid = FocusSchedule(
                name: "Block \(index)",
                modeID: FocusMode.deepWorkID,
                startHour: 9 + index,
                startMinute: 0,
                endHour: 10 + index,
                endMinute: 0,
                weekdays: Weekday.everyDay
            )
            try FocusEngine.saveSchedule(valid, in: &state)
        }

        let overflow = FocusSchedule(
            name: "Overflow",
            modeID: FocusMode.deepWorkID,
            startHour: 14,
            startMinute: 0,
            endHour: 15,
            endMinute: 0,
            weekdays: Weekday.everyDay
        )
        XCTAssertThrowsError(try FocusEngine.saveSchedule(overflow, in: &state)) { error in
            XCTAssertEqual(error as? FocusEngineError, .scheduleActivityLimitReached)
        }
    }

    func testCreationScoreFormulaMatchesExtensionCore() {
        let stats = DailyCreationStats(
            dateKey: "2026-12-18",
            createSeconds: 600,
            consumeSeconds: 300,
            posts: 1,
            replies: 1,
            comments: 0
        )
        let score = CreationScoreEngine.score(for: stats)
        XCTAssertEqual(score, (600 + 240) / 300, accuracy: 0.0001)
    }

    func testOvernightSessionSplitsFocusSecondsAcrossDaysAndPrunesExpiredSessions() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        var state = FocusState()

        let oldDate = calendar.date(from: DateComponents(year: 2026, month: 10, day: 1, hour: 10, minute: 0))!
        state.completedSessions.append(
            CompletedSession(
                modeID: FocusMode.deepWorkID,
                modeName: "Deep Work",
                startedAt: oldDate,
                endedAt: oldDate.addingTimeInterval(1800),
                origin: .holdToFocus,
                endReason: .intentionUnlock,
                intentionNote: "Expired note"
            )
        )

        let start = calendar.date(from: DateComponents(year: 2026, month: 12, day: 18, hour: 23, minute: 0))!
        let end = calendar.date(from: DateComponents(year: 2026, month: 12, day: 19, hour: 1, minute: 0))!
        try FocusEngine.startSession(origin: .holdToFocus, at: start, in: &state)
        _ = try FocusEngine.useEmergencyUnlock(at: end, calendar: calendar, in: &state)

        XCTAssertEqual(state.dailyStats["2026-12-18"]?.focusSeconds ?? 0, 3600, accuracy: 0.01)
        XCTAssertEqual(state.dailyStats["2026-12-19"]?.focusSeconds ?? 0, 3600, accuracy: 0.01)
        XCTAssertEqual(state.completedSessions.count, 1)
    }
}
