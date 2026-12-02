package site.classmemo.inbox

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.OpenableColumns
import android.widget.ProgressBar
import org.json.JSONObject
import java.io.File
import java.util.UUID

class ReceivePhotosActivity : Activity() {
  @Suppress("DEPRECATION")
  override fun onCreate(state: Bundle?) {
    super.onCreate(state)
    val sources = when (intent.action) {
      Intent.ACTION_SEND -> listOfNotNull(intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
      Intent.ACTION_SEND_MULTIPLE -> intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty()
      else -> emptyList()
    }.ifEmpty {
      val clip = intent.clipData
      (0 until (clip?.itemCount ?: 0)).mapNotNull { clip?.getItemAt(it)?.uri }
    }.distinct()
    if (sources.isEmpty()) { finish(); return }
    setTitle("正在收下照片")
    setContentView(ProgressBar(this))
    // Keep a stable delivery ID if Android recreates the activity mid-copy.
    val batch = state?.getString("batch") ?: UUID.randomUUID().toString()
    deliveryId = batch
    Thread {
      var saved = 0
      for ((index, uri) in sources.withIndex()) {
        val id = UUID.nameUUIDFromBytes(("$batch/$index").toByteArray()).toString()
        try { stage(uri, id); saved++ } catch (_: Exception) { /* Other photos can still be saved. */ }
      }
      runOnUiThread {
        if (!isFinishing && !isDestroyed) {
          if (saved == sources.size) openWorkbench()
          else AlertDialog.Builder(this).setTitle("部分照片未能保存")
            .setMessage("已收下 ${saved} 张，另有 ${sources.size - saved} 张未保存。请检查剩余空间，并从相册重新分享未保存的照片。")
            .setPositiveButton("完成") { _, _ -> if (saved > 0) openWorkbench() else finish() }
            .setOnCancelListener { finish() }.show()
        }
      }
    }.start()
  }

  private var deliveryId: String? = null
  override fun onSaveInstanceState(state: Bundle) {
    super.onSaveInstanceState(state)
    state.putString("batch", deliveryId)
  }

  private fun stage(uri: Uri, id: String) {
    require(uri.scheme == "content")
    // Never read a caller-supplied URI using privileges the sender didn't grant.
    require(checkCallingOrSelfUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) == android.content.pm.PackageManager.PERMISSION_GRANTED)
    require(contentResolver.getType(uri)?.startsWith("image/") == true)
    val mime = requireNotNull(contentResolver.getType(uri))
    val name = contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
      if (it.moveToFirst()) it.getString(0) else null
    }?.substringAfterLast('/')?.substringAfterLast('\\')?.take(160) ?: "相册照片"
    val root = File(noBackupFilesDir, "shared-photos")
    val ready = File(root, id)
    if (ready.exists()) return
    val staging = File(root, ".${UUID.randomUUID()}")
    check(staging.mkdirs())
    try {
      requireNotNull(contentResolver.openInputStream(uri)).use { input ->
        File(staging, "original").outputStream().use { output ->
          val buf = ByteArray(65536)
          var total = 0L
          while (true) {
            val count = input.read(buf)
            if (count < 0) break
            total += count
            require(total <= 64L * 1024 * 1024)
            output.write(buf, 0, count)
          }
          require(total > 0)
        }
      }
      File(staging, "meta.json").writeText(JSONObject().put("name", name).put("mimeType", mime).toString())
      check(staging.renameTo(ready) || ready.exists())
    } finally { staging.deleteRecursively() }
  }

  private fun openWorkbench() {
    packageManager.getLaunchIntentForPackage(packageName)?.let {
      it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
      startActivity(it)
    }
    finish()
  }
}
