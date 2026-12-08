import SwiftUI
import Capacitor

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> SafeAreaBridgeContainer {
        SafeAreaBridgeContainer()
    }

    public func updateUIViewController(_ vc: SafeAreaBridgeContainer, context: Context) {}
}

// Hosts Capacitor's bridge view controller with its web view laid out inside the safe area,
// so nothing the page draws can end up under the status bar, Dynamic Island or home
// indicator, however the page scrolls. The strips outside the safe area show this view's
// background, which follows the page's background colour (and with it organice's theme);
// the status bar text switches between light and dark to stay readable on it.
// Native only: the web build is not affected.
public class SafeAreaBridgeContainer: UIViewController {
    private let bridgeViewController = OrganiceBridgeViewController()
    private var pageBackgroundObservation: NSKeyValueObservation?

    override public func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground

        addChild(bridgeViewController)
        let webContainer = bridgeViewController.view!
        webContainer.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(webContainer)
        NSLayoutConstraint.activate([
            webContainer.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            webContainer.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
            webContainer.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            webContainer.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
        ])
        bridgeViewController.didMove(toParent: self)

        pageBackgroundObservation = bridgeViewController.webView?.observe(\.underPageBackgroundColor, options: [.initial, .new]) { [weak self] webView, _ in
            DispatchQueue.main.async { self?.applyPageBackground(webView.underPageBackgroundColor) }
        }
    }

    private func applyPageBackground(_ color: UIColor) {
        view.backgroundColor = color
        bridgeViewController.webView?.backgroundColor = color
        bridgeViewController.webView?.scrollView.backgroundColor = color

        var white: CGFloat = 1
        color.resolvedColor(with: traitCollection).getWhite(&white, alpha: nil)
        bridgeViewController.setStatusBarStyle(white < 0.5 ? .lightContent : .darkContent)
    }

    override public var childForStatusBarStyle: UIViewController? { bridgeViewController }
    override public var childForStatusBarHidden: UIViewController? { bridgeViewController }
}

// Registers the plugins that live in this app target rather than in an npm package.
class OrganiceBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(PendingCapturePlugin())
    }
}
