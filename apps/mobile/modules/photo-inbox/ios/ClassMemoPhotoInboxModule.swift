import ExpoModulesCore

public class ClassMemoPhotoInboxModule: Module {
  private func root() throws -> URL {
    guard let group = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.site.classmemo.mobile") else {
      throw NSError(domain: "ClassMemoPhotoInbox", code: 1)
    }
    let root = group.appendingPathComponent("SharedPhotos", isDirectory: true)
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    return root
  }

  public func definition() -> ModuleDefinition {
    Name("ClassMemoPhotoInbox")
    AsyncFunction("list") { () -> [[String: String]] in
      let dirs = try FileManager.default.contentsOfDirectory(at: self.root(), includingPropertiesForKeys: [.creationDateKey], options: [.skipsHiddenFiles])
      return try dirs.filter { UUID(uuidString: $0.lastPathComponent) != nil }.sorted {
        let a = try? $0.resourceValues(forKeys: [.creationDateKey]).creationDate
        let b = try? $1.resourceValues(forKeys: [.creationDateKey]).creationDate
        return (a ?? Date.distantPast) < (b ?? Date.distantPast)
      }.map { dir in
        var meta = try JSONDecoder().decode([String: String].self, from: Data(contentsOf: dir.appendingPathComponent("meta.json")))
        meta["id"] = dir.lastPathComponent
        meta["uri"] = dir.appendingPathComponent("original").absoluteString
        return meta
      }
    }
    AsyncFunction("acknowledge") { (id: String) in
      guard UUID(uuidString: id) != nil else { throw NSError(domain: "ClassMemoPhotoInbox", code: 2) }
      let dir = try self.root().appendingPathComponent(id)
      if FileManager.default.fileExists(atPath: dir.path) { try FileManager.default.removeItem(at: dir) }
    }
  }
}
