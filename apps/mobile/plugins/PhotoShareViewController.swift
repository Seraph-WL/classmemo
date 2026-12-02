import UIKit
import UniformTypeIdentifiers

// Use the system's share-extension lifetime. The containing app may be closed.
final class ShareIntoViewController: UIViewController {
  private let status = UILabel()
  private var started = false
  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground
    status.text = "正在收下照片…"
    status.textAlignment = .center
    status.numberOfLines = 0
    status.frame = view.bounds.insetBy(dx: 20, dy: 12)
    status.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.addSubview(status)
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    guard !started else { return }
    started = true
    let providers = (extensionContext?.inputItems as? [NSExtensionItem] ?? []).flatMap { $0.attachments ?? [] }
    receive(providers[...], saved: 0, failures: [])
  }

  private func receive(_ providers: ArraySlice<NSItemProvider>, saved: Int, failures: [String]) {
    guard let provider = providers.first else {
      if failures.isEmpty && saved > 0 {
        status.text = "已收下 \(saved) 张照片，可在 ClassMemo 的课堂记录中查看。"
        UIAccessibility.post(notification: .announcement, argument: status.text)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { self.extensionContext?.completeRequest(returningItems: nil) }
      } else {
        let message = "已收下 \(saved) 张。未保存的照片：\(failures.joined(separator: "、"))。请检查储存空间，单张照片须小于或等于 64 MiB。"
        let alert = UIAlertController(title: "照片未全部保存", message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "完成", style: .default) { _ in self.extensionContext?.completeRequest(returningItems: nil) })
        present(alert, animated: true)
      }
      return
    }
    let name = provider.suggestedName ?? "相册照片"
    guard let typeId = provider.registeredTypeIdentifiers.first(where: { UTType($0)?.conforms(to: .image) == true }) else {
      receive(providers.dropFirst(), saved: saved, failures: failures + [name]); return
    }
    provider.loadFileRepresentation(forTypeIdentifier: typeId) { url, _ in
      var success = false
      if let url { do { try self.stage(url, name: name, type: UTType(typeId)); success = true } catch {} }
      DispatchQueue.main.async {
        self.receive(providers.dropFirst(), saved: saved + (success ? 1 : 0), failures: success ? failures : failures + [name])
      }
    }
  }

  private func stage(_ url: URL, name: String, type: UTType?) throws {
    let fm = FileManager.default
    guard let group = fm.containerURL(forSecurityApplicationGroupIdentifier: "group.site.classmemo.mobile"),
          let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size > 0, size <= 64 * 1024 * 1024 else {
      throw NSError(domain: "PhotoInbox", code: 1)
    }
    var root = group.appendingPathComponent("SharedPhotos", isDirectory: true)
    try fm.createDirectory(at: root, withIntermediateDirectories: true)
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try root.setResourceValues(values)
    let id = UUID().uuidString.lowercased()
    let temporary = root.appendingPathComponent("." + id)
    try fm.createDirectory(at: temporary, withIntermediateDirectories: false)
    defer { try? fm.removeItem(at: temporary) }
    try fm.copyItem(at: url, to: temporary.appendingPathComponent("original"))
    let filename = URL(fileURLWithPath: name).lastPathComponent
    let actualType = UTType(filenameExtension: url.pathExtension) ?? type
    let meta = ["name": filename, "mimeType": actualType?.preferredMIMEType ?? "image/jpeg"]
    try JSONEncoder().encode(meta).write(to: temporary.appendingPathComponent("meta.json"))
    try fm.moveItem(at: temporary, to: root.appendingPathComponent(id))
  }
}
