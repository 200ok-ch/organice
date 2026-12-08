import AppIntents
import Capacitor
import Foundation

// Captures from Siri and the Shortcuts app wait here until the web view drains them.
// The intent may run before the web view has loaded (cold start), so it cannot hand
// the capture to JavaScript directly.
enum PendingCaptureStore {
    static let didAppend = Notification.Name("PendingCaptureStoreDidAppend")
    private static let key = "pendingSiriCaptures"

    static func append(content: String, template: String) {
        let defaults = UserDefaults.standard
        var captures = defaults.array(forKey: key) as? [[String: String]] ?? []
        captures.append(["content": content, "template": template])
        defaults.set(captures, forKey: key)
        NotificationCenter.default.post(name: didAppend, object: nil)
    }

    static func drain() -> [[String: String]] {
        let defaults = UserDefaults.standard
        let captures = defaults.array(forKey: key) as? [[String: String]] ?? []
        defaults.removeObject(forKey: key)
        return captures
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
    static var title: LocalizedStringResource = "Add Todo"
    static var description = IntentDescription("Captures a todo in organice with one of your capture templates.")

    // The web view does the capture and the sync, so the app has to be in the foreground.
    // `supportedModes` replaces `openAppWhenRun` from iOS 26 on.
    static var openAppWhenRun: Bool = true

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
                "Add a todo in \(.applicationName)",
                "Add a todo to \(.applicationName)",
                "New todo in \(.applicationName)",
                "Capture in \(.applicationName)",
            ],
            shortTitle: "Add Todo",
            systemImageName: "checklist"
        )
    }
}

// Local plugin, registered in `OrganiceBridgeViewController`. JavaScript drains the store
// on startup, on resume and when this plugin reports a new capture while the app is open.
@objc(PendingCapturePlugin)
public class PendingCapturePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "PendingCapturePlugin"
    public let jsName = "PendingCapture"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "drain", returnType: CAPPluginReturnPromise),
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

    @objc func drain(_ call: CAPPluginCall) {
        call.resolve(["captures": PendingCaptureStore.drain()])
    }
}
