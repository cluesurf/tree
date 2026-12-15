// The toolkit view host on Apple (native-dom-0005): the dom's node contract over REAL platform views, so a Term program renders
// with no WebView and no JavaScript engine. The render runtime (site/code/view/render.tree) is Solid-style: it creates
// a node, sets a property, appends, removes, and never re-describes the screen. AppKit and UIKit are retained trees of
// exactly that shape, so each call maps to one platform call (native DOM contract).
//
// Reached only through ../dom.tree, whose tasks map to `nativeView.*`. Its Android twin is native-view.kt beside it. ONE FILE, TWO TOOLKITS, the way the cask runtime
// is written: AppKit under `#if canImport(AppKit)`, UIKit under `#if canImport(UIKit)`, and everything between the
// Term program and the toolkit shared.
//
// What a tag becomes:
//
//   a text node            a wrapping label (NSTextField wrapping label, UILabel with numberOfLines = 0)
//   button                 a native button. Text-only buttons set its native title; rich child views render inside a clickable stack
//   input, textarea        a native text field, its value two-way
//   switch                 the platform's switch (NSSwitch, UISwitch). `aria-checked` is its state, its change is `click`
//   img                    NSImageView, UIImageView. `src` is a `data:` URI, a path or a URL, `alt` its accessibility label
//   hr                     a hairline: NSBox's separator, a 1 point UIView. Vertical in a row
//   scroll                 NSScrollView, UIScrollView, around a vertical stack the children go into
//   span a b i em strong   a wrapping attributed label for text/inline runs (promoting to a horizontal stack for non-inline views)
//   swiftui                a SwiftUI view in a slot of the tree: its `name` picks a registered view, hosted in an
//                          NSHostingView or a UIHostingController; its other attributes reach the view through an
//                          observable `TermSlot`, and the view's events come back as the node's events
//                          (render seam contract)
//   anything else          a vertical stack: the container every layout starts from
//
// The window's root (a vertical stack) is pinned to all four edges of the window's safe area (UIKit: the root controller's
// `safeAreaLayoutGuide`, AppKit: the content view) with no inset of the host's own, so its size is the window's, never its
// content's (D021). A view with no intrinsic size holds its content's size at 250 until it grows, a growing child takes the
// free room (growing siblings in ratio at 251), and else each stack's own trailing rest spacer does (249, 249.5 while a
// child grows), as D028 and T019 say. A dialog's sheet content is as wide as its sheet. `safe-area` reads the frame.
//
// Every call happens on the main thread, the only one a toolkit may be touched from. An event handler fires there and
// the effects it triggers run inside it, but a page's async `boot` resumes after an await wherever Swift chose, so every
// `nativeView` entry point hops to the main thread first (`onMain`) when it is called from another (native-dom-0014).
import Foundation
import CoreText
// every SwiftUI name below is written `SwiftUI.<name>`: the program this runtime is prepended to declares types of its
// own (its `View` among them), and a module's own declarations shadow the ones it imports
import SwiftUI

#if canImport(AppKit)
import AppKit
typealias TermPlatformView = NSView
typealias TermStack = NSStackView
#endif
#if canImport(UIKit)
import UIKit
typealias TermPlatformView = UIView
typealias TermStack = UIStackView
#endif

// the events a field reports from its own edits: listening for any of them watches the field (native-text-0003)
private let FIELD_EVENTS: Set<String> = ["input", "compositionstart", "compositionupdate", "compositionend"]

// the tags that lay their children out in a row, as inline elements do in a browser
private let INLINE_TAGS: Set<String> = ["span", "a", "b", "i", "em", "strong", "small", "code", "label", "abbr", "kbd"]

// receives a platform event and runs the Term handler. Held by the node, since the toolkit holds its target weakly
final class TermAction: NSObject {
    let run: () -> Void

    init(_ run: @escaping () -> Void) {
        self.run = run
    }

    @objc func fire() {
        run()
    }
}

#if canImport(UIKit)
// a page sheet the person swiped away: reported to the dialog's node as `close`
final class TermSheetWatcher: NSObject, UIAdaptivePresentationControllerDelegate {
    weak var node: TermNode?

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        node?.fire("close")
    }
}
#endif

#if canImport(AppKit)
// THE FIELD EDITOR EVERY HOST WINDOW GIVES ITS FIELDS (native-text-0003): AppKit's own text view, plus a report of each
// input method step. An input method writes marked text with `setMarkedText`, and AppKit tells the field's delegate
// nothing about it: `controlTextDidChange` comes only at the commit. So a Korean syllable or a Japanese reading being
// composed was invisible to the program until it was final. This reports every marked edit the way an edit is
// reported, and the commit still arrives as `controlTextDidChange`, which ends the composition
final class TermFieldEditor: NSTextView {
    private func report() {
        guard let field = delegate as? NSTextField, let node = (field.delegate as? TermFieldDelegate)?.node else { return }
        node.value = string
        nativeView.noteComposition(node, marked: hasMarkedText())
        node.fire("input")
    }

    override func setMarkedText(_ string: Any, selectedRange: NSRange, replacementRange: NSRange) {
        super.setMarkedText(string, selectedRange: selectedRange, replacementRange: replacementRange)
        report()
    }

    // the input method gave up its marked text as it stands: committed, so the composition ends
    override func unmarkText() {
        let was = hasMarkedText()
        super.unmarkText()
        if was {
            report()
        }
    }
}

// hands each text field of a window the host's field editor
final class TermWindowDelegate: NSObject, NSWindowDelegate {
    private lazy var editor: TermFieldEditor = {
        let made = TermFieldEditor()
        made.isFieldEditor = true
        return made
    }()

    func windowWillReturnFieldEditor(_ sender: NSWindow, to client: Any?) -> Any? {
        client is NSTextField ? editor : nil
    }
}

// AppKit reports a field's edits through its delegate
final class TermFieldDelegate: NSObject, NSTextFieldDelegate {
    weak var node: TermNode?

    func controlTextDidChange(_ note: Notification) {
        guard let node = node, let field = note.object as? NSTextField else { return }
        node.value = field.stringValue
        nativeView.noteComposition(node, marked: (field.currentEditor() as? NSTextView)?.hasMarkedText() ?? false)
        node.fire("input")
    }
}
#endif

// one node of the tree: the platform view, plus what the dom contract can ask of it that a view does not hold itself
final class TermNode {
    enum Kind {
        case text
        case inline
        case container
        case button
        case field
        case toggle
        // NSSlider, UISlider: face's slider on these platforms (native-dom-0026)
        case range
        // NSPopUpButton, a UIButton showing a selection menu: face's select on these platforms (native-dom-0026)
        case choice
        // face's dialog: a stack of content the platform presents itself, an NSPanel sheet on macOS and a presented
        // view controller on iOS, never placed in the page it is appended to (native-dom-0026)
        case sheet
        // the view vocabulary's image, divider and scroll
        case image
        case divider
        case scroll
        // a SwiftUI view in a slot (swiftui-target-0001): a stack holding the hosting view once `name` is set
        case hosted
    }

    let key: Int
    let tag: String
    let kind: Kind
    var view: TermPlatformView
    var text: String
    var value = ""
    // whether the field holds text an input method has not committed yet (native-text-0003)
    var composing = false
    var attributes: [(name: String, value: String)] = []
    var styles: [String: String] = [:]
    // the properties set by `set-style` or a `style` attribute, which win over any class's row, as inline CSS does
    var inline = Set<String>()
    // the properties the style table set from this node's classes, so a class removed takes its rows with it
    var fromClass = Set<String>()
    // whether a color or font was ever drawn on this node's text, so one taken away can be drawn back as the default
    var textStyled = false
    var classes: [String] = []
    var children: [TermNode] = []
    weak var parent: TermNode?
    var listeners: [(event: String, run: () -> Void)] = []
    // the action targets and delegates the toolkit holds weakly, kept alive by the node
    var keep: [AnyObject] = []
    var tapInstalled = false
    // a scroll's content: the stack its children go into, inside the scroll view, which is what the parent holds
    let inner: TermStack?
    // a rich button's internal child stack (created lazily when non-text children are appended to a button)
    var buttonContent: TermStack?
    // true once an inline tag has been promoted from a wrapping attributed label to a horizontal stack container
    var inlinePromoted = false
    // a divider's thickness, kept so a divider in a row can turn it into a width (a vertical line)
    var line: NSLayoutConstraint?
    // an image's loaded picture (NSImage, UIImage), kept so a change of fit can draw it again
    var picture: AnyObject?
    // a hosted SwiftUI view's slot, and the registered name installed in it ("" until one is)
    var slot: TermSlot?
    var hostedName = ""
    // the flexible views `justify-content` center or end puts in the stack: a leading one for both, a trailing one
    // for center. Not children, so every index a child is installed at skips the leading one (`leading`)
    var spacers: [TermPlatformView] = []
    // a container stack's trailing flexible view: the free room after the last child, as on the web. Never in `spacers`
    // (whose first entry counts as a leading one) and never a child, so it stays last in the stack (D021, D028)
    var rest: TermPlatformView?
    // the content hold of a view with no intrinsic size: width and height held to zero at 250 until it grows (D028)
    var holds: [NSLayoutConstraint] = []
    // the rest spacer's own hold, at 249 while no child grows and 249.5 while one does (D028)
    var restHold: NSLayoutConstraint?
    // the axis `restHold` was made for, so a turn of the stack makes a new one on the other anchor
    var restVertical = true
    // the ratio constraints of this stack's growing children, each against the first, at 251 (D028)
    var shares: [NSLayoutConstraint] = []

    var isRichButton: Bool {
        kind == .button && buttonContent != nil
    }

    var isInlineText: Bool {
        kind == .inline && !inlinePromoted
    }

    // how many arranged views stand before the first child: the leading spacer, when there is one
    var leading: Int {
        spacers.isEmpty ? 0 : 1
    }

    // the stack this node's children are installed in: a scroll's content, a rich button's content, or its own stack view
    var box: TermStack? {
        inner ?? buttonContent ?? (view as? TermStack)
    }

    // how many nodes exist right now: counted here and in `deinit`, so a test can see a disposed branch's views freed
    // (reactive-bridge-0005). A node lives while anything holds it: its parent, a handler, an effect
    static var live = 0

    deinit {
        TermNode.live -= 1
    }

    init(key: Int, tag: String, text: String) {
        TermNode.live += 1
        self.key = key
        self.tag = tag
        self.text = text
        var content: TermStack?

        if tag.isEmpty {
            kind = .text
            #if canImport(AppKit)
            let label = NSTextField(wrappingLabelWithString: text)
            label.maximumNumberOfLines = 0
            label.lineBreakMode = .byWordWrapping
            view = label
            #endif
            #if canImport(UIKit)
            let label = UILabel()
            label.text = text
            label.numberOfLines = 0
            label.lineBreakMode = .byWordWrapping
            view = label
            #endif
        } else if INLINE_TAGS.contains(tag) {
            kind = .inline
            #if canImport(AppKit)
            let label = NSTextField(wrappingLabelWithString: "")
            label.maximumNumberOfLines = 0
            label.lineBreakMode = .byWordWrapping
            view = label
            #endif
            #if canImport(UIKit)
            let label = UILabel()
            label.text = ""
            label.numberOfLines = 0
            label.lineBreakMode = .byWordWrapping
            view = label
            #endif
        } else if tag == "button" {
            kind = .button
            #if canImport(AppKit)
            let button = NSButton(title: "", target: nil, action: nil)
            button.bezelStyle = .rounded
            view = button
            #endif
            #if canImport(UIKit)
            let button = UIButton(type: .system)
            view = button
            #endif
        } else if tag == "switch" {
            kind = .toggle
            #if canImport(AppKit)
            view = NSSwitch()
            #endif
            #if canImport(UIKit)
            view = UISwitch()
            #endif
        } else if tag == "slider" {
            kind = .range
            #if canImport(AppKit)
            let slider = NSSlider(value: 0, minValue: 0, maxValue: 100, target: nil, action: nil)
            slider.isContinuous = true
            view = slider
            #endif
            #if canImport(UIKit)
            let slider = UISlider()
            slider.minimumValue = 0
            slider.maximumValue = 100
            view = slider
            #endif
        } else if tag == "sheet" {
            kind = .sheet
            let stack = TermStack()
            #if canImport(AppKit)
            stack.orientation = .vertical
            stack.alignment = .leading
            #endif
            #if canImport(UIKit)
            stack.axis = .vertical
            stack.alignment = .leading
            #endif
            stack.spacing = 0
            view = stack
        } else if tag == "choice" {
            kind = .choice
            #if canImport(AppKit)
            view = NSPopUpButton(frame: .zero, pullsDown: false)
            #endif
            #if canImport(UIKit)
            // the menu IS the picker: a tap shows the choices, and the button's title becomes the one chosen
            let button = UIButton(type: .system)
            button.showsMenuAsPrimaryAction = true
            button.changesSelectionAsPrimaryAction = true
            view = button
            #endif
        } else if tag == "input" || tag == "textarea" {
            kind = .field
            #if canImport(AppKit)
            view = NSTextField(string: "")
            #endif
            #if canImport(UIKit)
            let field = UITextField()
            field.borderStyle = .roundedRect
            // an empty UITextField is as wide as its text, which is nothing. A browser draws an empty input about 20
            // characters wide and AppKit 186 points, so this is the floor, below a style's `width`, which still wins
            // (native-dom-0014: the blog's two fields were bare squares)
            let floor = field.widthAnchor.constraint(greaterThanOrEqualToConstant: 186)
            floor.priority = .defaultHigh
            floor.isActive = true
            view = field
            #endif
        } else if tag == "img" {
            // its picture arrives with `src`, and its words with `alt` (native-dom-0049)
            kind = .image
            #if canImport(AppKit)
            let picture = NSImageView()
            picture.imageScaling = .scaleProportionallyUpOrDown
            view = picture
            #endif
            #if canImport(UIKit)
            let picture = UIImageView()
            picture.contentMode = .scaleAspectFit
            picture.clipsToBounds = true
            view = picture
            #endif
        } else if tag == "hr" {
            // a hairline across its stack. One in a row turns into a vertical line when it is appended
            kind = .divider
            #if canImport(AppKit)
            // not NSBox's separator: that is a 5 point frame with a line drawn inside it, so its frame read 5 tall
            let rule = TermLine()
            #endif
            #if canImport(UIKit)
            let rule = UIView()
            rule.backgroundColor = .separator
            #endif
            // a line is a picture of separation, not content: out of the accessibility tree, as the contract has it
            // for the toolkits (view vocabulary, Accessibility)
            #if canImport(AppKit)
            rule.setAccessibilityElement(false)
            rule.setAccessibilityHidden(true)
            #endif
            #if canImport(UIKit)
            rule.isAccessibilityElement = false
            rule.accessibilityElementsHidden = true
            #endif
            rule.translatesAutoresizingMaskIntoConstraints = false
            let thickness = rule.heightAnchor.constraint(equalToConstant: 1)
            thickness.isActive = true
            line = thickness
            view = rule
        } else if tag == "swiftui" {
            // the slot's stack, empty until `name` says which SwiftUI view goes in it
            kind = .hosted
            let stack = TermStack()
            #if canImport(AppKit)
            stack.orientation = .vertical
            stack.alignment = .leading
            #endif
            #if canImport(UIKit)
            stack.axis = .vertical
            stack.alignment = .leading
            #endif
            stack.spacing = 0
            view = stack
        } else if tag == "scroll" {
            // a frame whose content may be taller than it: the platform's scroll view around a vertical stack the
            // children go into, as wide as the frame, so only the height scrolls (native-dom-0049)
            kind = .scroll
            let stack = TermStack()
            stack.spacing = 0
            stack.translatesAutoresizingMaskIntoConstraints = false
            #if canImport(AppKit)
            stack.orientation = .vertical
            stack.alignment = .leading
            let scroll = NSScrollView()
            scroll.hasVerticalScroller = true
            scroll.drawsBackground = false
            // a flipped clip, so the content starts at the top as it does everywhere else
            scroll.contentView = TermTopClip()
            scroll.documentView = stack
            NSLayoutConstraint.activate([
                stack.topAnchor.constraint(equalTo: scroll.contentView.topAnchor),
                stack.leadingAnchor.constraint(equalTo: scroll.contentView.leadingAnchor),
                stack.widthAnchor.constraint(equalTo: scroll.contentView.widthAnchor),
            ])
            #endif
            #if canImport(UIKit)
            stack.axis = .vertical
            stack.alignment = .leading
            let scroll = UIScrollView()
            scroll.addSubview(stack)
            NSLayoutConstraint.activate([
                stack.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor),
                stack.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor),
                stack.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor),
                stack.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
                stack.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor),
            ])
            #endif
            content = stack
            view = scroll
        } else {
            kind = .container
            let stack = TermStack()
            #if canImport(AppKit)
            stack.orientation = INLINE_TAGS.contains(tag) ? .horizontal : .vertical
            stack.alignment = INLINE_TAGS.contains(tag) ? .firstBaseline : .leading
            #endif
            #if canImport(UIKit)
            stack.axis = INLINE_TAGS.contains(tag) ? .horizontal : .vertical
            stack.alignment = INLINE_TAGS.contains(tag) ? .firstBaseline : .leading
            #endif
            // CSS's gap is 0 until a `gap` says otherwise; NSStackView's default of 8 made every native row wider than
            // the same row on the web (native-dom-0027)
            stack.spacing = 0
            view = stack
        }

        inner = content
        #if canImport(UIKit)
        // THE CONTRACT'S TRAITS, set by the host (native-accessibility-0007). UIKit gives a standard control its traits
        // from accessibility bundles it loads only while VoiceOver or another assistive technology runs, so in any other
        // process a UIButton reports none. Set here, a reader gets the same answer either way
        switch kind {
        case .text: view.accessibilityTraits = .staticText
        case .inline: view.accessibilityTraits = tag == "a" ? [.staticText, .link] : .staticText
        case .button, .toggle, .choice: view.accessibilityTraits = .button
        case .range: view.accessibilityTraits = .adjustable
        case .image: view.accessibilityTraits = .image
        default: break
        }
        #endif
    }

    // a text or inline node takes its parent's meaning as traits: under `h1` to `h6` it is a header, under `a` a link,
    // which is where UIKit puts both (native-accessibility-0007). AppKit and Android read the parent's role from the tree
    func adoptTraits() {
        #if canImport(UIKit)
        guard kind == .text || isInlineText else { return }
        var traits: UIAccessibilityTraits = .staticText
        if tag == "a" {
            traits.insert(.link)
        }
        if let parent {
            if parent.tag.count == 2, parent.tag.hasPrefix("h"), let level = Int(parent.tag.dropFirst()), (1...6).contains(level) {
                traits.insert(.header)
            }
            if parent.tag == "a" {
                traits.insert(.link)
            }
        }
        view.accessibilityTraits = traits
        #endif
    }

    // the text under this node, in order: what a button shows as its title
    var textContent: String {
        kind == .text ? text : children.map { $0.textContent }.joined()
    }

    // the nearest node, this one or above, that is a plain text-only button drawing its children as its title
    var drawingAncestor: TermNode? {
        var at: TermNode? = self
        while let node = at {
            if node.kind == .button {
                return node.isRichButton ? nil : node
            }
            at = node.parent
        }
        return nil
    }

    // the outermost inline-text ancestor (including self) that renders this subtree as one wrapping attributed label
    var inlineTextOwner: TermNode? {
        var owner: TermNode? = isInlineText ? self : nil
        var at = parent
        while let node = at {
            if node.isInlineText {
                owner = node
                at = node.parent
            } else {
                break
            }
        }
        return owner
    }

    func fire(_ event: String) {
        for listener in listeners where listener.event == event {
            listener.run()
        }
    }

    // a simple text-only button draws its children's text as its title; a rich button renders its child view stack
    func refreshTitle() {
        guard kind == .button else { return }
        let title = isRichButton ? "" : textContent
        #if canImport(AppKit)
        (view as? NSButton)?.title = title
        if isRichButton && !attributes.contains(where: { $0.name == "aria-label" }) {
            let spoken = textContent
            view.setAccessibilityLabel(spoken)
            (view as? NSControl)?.cell?.setAccessibilityLabel(spoken)
        }
        #endif
        #if canImport(UIKit)
        // a system button animates a title change, so the drawn label kept the old count while `title(for:)` already
        // read the new one: the screenshot of 2026-10-02 showed `0` beside `high`. Set it unanimated and lay it out now
        if let button = view as? UIButton {
            UIView.performWithoutAnimation {
                button.setTitle(title, for: .normal)
                button.layoutIfNeeded()
            }
            if isRichButton && !attributes.contains(where: { $0.name == "aria-label" }) {
                button.accessibilityLabel = textContent
            }
        }
        #endif
    }
}

// ---- a SwiftUI view in a slot of the retained tree (swiftui-target-0001) ----
//
// The retained tree stays the platform's view tree (reactive-bridge-0002), and a SwiftUI control goes in one node of
// it: the node's attributes are the view's input, published so SwiftUI redraws when the program sets one, and the view
// answers with an event on the node, which the program's handler hears like any click. A view is registered by name,
// `registerSwiftUI`, two of them built in: `progress` and `stepper`.

final class TermSlot: ObservableObject {
    // the node's attributes, `name` aside: what the view draws from
    @Published var attributes: [String: String] = [:]
    weak var node: TermNode?
    // what the view can be made to do from outside it, by name: a test's press of its control (`performHosted`)
    var actions: [String: () -> Void] = [:]

    // an attribute as a number, or `fall` when it is absent or not one
    func number(_ name: String, _ fall: Double) -> Double {
        attributes[name].flatMap(Double.init) ?? fall
    }

    // the view reports a change: it becomes the node's value and the node fires `event`
    func send(_ event: String, value: String) {
        guard let node else { return }
        node.value = value
        node.fire(event)
    }
}

// a number as an attribute writes it: whole numbers without a fraction
private func termNumberText(_ value: Double) -> String {
    value.truncatingRemainder(dividingBy: 1) == 0 && abs(value) < 1e15 ? String(Int(value)) : String(value)
}

// `progress`: SwiftUI's ProgressView, `value` of `max` (1 when absent), titled by `label`
struct TermProgressView: SwiftUI.View {
    @ObservedObject var slot: TermSlot

    var body: some SwiftUI.View {
        let total = max(slot.number("max", 1), 0.000_001)
        SwiftUI.ProgressView(slot.attributes["label"] ?? "", value: min(max(slot.number("value", 0), 0), total), total: total)
    }
}

// `stepper`: SwiftUI's Stepper over `value` by `step` (1 when absent), its label then its value. A press fires `change`
// with the next value; the program decides whether to take it, by writing `value` back
struct TermStepperView: SwiftUI.View {
    @ObservedObject var slot: TermSlot

    var body: some SwiftUI.View {
        SwiftUI.Stepper(
            onIncrement: { slot.actions["increment"]?() },
            onDecrement: { slot.actions["decrement"]?() }
        ) {
            SwiftUI.Text("\(slot.attributes["label"] ?? "") \(slot.attributes["value"] ?? "0")")
        }
    }
}

#if canImport(AppKit)
// a rich button's internal layout stack: clicks pass through to the enclosing NSButton
final class TermClickThroughStack: NSStackView {
    override func hitTest(_ point: NSPoint) -> NSView? {
        nil
    }
}

// a scroll's clip view, flipped so its content is laid from the top down as a page is
final class TermTopClip: NSClipView {
    override var isFlipped: Bool { true }
}

// a divider: a view filled with the system's separator color, redrawn when the appearance turns light or dark
final class TermLine: NSView {
    override var wantsUpdateLayer: Bool { true }

    override func updateLayer() {
        layer?.backgroundColor = NSColor.separatorColor.cgColor
    }
}

final class TermAppDelegate: NSObject, NSApplicationDelegate {
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }
}
#endif

#if canImport(UIKit)
// the window's root controller: a hardware keyboard's presses reach it through the responder chain when nothing focused
// takes them, and each becomes a key for the window's `listen-key` listeners (swiftui-target-0003)
final class TermRootController: UIViewController {
    override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
        for press in presses {
            if let key = press.key {
                nativeView.deliverKey(nativeView.keyName(key))
            }
        }
        super.pressesBegan(presses, with: event)
    }
}

// iOS builds a window only once UIApplicationMain runs, so the root is made early and installed here
final class TermViewAppDelegate: NSObject, UIApplicationDelegate {
    static var pendingRoot: TermNode?
    static var pendingTitle = ""
    static var afterLaunch: [() -> Void] = []
    var window: UIWindow?

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        let window = UIWindow(frame: UIScreen.main.bounds)
        let controller = TermRootController()
        controller.view.backgroundColor = .systemBackground
        controller.title = TermViewAppDelegate.pendingTitle
        if let root = TermViewAppDelegate.pendingRoot {
            let view = root.view
            view.translatesAutoresizingMaskIntoConstraints = false
            controller.view.addSubview(view)
            let guide = controller.view.safeAreaLayoutGuide
            // the root IS the safe area: four edges, no inset of the host's own (D021). A screen draws its own gutter
            NSLayoutConstraint.activate([
                view.topAnchor.constraint(equalTo: guide.topAnchor),
                view.leadingAnchor.constraint(equalTo: guide.leadingAnchor),
                view.trailingAnchor.constraint(equalTo: guide.trailingAnchor),
                view.bottomAnchor.constraint(equalTo: guide.bottomAnchor),
            ])
        }
        window.rootViewController = controller
        window.makeKeyAndVisible()
        self.window = window
        nativeView.window = window
        // what was waiting for the window to exist: a trait watch installed before launch (native-dom-0048)
        for body in nativeView.onWindow {
            body()
        }
        nativeView.onWindow = []
        for body in TermViewAppDelegate.afterLaunch {
            DispatchQueue.main.async(execute: body)
        }
        return true
    }
}
#endif

enum nativeView {
    private static var nextKey = 0

    #if canImport(AppKit)
    private static let delegate = TermAppDelegate()
    // every host window's delegate: it gives the window's fields the host's field editor (native-text-0003)
    private static let windowDelegate = TermWindowDelegate()
    static var window: NSWindow?
    #endif
    #if canImport(UIKit)
    static var window: UIWindow?
    // run once, when the window exists: a watch asked for before launch attaches here
    static var onWindow: [() -> Void] = []
    #endif

    // every entry point runs on the main thread, the only one a toolkit may be touched from. A page's async `boot`
    // resumes after an await on whatever thread Swift chose, so its calls can arrive here off the main one
    // (native-dom-0014). The main thread is never blocked waiting on another, so the hop cannot deadlock
    private static func onMain<T>(_ body: () -> T) -> T {
        Thread.isMainThread ? body() : DispatchQueue.main.sync(execute: body)
    }

    // the handle Term holds is `Any`, so every entry point takes `Any` and reads the node out of it
    private static func node(_ handle: Any) -> TermNode {
        guard let node = handle as? TermNode else {
            fatalError("nativeView: not a node: \(handle)")
        }
        return node
    }

    private static func make(_ tag: String, _ text: String) -> TermNode {
        nextKey += 1
        let node = TermNode(key: nextKey, tag: tag, text: text)
        holdContent(node)
        // every container stack ends in a rest spacer that takes the room no child does (D028 point 4). Not a scroll's
        // content stack (it would tie with the parent's, T019) and not a slot (it holds one hosting view, point 5)
        if (node.kind == .container || node.kind == .sheet), let box = node.box {
            let rest = makeSpacer(box, priority: 249)
            box.addArrangedSubview(rest.view)
            node.rest = rest.view
            node.restHold = rest.hold
            node.restVertical = vertical(box)
        }
        return node
    }

    // a view the host makes with no intrinsic size has no hugging in the layout (T018), so it prefers its content's
    // size by a constraint: width and height held to zero at 250, which its content (required stack constraints, labels'
    // compression resistance at 750) stops at the content's size, and a fill or a `width` gives way to. A scroll's frame
    // is held to its content's height instead. `flex-grow` takes the hold off (D028 point 2). Every other kind has an
    // intrinsic size and so its own hugging
    private static func holdContent(_ node: TermNode) {
        switch node.kind {
        case .container, .sheet, .hosted:
            node.view.translatesAutoresizingMaskIntoConstraints = false
            node.holds = [
                node.view.widthAnchor.constraint(equalToConstant: 0),
                node.view.heightAnchor.constraint(equalToConstant: 0),
            ]
        case .inline where node.inlinePromoted:
            node.view.translatesAutoresizingMaskIntoConstraints = false
            node.holds = [
                node.view.widthAnchor.constraint(equalToConstant: 0),
                node.view.heightAnchor.constraint(equalToConstant: 0),
            ]
        case .scroll:
            node.view.translatesAutoresizingMaskIntoConstraints = false
            #if canImport(UIKit)
            let scroll = node.view as! UIScrollView
            let height = scroll.frameLayoutGuide.heightAnchor.constraint(equalTo: scroll.contentLayoutGuide.heightAnchor)
            #endif
            #if canImport(AppKit)
            let height = node.view.heightAnchor.constraint(equalTo: node.inner!.heightAnchor)
            #endif
            node.holds = [node.view.widthAnchor.constraint(equalToConstant: 0), height]
        default:
            return
        }
        for hold in node.holds {
            hold.priority = .init(250)
            hold.isActive = true
        }
    }

    // free room goes to the growing children, else to this stack's own rest spacer (D028, T019). Run whenever the
    // children, the axis, the distribution or a child's growth change
    private static func settle(_ node: TermNode) {
        guard let box = node.box else { return }
        let down = vertical(box)
        // 1. the installed children that grow
        let growing = node.children.filter { child in
            child.view.superview === box && (Double(child.styles["flex-grow", default: ""].trimmingCharacters(in: .whitespaces)) ?? 0) > 0
        }
        // 2. growing siblings share the room in the ratio of their factors, each against the first, at 251
        for share in node.shares {
            share.isActive = false
        }
        node.shares = []
        if let first = growing.first {
            let firstGrow = Double(first.styles["flex-grow", default: ""].trimmingCharacters(in: .whitespaces)) ?? 1
            for child in growing.dropFirst() {
                let childGrow = Double(child.styles["flex-grow", default: ""].trimmingCharacters(in: .whitespaces)) ?? 1
                let ratio = CGFloat(childGrow / firstGrow)
                let share = down
                    ? child.view.heightAnchor.constraint(equalTo: first.view.heightAnchor, multiplier: ratio)
                    : child.view.widthAnchor.constraint(equalTo: first.view.widthAnchor, multiplier: ratio)
                share.priority = .init(251)
                share.isActive = true
                node.shares.append(share)
            }
        }
        // 3. the rest spacer: last, held on the stack's axis, stronger while a child grows
        if let rest = node.rest {
            if node.styles["justify-content"]?.trimmingCharacters(in: .whitespaces) == "space-between" {
                // `.equalSpacing` would space it like a child. Removed only while it is there: the AppKit of macOS 26
                // raises NSInternalInconsistencyException ("is not (and has to be) in stack view") for a view the stack
                // does not hold, and every later settle of a space-between row asked it again
                if rest.superview === box {
                    box.removeArrangedSubview(rest)
                    rest.removeFromSuperview()
                }
            } else {
                if rest.superview !== box {
                    box.addArrangedSubview(rest)
                } else if box.arrangedSubviews.last !== rest {
                    box.removeArrangedSubview(rest)
                    rest.removeFromSuperview()
                    box.addArrangedSubview(rest)
                }
                if node.restVertical != down {
                    let old = node.restHold
                    old?.isActive = false
                    let hold = down ? rest.heightAnchor.constraint(equalToConstant: 0) : rest.widthAnchor.constraint(equalToConstant: 0)
                    hold.priority = old?.priority ?? .init(249)
                    hold.isActive = true
                    node.restHold = hold
                    node.restVertical = down
                }
                node.restHold?.priority = .init(growing.isEmpty ? 249 : 249.5)
            }
            // 4. no gap before the rest spacer
            let arranged = box.arrangedSubviews
            for (index, view) in arranged.enumerated() where view !== rest {
                let before = index + 1 < arranged.count && arranged[index + 1] === rest
                #if canImport(UIKit)
                box.setCustomSpacing(before ? 0 : UIStackView.spacingUseDefault, after: view)
                #endif
                #if canImport(AppKit)
                box.setCustomSpacing(before ? 0 : NSStackView.useDefaultSpacing, after: view)
                #endif
            }
        }
    }

    static func createElement(_ tag: String) -> Any {
        onMain {
            let made = make(tag, "")
            if made.kind == .hosted {
                let slot = TermSlot()
                slot.node = made
                made.slot = slot
            }
            return made
        }
    }

    // ---- SwiftUI in a slot (swiftui-target-0001) ----

    // the SwiftUI views a `swiftui` node can name, each made from the node's slot. An app adds its own with
    // `registerSwiftUI` before it mounts
    static var hostedViews: [String: (TermSlot) -> SwiftUI.AnyView] = [
        "progress": { slot in SwiftUI.AnyView(TermProgressView(slot: slot)) },
        "stepper": { slot in
            let step = { (by: Double) in
                slot.send("change", value: termNumberText(slot.number("value", 0) + by * slot.number("step", 1)))
            }
            slot.actions["increment"] = { step(1) }
            slot.actions["decrement"] = { step(-1) }
            return SwiftUI.AnyView(TermStepperView(slot: slot))
        },
    ]

    static func registerSwiftUI(_ name: String, _ make: @escaping (TermSlot) -> SwiftUI.AnyView) {
        onMain {
            hostedViews[name] = make
        }
    }

    // put the registered view `name` in the node's slot, replacing what was there. An unknown name leaves it empty
    private static func installHosted(_ node: TermNode, _ name: String) {
        guard let slot = node.slot, let stack = node.view as? TermStack, let make = hostedViews[name] else {
            node.hostedName = ""
            return
        }
        for old in stack.arrangedSubviews {
            stack.removeArrangedSubview(old)
            old.removeFromSuperview()
        }
        let content = make(slot)
        #if canImport(AppKit)
        let hosting = NSHostingView(rootView: content)
        stack.addArrangedSubview(hosting)
        #endif
        #if canImport(UIKit)
        let controller = UIHostingController(rootView: content)
        controller.view.backgroundColor = .clear
        node.keep.append(controller)
        stack.addArrangedSubview(controller.view)
        #endif
        node.hostedName = name
    }

    // for tests: the registered name of the SwiftUI view a node hosts, read off the view tree (a hosting view must be
    // installed in the slot), or empty text
    static func hostedName(_ handle: Any) -> String {
        onMain {
            let node = node(handle)
            guard let stack = node.view as? TermStack else { return "" }
            #if canImport(AppKit)
            let hosting = stack.arrangedSubviews.contains { $0 is NSHostingView<SwiftUI.AnyView> }
            #endif
            #if canImport(UIKit)
            let hosting = node.keep.contains { ($0 as? UIHostingController<SwiftUI.AnyView>).map { controller in stack.arrangedSubviews.contains(controller.view) } ?? false }
            #endif
            return hosting ? node.hostedName : ""
        }
    }

    // for tests: what the hosted view was handed for an attribute, read from its slot
    static func hostedAttribute(_ handle: Any, _ name: String) -> String {
        onMain {
            node(handle).slot?.attributes[name] ?? ""
        }
    }

    // for tests: press the hosted view's control by the name it registered (`increment` on a stepper), as a tap would
    static func performHosted(_ handle: Any, _ action: String) {
        onMain {
            node(handle).slot?.actions[action]?()
        }
    }

    static func createText(_ value: String) -> Any {
        onMain {
            make("", value)
        }
    }

    static func setText(_ handle: Any, _ value: String) {
        onMain {
            let node = node(handle)
            node.text = value
            #if canImport(AppKit)
            (node.view as? NSTextField)?.stringValue = value
            #endif
            #if canImport(UIKit)
            (node.view as? UILabel)?.text = value
            #endif
            node.drawingAncestor?.refreshTitle()
            if let owner = node.inlineTextOwner {
                refreshInlineText(owner)
            }
            refreshRichButtonLabel(node)
        }
    }

    static func setAttribute(_ handle: Any, _ name: String, _ value: String) {
        onMain {
            let node = node(handle)
            node.attributes.removeAll { $0.name == name }
            node.attributes.append((name: name, value: value))
            // a hosted SwiftUI view: `name` picks it, and every other attribute is its input, redrawn when it changes
            if node.kind == .hosted {
                if name == "name" {
                    installHosted(node, value)
                } else {
                    node.slot?.attributes[name] = value
                }
            }
            // the attributes a platform view has a place for
            switch name {
            case "style":
                applyStyleAttribute(node, value)
            case "placeholder":
                #if canImport(AppKit)
                (node.view as? NSTextField)?.placeholderString = value
                #endif
                #if canImport(UIKit)
                (node.view as? UITextField)?.placeholder = value
                #endif
            case "aria-label":
                // on a control's cell too: the cell is the element VoiceOver speaks (an NSPopUpButton's label set on the
                // view alone was never read, native-accessibility-0007)
                #if canImport(AppKit)
                node.view.setAccessibilityLabel(value)
                (node.view as? NSControl)?.cell?.setAccessibilityLabel(value)
                #endif
                #if canImport(UIKit)
                node.view.accessibilityLabel = value
                #endif
            // out of the accessibility tree, with everything under it (native-accessibility-0007)
            case "aria-hidden":
                let hidden = value == "true"
                #if canImport(AppKit)
                node.view.setAccessibilityElement(!hidden)
                node.view.setAccessibilityHidden(hidden)
                #endif
                #if canImport(UIKit)
                node.view.accessibilityElementsHidden = hidden
                #endif
            case "aria-checked" where node.kind == .toggle:
                #if canImport(AppKit)
                (node.view as? NSSwitch)?.state = value == "true" ? .on : .off
                #endif
                #if canImport(UIKit)
                (node.view as? UISwitch)?.setOn(value == "true", animated: false)
                #endif
            case "min" where node.kind == .range, "max" where node.kind == .range:
                if let number = Double(value) {
                    #if canImport(AppKit)
                    if let slider = node.view as? NSSlider {
                        if name == "min" { slider.minValue = number } else { slider.maxValue = number }
                    }
                    #endif
                    #if canImport(UIKit)
                    if let slider = node.view as? UISlider {
                        if name == "min" { slider.minimumValue = Float(number) } else { slider.maximumValue = Float(number) }
                    }
                    #endif
                }
            case "value" where node.kind == .range:
                setValue(node, value)
            case "open" where node.kind == .sheet:
                value == "true" ? present(node) : dismissSheet(node)
            case "title" where node.kind == .sheet:
                #if canImport(AppKit)
                (node.keep.first { $0 is NSPanel } as? NSPanel)?.title = value
                #endif
                #if canImport(UIKit)
                (node.keep.first { $0 is UIViewController } as? UIViewController)?.title = value
                #endif
            case "options" where node.kind == .choice:
                setChoices(node, value.split(separator: "\n").map(String.init))
            case "src" where node.kind == .image:
                load(picture: node, from: value)
            case "alt" where node.kind == .image:
                // what the picture shows, for a reader that cannot see it: the platform's accessibility label, on the
                // cell too, which is the element VoiceOver speaks for a control
                #if canImport(AppKit)
                node.view.setAccessibilityLabel(value)
                (node.view as? NSControl)?.cell?.setAccessibilityLabel(value)
                #endif
                #if canImport(UIKit)
                node.view.isAccessibilityElement = true
                node.view.accessibilityLabel = value
                #endif
            case "disabled":
                #if canImport(AppKit)
                (node.view as? NSControl)?.isEnabled = value == "false"
                #endif
                #if canImport(UIKit)
                if let control = node.view as? UIControl {
                    control.isEnabled = value == "false"
                    // the host sets a control's traits itself (`TermNode.init`), which replaces the `.notEnabled` UIKit keeps
                    // with `isEnabled`, so a disabled control would read as enabled to VoiceOver, to `accessibility-of` and to
                    // a UI test's `isEnabled` (beat-term-0049). Nothing else writes a control's traits afterwards
                    // (`adoptTraits` is for text), so this is the one place that keeps the two together
                    if control.isEnabled {
                        control.accessibilityTraits.remove(.notEnabled)
                    } else {
                        control.accessibilityTraits.insert(.notEnabled)
                    }
                }
                #endif
            default:
                break
            }

            // a state attribute a style row is keyed on (`data-state`, `disabled`): the node's rows are chosen again
            if styleRules.contains(where: { $0.attribute == name }) {
                restyle(node)
            }
        }
    }

    // ---- the image (native-dom-0049): a `data:` URI, a file path, or an http(s) URL fetched off the main thread ----

    // the bytes of a `data:` URI (base64 or plain) or a file, or nil for a URL that must be fetched
    private static func bytes(of source: String) -> Data? {
        if source.hasPrefix("data:"), let comma = source.firstIndex(of: ",") {
            let meta = source[..<comma]
            let body = String(source[source.index(after: comma)...])
            return meta.hasSuffix(";base64") ? Data(base64Encoded: body) : body.removingPercentEncoding?.data(using: .utf8)
        }
        if source.hasPrefix("http://") || source.hasPrefix("https://") {
            return nil
        }
        let path = source.hasPrefix("file://") ? (URL(string: source)?.path ?? source) : source
        return FileManager.default.contents(atPath: path)
    }

    private static func load(picture node: TermNode, from source: String) {
        if let data = bytes(of: source) {
            set(picture: node, data)
        } else if let url = URL(string: source) {
            URLSession.shared.dataTask(with: url) { data, _, _ in
                guard let data else { return }
                DispatchQueue.main.async { set(picture: node, data) }
            }.resume()
        }
    }

    private static func set(picture node: TermNode, _ data: Data) {
        #if canImport(AppKit)
        node.picture = NSImage(data: data)
        #endif
        #if canImport(UIKit)
        node.picture = UIImage(data: data)
        #endif
        draw(picture: node)
    }

    // the picture into the view, by its fit: `contain` (the default) inside the frame, `cover` filling it and clipped
    private static func draw(picture node: TermNode) {
        let cover = node.styles["object-fit"]?.trimmingCharacters(in: .whitespaces) == "cover"
        #if canImport(AppKit)
        guard let view = node.view as? NSImageView else { return }
        let image = node.picture as? NSImage
        // NSImageView has no aspect fill: a cover is the layer's contents, drawn with aspect-fill gravity
        view.wantsLayer = true
        view.layer?.masksToBounds = true
        view.image = cover ? nil : image
        view.layer?.contentsGravity = .resizeAspectFill
        view.layer?.contents = cover ? image : nil
        #endif
        #if canImport(UIKit)
        guard let view = node.view as? UIImageView else { return }
        view.contentMode = cover ? .scaleAspectFill : .scaleAspectFit
        view.image = node.picture as? UIImage
        #endif
    }

    // the loaded picture's size in pixels, `none` before one has loaded
    private static func pixels(_ node: TermNode) -> String {
        #if canImport(AppKit)
        let cg = (node.picture as? NSImage)?.cgImage(forProposedRect: nil, context: nil, hints: nil)
        #endif
        #if canImport(UIKit)
        let cg = (node.picture as? UIImage)?.cgImage
        #endif
        return cg.map { "\($0.width)x\($0.height)" } ?? "none"
    }

    private static func label(_ node: TermNode) -> String {
        #if canImport(AppKit)
        return node.view.accessibilityLabel() ?? ""
        #else
        return node.view.accessibilityLabel ?? ""
        #endif
    }

    static func getAttribute(_ handle: Any, _ name: String) -> String {
        onMain {
            node(handle).attributes.first { $0.name == name }?.value ?? ""
        }
    }

    // ---- layout (native-dom-0007): the layout model mapped onto the platform's own stack, no solver of ours ----
    //
    //   flex-direction  row | column            the stack's axis
    //   gap             <n>px                   its spacing
    //   align-items     start | center | end | stretch    its alignment across the axis
    //   justify-content start | space-between   its distribution along the axis
    //   padding         <n>px                   its insets
    //   width, height   <n>px                   a fixed size
    //   flex-grow       <n>                     this child takes the free room along its parent's axis: its content hold
    //                                           (250) comes off, siblings share in the ratio of their factors (251), and
    //                                           the parent's rest spacer yields (249.5), as D028 and T019 say
    //
    // `display: flex` is how the web says "a stack", which every container here already is, so it is accepted and
    // means nothing more. Anything else is recorded in `unsupported` and reported, never dropped in silence.

    // every style a host could not honor, as `property: value`, for the check that reports them
    static var unsupported = Set<String>()

    private static func points(_ value: String) -> CGFloat? {
        Double(value.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "px", with: "")).map { CGFloat($0) }
    }

    // CSS's one to four sides, expanded to top, right, bottom, left
    private static func sides(_ value: String) -> [CGFloat]? {
        let parts = value.split(separator: " ").map { points(String($0)) }
        guard (1...4).contains(parts.count), parts.allSatisfy({ $0 != nil }) else { return nil }
        let given = parts.map { $0! }
        let top = given[0]
        let right = given.count > 1 ? given[1] : top
        let bottom = given.count > 2 ? given[2] : top
        let left = given.count > 3 ? given[3] : right
        return [top, right, bottom, left]
    }

    static func setStyle(_ handle: Any, _ property: String, _ value: String) {
        onMain {
            let node = node(handle)
            node.inline.insert(property)
            applyStyle(node, property, value)
        }
    }

    // one declaration onto the platform, from `set-style` or from a style-table row
    private static func applyStyle(_ node: TermNode, _ property: String, _ value: String) {
        node.styles[property] = value
        let value = value.trimmingCharacters(in: .whitespaces)
        // an inline text tag explicitly given flex container layout promotes to a horizontal stack
        if node.isInlineText && (
            (property == "display" && value == "flex")
            || property == "flex-direction"
            || property == "gap"
            || property == "justify-content"
        ) {
            promoteInlineToStack(node)
        }
        // a scroll's or rich button's layout words (direction, gap, padding) lay out its content
        let stack = node.box

        if drawLook(node, property, value) {
            return
        }

        switch (property, stack) {
        case ("display", _) where value == "flex" || value == "block":
            // `display: flex` is a ROW in CSS until a `flex-direction` says otherwise (native-dom-0037)
            if value == "flex", let stack, node.styles["flex-direction"] == nil {
                #if canImport(AppKit)
                stack.orientation = .horizontal
                #endif
                #if canImport(UIKit)
                stack.axis = .horizontal
                #endif
            }
            // the stack may have turned: its rest spacer is held on the new axis
            settle(node)
            return
        case ("flex-direction", let stack?):
            #if canImport(AppKit)
            stack.orientation = value.hasPrefix("row") ? .horizontal : .vertical
            #endif
            #if canImport(UIKit)
            stack.axis = value.hasPrefix("row") ? .horizontal : .vertical
            #endif
            settle(node)
        case ("gap", let stack?):
            if let gap = points(value) { stack.spacing = gap; return }
        case ("align-items", let stack?):
            #if canImport(AppKit)
            let row = stack.orientation == .horizontal
            switch value {
            case "start", "flex-start": stack.alignment = row ? .top : .leading
            case "center": stack.alignment = row ? .centerY : .centerX
            case "end", "flex-end": stack.alignment = row ? .bottom : .trailing
            case "stretch":
                // NSStackView has no stretching alignment (`.width` / `.height` left every child at its own size,
                // off to one side): each child that should fill is pinned to the stack's cross axis, here and as
                // children arrive
                stack.alignment = row ? .top : .leading
            default: unsupported.insert("\(property): \(value)")
            }
            #endif
            #if canImport(UIKit)
            switch value {
            case "start", "flex-start": stack.alignment = .leading
            case "center": stack.alignment = .center
            case "end", "flex-end": stack.alignment = .trailing
            // not `.fill`: it would override a child's own width, which CSS keeps. Pinned per child, as on AppKit
            case "stretch": stack.alignment = .leading
            default: unsupported.insert("\(property): \(value)")
            }
            #endif
            if value == "stretch" {
                for child in node.children where shouldFill(child, in: node) {
                    fill(child.view, in: stack)
                }
            }
            return
        case ("justify-content", let stack?):
            clearSpacers(node, stack)
            switch value {
            case "start", "flex-start":
                #if canImport(AppKit)
                stack.distribution = .gravityAreas
                #endif
                #if canImport(UIKit)
                stack.distribution = .fill
                #endif
            case "space-between":
                stack.distribution = .equalSpacing
            // center and end (swiftui-target-0002): neither stack has a gravity along its axis that UIKit shares, so
            // the free room is taken by flexible spacers, one before the children for end, one each side for center,
            // held equal. They were "unsupported" until 2026-10-03 and the children sat at the start
            case "center", "end", "flex-end":
                stack.distribution = .fill
                addSpacers(node, stack, both: value == "center")
            default:
                unsupported.insert("\(property): \(value)")
            }
            settle(node)
            return
        case ("padding", let stack?):
            if let inset = sides(value) {
                #if canImport(AppKit)
                stack.edgeInsets = NSEdgeInsets(top: inset[0], left: inset[3], bottom: inset[2], right: inset[1])
                // an inset on the axis the stack does not fill is held only at the stack's own hugging priority, which
                // macOS 26 reads as 249.99998: the content hold of 250 (`holdContent`) beat it, and a padded row was
                // its child's height with the child at its top edge. Held just above the hold, unless the stack grows
                // (flex-grow lowers it to 248 and takes the holds off)
                let grows = (Double(node.styles["flex-grow", default: ""].trimmingCharacters(in: .whitespaces)) ?? 0) > 0
                if !grows {
                    stack.setHuggingPriority(.defaultLow + 1, for: .horizontal)
                    stack.setHuggingPriority(.defaultLow + 1, for: .vertical)
                }
                #endif
                #if canImport(UIKit)
                stack.isLayoutMarginsRelativeArrangement = true
                stack.directionalLayoutMargins = NSDirectionalEdgeInsets(top: inset[0], leading: inset[3], bottom: inset[2], trailing: inset[1])
                #endif
                return
            }
        case ("width", _), ("height", _):
            if let size = points(value) {
                node.view.translatesAutoresizingMaskIntoConstraints = false
                let anchor = property == "width" ? node.view.widthAnchor : node.view.heightAnchor
                anchor.constraint(equalToConstant: size).isActive = true
                return
            }
        case ("min-width", _), ("max-width", _), ("min-height", _), ("max-height", _):
            // the vocabulary's frame bounds (native-dom-0049): required, so a control's own size gives way to them
            if let size = points(value) {
                node.view.translatesAutoresizingMaskIntoConstraints = false
                let anchor = property.hasSuffix("width") ? node.view.widthAnchor : node.view.heightAnchor
                let bound = property.hasPrefix("min")
                    ? anchor.constraint(greaterThanOrEqualToConstant: size)
                    : anchor.constraint(lessThanOrEqualToConstant: size)
                bound.isActive = true
                return
            }
        // a button's words sit at the start of its box when it is wider than them (beat-term-0050: Back in its 88 point box)
        case ("text-align", _) where node.kind == .button && (value == "left" || value == "start"):
            #if canImport(UIKit)
            (node.view as? UIButton)?.contentHorizontalAlignment = .leading
            #endif
            #if canImport(AppKit)
            (node.view as? NSButton)?.alignment = .left
            #endif
            return
        // a scroll IS the platform's scroll view: the overflow the web needs to say is what this view already does
        case ("overflow", _) where node.kind == .scroll, ("overflow-y", _) where node.kind == .scroll:
            return
        case ("object-fit", _) where node.kind == .image && (value == "contain" || value == "cover"):
            // drawn again with the fit now in `styles`, which is where `draw(picture:)` reads it
            draw(picture: node)
            return
        case ("flex-grow", _):
            if let grow = Double(value), grow > 0 {
                // a growing child takes the free room (D028 point 3): its content hold comes off, so it is the one child
                // along the axis that prefers nothing, and its parent settles (siblings in ratio at 251, the rest spacer
                // at 249.5). Hugging 248 decides only for a growing view with an intrinsic size (a growing label)
                for hold in node.holds {
                    hold.isActive = false
                }
                #if canImport(AppKit)
                node.view.setContentHuggingPriority(.defaultLow - 2, for: .horizontal)
                node.view.setContentHuggingPriority(.defaultLow - 2, for: .vertical)
                // a stack view holds its own size by a hugging priority of its own, which the content one above does not
                // reach: an empty growing `div` (the vocabulary's spacer) stayed 0 wide (native-dom-0049)
                (node.view as? NSStackView)?.setHuggingPriority(.defaultLow - 2, for: .horizontal)
                (node.view as? NSStackView)?.setHuggingPriority(.defaultLow - 2, for: .vertical)
                #endif
                #if canImport(UIKit)
                node.view.setContentHuggingPriority(.defaultLow - 2, for: .horizontal)
                node.view.setContentHuggingPriority(.defaultLow - 2, for: .vertical)
                #endif
                if let parent = node.parent {
                    settle(parent)
                }
                return
            }
        default:
            break
        }

        if node.kind == .button && ["flex-direction", "gap", "padding", "align-items", "justify-content"].contains(property) && stack == nil {
            // stored in `node.styles` and applied automatically if rich child views are appended to this button
            return
        }
        if ["flex-direction", "gap", "padding"].contains(property) && stack == nil {
            unsupported.insert("\(property) on \(node.tag.isEmpty ? "text" : node.tag)")
        } else if !["flex-direction"].contains(property) {
            unsupported.insert("\(property): \(value)")
        }
    }

    // a `style` attribute is declarations, each one applied as `set-style` would apply it
    static func applyStyleAttribute(_ node: TermNode, _ text: String) {
        onMain {
            for declaration in text.split(separator: ";") {
                let parts = declaration.split(separator: ":", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespaces) }
                if parts.count == 2, !parts[0].isEmpty {
                    setStyle(node, parts[0], parts[1])
                }
            }
        }
    }

    // every style no host could honor, sorted, one per line. Empty when everything mapped
    static func unsupportedStyles() -> String {
        onMain {
            unsupported.sorted().joined(separator: "\n")
        }
    }

    // ---- the look (native-dom-0008): what a style-table row draws beyond layout ----
    //
    //   background, background-color   #rrggbb[aa]               the view's own fill
    //   border                         <n>px solid #rrggbb[aa]   its layer's edge
    //   border-width, border-color     <n>px | #rrggbb[aa]
    //   border-radius                  <n>px                     its layer's corners
    //   opacity                        <n>                       the view's alpha
    //   color, font-size, font-weight  #hex | <n>px | 100..900   INHERITED, as in CSS: drawn on every text under the node
    //   font-family                    a family, or a CSS list   INHERITED; its first family, drawn when available
    //
    // Values arrive resolved: the build turned every token, rem and short hex into these forms (look-table.ts).

    #if canImport(AppKit)
    typealias Paint = NSColor
    typealias Typeface = NSFont
    typealias Weight = NSFont.Weight
    #endif
    #if canImport(UIKit)
    typealias Paint = UIColor
    typealias Typeface = UIFont
    typealias Weight = UIFont.Weight
    #endif

    private static func paint(_ value: String) -> Paint? {
        let digits = value.trimmingCharacters(in: .whitespaces).lowercased()
        guard digits.hasPrefix("#"), digits.count == 7 || digits.count == 9, let number = UInt64(digits.dropFirst(), radix: 16) else {
            return nil
        }
        let rgba = digits.count == 7 ? (number << 8) | 0xff : number
        let channel = { (shift: UInt64) in CGFloat((rgba >> shift) & 0xff) / 255 }
        #if canImport(AppKit)
        return NSColor(srgbRed: channel(24), green: channel(16), blue: channel(8), alpha: channel(0))
        #else
        return UIColor(red: channel(24), green: channel(16), blue: channel(8), alpha: channel(0))
        #endif
    }

    // a color as the table writes it, `#rrggbb`, with the alpha only when it is not opaque
    private static func hex(_ paint: Paint?) -> String {
        guard let paint else { return "" }
        var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0, alpha: CGFloat = 0
        #if canImport(AppKit)
        guard let srgb = paint.usingColorSpace(.sRGB) else { return "" }
        srgb.getRed(&red, green: &green, blue: &blue, alpha: &alpha)
        #else
        paint.getRed(&red, green: &green, blue: &blue, alpha: &alpha)
        #endif
        let byte = { (part: CGFloat) in String(format: "%02x", Int((part * 255).rounded())) }
        return "#" + byte(red) + byte(green) + byte(blue) + (alpha < 1 ? byte(alpha) : "")
    }

    // CSS's weights to the platform's, by the nearest step
    private static let WEIGHTS: [(css: Double, weight: Weight)] = [
        (100, .ultraLight), (200, .thin), (300, .light), (400, .regular), (500, .medium),
        (600, .semibold), (700, .bold), (800, .heavy), (900, .black),
    ]

    private static func weight(_ css: Double) -> Weight {
        WEIGHTS.min { abs($0.css - css) < abs($1.css - css) }!.weight
    }

    private static func cssWeight(_ typeface: Typeface?) -> String {
        guard let typeface else { return "" }
        #if canImport(AppKit)
        let traits = typeface.fontDescriptor.object(forKey: .traits) as? [NSFontDescriptor.TraitKey: Any]
        #else
        let traits = typeface.fontDescriptor.object(forKey: .traits) as? [UIFontDescriptor.TraitKey: Any]
        #endif
        let raw = (traits?[.weight] as? CGFloat) ?? 0
        let nearest = WEIGHTS.min { abs($0.weight.rawValue - raw) < abs($1.weight.rawValue - raw) }!
        return String(Int(nearest.css))
    }

    // the layer as it stands, made or not: optional on AppKit, always there on UIKit
    private static func drawnLayer(_ node: TermNode) -> CALayer? {
        node.view.layer
    }

    private static func layer(_ node: TermNode) -> CALayer {
        #if canImport(AppKit)
        node.view.wantsLayer = true
        return node.view.layer!
        #else
        return node.view.layer
        #endif
    }

    // a number the way CSS writes it: `1`, `0.5`
    private static func plain(_ number: CGFloat) -> String {
        let rounded = (Double(number) * 100).rounded() / 100
        return rounded == rounded.rounded() ? String(Int(rounded)) : String(rounded)
    }

    // draw one look declaration. False when the property is not a look property or the value does not read, which
    // leaves it to the layout switch and, failing that, to `unsupported`
    private static func drawLook(_ node: TermNode, _ property: String, _ value: String) -> Bool {
        switch property {
        case "background", "background-color":
            guard let fill = paint(value) else { return false }
            #if canImport(AppKit)
            layer(node).backgroundColor = fill.cgColor
            #else
            node.view.backgroundColor = fill
            #endif
            if let owner = node.inlineTextOwner {
                refreshInlineText(owner)
            }
        case "border":
            let parts = value.split(separator: " ").map(String.init)
            guard parts.count == 3, parts[1] == "solid", let width = points(parts[0]), let edge = paint(parts[2]) else { return false }
            layer(node).borderWidth = width
            layer(node).borderColor = edge.cgColor
        case "border-width":
            guard let width = points(value) else { return false }
            layer(node).borderWidth = width
        case "border-color":
            guard let edge = paint(value) else { return false }
            layer(node).borderColor = edge.cgColor
        case "border-radius":
            guard let radius = points(value) else { return false }
            layer(node).cornerRadius = radius
        case "opacity":
            guard let alpha = Double(value) else { return false }
            #if canImport(AppKit)
            node.view.alphaValue = CGFloat(alpha)
            #else
            node.view.alpha = CGFloat(alpha)
            #endif
        case "color":
            guard paint(value) != nil else { return false }
            restyleText(node)
        case "font-size":
            guard points(value) != nil else { return false }
            restyleText(node)
        case "font-weight":
            guard Double(value) != nil else { return false }
            restyleText(node)
        case "font-family":
            guard !firstFamily(value).isEmpty else { return false }
            restyleText(node)
        default:
            return false
        }
        return true
    }

    // a look property taken away: the view drawn as it was before any row set it
    private static func eraseLook(_ node: TermNode, _ property: String) {
        switch property {
        case "background", "background-color":
            #if canImport(AppKit)
            node.view.layer?.backgroundColor = nil
            #else
            node.view.backgroundColor = nil
            #endif
        case "border", "border-width":
            drawnLayer(node)?.borderWidth = 0
        case "border-radius":
            drawnLayer(node)?.cornerRadius = 0
        case "opacity":
            #if canImport(AppKit)
            node.view.alphaValue = 1
            #else
            node.view.alpha = 1
            #endif
        case "color", "font-size", "font-weight", "font-family":
            restyleText(node)
        default:
            break
        }
    }

    // ---- fonts (native-text-0002): a face registered from a file, a `data:` URI or a bundled asset, set by `font-family` ----
    //
    // A family is AVAILABLE when the platform can draw it: one registered here, or one the system already has. Text
    // whose `font-family` names a family that is not available draws in the system face, which is what `check-font`
    // answering false says ahead of time. Registration is for this process only (CoreText's `.process` scope).

    // the families registered in this process, so registering one twice is not a failure
    private static var registeredFamilies: Set<String> = []

    // a file CoreText can register: a path as given, a bundled asset from the app's resources, or a `data:` URI
    // written out to a temporary file first, since CoreText registers files
    private static func fontFile(_ source: String) -> URL? {
        if source.hasPrefix("asset:") {
            let name = String(source.dropFirst("asset:".count))
            return Bundle.main.url(forResource: (name as NSString).deletingPathExtension, withExtension: (name as NSString).pathExtension)
        }
        if source.hasPrefix("data:") {
            guard let data = bytes(of: source) else { return nil }
            let file = FileManager.default.temporaryDirectory.appendingPathComponent("term-font-\(UUID().uuidString).font")
            return (try? data.write(to: file)) == nil ? nil : file
        }
        let path = source.hasPrefix("file://") ? (URL(string: source)?.path ?? source) : source
        return FileManager.default.fileExists(atPath: path) ? URL(fileURLWithPath: path) : nil
    }

    // whether the platform can draw this family: registered here or installed
    private static func hasFamily(_ family: String) -> Bool {
        #if canImport(AppKit)
        return NSFontManager.shared.availableMembers(ofFontFamily: family) != nil
        #else
        return UIFont.familyNames.contains(family)
        #endif
    }

    // register the face in `source` under `family`. True when the platform can now draw the family, which is also
    // the answer for a family registered before. False for a file that does not read or holds another family
    static func registerFont(_ family: String, _ source: String) -> Bool {
        onMain {
            if registeredFamilies.contains(family) {
                return true
            }
            guard let file = fontFile(source) else {
                return false
            }
            var failure: Unmanaged<CFError>?
            _ = CTFontManagerRegisterFontsForURL(file as CFURL, .process, &failure)
            // a file already registered by this process fails the call and is still drawn, so ask the platform
            guard hasFamily(family) else {
                return false
            }
            registeredFamilies.insert(family)
            return true
        }
    }

    static func hasFont(_ family: String) -> Bool {
        onMain {
            hasFamily(family)
        }
    }

    // the characters of a text node the platform draws as a box (native-text-0004): laid out by CoreText in the label's
    // own font with the system cascade, as the label draws it, and every character a run draws with glyph 0 or with
    // the LastResort face, which is the box. Each character once, in the order first met; empty when all are drawn
    static func missingGlyphs(_ handle: Any) -> String {
        onMain {
            let node = node(handle)
            #if canImport(AppKit)
            guard let label = node.view as? NSTextField else { return "" }
            let text = label.stringValue
            let font: CTFont = label.font ?? NSFont.systemFont(ofSize: NSFont.systemFontSize)
            #else
            guard let label = node.view as? UILabel else { return "" }
            let text = label.text ?? ""
            let font: CTFont = label.font ?? UIFont.systemFont(ofSize: 17)
            #endif
            let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: [.font: font]))
            let utf16 = Array(text.utf16)
            var missing: [String] = []
            for run in (CTLineGetGlyphRuns(line) as? [CTRun]) ?? [] {
                let count = CTRunGetGlyphCount(run)
                var glyphs = [CGGlyph](repeating: 0, count: count)
                var indices = [CFIndex](repeating: 0, count: count)
                CTRunGetGlyphs(run, CFRange(location: 0, length: 0), &glyphs)
                CTRunGetStringIndices(run, CFRange(location: 0, length: 0), &indices)
                let attributes = CTRunGetAttributes(run) as NSDictionary
                let face = attributes[kCTFontAttributeName as String].map { CTFontCopyPostScriptName($0 as! CTFont) as String } ?? ""
                for (glyph, index) in zip(glyphs, indices) where glyph == 0 || face.hasPrefix("LastResort") {
                    // the whole character at this index: a surrogate pair is one character
                    let at = Int(index)
                    let width = at + 1 < utf16.count && UTF16.isLeadSurrogate(utf16[at]) ? 2 : 1
                    let character = String(utf16CodeUnits: Array(utf16[at..<min(at + width, utf16.count)]), count: min(width, utf16.count - at))
                    if !missing.contains(character) {
                        missing.append(character)
                    }
                }
            }
            return missing.joined()
        }
    }

    // what the platform's accessibility API reports for a node (native-accessibility-0007): `role|name`, the role in the
    // contract's own spelling (view vocabulary, Accessibility). AppKit: `accessibilityRole()` without its
    // `AX` (`AXCheckBox` is `checkBox`). UIKit: the traits, by name, joined with `+`, empty for none. A node out of the
    // tree is `hidden`. The name is the accessibility label, else a label's own text
    static func accessibilityOf(_ handle: Any) -> String {
        onMain {
            let node = node(handle)
            #if canImport(AppKit)
            if node.view.isAccessibilityHidden() {
                return "hidden|"
            }
            // A CONTROL'S ELEMENT IS ITS CELL. NSButton, NSTextField, NSSlider and NSImageView are not accessibility
            // elements themselves (the view answers AXUnknown); their cell is, with the role VoiceOver announces. A view
            // with no cell is asked itself, and one that is not an element at all (a stack) has no node of its own: none
            let cell = (node.view as? NSControl)?.cell
            let raw = cell?.accessibilityRole()?.rawValue
                ?? (node.view.isAccessibilityElement() ? node.view.accessibilityRole()?.rawValue : nil)
                ?? ""
            var role = raw.hasPrefix("AX") ? raw.dropFirst(2).prefix(1).lowercased() + raw.dropFirst(3) : raw
            // a disabled control says so, as UIKit's `notEnabled` trait does (beat-term-0049)
            if let control = node.view as? NSControl, !control.isEnabled {
                role += "+notEnabled"
            }
            // the label the element carries, else a field's placeholder (which VoiceOver speaks as its name), else a
            // label's text
            let field = node.view as? NSTextField
            let placeholder = field?.isEditable == true ? field?.placeholderString : nil
            let label = (cell?.accessibilityLabel() ?? node.view.accessibilityLabel()).flatMap { $0.isEmpty ? nil : $0 }
            let buttonText = node.isRichButton ? node.textContent : nil
            let name = label ?? placeholder ?? field?.stringValue ?? buttonText ?? ""
            #else
            if node.view.accessibilityElementsHidden {
                return "hidden|"
            }
            let traits = node.view.accessibilityTraits
            let named: [(UIAccessibilityTraits, String)] = [
                (.button, "button"), (.link, "link"), (.header, "header"), (.staticText, "staticText"),
                (.image, "image"), (.adjustable, "adjustable"), (.notEnabled, "notEnabled"),
            ]
            let role = named.filter { traits.contains($0.0) }.map { $0.1 }.joined(separator: "+")
            // the label, else what VoiceOver speaks in its place: a field's placeholder, a button's title, a label's text
            let label = node.view.accessibilityLabel.flatMap { $0.isEmpty ? nil : $0 }
            let currentTitle = (node.view as? UIButton)?.currentTitle.flatMap { $0.isEmpty ? nil : $0 }
            let buttonText = node.isRichButton ? node.textContent : nil
            let name = label ?? (node.view as? UITextField)?.placeholder ?? currentTitle
                ?? (node.view as? UILabel)?.text ?? buttonText ?? ""
            #endif
            return "\(role)|\(name)"
        }
    }

    // the first family a CSS `font-family` list names, unquoted: `"Noto Sans", serif` is `Noto Sans`
    private static func firstFamily(_ value: String) -> String {
        let first = value.split(separator: ",").first.map(String.init) ?? value
        return first.trimmingCharacters(in: .whitespaces).trimmingCharacters(in: CharacterSet(charactersIn: "\"'"))
    }

    // the face for a family at a size and weight, or the system face when the platform cannot draw the family
    private static func typefaceFor(_ family: String?, _ size: CGFloat, _ heft: Weight) -> Typeface {
        guard let family, hasFamily(family) else {
            return Typeface.systemFont(ofSize: size, weight: heft)
        }
        #if canImport(AppKit)
        let descriptor = NSFontDescriptor(fontAttributes: [.family: family, .traits: [NSFontDescriptor.TraitKey.weight: heft]])
        return NSFont(descriptor: descriptor, size: size) ?? Typeface.systemFont(ofSize: size, weight: heft)
        #else
        let descriptor = UIFontDescriptor(fontAttributes: [.family: family, .traits: [UIFontDescriptor.TraitKey.weight: heft]])
        return UIFont(descriptor: descriptor, size: size)
        #endif
    }

    // a text property's value at a node: its own, else the nearest ancestor's, which is CSS inheritance
    private static func inherited(_ node: TermNode, _ property: String) -> String? {
        var at: TermNode? = node
        while let here = at {
            if let value = here.styles[property] {
                return value
            }
            at = here.parent
        }
        return nil
    }

    // draw the inherited color and font on the text at and under a node
    private static func restyleText(_ node: TermNode) {
        drawText(node)
        for child in node.children {
            restyleText(child)
        }
        if let owner = node.inlineTextOwner {
            refreshInlineText(owner)
        }
    }

    // ---- rich inline text runs and rich button child hierarchies ----

    private static func inlineFont(
        family: String?,
        size: CGFloat,
        heft: Weight,
        bold: Bool,
        italic: Bool,
        mono: Bool,
        small: Bool
    ) -> Typeface {
        let scaled = small ? max(10, size * 0.85) : size
        let finalWeight: Weight = bold ? .bold : heft
        var face: Typeface
        if mono && family == nil {
            face = Typeface.monospacedSystemFont(ofSize: scaled, weight: finalWeight)
        } else {
            face = typefaceFor(family, scaled, finalWeight)
        }
        if italic {
            #if canImport(AppKit)
            face = NSFontManager.shared.convert(face, toHaveTrait: .italicFontMask)
            #else
            if let descriptor = face.fontDescriptor.withSymbolicTraits(face.fontDescriptor.symbolicTraits.union(.traitItalic)) {
                face = UIFont(descriptor: descriptor, size: scaled)
            }
            #endif
        }
        return face
    }

    private static func appendAttributed(
        _ node: TermNode,
        into out: NSMutableAttributedString,
        bold: Bool,
        italic: Bool,
        mono: Bool,
        small: Bool,
        link: Bool,
        paragraph: NSParagraphStyle
    ) {
        let nextBold = bold || node.tag == "b" || node.tag == "strong"
        let nextItalic = italic || node.tag == "i" || node.tag == "em"
        let nextMono = mono || node.tag == "code" || node.tag == "kbd"
        let nextSmall = small || node.tag == "small"
        let nextLink = link || node.tag == "a"

        if node.kind == .text {
            guard !node.text.isEmpty else { return }
            let ink = inherited(node, "color").flatMap { paint($0) }
            let size = inherited(node, "font-size").flatMap { points($0) }
            let heft = inherited(node, "font-weight").flatMap { Double($0) }
            let family = inherited(node, "font-family").map(firstFamily)
            let bg = node.parent.flatMap { $0.isInlineText ? ($0.styles["background"] ?? $0.styles["background-color"]) : nil }.flatMap { paint($0) }

            #if canImport(AppKit)
            let defaultSize = NSFont.systemFontSize
            let defaultInk: Paint = nextLink ? .linkColor : .labelColor
            #else
            let defaultSize: CGFloat = 17
            let defaultInk: Paint = nextLink ? .link : .label
            #endif
            let face = inlineFont(
                family: family,
                size: size ?? defaultSize,
                heft: heft.map(weight) ?? .regular,
                bold: nextBold,
                italic: nextItalic,
                mono: nextMono,
                small: nextSmall
            )
            var attrs: [NSAttributedString.Key: Any] = [
                .font: face,
                .foregroundColor: ink ?? defaultInk,
                .paragraphStyle: paragraph,
            ]
            if nextLink {
                attrs[.underlineStyle] = NSUnderlineStyle.single.rawValue
            }
            if let bg {
                attrs[.backgroundColor] = bg
            }
            out.append(NSAttributedString(string: node.text, attributes: attrs))
            return
        }

        for child in node.children {
            appendAttributed(
                child,
                into: out,
                bold: nextBold,
                italic: nextItalic,
                mono: nextMono,
                small: nextSmall,
                link: nextLink,
                paragraph: paragraph
            )
        }
    }

    // rebuild the wrapping attributed text on the outermost inline-text node from its text and inline descendants
    private static func refreshInlineText(_ owner: TermNode) {
        guard owner.isInlineText else { return }
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineBreakMode = .byWordWrapping
        let built = NSMutableAttributedString()
        appendAttributed(owner, into: built, bold: false, italic: false, mono: false, small: false, link: false, paragraph: paragraph)
        #if canImport(AppKit)
        if let label = owner.view as? NSTextField {
            label.maximumNumberOfLines = 0
            label.lineBreakMode = .byWordWrapping
            label.attributedStringValue = built
        }
        #else
        if let label = owner.view as? UILabel {
            label.numberOfLines = 0
            label.lineBreakMode = .byWordWrapping
            label.attributedText = built
        }
        #endif
    }

    private static func refreshRichButtonLabel(_ node: TermNode) {
        var at = node.parent
        while let current = at {
            if current.isRichButton {
                current.refreshTitle()
                return
            }
            at = current.parent
        }
    }

    // promote a button from plain native title mode to a clickable child-view stack when non-text children are added
    private static func promoteRichButton(_ button: TermNode) {
        guard button.kind == .button, !button.isRichButton else { return }
        #if canImport(AppKit)
        let stack = TermClickThroughStack()
        stack.orientation = .horizontal
        stack.alignment = .centerY
        #else
        let stack = TermStack()
        stack.axis = .horizontal
        stack.alignment = .center
        stack.isUserInteractionEnabled = false
        #endif
        stack.spacing = 0
        stack.translatesAutoresizingMaskIntoConstraints = false
        button.view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: button.view.topAnchor),
            stack.leadingAnchor.constraint(equalTo: button.view.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: button.view.trailingAnchor),
            stack.bottomAnchor.constraint(equalTo: button.view.bottomAnchor),
        ])
        button.buttonContent = stack
        button.refreshTitle()
        // apply any layout styles set on the button before its rich children arrived
        for property in ["display", "flex-direction", "gap", "align-items", "justify-content", "padding"] {
            if let raw = button.styles[property] {
                applyStyle(button, property, raw)
            }
        }
        // mount any existing children (such as text nodes appended before an icon) into the stack in order
        for (idx, existing) in button.children.enumerated() where existing.view.superview !== stack {
            restyleText(existing)
            if existing.isInlineText {
                refreshInlineText(existing)
            }
            stack.insertArrangedSubview(existing.view, at: arrangedIndex(button, installed: idx))
            holdInsets(existing.view, in: stack)
            if shouldFill(existing, in: button) {
                fill(existing.view, in: stack)
            }
        }
        settle(button)
    }

    // revert a rich button back to plain native title mode if all non-text children are removed
    private static func demoteRichButtonIfPlain(_ button: TermNode) {
        guard button.isRichButton else { return }
        guard !button.children.contains(where: { $0.kind != .text }) else {
            button.refreshTitle()
            return
        }
        if let content = button.buttonContent {
            for child in button.children {
                child.view.removeFromSuperview()
            }
            content.removeFromSuperview()
            button.buttonContent = nil
        }
        button.refreshTitle()
    }

    // promote an inline tag from a wrapping attributed label to a horizontal stack when it hosts non-inline views or flex layout
    private static func promoteInlineToStack(_ node: TermNode) {
        guard node.isInlineText else { return }
        if let parent = node.parent, parent.isInlineText {
            promoteInlineToStack(parent)
        }
        let oldView = node.view
        let stack = TermStack()
        #if canImport(AppKit)
        stack.orientation = .horizontal
        stack.alignment = .firstBaseline
        #else
        stack.axis = .horizontal
        stack.alignment = .firstBaseline
        #endif
        stack.spacing = 0
        node.inlinePromoted = true
        node.view = stack
        holdContent(node)
        let rest = makeSpacer(stack, priority: 249)
        stack.addArrangedSubview(rest.view)
        node.rest = rest.view
        node.restHold = rest.hold
        node.restVertical = false

        // swap in parent stack if already mounted
        if let parent = node.parent, let parentBox = parent.box, let at = parentBox.arrangedSubviews.firstIndex(where: { $0 === oldView }) {
            parentBox.removeArrangedSubview(oldView)
            oldView.removeFromSuperview()
            parentBox.insertArrangedSubview(stack, at: at)
            holdInsets(stack, in: parentBox)
            if shouldFill(node, in: parent) {
                fill(stack, in: parentBox)
            }
            settle(parent)
        } else {
            oldView.removeFromSuperview()
        }

        // transfer tap listener if click handlers were registered before promotion
        if node.tapInstalled {
            node.tapInstalled = false
            if let existing = node.listeners.first(where: { $0.event == "click" }) {
                node.tapInstalled = true
                let action = TermAction { [weak node] in node?.fire("click") }
                node.keep.append(action)
                #if canImport(AppKit)
                stack.addGestureRecognizer(NSClickGestureRecognizer(target: action, action: #selector(TermAction.fire)))
                #else
                stack.isUserInteractionEnabled = true
                stack.addGestureRecognizer(UITapGestureRecognizer(target: action, action: #selector(TermAction.fire)))
                #endif
                _ = existing
            }
        }

        // re-apply visual/layout styles and mount existing children as views
        let savedStyles = node.styles
        for (prop, val) in savedStyles {
            applyStyle(node, prop, val)
        }
        for (idx, child) in node.children.enumerated() where child.kind != .sheet {
            restyleText(child)
            if child.isInlineText {
                refreshInlineText(child)
            }
            stack.insertArrangedSubview(child.view, at: arrangedIndex(node, installed: idx))
            holdInsets(child.view, in: stack)
            if shouldFill(child, in: node) {
                fill(child.view, in: stack)
            }
        }
        settle(node)
    }

    // bound a wrapping label's width to its vertical stack so multi-line wrapping works while short text keeps its intrinsic width
    private static func constrainWrappingLabel(_ child: TermNode, in stack: TermStack) {
        guard (child.kind == .text || child.isInlineText), vertical(stack), child.styles["width"] == nil else { return }
        #if canImport(AppKit)
        let across = stack.edgeInsets.left + stack.edgeInsets.right
        #else
        let margins = stack.isLayoutMarginsRelativeArrangement ? stack.directionalLayoutMargins : .zero
        let across = margins.leading + margins.trailing
        #endif
        child.view.translatesAutoresizingMaskIntoConstraints = false
        child.view.widthAnchor.constraint(lessThanOrEqualTo: stack.widthAnchor, constant: -across).isActive = true
    }

    private static func drawText(_ node: TermNode) {
        let ink = inherited(node, "color").flatMap { paint($0) }
        let size = inherited(node, "font-size").flatMap { points($0) }
        let heft = inherited(node, "font-weight").flatMap { Double($0) }
        let family = inherited(node, "font-family").map(firstFamily)

        guard ink != nil || size != nil || heft != nil || family != nil || node.textStyled else {
            return
        }

        node.textStyled = ink != nil || size != nil || heft != nil || family != nil
        #if canImport(AppKit)
        let face = typefaceFor(family, size ?? NSFont.systemFontSize, heft.map(weight) ?? .regular)
        if let field = node.view as? NSTextField {
            field.textColor = ink ?? .labelColor
            field.font = face
        } else if let button = node.view as? NSButton {
            button.contentTintColor = ink
            button.font = face
        }
        #else
        let face = typefaceFor(family, size ?? 17, heft.map(weight) ?? .regular)
        if let label = node.view as? UILabel {
            label.textColor = ink ?? .label
            label.font = face
        } else if let field = node.view as? UITextField {
            field.textColor = ink ?? .label
            field.font = face
        } else if let button = node.view as? UIButton {
            button.setTitleColor(ink, for: .normal)
            button.titleLabel?.font = face
        }
        #endif
    }

    // ---- the style table (native-dom-0008): a `look` sheet compiled at build time, one row per declaration ----
    //
    // `use-styles` loads it once, before the first mount: rows joined by `;`, each `<class>|<state>|<property>: <value>`,
    // where state is empty, `attribute` or `attribute=value` (look-table.ts, styleTableText). A class added or removed,
    // or a state attribute changed, re-applies the node's rows. Plain rows go first and state rows after, the order CSS
    // specificity gives `.c` and `.c[data-state=open]`; within each, a later row wins, as a later rule does

    private struct StyleRule {
        let name: String
        let attribute: String
        let expected: String?
        let property: String
        let value: String
    }

    // the rows in force, and the two tables they are chosen from by the device's color scheme (native-dom-0048)
    private static var styleRules: [StyleRule] = []
    private static var lightRules: [StyleRule] = []
    private static var darkRules: [StyleRule] = []
    private static var darkScheme = false
    // every node a class was ever added to, held weakly, so a scheme change can restyle them all
    private static let styled = NSHashTable<TermNode>.weakObjects()

    // the light table and the dark one. An empty dark table means the sheet has no dark scheme: light serves both
    static func useStyles(_ light: String, _ dark: String) {
        onMain {
            lightRules = rulesOf(light)
            darkRules = dark.isEmpty ? lightRules : rulesOf(dark)
            styleRules = darkScheme ? darkRules : lightRules
        }
    }

    // the device's color scheme, `dark` or anything else for light: every styled node takes its rows from that table
    static func useScheme(_ scheme: String) {
        onMain {
            let dark = scheme == "dark"
            guard dark != darkScheme else { return }
            darkScheme = dark
            styleRules = dark ? darkRules : lightRules
            for node in styled.allObjects {
                restyle(node)
            }
        }
    }

    private static func rulesOf(_ table: String) -> [StyleRule] {
        table.split(separator: ";").compactMap { row in
            let fields = row.split(separator: "|", maxSplits: 2, omittingEmptySubsequences: false).map(String.init)
            guard fields.count == 3 else { return nil }
            let declaration = fields[2].split(separator: ":", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespaces) }
            guard declaration.count == 2 else { return nil }
            let on = fields[1].split(separator: "=", maxSplits: 1).map(String.init)
            return StyleRule(
                name: fields[0],
                attribute: on.first ?? "",
                expected: on.count == 2 ? on[1] : nil,
                property: declaration[0],
                value: declaration[1]
            )
        }
    }

    private static func selects(_ node: TermNode, _ rule: StyleRule) -> Bool {
        guard node.classes.contains(rule.name) else { return false }
        if rule.attribute.isEmpty { return true }
        guard let have = node.attributes.first(where: { $0.name == rule.attribute })?.value else { return false }
        if let expected = rule.expected { return have == expected }
        return have != "false"
    }

    private static func restyle(_ node: TermNode) {
        guard !styleRules.isEmpty else { return }
        var wanted: [String: String] = [:]
        var order: [String] = []

        for plain in [true, false] {
            for rule in styleRules where rule.attribute.isEmpty == plain && selects(node, rule) && !node.inline.contains(rule.property) {
                if wanted[rule.property] == nil {
                    order.append(rule.property)
                }
                wanted[rule.property] = rule.value
            }
        }

        for property in node.fromClass where wanted[property] == nil {
            node.styles.removeValue(forKey: property)
            eraseLook(node, property)
        }

        node.fromClass = Set(order)

        for property in order where node.styles[property] != wanted[property] {
            applyStyle(node, property, wanted[property]!)
        }
    }

    // for tests: a look property as the PLATFORM holds it, read off the view or its layer, never off the table
    static func styleOf(_ handle: Any, _ property: String) -> String {
        onMain {
            let node = node(handle)
            #if canImport(AppKit)
            let typeface = (node.view as? NSTextField)?.font ?? (node.view as? NSButton)?.font
            let ink = (node.view as? NSTextField)?.textColor
            let fill = node.view.layer?.backgroundColor.flatMap { NSColor(cgColor: $0) }
            let alpha = node.view.alphaValue
            #else
            let typeface = (node.view as? UILabel)?.font ?? (node.view as? UITextField)?.font
            let ink = (node.view as? UILabel)?.textColor ?? (node.view as? UITextField)?.textColor
            let fill = node.view.backgroundColor
            let alpha = node.view.alpha
            #endif
            let edge = drawnLayer(node)?.borderColor.flatMap { Paint(cgColor: $0) }

            switch property {
            // no fill and a clear one are the same to a reader: `none` on every platform
            case "background":
                let drawn = hex(fill)
                return drawn.isEmpty || (drawn.count == 9 && drawn.hasSuffix("00")) ? "none" : drawn
            case "border": return "\(plain(drawnLayer(node)?.borderWidth ?? 0))px \(hex(edge))"
            case "border-radius": return "\(plain(drawnLayer(node)?.cornerRadius ?? 0))px"
            case "opacity": return plain(alpha)
            case "color": return hex(ink)
            case "font-size": return typeface.map { "\(plain($0.pointSize))px" } ?? ""
            case "font-weight": return cssWeight(typeface)
            case "font-family": return typeface?.familyName ?? ""
            default: return ""
            }
        }
    }

    // where a node is drawn, in points from the window's content origin: `x,y,width,height`. What a layout test reads
    static func frameOf(_ handle: Any) -> String {
        onMain {
            let node = node(handle)
            #if canImport(AppKit)
            guard let content = node.view.window?.contentView else { return "0,0,0,0" }
            content.layoutSubtreeIfNeeded()
            var frame = node.view.convert(node.view.bounds, to: content)
            // AppKit's origin is the bottom left; the web's and every other host's is the top left
            if !content.isFlipped {
                frame.origin.y = content.bounds.height - frame.origin.y - frame.height
            }
            #endif
            #if canImport(UIKit)
            guard let root = node.view.window?.rootViewController?.view else { return "0,0,0,0" }
            root.layoutIfNeeded()
            let frame = node.view.convert(node.view.bounds, to: root)
            #endif
            return [frame.origin.x, frame.origin.y, frame.width, frame.height].map { String(Int($0.rounded())) }.joined(separator: ",")
        }
    }

    // the window's safe area, `x,y,width,height` in the points `frameOf` answers in. On AppKit it is the content view
    static func safeArea() -> String {
        onMain {
            #if canImport(AppKit)
            guard let content = window?.contentView else { return "0,0,0,0" }
            content.layoutSubtreeIfNeeded()
            let frame = content.bounds
            let top = content.isFlipped ? frame.origin.y : content.bounds.height - frame.origin.y - frame.height
            return [frame.origin.x, top, frame.width, frame.height].map { String(Int($0.rounded())) }.joined(separator: ",")
            #endif
            #if canImport(UIKit)
            guard let root = window?.rootViewController?.view else { return "0,0,0,0" }
            root.layoutIfNeeded()
            let frame = root.safeAreaLayoutGuide.layoutFrame
            return [frame.origin.x, frame.origin.y, frame.width, frame.height].map { String(Int($0.rounded())) }.joined(separator: ",")
            #endif
        }
    }

    static func addClass(_ handle: Any, _ name: String) {
        onMain {
            let node = node(handle)
            if !node.classes.contains(name) {
                node.classes.append(name)
                styled.add(node)
                restyle(node)
            }
        }
    }

    static func removeClass(_ handle: Any, _ name: String) {
        onMain {
            let node = node(handle)
            node.classes.removeAll { $0 == name }
            restyle(node)
        }
    }

    static func focus(_ handle: Any) {
        onMain {
            let node = node(handle)
            #if canImport(AppKit)
            node.view.window?.makeFirstResponder(node.view)
            #endif
            #if canImport(UIKit)
            node.view.becomeFirstResponder()
            #endif
        }
    }

    static func blur(_ handle: Any) {
        onMain {
            let node = node(handle)
            #if canImport(AppKit)
            if node.view.window?.firstResponder === node.view {
                node.view.window?.makeFirstResponder(nil)
            }
            #endif
            #if canImport(UIKit)
            node.view.resignFirstResponder()
            #endif
        }
    }

    // a click is the platform's own: a button's action, or a tap on anything else
    static func listen(_ handle: Any, _ event: String, _ handler: @escaping () -> Void) {
        onMain {
            let node = node(handle)
            node.listeners.append((event: event, run: handler))
            guard event == "click" else {
                if FIELD_EVENTS.contains(event), node.kind == .field {
                    installFieldEvents(node)
                }
                // the macOS picker reports a choice through its action, as `change` (iOS's menu items fire it themselves)
                #if canImport(AppKit)
                if event == "change", node.kind == .choice, !node.keep.contains(where: { $0 is TermAction }),
                   let popUp = node.view as? NSPopUpButton {
                    let action = TermAction { [weak node] in node?.fire("change") }
                    node.keep.append(action)
                    popUp.target = action
                    popUp.action = #selector(TermAction.fire)
                }
                #endif
                // the slider reports its own moves as `input`, the event a web range input fires while it is dragged
                if event == "input", node.kind == .range, !node.keep.contains(where: { $0 is TermAction }) {
                    let action = TermAction { [weak node] in node?.fire("input") }
                    node.keep.append(action)
                    #if canImport(AppKit)
                    if let slider = node.view as? NSSlider {
                        slider.target = action
                        slider.action = #selector(TermAction.fire)
                    }
                    #endif
                    #if canImport(UIKit)
                    (node.view as? UISlider)?.addTarget(action, action: #selector(TermAction.fire), for: .valueChanged)
                    #endif
                }
                return
            }
            if node.kind == .toggle {
                if node.keep.contains(where: { $0 is TermAction }) {
                    return
                }
                let action = TermAction { [weak node] in node?.fire("click") }
                node.keep.append(action)
                #if canImport(AppKit)
                if let control = node.view as? NSSwitch {
                    control.target = action
                    control.action = #selector(TermAction.fire)
                }
                #endif
                #if canImport(UIKit)
                (node.view as? UISwitch)?.addTarget(action, action: #selector(TermAction.fire), for: .valueChanged)
                #endif
            } else if node.kind == .button {
                if node.keep.contains(where: { $0 is TermAction }) {
                    return
                }
                let action = TermAction { [weak node] in node?.fire("click") }
                node.keep.append(action)
                #if canImport(AppKit)
                if let button = node.view as? NSButton {
                    button.target = action
                    button.action = #selector(TermAction.fire)
                }
                #endif
                #if canImport(UIKit)
                (node.view as? UIButton)?.addTarget(action, action: #selector(TermAction.fire), for: .touchUpInside)
                #endif
            } else if !node.tapInstalled {
                node.tapInstalled = true
                let action = TermAction { [weak node] in node?.fire("click") }
                node.keep.append(action)
                #if canImport(AppKit)
                node.view.addGestureRecognizer(NSClickGestureRecognizer(target: action, action: #selector(TermAction.fire)))
                #endif
                #if canImport(UIKit)
                node.view.isUserInteractionEnabled = true
                node.view.addGestureRecognizer(UITapGestureRecognizer(target: action, action: #selector(TermAction.fire)))
                #endif
            }
        }
    }

    // ---- composed input (native-text-0003): an input method's uncommitted text, reported as the web reports it ----
    //
    // A keyboard for Korean, Japanese or Chinese holds a syllable or a reading as MARKED text until the person commits
    // it. Every edit the field reports says whether marked text is present, and this turns that into the web's three
    // events, in its order: `compositionstart` when marking begins, `compositionupdate` for each marked edit, and
    // `compositionend` when the marked text is committed or dropped. `input` follows each edit, as in a browser, and the
    // field's value includes the marked text while it is there, as an input element's does.
    static func noteComposition(_ node: TermNode, marked: Bool) {
        if marked {
            if !node.composing {
                node.composing = true
                node.fire("compositionstart")
            }
            node.fire("compositionupdate")
        } else if node.composing {
            node.composing = false
            node.fire("compositionend")
        }
    }

    // the field's marked text, empty when it holds none: what a web handler reads as a composition event's `data`
    static func composingText(_ handle: Any) -> String {
        onMain {
            let node = node(handle)
            #if canImport(AppKit)
            guard let field = node.view as? NSTextField, let editor = field.currentEditor() as? NSTextView, editor.hasMarkedText() else {
                return ""
            }
            return (editor.string as NSString).substring(with: editor.markedRange())
            #else
            guard let field = node.view as? UITextField, let marked = field.markedTextRange else {
                return ""
            }
            return field.text(in: marked) ?? ""
            #endif
        }
    }

    #if canImport(AppKit)
    // the field's editor, made by making the field first responder: where AppKit's input methods write
    private static func editor(_ field: NSTextField) -> NSTextView? {
        if field.currentEditor() == nil {
            field.window?.makeFirstResponder(field)
        }
        return field.currentEditor() as? NSTextView
    }
    #endif

    // for tests: what an input method does while a person composes, through the platform's own entry point for it
    // (NSTextInputClient's and UITextInput's setMarkedText), so the field reports the edit exactly as it would for a
    // real keyboard. `text` replaces whatever is marked
    static func compose(_ handle: Any, _ text: String) {
        onMain {
            let node = node(handle)
            let end = NSRange(location: (text as NSString).length, length: 0)
            #if canImport(AppKit)
            guard let field = node.view as? NSTextField, let editor = editor(field) else { return }
            editor.setMarkedText(text, selectedRange: end, replacementRange: NSRange(location: NSNotFound, length: 0))
            #else
            guard let field = node.view as? UITextField else { return }
            if !field.isFirstResponder {
                field.becomeFirstResponder()
            }
            field.setMarkedText(text, selectedRange: end)
            #endif
        }
    }

    // for tests: the input method commits, inserting `text` in place of the marked text in one step (NSTextInputClient's
    // and UIKeyInput's insertText, as Android's commitText), so the commit is never reported as one more marked stage
    static func commitComposition(_ handle: Any, _ text: String) {
        onMain {
            let node = node(handle)
            #if canImport(AppKit)
            guard let field = node.view as? NSTextField, let editor = editor(field) else { return }
            editor.insertText(text, replacementRange: NSRange(location: NSNotFound, length: 0))
            #else
            guard let field = node.view as? UITextField else { return }
            field.insertText(text)
            #endif
        }
    }

    private static func installFieldEvents(_ node: TermNode) {
        if node.keep.contains(where: { !($0 is TermAction) }) || node.keep.contains(where: { $0 is TermAction && node.kind == .field }) {
            return
        }
        #if canImport(AppKit)
        let delegate = TermFieldDelegate()
        delegate.node = node
        node.keep.append(delegate)
        (node.view as? NSTextField)?.delegate = delegate
        #endif
        #if canImport(UIKit)
        let action = TermAction { [weak node] in
            guard let node = node, let field = node.view as? UITextField else { return }
            node.value = field.text ?? ""
            noteComposition(node, marked: field.markedTextRange != nil)
            node.fire("input")
        }
        node.keep.append(action)
        (node.view as? UITextField)?.addTarget(action, action: #selector(TermAction.fire), for: .editingChanged)
        #endif
    }

    // ---- justify center and end (swiftui-target-0002): flexible spacers around the children ----

    private static func clearSpacers(_ node: TermNode, _ stack: TermStack) {
        // only a spacer the stack still holds: removing one it does not raises on macOS 26 (see `settle`)
        for spacer in node.spacers where spacer.superview === stack {
            stack.removeArrangedSubview(spacer)
            spacer.removeFromSuperview()
        }
        node.spacers = []
    }

    // a view that takes whatever room the children leave along the stack's axis, and holds nothing
    private static func makeSpacer(_ stack: TermStack, priority: Float = 1) -> (view: TermPlatformView, hold: NSLayoutConstraint) {
        let spacer = TermPlatformView()
        spacer.translatesAutoresizingMaskIntoConstraints = false
        #if canImport(AppKit)
        let axis: NSLayoutConstraint.Orientation = stack.orientation == .horizontal ? .horizontal : .vertical
        #endif
        #if canImport(UIKit)
        let axis: NSLayoutConstraint.Axis = stack.axis
        #endif
        spacer.setContentHuggingPriority(.init(priority), for: axis)
        spacer.setContentCompressionResistancePriority(.init(priority), for: axis)
        // a view with no intrinsic size has no hugging at all, so its preference for zero must be a constraint, at its own
        // priority: the free room then falls to the children that prefer least, a growing one or the stack's rest spacer
        // (D028 point 1, T018). The hold is returned, since a rest spacer's priority rises and falls with its siblings
        let hold = axis == .vertical ? spacer.heightAnchor.constraint(equalToConstant: 0) : spacer.widthAnchor.constraint(equalToConstant: 0)
        hold.priority = .init(priority)
        hold.isActive = true
        #if canImport(AppKit)
        spacer.setAccessibilityElement(false)
        #endif
        #if canImport(UIKit)
        spacer.isAccessibilityElement = false
        #endif
        return (spacer, hold)
    }

    // one spacer before the children (end), or one each side held to the same size (center)
    private static func addSpacers(_ node: TermNode, _ stack: TermStack, both: Bool) {
        let first = makeSpacer(stack).view
        stack.insertArrangedSubview(first, at: 0)
        node.spacers = [first]
        if both {
            let last = makeSpacer(stack).view
            // after the last child, and before the stack's own rest spacer when it is arranged (not under space-between)
            stack.insertArrangedSubview(last, at: stack.arrangedSubviews.count - (node.rest?.superview === stack ? 1 : 0))
            node.spacers.append(last)
            #if canImport(AppKit)
            let row = stack.orientation == .horizontal
            #endif
            #if canImport(UIKit)
            let row = stack.axis == .horizontal
            #endif
            (row ? first.widthAnchor.constraint(equalTo: last.widthAnchor) : first.heightAnchor.constraint(equalTo: last.heightAnchor)).isActive = true
        }
    }

    // where a child goes in its parent's stack to be the `installed`-th installed child: past the leading spacer
    private static func arrangedIndex(_ parent: TermNode, installed: Int) -> Int {
        parent.leading + installed
    }

    // DOM semantics: a node has one parent, so appending one that already has a parent moves it
    static func append(_ parentHandle: Any, _ childHandle: Any) {
        onMain {
            let parent = node(parentHandle)
            let child = node(childHandle)
            detach(child)
            child.parent = parent
            parent.children.append(child)
            // a heading's or a link's text is announced as one (native-accessibility-0007)
            child.adoptTraits()
            // the color and font the new parent passes down, as CSS inherits them
            restyleText(child)
            // last among the children, which is before a trailing spacer when the stack is centered
            let installed = parent.children.filter { $0 !== child && $0.view.superview === parent.box }.count
            install(child, in: parent, installed: installed)
        }
    }

    // THE ONE TAIL of `append`, `insertBefore` and `replace`, so the three cannot drift apart again (beat-term-0049: a
    // node `replace` swapped in was never filled, because only the other two did it). A plain text-only button refreshes
    // its title, while a button given a non-text child promotes to a clickable child-view stack; an inline tag holding
    // text/inline children updates its wrapping attributed label, promoting to a horizontal stack only for non-inline
    // views; a dialog's content is never in the page (the platform presents it when it opens); any other child goes in
    // as the `installed`-th installed child, a divider turned across its stack and a node that fills its stack's cross
    // axis pinned to it
    private static func install(_ child: TermNode, in parent: TermNode, installed: Int) {
        // if a non-text child enters a plain button, promote the button to host its child view hierarchy
        if parent.kind == .button && !parent.isRichButton && child.kind != .text {
            promoteRichButton(parent)
            if child.view.superview === parent.box {
                return
            }
        }
        if let drawing = parent.drawingAncestor {
            drawing.refreshTitle()
            return
        }
        // inline text run: text and unpromoted inline children render inside the outermost wrapping attributed label;
        // any non-inline view child promotes the inline node to a horizontal stack container so child views render cleanly
        if parent.isInlineText {
            if child.kind == .text || child.isInlineText {
                if let owner = parent.inlineTextOwner {
                    refreshInlineText(owner)
                }
                refreshRichButtonLabel(parent)
                return
            } else {
                promoteInlineToStack(parent)
                if child.view.superview === parent.box {
                    return
                }
            }
        }
        if child.kind == .sheet {
            return
        }
        if let stack = parent.box {
            if child.isInlineText {
                refreshInlineText(child)
            }
            let targetIndex = min(arrangedIndex(parent, installed: installed), stack.arrangedSubviews.count)
            stack.insertArrangedSubview(child.view, at: targetIndex)
            holdInsets(child.view, in: stack)
            constrainWrappingLabel(child, in: stack)
            if child.kind == .divider {
                orient(child, across: stack)
            }
            if shouldFill(child, in: parent) {
                fill(child.view, in: stack)
            }
            settle(parent)
            refreshRichButtonLabel(parent)
        }
    }

    // `child` goes in under `reference`'s parent just before it, moved there if it has a parent. The render runtime keeps
    // a list in its place among its siblings this way: its items go in before a marker, never at the end of the parent
    // (render seam contract)
    static func insertBefore(_ childHandle: Any, _ referenceHandle: Any) {
        onMain {
            let child = node(childHandle)
            let reference = node(referenceHandle)
            detach(child)
            guard let parent = reference.parent, let index = parent.children.firstIndex(where: { $0 === reference }) else { return }
            // the position among the views actually installed, which is the stack's own index
            let installedBefore = parent.children[..<index].filter { $0.view.superview === parent.box }.count
            child.parent = parent
            parent.children.insert(child, at: index)
            child.adoptTraits()
            restyleText(child)
            install(child, in: parent, installed: installedBefore)
        }
    }

    // a divider is a line across its stack: horizontal in a column, vertical in a row
    private static func orient(_ divider: TermNode, across stack: TermStack) {
        divider.line?.isActive = false
        let thickness = vertical(stack)
            ? divider.view.heightAnchor.constraint(equalToConstant: 1)
            : divider.view.widthAnchor.constraint(equalToConstant: 1)
        thickness.isActive = true
        divider.line = thickness
        divider.view.translatesAutoresizingMaskIntoConstraints = false
        if vertical(stack) {
            divider.view.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
        } else {
            divider.view.heightAnchor.constraint(equalTo: stack.heightAnchor).isActive = true
        }
    }

    private static func vertical(_ stack: TermStack) -> Bool {
        #if canImport(AppKit)
        return stack.orientation == .vertical
        #else
        return stack.axis == .vertical
        #endif
    }

    // whether a child fills its stack's cross axis, by CSS's rules (native-dom-0027, 0037). A size the child declared
    // on that axis always wins. An explicit `align-items` decides by itself. Otherwise a FLEX container stretches every
    // child across its cross axis, a row's to its height as a column's to its width (CSS's default `align-items` is
    // `stretch` either way), and a BLOCK container's block-level children fill its width while its inline ones and its
    // controls keep their own size.
    private static func shouldFill(_ child: TermNode, in parent: TermNode) -> Bool {
        // a divider spans its stack by itself (`orient`)
        guard let stack = parent.box, child.kind != .divider else { return false }
        let down = vertical(stack)

        if child.styles[down ? "width" : "height"] != nil {
            return false
        }

        if let align = parent.styles["align-items"]?.trimmingCharacters(in: .whitespaces) {
            return align == "stretch"
        }

        if parent.styles["display"]?.trimmingCharacters(in: .whitespaces) == "flex" {
            return true
        }

        // a scroll is a block too: it fills the width and scrolls the height
        return down && (child.kind == .container || child.kind == .scroll) && !INLINE_TAGS.contains(child.tag)
    }

    // the child fills the stack's cross axis inside its insets. Neither stack stretches one child and not its sibling,
    // so this is a constraint per child. The insets are read when the child is pinned, and a style attribute is applied
    // before any child is appended, so a `padding` beside the `align-items` is already in them
    private static func holdInsets(_ child: TermPlatformView, in stack: TermStack) {
        // THE CROSS-AXIS INSETS, held by the child itself (item term-self-host-001-1903). macOS 27's NSStackView pins an
        // arranged view to the edges across its axis with `>= 0` whatever `edgeInsets` says (its own axis keeps them):
        // a padded row was its child's height with the child at its top edge (`NSStackView.Edge.Top V:|-(>=0)-[button]`).
        // Required, as the stack's own edge constraints are, and only where an inset is set, so an unpadded stack and an
        // older macOS, which already keeps them, lay out as before. The padding is applied before any child is appended
        #if canImport(AppKit)
        let insets = stack.edgeInsets
        if vertical(stack) {
            if insets.left > 0 {
                child.leadingAnchor.constraint(greaterThanOrEqualTo: stack.leadingAnchor, constant: insets.left).isActive = true
            }
            if insets.right > 0 {
                child.trailingAnchor.constraint(lessThanOrEqualTo: stack.trailingAnchor, constant: -insets.right).isActive = true
            }
        } else {
            if insets.top > 0 {
                child.topAnchor.constraint(greaterThanOrEqualTo: stack.topAnchor, constant: insets.top).isActive = true
            }
            if insets.bottom > 0 {
                child.bottomAnchor.constraint(lessThanOrEqualTo: stack.bottomAnchor, constant: -insets.bottom).isActive = true
            }
        }
        #endif
    }

    private static func fill(_ child: TermPlatformView, in stack: TermStack) {
        #if canImport(AppKit)
        let across = stack.edgeInsets.left + stack.edgeInsets.right
        let along = stack.edgeInsets.top + stack.edgeInsets.bottom
        #else
        let margins = stack.isLayoutMarginsRelativeArrangement ? stack.directionalLayoutMargins : .zero
        let across = margins.leading + margins.trailing
        let along = margins.top + margins.bottom
        #endif
        child.translatesAutoresizingMaskIntoConstraints = false
        if vertical(stack) {
            child.widthAnchor.constraint(equalTo: stack.widthAnchor, constant: -across).isActive = true
        } else {
            child.heightAnchor.constraint(equalTo: stack.heightAnchor, constant: -along).isActive = true
        }
    }

    static func remove(_ handle: Any) {
        onMain {
            detach(node(handle))
        }
    }

    private static func detach(_ child: TermNode) {
        guard let parent = child.parent else { return }
        parent.children.removeAll { $0 === child }
        child.parent = nil
        child.view.removeFromSuperview()
        if parent.isRichButton {
            demoteRichButtonIfPlain(parent)
        } else {
            parent.drawingAncestor?.refreshTitle()
        }
        if let owner = parent.inlineTextOwner {
            refreshInlineText(owner)
        }
        refreshRichButtonLabel(parent)
        settle(parent)
    }

    // `new` takes `old`'s place under the same parent, at the same position
    static func replace(_ oldHandle: Any, _ newHandle: Any) {
        onMain {
            let old = node(oldHandle)
            let fresh = node(newHandle)
            detach(fresh)
            guard let parent = old.parent, let index = parent.children.firstIndex(where: { $0 === old }) else { return }
            // the position among the views actually installed, which is the stack's own index
            let installedBefore = parent.children[..<index].filter { $0.view.superview === parent.box }.count
            parent.children[index] = fresh
            fresh.parent = parent
            old.parent = nil
            old.view.removeFromSuperview()
            fresh.adoptTraits()
            restyleText(fresh)
            install(fresh, in: parent, installed: installedBefore)
            if parent.isRichButton {
                demoteRichButtonIfPlain(parent)
            }
        }
    }

    static func clear(_ handle: Any) {
        onMain {
            let node = node(handle)
            for child in node.children {
                child.parent = nil
                child.view.removeFromSuperview()
            }
            node.children = []
            if node.isRichButton {
                demoteRichButtonIfPlain(node)
            } else {
                node.drawingAncestor?.refreshTitle()
            }
            if let owner = node.inlineTextOwner {
                refreshInlineText(owner)
            }
            refreshRichButtonLabel(node)
            // no child grows now: the rest spacer is back at 249
            settle(node)
        }
    }

    static func childCount(_ handle: Any) -> Int {
        onMain {
            node(handle).children.count
        }
    }

    // ---- the dialog (native-dom-0026): the platform presents the sheet's content itself ----

    private static func sheetTitle(_ node: TermNode) -> String {
        node.attributes.first { $0.name == "title" }?.value ?? ""
    }

    // is the platform showing it: asked of the platform, never of a flag beside it
    private static func presented(_ node: TermNode) -> Bool {
        #if canImport(AppKit)
        guard let panel = node.keep.first(where: { $0 is NSPanel }) as? NSPanel else { return false }
        return panel.sheetParent != nil
        #else
        // on screen, not on its way: `presentingViewController` is set the moment a presentation starts, and UIKit
        // ignores a dismissal made while one is still in progress
        guard let controller = node.keep.first(where: { $0 is UIViewController }) as? UIViewController else { return false }
        return controller.viewIfLoaded?.window != nil && !controller.isBeingPresented && !controller.isBeingDismissed
        #endif
    }

    private static func present(_ node: TermNode) {
        if presented(node) {
            return
        }
        #if canImport(AppKit)
        guard let window else { return }
        let panel = (node.keep.first { $0 is NSPanel } as? NSPanel) ?? {
            let made = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 360, height: 200), styleMask: [.titled], backing: .buffered, defer: false)
            // a field in a sheet composes as one in the window does
            made.delegate = windowDelegate
            let content = NSView()
            node.view.translatesAutoresizingMaskIntoConstraints = false
            content.addSubview(node.view)
            NSLayoutConstraint.activate([
                node.view.topAnchor.constraint(equalTo: content.topAnchor, constant: 20),
                node.view.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 20),
                node.view.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -20),
                node.view.bottomAnchor.constraint(lessThanOrEqualTo: content.bottomAnchor, constant: -20),
            ])
            made.contentView = content
            node.keep.append(made)
            return made
        }()
        panel.title = sheetTitle(node)
        window.beginSheet(panel)
        #endif
        #if canImport(UIKit)
        guard let root = window?.rootViewController else { return }
        let controller = (node.keep.first { $0 is UIViewController } as? UIViewController) ?? {
            let made = UIViewController()
            made.view.backgroundColor = .systemBackground
            node.view.translatesAutoresizingMaskIntoConstraints = false
            made.view.addSubview(node.view)
            let guide = made.view.safeAreaLayoutGuide
            NSLayoutConstraint.activate([
                node.view.topAnchor.constraint(equalTo: guide.topAnchor, constant: 24),
                node.view.leadingAnchor.constraint(equalTo: guide.leadingAnchor, constant: 24),
                node.view.trailingAnchor.constraint(equalTo: guide.trailingAnchor, constant: -24),
                node.view.bottomAnchor.constraint(lessThanOrEqualTo: guide.bottomAnchor, constant: -24),
            ])
            made.modalPresentationStyle = .pageSheet
            // a swipe down dismisses a page sheet; the delegate reports it as `close`
            let watcher = TermSheetWatcher()
            watcher.node = node
            made.presentationController?.delegate = watcher
            node.keep.append(watcher)
            node.keep.append(made)
            return made
        }()
        controller.title = sheetTitle(node)
        root.present(controller, animated: false)
        #endif
    }

    // run `body` once the platform has had its turn. UIKit finishes even an unanimated presentation or dismissal with
    // work queued on the main queue, which cannot run while the block that asked is still running: a nested run loop
    // waited a full second and saw nothing (2026-10-02). A program that must see the result asks for it here
    static func later(_ body: @escaping () -> Void) {
        onMain {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.6, execute: body)
        }
    }

    private static func dismissSheet(_ node: TermNode) {
        guard presented(node) else { return }
        #if canImport(AppKit)
        if let panel = node.keep.first(where: { $0 is NSPanel }) as? NSPanel {
            window?.endSheet(panel)
            panel.orderOut(nil)
        }
        #endif
        #if canImport(UIKit)
        (node.keep.first { $0 is UIViewController } as? UIViewController)?.dismiss(animated: false)
        #endif
    }

    // for tests: dismiss the sheet the way a person does (Esc on a macOS sheet, a swipe down on an iOS page sheet), and
    // its report of that as `close`. Neither gesture can be made from code, so the dismissal is made as the platform
    // makes it and the report the platform sends is sent
    static func dismiss(_ handle: Any) {
        onMain {
            let node = node(handle)
            dismissSheet(node)
            node.fire("close")
        }
    }

    // ---- the select (native-dom-0026): the platform's own picker, its items the options, the chosen one its value ----

    private static func setChoices(_ node: TermNode, _ choices: [String]) {
        let held = choiceValue(node)
        #if canImport(AppKit)
        if let popUp = node.view as? NSPopUpButton {
            popUp.removeAllItems()
            popUp.addItems(withTitles: choices)
        }
        #endif
        #if canImport(UIKit)
        if let button = node.view as? UIButton {
            // each item reports the person's choice as `change`, the event a web `<select>` fires
            let actions = choices.map { choice in
                UIAction(title: choice) { [weak node] _ in node?.fire("change") }
            }
            button.menu = UIMenu(children: actions)
        }
        #endif
        if !held.isEmpty {
            setChoice(node, held)
        }
    }

    private static func setChoice(_ node: TermNode, _ value: String) {
        #if canImport(AppKit)
        (node.view as? NSPopUpButton)?.selectItem(withTitle: value)
        #endif
        #if canImport(UIKit)
        if let button = node.view as? UIButton, let menu = button.menu {
            for case let action as UIAction in menu.children {
                action.state = action.title == value ? .on : .off
            }
            // the menu's chosen item is what the button draws, unanimated so a read straight after sees it
            UIView.performWithoutAnimation {
                button.setTitle(value, for: .normal)
                button.layoutIfNeeded()
            }
        }
        #endif
    }

    // the chosen item as the control holds it
    private static func choiceValue(_ node: TermNode) -> String {
        #if canImport(AppKit)
        return (node.view as? NSPopUpButton)?.titleOfSelectedItem ?? ""
        #else
        guard let button = node.view as? UIButton, let menu = button.menu else { return "" }
        for case let action as UIAction in menu.children where action.state == .on {
            return action.title
        }
        return ""
        #endif
    }

    // for tests: choose an item the way a person does, the control first and then its own report of the choice
    static func choose(_ handle: Any, _ value: String) {
        onMain {
            let node = node(handle)
            #if canImport(AppKit)
            if let popUp = node.view as? NSPopUpButton {
                popUp.selectItem(withTitle: value)
                popUp.sendAction(popUp.action, to: popUp.target)
            }
            #endif
            #if canImport(UIKit)
            // a menu item cannot be tapped from code: the selection is made as the menu makes it, and its report sent
            setChoice(node, value)
            node.fire("change")
            #endif
        }
    }

    // a slider's position as the control holds it, snapped to its `step` as a web range input is, and written the way
    // the web writes a number: `40`, never `40.0`
    private static func rangeValue(_ node: TermNode) -> String {
        #if canImport(AppKit)
        let raw = (node.view as? NSSlider)?.doubleValue ?? 0
        #else
        let raw = Double((node.view as? UISlider)?.value ?? 0)
        #endif
        let step = Double(node.attributes.first { $0.name == "step" }?.value ?? "") ?? 0
        let snapped = step > 0 ? (raw / step).rounded() * step : raw
        let tidy = (snapped * 1_000_000).rounded() / 1_000_000
        return tidy == tidy.rounded() ? String(Int(tidy)) : String(tidy)
    }

    static func getValue(_ handle: Any) -> String {
        onMain {
            let node = node(handle)
            if node.kind == .range {
                return rangeValue(node)
            }
            if node.kind == .choice {
                return choiceValue(node)
            }
            #if canImport(AppKit)
            if let field = node.view as? NSTextField, node.kind == .field {
                return field.stringValue
            }
            #endif
            #if canImport(UIKit)
            if let field = node.view as? UITextField {
                return field.text ?? ""
            }
            #endif
            return node.value
        }
    }

    static func setValue(_ handle: Any, _ value: String) {
        onMain {
            let node = node(handle)
            node.value = value
            if node.kind == .choice {
                setChoice(node, value)
                return
            }
            if node.kind == .range, let number = Double(value) {
                #if canImport(AppKit)
                (node.view as? NSSlider)?.doubleValue = number
                #endif
                #if canImport(UIKit)
                (node.view as? UISlider)?.setValue(Float(number), animated: false)
                #endif
                return
            }
            // a field that already holds the text is left alone: rewriting it moves the cursor to the end and throws away
            // an input method's half-composed character, and the face input writes its signal back after every keystroke
            // (native-dom-0026)
            #if canImport(AppKit)
            if let field = node.view as? NSTextField, node.kind == .field, field.stringValue != value {
                field.stringValue = value
            }
            #endif
            #if canImport(UIKit)
            if let field = node.view as? UITextField, field.text != value {
                field.text = value
            }
            #endif
        }
    }

    // for tests: type into a field the way a person does, the field's text first and then its own report of the edit
    static func type(_ handle: Any, _ text: String) {
        onMain {
            let node = node(handle)
            #if canImport(AppKit)
            if let field = node.view as? NSTextField {
                field.stringValue = text
                (field.delegate as? TermFieldDelegate)?.controlTextDidChange(Notification(name: NSControl.textDidChangeNotification, object: field))
            }
            #endif
            #if canImport(UIKit)
            if let field = node.view as? UITextField {
                field.text = text
                field.sendActions(for: .editingChanged)
            }
            #endif
        }
    }

    // ---- back (native-navigation-0007): the platform's own way back reaches the app's navigation ----
    //
    // macOS: Go > Back, ⌘[, a menu item whose key equivalent AppKit dispatches. iOS: a swipe in from the left edge, a
    // UIScreenEdgePanGestureRecognizer on the root. The handler answers whether the app's navigation took it.

    private static var backAction: TermAction?
    #if canImport(UIKit)
    private static var backSwipe: UIScreenEdgePanGestureRecognizer?
    #endif

    static func onBack(_ handler: @escaping () -> Bool) {
        onMain {
            let action = TermAction { _ = handler() }
            backAction = action
            #if canImport(AppKit)
            let app = NSApplication.shared
            let menu = app.mainMenu ?? NSMenu()
            let go = NSMenuItem(title: "Go", action: nil, keyEquivalent: "")
            let items = NSMenu(title: "Go")
            let back = NSMenuItem(title: "Back", action: #selector(TermAction.fire), keyEquivalent: "[")
            back.keyEquivalentModifierMask = .command
            back.target = action
            items.addItem(back)
            go.submenu = items
            menu.addItem(go)
            app.mainMenu = menu
            #else
            guard let view = root?.view else { return }
            let swipe = UIScreenEdgePanGestureRecognizer(target: action, action: #selector(TermAction.fire))
            swipe.edges = .left
            view.addGestureRecognizer(swipe)
            backSwipe = swipe
            #endif
        }
    }

    // for tests: the person goes back. macOS: a ⌘[ key event through the menu bar's key-equivalent dispatch, AppKit's
    // own route. iOS: the edge swipe's own action, since a test cannot synthesize the touches of a swipe
    static func pressBack() {
        onMain {
            #if canImport(AppKit)
            guard let event = NSEvent.keyEvent(
                with: .keyDown, location: .zero, modifierFlags: .command, timestamp: 0,
                windowNumber: window?.windowNumber ?? 0, context: nil, characters: "[",
                charactersIgnoringModifiers: "[", isARepeat: false, keyCode: 33
            ) else { return }
            _ = NSApplication.shared.mainMenu?.performKeyEquivalent(with: event)
            #else
            if backSwipe != nil {
                backAction?.fire()
            }
            #endif
        }
    }

    // ---- keys (swiftui-target-0003): every key pressed in the window, named as KeyboardEvent.key names it ----
    //
    // macOS: a local key-down monitor, installed with the first listener. iOS: the root controller's `pressesBegan`,
    // which a hardware keyboard reaches through the responder chain. Both hand each listener the key's web name

    private static var keyListeners: [(number: Int, run: (String) -> Void)] = []
    private static var nextKeyListener = 0
    #if canImport(AppKit)
    private static var keyMonitor: Any?
    #endif

    static func listenKey(_ handler: @escaping (String) -> Void) -> Int {
        onMain {
            nextKeyListener += 1
            keyListeners.append((number: nextKeyListener, run: handler))
            #if canImport(AppKit)
            if keyMonitor == nil {
                keyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
                    deliverKey(keyName(event))
                    return event
                }
            }
            #endif
            return nextKeyListener
        }
    }

    static func dropKey(_ number: Int) {
        onMain {
            keyListeners.removeAll { $0.number == number }
        }
    }

    static func deliverKey(_ name: String) {
        guard !name.isEmpty else { return }
        for listener in keyListeners {
            listener.run(name)
        }
    }

    // the web's names for the keys that are not characters, by the platform's key code
    #if canImport(AppKit)
    private static let KEY_NAMES: [UInt16: String] = [
        53: "Escape", 36: "Enter", 76: "Enter", 48: "Tab", 51: "Backspace",
        123: "ArrowLeft", 124: "ArrowRight", 125: "ArrowDown", 126: "ArrowUp",
    ]

    static func keyName(_ event: NSEvent) -> String {
        KEY_NAMES[event.keyCode] ?? event.charactersIgnoringModifiers ?? ""
    }
    #endif
    #if canImport(UIKit)
    static func keyName(_ key: UIKey) -> String {
        switch key.keyCode {
        case .keyboardEscape: return "Escape"
        case .keyboardReturnOrEnter, .keypadEnter: return "Enter"
        case .keyboardTab: return "Tab"
        case .keyboardDeleteOrBackspace: return "Backspace"
        case .keyboardLeftArrow: return "ArrowLeft"
        case .keyboardRightArrow: return "ArrowRight"
        case .keyboardDownArrow: return "ArrowDown"
        case .keyboardUpArrow: return "ArrowUp"
        default: return key.charactersIgnoringModifiers
        }
    }
    #endif

    // for tests: a key pressed. macOS: a key-down event posted to the app's queue, which the monitor sees as it would a
    // person's. iOS: the name delivered as the root controller would deliver it, since a test cannot make a UIPress
    static func typeKey(_ name: String) {
        onMain {
            #if canImport(AppKit)
            let code = KEY_NAMES.first { $0.value == name }?.key ?? 0
            let characters = KEY_NAMES.values.contains(name) ? "" : name
            guard let event = NSEvent.keyEvent(
                with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0,
                windowNumber: window?.windowNumber ?? 0, context: nil, characters: characters,
                charactersIgnoringModifiers: characters, isARepeat: false, keyCode: code
            ) else { return }
            NSApplication.shared.postEvent(event, atStart: false)
            #else
            deliverKey(name)
            #endif
        }
    }

    // for tests: how many nodes are alive (reactive-bridge-0005). Swift frees a node the moment nothing holds it
    static func liveNodes() -> Int {
        onMain {
            TermNode.live
        }
    }

    static func measureWidth(_ handle: Any) -> Int {
        onMain {
            Int(node(handle).view.frame.width)
        }
    }

    // ---- the app around the tree ----

    // a window whose content is a new root container, returned as the node to mount into. On iOS the window is
    // built when the app launches; the root is ready at once either way. It is pinned to the window's safe area on four
    // edges (the content view on macOS) and holds a trailing rest spacer for the free height (D021)
    // the window's root once `open-root` made it: what `page-body` answers in a native app, as a page's body is its
    // document's (native-dom-0014: a page written for the web mounts on it unchanged)
    static var root: TermNode?

    static func pageBody() -> Any {
        onMain {
            root ?? make("main", "")
        }
    }

    // run an ASYNC body once the app is running and its window exists: a page's `boot` awaits its data before it mounts
    // An async Term task is `async throws` on Swift (a raise in it reaches whoever waits on it), so the body is taken as
    // one. A raise nothing in the body handled ends the program, as one out of `main` does, saying what it was
    static func launch(_ body: @escaping () async throws -> Void) {
        onMain {
            afterLaunch {
                Task { @MainActor in
                    do {
                        try await body()
                    } catch {
                        FileHandle.standardError.write("\(error)\n".data(using: .utf8)!)
                        exit(1)
                    }
                }
            }
        }
    }

    static func openRoot(_ title: String, _ width: Int, _ height: Int) -> Any {
        onMain {
            let root = make("main", "")
            nativeView.root = root
            #if canImport(AppKit)
            let app = NSApplication.shared
            if app.delegate == nil {
                // a test window (TERM_WINDOW_AWAY) is an accessory: no Dock icon, and it never becomes the active app
                app.setActivationPolicy(windowAway ? .accessory : .regular)
                app.delegate = delegate
            }
            let window = NSWindow(
                contentRect: NSRect(x: 0, y: 0, width: CGFloat(width), height: CGFloat(height)),
                styleMask: [.titled, .closable, .miniaturizable, .resizable],
                backing: .buffered,
                defer: false
            )
            window.title = title
            window.isReleasedWhenClosed = false
            window.delegate = windowDelegate
            let content = NSView(frame: window.contentLayoutRect)
            root.view.translatesAutoresizingMaskIntoConstraints = false
            content.addSubview(root.view)
            // the root IS the content view: four edges, no inset of the host's own (D021). A screen draws its own gutter
            NSLayoutConstraint.activate([
                root.view.topAnchor.constraint(equalTo: content.topAnchor),
                root.view.leadingAnchor.constraint(equalTo: content.leadingAnchor),
                root.view.trailingAnchor.constraint(equalTo: content.trailingAnchor),
                root.view.bottomAnchor.constraint(equalTo: content.bottomAnchor),
            ])
            window.contentView = content
            if windowAway {
                window.setFrameOrigin(awayOrigin())
            } else {
                window.center()
            }
            self.window = window
            #endif
            #if canImport(UIKit)
            TermViewAppDelegate.pendingRoot = root
            TermViewAppDelegate.pendingTitle = title
            #endif
            return root
        }
    }

    // run `body` once the app is running and its window exists
    static func afterLaunch(_ body: @escaping () -> Void) {
        onMain {
            #if canImport(AppKit)
            DispatchQueue.main.async(execute: body)
            #endif
            #if canImport(UIKit)
            TermViewAppDelegate.afterLaunch.append(body)
            #endif
        }
    }

    // put the window on screen and in front. A test window (TERM_WINDOW_AWAY) is ordered in without taking the keyboard
    // or activating the app, so a run never steals focus from whoever is typing
    static func show() {
        onMain {
            #if canImport(AppKit)
            if windowAway {
                window?.orderFrontRegardless()
            } else {
                window?.makeKeyAndOrderFront(nil)
                NSApplication.shared.activate(ignoringOtherApps: true)
            }
            #endif
        }
    }

    #if canImport(AppKit)
    // TERM_WINDOW_AWAY: the test harnesses set it, so a test app's window opens past the right edge of every screen and
    // never takes focus. A window there is still laid out, drawn, clicked and snapshotted. Unset, nothing changes
    static let windowAway = ProcessInfo.processInfo.environment["TERM_WINDOW_AWAY"] != nil

    // just past the right edge of the rightmost screen, at its bottom
    static func awayOrigin() -> NSPoint {
        let right = NSScreen.screens.map { $0.frame.maxX }.max() ?? 0
        let bottom = NSScreen.screens.map { $0.frame.minY }.min() ?? 0
        return NSPoint(x: right + 200, y: bottom)
    }
    #endif

    // hand the process to the toolkit. Returns only when the app quits
    static func run() {
        onMain {
            setvbuf(stdout, nil, _IONBF, 0)
            #if canImport(AppKit)
            NSApplication.shared.run()
            #endif
            #if canImport(UIKit)
            _ = UIApplicationMain(CommandLine.argc, CommandLine.unsafeArgv, nil, NSStringFromClass(TermViewAppDelegate.self))
            #endif
        }
    }

    static func exit(_ status: Int) {
        onMain {
            print("native-view exit \(status)")
            Foundation.exit(Int32(status))
        }
    }

    // ---- what a test, or a person, does to the tree and sees of it ----

    static func childAt(_ handle: Any, _ index: Int) -> Any {
        onMain {
            node(handle).children[index]
        }
    }

    // a line to standard output, which is unbuffered once `run` starts
    static func say(_ text: String) {
        onMain {
            print(text)
        }
    }

    // press a control the way a person would: the platform's own click, so the platform's own action runs
    static func press(_ handle: Any) {
        onMain {
            let node = node(handle)
            #if canImport(AppKit)
            if let button = node.view as? NSButton {
                button.performClick(nil)
                return
            }
            #endif
            #if canImport(UIKit)
            if let button = node.view as? UIButton {
                button.sendActions(for: .touchUpInside)
                return
            }
            #endif
            #if canImport(AppKit)
            if let control = node.view as? NSSwitch {
                control.performClick(nil)
                return
            }
            #endif
            #if canImport(UIKit)
            // a tap flips the switch and then reports it, in that order
            if let control = node.view as? UISwitch {
                control.setOn(!control.isOn, animated: false)
                control.sendActions(for: .valueChanged)
                return
            }
            #endif
            node.fire("click")
        }
    }

    // for tests: move a slider the way a finger does, the control first and then its own report of the move
    static func slide(_ handle: Any, _ value: String) {
        onMain {
            let node = node(handle)
            guard let number = Double(value) else { return }
            #if canImport(AppKit)
            if let slider = node.view as? NSSlider {
                slider.doubleValue = number
                slider.sendAction(slider.action, to: slider.target)
            }
            #endif
            #if canImport(UIKit)
            if let slider = node.view as? UISlider {
                slider.setValue(Float(number), animated: false)
                slider.sendActions(for: .valueChanged)
            }
            #endif
        }
    }

    // the tree as HTML, READ BACK FROM THE PLATFORM VIEWS: a button's text is its title as the toolkit holds it and a
    // label's is its string, so this proves the views were updated, not only the model beside them
    static func serialize(_ handle: Any) -> String {
        onMain {
            let node = node(handle)
            switch node.kind {
            case .text:
                #if canImport(AppKit)
                return (node.view as? NSTextField)?.stringValue ?? ""
                #else
                return (node.view as? UILabel)?.text ?? ""
                #endif
            case .inline:
                if node.isInlineText {
                    #if canImport(AppKit)
                    let drawn = (node.view as? NSTextField)?.attributedStringValue.string ?? ""
                    #else
                    let drawn = (node.view as? UILabel)?.attributedText?.string ?? (node.view as? UILabel)?.text ?? ""
                    #endif
                    if drawn.isEmpty && !node.textContent.isEmpty {
                        return "<\(node.tag)></\(node.tag)>"
                    }
                    return "<\(node.tag)>\(serializeInlineChildren(node))</\(node.tag)>"
                }
                let installed = node.children.filter { $0.view.superview === node.view }
                return "<\(node.tag)>\(installed.map { serialize($0) }.joined())</\(node.tag)>"
            case .button:
                if node.isRichButton, let content = node.buttonContent {
                    let installed = node.children.filter { $0.view.superview === content }
                    return "<button>\(installed.map { serialize($0) }.joined())</button>"
                }
                #if canImport(AppKit)
                let title = (node.view as? NSButton)?.title ?? ""
                #else
                // what the button DRAWS, not the title it was asked to show: those two differed while a title animated
                let title = (node.view as? UIButton)?.titleLabel?.text ?? ""
                #endif
                return "<button>\(title)</button>"
            case .field:
                return "<\(node.tag) value=\"\(getValue(node))\"></\(node.tag)>"
            case .toggle:
                #if canImport(AppKit)
                let on = (node.view as? NSSwitch)?.state == .on
                #else
                let on = (node.view as? UISwitch)?.isOn ?? false
                #endif
                return "<switch checked=\"\(on)\"></switch>"
            case .range:
                return "<slider value=\"\(rangeValue(node))\"></slider>"
            case .choice:
                return "<select value=\"\(choiceValue(node))\"></select>"
            case .sheet:
                let shown = node.children.filter { $0.view.superview === node.view }
                return "<sheet open=\"\(presented(node))\">\(shown.map { serialize($0) }.joined())</sheet>"
            case .container:
                let installed = node.children.filter { $0.view.superview === node.view }
                return "<\(node.tag)>\(installed.map { serialize($0) }.joined())</\(node.tag)>"
            case .image:
                // read off the view: the picture it holds, in pixels, and the label the platform reads aloud
                return "<img alt=\"\(label(node))\" size=\"\(pixels(node))\"></img>"
            case .divider:
                return "<hr></hr>"
            case .scroll:
                // the content's laid-out size, so a reader can see it is larger than the frame that scrolls it
                #if canImport(AppKit)
                node.view.window?.contentView?.layoutSubtreeIfNeeded()
                let extent = (node.view as? NSScrollView)?.documentView?.frame.size ?? .zero
                #else
                node.view.window?.layoutIfNeeded()
                let extent = (node.view as? UIScrollView)?.contentSize ?? .zero
                #endif
                let installed = node.children.filter { $0.view.superview === node.box }
                return "<scroll extent=\"\(Int(extent.width.rounded())),\(Int(extent.height.rounded()))\">\(installed.map { serialize($0) }.joined())</scroll>"
            case .hosted:
                // the SwiftUI view's name and its laid-out size, read off the hosting view: a size above zero is SwiftUI
                // having drawn something there
                #if canImport(AppKit)
                node.view.window?.contentView?.layoutSubtreeIfNeeded()
                #else
                node.view.window?.layoutIfNeeded()
                #endif
                let hosting = (node.view as? TermStack)?.arrangedSubviews.first?.frame.size ?? .zero
                return "<swiftui name=\"\(hostedName(node))\" size=\"\(Int(hosting.width.rounded())),\(Int(hosting.height.rounded()))\"></swiftui>"
            }
        }
    }

    private static func serializeInlineChildren(_ node: TermNode) -> String {
        node.children.map { child in
            if child.kind == .text {
                return child.text
            }
            if child.isInlineText {
                return "<\(child.tag)>\(serializeInlineChildren(child))</\(child.tag)>"
            }
            return serialize(child)
        }.joined()
    }

    // a PNG of the window's content as drawn
    static func snapshot(_ path: String) {
        onMain {
            #if canImport(AppKit)
            guard let content = window?.contentView else { return }
            // let the platform's own animations land first: NSSwitch slides its knob after a click, and a capture taken at
            // once showed the knob still on the left of a switch that read `on` (2026-10-02)
            RunLoop.current.run(until: Date().addingTimeInterval(0.6))
            content.layoutSubtreeIfNeeded()
            guard let bitmap = content.bitmapImageRepForCachingDisplay(in: content.bounds) else { return }
            content.cacheDisplay(in: content.bounds, to: bitmap)
            if let png = bitmap.representation(using: .png, properties: [:]) {
                try? png.write(to: URL(fileURLWithPath: path))
            }
            #endif
            #if canImport(UIKit)
            // the window itself, so a presented sheet is in the picture (D021)
            guard let view = window else { return }
            let renderer = UIGraphicsImageRenderer(bounds: view.bounds)
            let png = renderer.pngData { _ in view.drawHierarchy(in: view.bounds, afterScreenUpdates: true) }
            try? png.write(to: URL(fileURLWithPath: path))
            #endif
        }
    }
}
