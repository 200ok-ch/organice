import SwiftUI
import Capacitor

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        OrganiceBridgeViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}

// With `ios.contentInset: "always"` the web view keeps its content out of the status bar
// and home indicator areas. Those areas show the scroll view's background, so paint them in
// the page's own background colour (which follows organice's theme) and pick a status bar
// text colour that stays readable on it. Native-only: the web build is not affected.
class OrganiceBridgeViewController: CAPBridgeViewController {
    private var pageBackgroundObservation: NSKeyValueObservation?

    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        pageBackgroundObservation = webView?.observe(\.underPageBackgroundColor, options: [.initial, .new]) { [weak self] webView, _ in
            DispatchQueue.main.async { self?.applyPageBackground(webView.underPageBackgroundColor) }
        }
    }

    private func applyPageBackground(_ color: UIColor) {
        webView?.backgroundColor = color
        webView?.scrollView.backgroundColor = color

        var white: CGFloat = 1
        color.resolvedColor(with: traitCollection).getWhite(&white, alpha: nil)
        setStatusBarStyle(white < 0.5 ? .lightContent : .darkContent)
    }
}
