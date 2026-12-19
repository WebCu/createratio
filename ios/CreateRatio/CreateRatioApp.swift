import Combine
import SwiftUI

@main
struct CreateRatioApp: App {
    @State private var viewModel = AppViewModel()

    var body: some Scene {
        WindowGroup {
            RootTabView(viewModel: viewModel)
                .tint(CreateRatioTheme.violet)
        }
    }
}

struct RootTabView: View {
    @Bindable var viewModel: AppViewModel
    @Environment(\.scenePhase) private var scenePhase
    private let stateSyncTimer = Timer.publish(every: 5, on: .main, in: .common).autoconnect()

    var body: some View {
        TabView {
            FocusView(viewModel: viewModel)
                .tabItem {
                    Label("Focus", systemImage: "bolt.shield.fill")
                }

            SchedulesView(viewModel: viewModel)
                .tabItem {
                    Label("Schedules", systemImage: "calendar.badge.clock")
                }

            ScoreHistoryView(viewModel: viewModel)
                .tabItem {
                    Label("Score", systemImage: "chart.bar.fill")
                }

            SettingsView(viewModel: viewModel)
                .tabItem {
                    Label("Settings", systemImage: "slider.horizontal.3")
                }
        }
        .alert("CreateRatio", isPresented: Binding(
            get: { viewModel.errorMessage != nil },
            set: { if !$0 { viewModel.errorMessage = nil } }
        )) {
            Button("OK", role: .cancel) {
                viewModel.errorMessage = nil
            }
        } message: {
            Text(viewModel.errorMessage ?? "")
        }
        .onChange(of: scenePhase) { _, newPhase in
            if newPhase == .active {
                viewModel.refreshFromStore()
            }
        }
        .onReceive(stateSyncTimer) { _ in
            if scenePhase == .active {
                viewModel.refreshFromStore()
            }
        }
    }
}
