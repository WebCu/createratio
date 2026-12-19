# CreateRatio for iOS

Native SwiftUI iOS app (iOS 18+) inspired by [Brick](https://getbrick.com/) and built around CreateRatio's **Create > Consume.** philosophy. Zero third-party dependencies, 100% local on-device storage, no accounts or telemetry.

## What it brings from Brick + CreateRatio

- **Custom Focus Modes (up to 10):** Preloaded with *Deep Work*, *Creative Time*, *Study Mode*, *Family Time*, and *Sleep*. Supports both **Block selected** and **Allow only selected** modes (useful with Apple's 50-token Screen Time limit). Modes and schedules lock while a session is active.
- **Hold-to-Focus & Any Standard NFC Tag:** Hold the main ring for 3 seconds to lock from anywhere, or pair any standard NDEF NFC sticker/tag to require physical separation before unlocking.
- **CreateRatio Intentional Friction (no hardware required):** When no NFC tag is paired, unlocking requires a 20–280 character intention plus a configurable waiting period (5 minutes by default, matching the browser extension) and explicit confirmation.
- **Automatic Schedules:** Schedule recurring focus windows by mode, start time, optional end time, and days of the week via `DeviceActivityCenter` and the `CreateRatioMonitor` extension.
- **Strict Mode & Hardening:** Blocks deleting CreateRatio during active sessions via `ManagedSettingsStore.application.denyAppRemoval = true`, paired with Screen Time passcode and Shortcuts hardening guidance.
- **5 Emergency Unlocks:** Safety valve if you lose your NFC tag or are away from home, with replenishment gated until all 5 are used and unlocked.
- **Create > Consume Score & 30-Day History:** Tracks focus sessions and daily creation score using the same `(createSec + 120 * (posts + replies + comments)) / max(consumeSec, 1)` formula as `extension/core/core.js`.

## Open and try in Xcode

1. Open `ios/CreateRatio.xcodeproj` in **Xcode 16+** (requires macOS with iOS 18 SDK).
2. **Try immediately on iOS Simulator:** Select the `CreateRatio` scheme and any iPhone Simulator, then press `Cmd+R`. Simulator mode lets you test modes, hold-to-focus, simulated NFC pairing/taps, intention-gated unlocks, schedules, emergency unlocks, and score logging without provisioning entitlements.
3. **Run on a physical iPhone with real Screen Time shielding & NFC:**
   - Select your Apple Developer Team under **Signing & Capabilities** for all three targets (`CreateRatio`, `CreateRatioMonitor`, `CreateRatioShield`).
   - Update the bundle identifier prefix and App Group (`group.com.createratio.ios`) if needed for your team.
   - Ensure the **Family Controls**, **App Groups**, and **Near Field Communication Tag Reading** capabilities are enabled.

## Structure

- `ios/CreateRatioCore/` — Pure Swift package with models, `FocusEngine` state machine, `CreationScoreEngine`, `SharedFocusStore`, and unit tests (`swift test` from `ios/CreateRatioCore`).
- `ios/CreateRatio/` — SwiftUI app, `ScreenTimeController` (`FamilyControls`, `ManagedSettings`, `DeviceActivity`), and `NFCTagService` (`CoreNFC`).
- `ios/CreateRatioMonitor/` — `DeviceActivityMonitor` extension for background schedule enforcement.
- `ios/CreateRatioShield/` — `ShieldConfigurationDataSource` extension for the CreateRatio-branded shield screen.
- `ios/project.yml` — XcodeGen spec matching `CreateRatio.xcodeproj`.
