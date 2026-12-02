package site.classmemo.inbox

import android.net.Uri
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONObject
import java.io.File
import java.util.UUID

class PhotoInboxModule : Module() {
  private fun root() = File(requireNotNull(appContext.reactContext).noBackupFilesDir, "shared-photos")

  override fun definition() = ModuleDefinition {
    Name("ClassMemoPhotoInbox")
    AsyncFunction("list") {
      root().listFiles().orEmpty().filter { !it.name.startsWith(".") }.sortedBy { it.lastModified() }.map { dir ->
        val meta = JSONObject(File(dir, "meta.json").readText())
        mapOf("id" to dir.name, "uri" to Uri.fromFile(File(dir, "original")).toString(),
          "name" to meta.getString("name"), "mimeType" to meta.getString("mimeType"))
      }
    }
    AsyncFunction("acknowledge") { id: String ->
      require(UUID.fromString(id).toString() == id)
      check(File(root(), id).deleteRecursively())
    }
  }
}
