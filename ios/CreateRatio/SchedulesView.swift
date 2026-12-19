import CreateRatioCore
import SwiftUI

struct SchedulesView: View {
    @Bindable var viewModel: AppViewModel
    @State private var editingSchedule: FocusSchedule?
    @State private var creatingSchedule = false

    var body: some View {
        NavigationStack {
            Group {
                if viewModel.state.schedules.isEmpty {
                    ContentUnavailableView {
                        Label("No Schedules Yet", systemImage: "calendar.badge.clock")
                    } description: {
                        Text("Automatically shield distracting apps for morning deep work, evenings, or sleep.")
                    } actions: {
                        Button("Create Schedule") {
                            creatingSchedule = true
                        }
                        .buttonStyle(.borderedProminent)
                        .disabled(viewModel.isLocked)
                    }
                } else {
                    List {
                        if viewModel.isLocked {
                            Section {
                                Label("Unlock your active focus session before editing schedules.", systemImage: "lock.fill")
                                    .font(.footnote)
                                    .foregroundStyle(CreateRatioTheme.muted)
                            }
                        }

                        Section {
                            ForEach(viewModel.state.schedules) { schedule in
                                HStack(spacing: 12) {
                                    VStack(alignment: .leading, spacing: 4) {
                                        Text(schedule.name)
                                            .font(.headline)
                                            .foregroundStyle(CreateRatioTheme.ink)
                                        Text(schedule.formattedTimeRange)
                                            .font(.subheadline.weight(.medium))
                                            .foregroundStyle(CreateRatioTheme.violet)
                                        Text("\(modeName(for: schedule.modeID)) · \(schedule.formattedDays)")
                                            .font(.caption)
                                            .foregroundStyle(CreateRatioTheme.muted)
                                    }
                                    Spacer()
                                    Toggle("", isOn: Binding(
                                        get: { schedule.isEnabled },
                                        set: { _ in viewModel.toggleSchedule(schedule.id) }
                                    ))
                                    .labelsHidden()
                                    .disabled(viewModel.isLocked)
                                }
                                .contentShape(Rectangle())
                                .onTapGesture {
                                    if !viewModel.isLocked {
                                        editingSchedule = schedule
                                    }
                                }
                            }
                            .onDelete { offsets in
                                guard !viewModel.isLocked else { return }
                                for index in offsets {
                                    viewModel.deleteSchedule(viewModel.state.schedules[index].id)
                                }
                            }
                        } footer: {
                            Text("Unlocking manually during an active schedule ends that scheduled session.")
                        }
                    }
                }
            }
            .navigationTitle("Schedules")
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button {
                        creatingSchedule = true
                    } label: {
                        Image(systemName: "plus")
                    }
                    .disabled(viewModel.isLocked)
                }
            }
            .sheet(item: $editingSchedule) { schedule in
                ScheduleEditorSheet(viewModel: viewModel, existingSchedule: schedule)
            }
            .sheet(isPresented: $creatingSchedule) {
                ScheduleEditorSheet(viewModel: viewModel, existingSchedule: nil)
            }
        }
    }

    private func modeName(for modeID: UUID) -> String {
        viewModel.state.modes.first(where: { $0.id == modeID })?.name ?? "Focus Mode"
    }
}

struct ScheduleEditorSheet: View {
    @Bindable var viewModel: AppViewModel
    let existingSchedule: FocusSchedule?

    @Environment(\.dismiss) private var dismiss
    @State private var name: String
    @State private var modeID: UUID
    @State private var startTime: Date
    @State private var hasEndTime: Bool
    @State private var endTime: Date
    @State private var weekdays: Set<Weekday>
    @State private var validationError: String?

    init(viewModel: AppViewModel, existingSchedule: FocusSchedule?) {
        self.viewModel = viewModel
        self.existingSchedule = existingSchedule

        let calendar = Calendar.current
        let defaultStart = calendar.date(from: DateComponents(hour: 9, minute: 0)) ?? Date()
        let defaultEnd = calendar.date(from: DateComponents(hour: 12, minute: 0)) ?? Date()

        if let schedule = existingSchedule {
            _name = State(initialValue: schedule.name)
            _modeID = State(initialValue: schedule.modeID)
            _startTime = State(initialValue: calendar.date(from: DateComponents(hour: schedule.startHour, minute: schedule.startMinute)) ?? defaultStart)
            _hasEndTime = State(initialValue: schedule.hasEndTime)
            _endTime = State(initialValue: calendar.date(from: DateComponents(hour: schedule.endHour ?? 12, minute: schedule.endMinute ?? 0)) ?? defaultEnd)
            _weekdays = State(initialValue: schedule.weekdays)
        } else {
            _name = State(initialValue: "")
            _modeID = State(initialValue: viewModel.state.selectedModeID)
            _startTime = State(initialValue: defaultStart)
            _hasEndTime = State(initialValue: true)
            _endTime = State(initialValue: defaultEnd)
            _weekdays = State(initialValue: Weekday.weekdays)
        }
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

                Section("Schedule") {
                    TextField("Name (e.g. Morning Deep Work)", text: $name)

                    Picker("Mode", selection: $modeID) {
                        ForEach(viewModel.state.modes) { mode in
                            Text(mode.name).tag(mode.id)
                        }
                    }

                    if !viewModel.isSimulatorMode,
                       let pickedMode = viewModel.state.modes.first(where: { $0.id == modeID }),
                       pickedMode.selectionSummary.totalCount == 0 {
                        Text("\(pickedMode.name) has no apps or websites selected yet. Edit this mode to choose Screen Time apps before enabling a schedule.")
                            .font(.caption)
                            .foregroundStyle(CreateRatioTheme.crimson)
                    }
                }

                Section("Time") {
                    DatePicker("Start", selection: $startTime, displayedComponents: .hourAndMinute)
                    Toggle("Auto-unlock at end time", isOn: $hasEndTime)
                    if hasEndTime {
                        DatePicker("End", selection: $endTime, displayedComponents: .hourAndMinute)
                    }
                }

                Section("Days") {
                    HStack(spacing: 8) {
                        ForEach(Weekday.allCases, id: \.self) { day in
                            let selected = weekdays.contains(day)
                            Button {
                                if selected {
                                    weekdays.remove(day)
                                } else {
                                    weekdays.insert(day)
                                }
                            } label: {
                                Text(day.initial)
                                    .font(.subheadline.weight(.bold))
                                    .frame(maxWidth: .infinity, minHeight: 38)
                                    .background(selected ? CreateRatioTheme.violet : CreateRatioTheme.lavender)
                                    .foregroundStyle(selected ? .white : CreateRatioTheme.ink)
                                    .clipShape(Circle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(day.shortLabel)
                        }
                    }
                    .padding(.vertical, 4)
                }
            }
            .navigationTitle(existingSchedule == nil ? "New Schedule" : "Edit Schedule")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        let calendar = Calendar.current
                        let start = calendar.dateComponents([.hour, .minute], from: startTime)
                        let end = hasEndTime ? calendar.dateComponents([.hour, .minute], from: endTime) : nil
                        let schedule = FocusSchedule(
                            id: existingSchedule?.id ?? UUID(),
                            name: name,
                            modeID: modeID,
                            startHour: start.hour ?? 9,
                            startMinute: start.minute ?? 0,
                            endHour: end?.hour,
                            endMinute: end?.minute,
                            weekdays: weekdays,
                            isEnabled: existingSchedule?.isEnabled ?? true
                        )
                        if viewModel.saveSchedule(schedule) {
                            dismiss()
                        } else {
                            validationError = viewModel.errorMessage
                        }
                    }
                    .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || weekdays.isEmpty)
                }
            }
        }
    }
}
