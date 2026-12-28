package expo.modules.callcapture

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.CallLog
import android.provider.DocumentsContract
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

private const val PICK_FOLDER = 7301

// Reads the phone's call log and the folder where the phone's own recorder saves calls. It records nothing itself.
class CallCaptureModule : Module() {
  private var pending: Promise? = null

  private val context: Context
    get() = appContext.reactContext ?: throw CodedException("The app is not ready yet.")

  override fun definition() = ModuleDefinition {
    Name("CallCapture")

    // The calls since a moment (milliseconds), newest first. Needs READ_CALL_LOG.
    AsyncFunction("getCalls") { since: Double ->
      if (context.checkSelfPermission(Manifest.permission.READ_CALL_LOG) != PackageManager.PERMISSION_GRANTED) {
        throw CodedException("The call log permission is not given.")
      }
      val out = mutableListOf<Map<String, Any>>()
      val columns = arrayOf(CallLog.Calls._ID, CallLog.Calls.NUMBER, CallLog.Calls.TYPE, CallLog.Calls.DATE, CallLog.Calls.DURATION)
      context.contentResolver.query(
        CallLog.Calls.CONTENT_URI, columns, "${CallLog.Calls.DATE} >= ?", arrayOf(since.toLong().toString()), "${CallLog.Calls.DATE} DESC"
      )?.use { c ->
        while (c.moveToNext() && out.size < 200) {
          val type = when (c.getInt(2)) {
            CallLog.Calls.OUTGOING_TYPE -> "outgoing"
            CallLog.Calls.INCOMING_TYPE -> "incoming"
            CallLog.Calls.MISSED_TYPE -> "missed"
            CallLog.Calls.REJECTED_TYPE -> "missed"
            else -> continue
          }
          out.add(mapOf("id" to c.getString(0), "number" to (c.getString(1) ?: ""), "type" to type,
            "date" to c.getLong(3).toDouble(), "duration" to c.getLong(4).toDouble()))
        }
      }
      out
    }

    // Ask the person to choose the recordings folder. Resolves with its address, or null when they back out.
    AsyncFunction("pickFolder") { promise: Promise ->
      val activity = appContext.currentActivity ?: throw CodedException("Open the app first.")
      pending?.resolve(null)
      pending = promise
      activity.startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), PICK_FOLDER)
    }

    OnActivityResult { _, payload ->
      if (payload.requestCode == PICK_FOLDER) {
        val uri = if (payload.resultCode == Activity.RESULT_OK) payload.data?.data else null
        if (uri != null) context.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        pending?.resolve(uri?.toString())
        pending = null
      }
    }

    // Audio files of the chosen folder changed between two moments, newest first.
    AsyncFunction("listRecordings") { folder: String, from: Double, to: Double ->
      val tree = Uri.parse(folder)
      val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
      val columns = arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME,
        DocumentsContract.Document.COLUMN_LAST_MODIFIED)
      val out = mutableListOf<Map<String, Any>>()
      context.contentResolver.query(children, columns, null, null, null)?.use { c ->
        while (c.moveToNext()) {
          val name = c.getString(1) ?: continue
          val changed = c.getLong(2)
          if (changed < from.toLong() || changed > to.toLong()) continue
          if (!name.lowercase().matches(Regex(".*\\.(mp3|wav|m4a|ogg|amr|aac|3gp|mp4)$"))) continue
          out.add(mapOf("uri" to DocumentsContract.buildDocumentUriUsingTree(tree, c.getString(0)).toString(),
            "name" to name, "modified" to changed.toDouble()))
        }
      }
      out.sortedByDescending { it["modified"] as Double }
    }

    // A copy the app can upload.
    AsyncFunction("copyToCache") { uri: String, name: String ->
      val target = File(context.cacheDir, "recording-" + name.replace(Regex("[^A-Za-z0-9._-]"), "_"))
      val source = context.contentResolver.openInputStream(Uri.parse(uri)) ?: throw CodedException("The recording cannot be read.")
      source.use { input -> target.outputStream().use { input.copyTo(it) } }
      Uri.fromFile(target).toString()
    }
  }
}
