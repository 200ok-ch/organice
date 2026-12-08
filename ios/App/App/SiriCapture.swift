import AppIntents
import Capacitor
import Foundation

// Captures from Siri and the Shortcuts app wait here until the web view has inserted them.
// The intent may run before the web view has loaded (cold start), and the web view may
// fail to insert (signed out, template missing) or be reloaded, so a capture is only removed
// once JavaScript acknowledges it by its id. The intent and the plugin call in from
// different threads, hence the lock around each read-modify-write.
enum PendingCaptureStore {
    static let didAppend = Notification.Name("PendingCaptureStoreDidAppend")
    private static let key = "pendingSiriCaptures"
    private static let lock = NSLock()

    static func append(content: String, template: String) {
        lock.lock()
        var captures = stored()
        captures.append(["id": UUID().uuidString, "content": content, "template": template])
        UserDefaults.standard.set(captures, forKey: key)
        lock.unlock()
        NotificationCenter.default.post(name: didAppend, object: nil)
    }

    static func all() -> [[String: String]] {
        lock.lock()
        defer { lock.unlock() }
        return stored()
    }

    static func remove(id: String) {
        lock.lock()
        defer { lock.unlock() }
        UserDefaults.standard.set(stored().filter { $0["id"] != id }, forKey: key)
    }

    private static func stored() -> [[String: String]] {
        UserDefaults.standard.array(forKey: key) as? [[String: String]] ?? []
    }
}

enum AddTodoError: Error, CustomLocalizedStringResourceConvertible {
    case emptyTodo

    var localizedStringResource: LocalizedStringResource {
        switch self {
        case .emptyTodo: return "The todo is empty, nothing was captured."
        }
    }
}

struct AddTodoIntent: AppIntent {
    static let title: LocalizedStringResource = "Add Todo"
    static let description: IntentDescription? = IntentDescription("Captures a todo in organice with one of your capture templates.")

    // The web view does the capture and the sync, so the app has to be in the foreground.
    // `supportedModes` replaces `openAppWhenRun` from iOS 26 on.
    static let openAppWhenRun = true

    @available(iOS 26.0, *)
    static var supportedModes: IntentModes { .foreground }

    @Parameter(title: "Todo", requestValueDialog: "What's the todo?")
    var todo: String

    @Parameter(title: "Template", default: "Inbox")
    var template: String

    func perform() async throws -> some IntentResult {
        let content = todo.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !content.isEmpty else { throw AddTodoError.emptyTodo }
        PendingCaptureStore.append(content: content, template: template)
        return .result()
    }
}

struct OrganiceShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: AddTodoIntent(),
            phrases: [
                // No "todo", "task" or "remind": Siri routes those to Reminders
                // instead of matching the phrase.
                "Capture in \(.applicationName)",
                "Capture to \(.applicationName)",
                "\(.applicationName) capture",
                "\(.applicationName) inbox",
            ],
            shortTitle: "Add Todo",
            systemImageName: "checklist"
        )
    }
}

// Local plugin, registered in `OrganiceBridgeViewController`. JavaScript reads the store on
// startup, on resume and when this plugin reports a new capture while the app is open, and
// removes each capture once it has been inserted.
@objc(PendingCapturePlugin)
public class PendingCapturePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "PendingCapturePlugin"
    public let jsName = "PendingCapture"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "list", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
    ]

    private var appendObserver: NSObjectProtocol?

    override public func load() {
        appendObserver = NotificationCenter.default.addObserver(
            forName: PendingCaptureStore.didAppend, object: nil, queue: .main
        ) { [weak self] _ in
            self?.notifyListeners("pendingCapture", data: [:])
        }
    }

    deinit {
        if let appendObserver { NotificationCenter.default.removeObserver(appendObserver) }
    }

    @objc func list(_ call: CAPPluginCall) {
        call.resolve(["captures": PendingCaptureStore.all()])
    }

    @objc func remove(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else { return call.reject("Must provide id") }
        PendingCaptureStore.remove(id: id)
        call.resolve()
    }
}
