import CreateRatioCore
import FamilyControls
import SwiftUI

struct ModesSheet: View {
    @Bindable var viewModel: AppViewModel
    @Environment(\.dismiss) private var dismiss
    @State private var editingMode: FocusMode?
    @State private var creatingNewMode = false

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ForEach(viewModel.state.modes) { mode in
                        HStack(spacing: 12) {
                            Button {
                                viewModel.selectMode(mode.id)
                                dismiss()
                            } label: {
                                HStack(spacing: 12) {
                                    Image(systemName: mode.icon)
                                        .font(.title3)
                                        .foregroundStyle(CreateRatioTheme.violet)
                                        .frame(width: 36, height: 36)
                                        .background(CreateRatioTheme.lavender)
                                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))

                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(mode.name)
                                            .font(.headline)
                                            .foregroundStyle(CreateRatioTheme.ink)
                                        Text("\(mode.kind.title) · \(mode.selectionSummary.summaryLabel)")
                                            .font(.caption)
                                            .foregroundStyle(CreateRatioTheme.muted)
                                    }
                                    Spacer()
                                    if mode.id == viewModel.state.selectedModeID {
                                        Image(systemName: "checkmark.circle.fill")
                                            .foregroundStyle(CreateRatioTheme.violet)
                                    }
                                }
                            }
                            .buttonStyle(.plain)

                            Button("Edit") {
                                editingMode = mode
                            }
                            .font(.subheadline.weight(.semibold))
                            .buttonStyle(.bordered)
                        }
                    }
                    .onDelete { offsets in
                        for index in offsets {
                            let mode = viewModel.state.modes[index]
                            viewModel.deleteMode(mode.id)
                        }
                    }
                } footer: {
                    Text("Create up to \(FocusMode.maxModes) custom modes. Apple Screen Time supports up to \(FocusMode.maxTokensPerMode) individually selected apps/sites per mode — use Allow mode if you want to block almost everything.")
                }
            }
            .navigationTitle("Focus Modes")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") { dismiss() }
                }
                ToolbarItem(placement: .primaryAction) {
                    Button {
                        creatingNewMode = true
                    } label: {
                        Image(systemName: "plus")
                    }
                    .disabled(viewModel.state.modes.count >= FocusMode.maxModes)
                }
            }
            .sheet(item: $editingMode) { mode in
                ModeEditorView(viewModel: viewModel, existingMode: mode)
            }
            .sheet(isPresented: $creatingNewMode) {
                ModeEditorView(viewModel: viewModel, existingMode: nil)
            }
        }
    }
}

struct ModeEditorView: View {
    @Bindable var viewModel: AppViewModel
    let existingMode: FocusMode?

    @Environment(\.dismiss) private var dismiss
    @State private var name: String
    @State private var icon: String
    @State private var kind: ModeKind
    @State private var selection: FamilyActivitySelection
    @State private var sampleApps: [String]
    @State private var showingActivityPicker = false
    @State private var validationError: String?

    private let iconChoices = [
        "laptopcomputer", "paintbrush.pointed", "book.closed",
        "figure.2.and.child.holdinghands", "moon.stars", "dumbbell",
        "sparkles", "bolt.shield", "brain.head.profile", "leaf"
    ]

    private let simulatorAppCatalog = [
        "X", "Instagram", "TikTok", "YouTube", "Reddit",
        "LinkedIn", "Facebook", "Slack", "Discord", "News",
        "Safari", "Messages", "Notes", "Calendar"
    ]

    init(viewModel: AppViewModel, existingMode: FocusMode?) {
        self.viewModel = viewModel
        self.existingMode = existingMode
        let mode = existingMode ?? FocusMode(name: "", icon: "bolt.shield", kind: .block)
        _name = State(initialValue: mode.name)
        _icon = State(initialValue: mode.icon)
        _kind = State(initialValue: mode.kind)
        _selection = State(initialValue: existingMode.map { viewModel.loadSelection(for: $0.id) } ?? FamilyActivitySelection())
        _sampleApps = State(initialValue: mode.selectionSummary.sampleApps)
    }

    var body: some View {
        NavigationStack {
            Form {
                if let validationError {
                    Section {
                        Text(validationError)
                            .font(.caption)
                            .foregroundStyle(CreateRatioTheme.crimson)
                    }
                }

                Section("Mode Details") {
                    TextField("Mode name (e.g. Deep Work)", text: $name)

                    Picker("Rule Type", selection: $kind) {
                        ForEach(ModeKind.allCases, id: \.self) { option in
                            Text(option.title).tag(option)
                        }
                    }
                    .pickerStyle(.segmented)

                    Text(kind.subtitle)
                        .font(.caption)
                        .foregroundStyle(CreateRatioTheme.muted)
                }

                Section("Icon") {
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 5), spacing: 12) {
                        ForEach(iconChoices, id: \.self) { symbol in
                            Button {
                                icon = symbol
                            } label: {
                                Image(systemName: symbol)
                                    .font(.title3)
                                    .foregroundStyle(icon == symbol ? .white : CreateRatioTheme.violet)
                                    .frame(width: 44, height: 44)
                                    .background(icon == symbol ? CreateRatioTheme.violet : CreateRatioTheme.lavender)
                                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(.vertical, 4)
                }

                Section("Apps & Websites") {
                    if viewModel.isSimulatorMode {
                        Text("Simulator preview: pick sample apps below. On a physical iPhone with Screen Time enabled, Apple's FamilyActivityPicker opens here.")
                            .font(.caption)
                            .foregroundStyle(CreateRatioTheme.muted)

                        ForEach(simulatorAppCatalog, id: \.self) { appName in
                            Button {
                                toggleSampleApp(appName)
                            } label: {
                                HStack {
                                    Text(appName)
                                        .foregroundStyle(CreateRatioTheme.ink)
                                    Spacer()
                                    if sampleApps.contains(appName) {
                                        Image(systemName: "checkmark")
                                            .foregroundStyle(CreateRatioTheme.violet)
                                    }
                                }
                            }
                        }
                    } else {
                        Button {
                            showingActivityPicker = true
                        } label: {
                            HStack {
                                Label("Choose Apps & Websites", systemImage: "apps.iphone")
                                Spacer()
                                Text("\(selection.applicationTokens.count + selection.categoryTokens.count + selection.webDomainTokens.count) selected")
                                    .foregroundStyle(CreateRatioTheme.muted)
                            }
                        }
                        .familyActivityPicker(isPresented: $showingActivityPicker, selection: $selection)

                        if kind == .allow {
                            Text("In Allow mode, select individual apps and websites rather than categories — Apple Screen Time does not exempt whole categories from Allow-only shielding.")
                                .font(.caption)
                                .foregroundStyle(CreateRatioTheme.muted)
                        }
                    }
                }
            }
            .navigationTitle(existingMode == nil ? "New Mode" : "Edit Mode")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        let summary = SelectionSummary(
                            applicationCount: selection.applicationTokens.count,
                            categoryCount: selection.categoryTokens.count,
                            webDomainCount: selection.webDomainTokens.count,
                            sampleApps: sampleApps
                        )
                        let mode = FocusMode(
                            id: existingMode?.id ?? UUID(),
                            name: name,
                            icon: icon,
                            kind: kind,
                            selectionSummary: summary,
                            isDefault: existingMode?.isDefault ?? false,
                            createdAt: existingMode?.createdAt ?? Date()
                        )
                        if viewModel.saveMode(mode, selection: viewModel.isSimulatorMode ? nil : selection) {
                            dismiss()
                        } else {
                            validationError = viewModel.errorMessage
                        }
                    }
                    .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
    }

    private func toggleSampleApp(_ appName: String) {
        if let index = sampleApps.firstIndex(of: appName) {
            sampleApps.remove(at: index)
        } else {
            sampleApps.append(appName)
        }
    }
}
