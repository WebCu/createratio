import CreateRatioCore
import ManagedSettings
import ManagedSettingsUI
import UIKit

final class ShieldConfigurationExtension: ShieldConfigurationDataSource {
    private let storage = SharedFocusStore()

    override func configuration(shielding application: Application) -> ShieldConfiguration {
        makeConfiguration(targetName: application.localizedDisplayName ?? "This app")
    }

    override func configuration(shielding application: Application, in category: ActivityCategory) -> ShieldConfiguration {
        makeConfiguration(targetName: application.localizedDisplayName ?? "This app")
    }

    override func configuration(shielding webDomain: WebDomain) -> ShieldConfiguration {
        makeConfiguration(targetName: webDomain.domain ?? "This site")
    }

    override func configuration(shielding webDomain: WebDomain, in category: ActivityCategory) -> ShieldConfiguration {
        makeConfiguration(targetName: webDomain.domain ?? "This site")
    }

    private func makeConfiguration(targetName: String) -> ShieldConfiguration {
        let state = storage.load()
        let modeName = state.activeSession?.modeName ?? "Focus Mode"
        let paper = UIColor(red: 0xF9 / 255, green: 0xF9 / 255, blue: 0xFC / 255, alpha: 1)
        let ink = UIColor(red: 0x30 / 255, green: 0x26 / 255, blue: 0x3F / 255, alpha: 1)
        let muted = UIColor(red: 0x62 / 255, green: 0x59 / 255, blue: 0x6F / 255, alpha: 1)
        let violet = UIColor(red: 0x60 / 255, green: 0x43 / 255, blue: 0xB5 / 255, alpha: 1)

        let subtitleText: String
        if state.activeSession?.nfcRequiredToUnlock == true {
            subtitleText = "\(targetName) is paused during \(modeName). Tap your paired NFC tag in CreateRatio when you are ready."
        } else {
            subtitleText = "\(targetName) is paused during \(modeName). Open CreateRatio to unlock with an intention."
        }

        return ShieldConfiguration(
            backgroundBlurStyle: .systemUltraThinMaterialLight,
            backgroundColor: paper,
            icon: UIImage(systemName: "bolt.shield.fill"),
            title: ShieldConfiguration.Label(text: "Create > Consume", color: ink),
            subtitle: ShieldConfiguration.Label(text: subtitleText, color: muted),
            primaryButtonLabel: ShieldConfiguration.Label(text: "Back to Creating", color: .white),
            primaryButtonBackgroundColor: violet
        )
    }
}
