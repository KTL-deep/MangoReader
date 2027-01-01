package ru.ktl.mangoreader

import android.app.Activity
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.security.MessageDigest
import kotlin.concurrent.thread

@InvokeArg
class ReaderUpdateArgs {
    var path: String = ""
    var version: String = ""
    var sha256: String = ""
    var size: Long = 0
}

// Dedicated provider grants only the verified update staging directory.
class ReaderUpdateFileProvider : FileProvider()

@TauriPlugin
class ReaderUpdatePlugin(private val activity: Activity): Plugin(activity) {
    companion object {
        private const val PACKAGE = "ru.ktl.mangoreader"
        private const val CERT = "7a94fae1699e5a90320a0a357ef10d444c312b0d24892f5d3d0ad26a7afe1e48"
        private const val MAX_SIZE = 128L * 1024 * 1024
        private val VERSION = Regex("^(0|[1-9][0-9]{0,8})\\.(0|[1-9][0-9]{0,8})\\.(0|[1-9][0-9]{0,8})$")
        private val HASH = Regex("^[a-f0-9]{64}$")
        private val NONCE = Regex("^[a-f0-9]{32}$")
    }
    private data class Verified(val path: String, val version: String, val sha: String, val size: Long, val modified: Long)
    @Volatile private var prepared: Verified? = null
    private fun updates(): File = File(activity.cacheDir, "reader-updates").canonicalFile
    private fun status(value: String): JSObject = JSObject().apply { put("status", value) }
    private fun hex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it.toInt() and 0xff) }
    private fun validatedFile(args: ReaderUpdateArgs): File {
        require(VERSION.matches(args.version) && HASH.matches(args.sha256) && args.size in 1..MAX_SIZE)
        require(activity.packageName == PACKAGE && Build.SUPPORTED_ABIS.contains("arm64-v8a"))
        val file = File(args.path).canonicalFile
        val dir = file.parentFile ?: throw IllegalArgumentException()
        require(dir.parentFile == updates() && NONCE.matches(dir.name))
        require(file.name == "MangoReader-${args.version}-Android.apk")
        require(file.isFile && file.length() == args.size)
        return file
    }
    @Suppress("DEPRECATION")
    private fun flags(): Int =
        if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
    @Suppress("DEPRECATION")
    private fun signer(info: PackageInfo): String {
        val certs = if (Build.VERSION.SDK_INT >= 28) info.signingInfo?.apkContentsSigners else info.signatures
        require(certs != null && certs.size == 1)
        return hex(MessageDigest.getInstance("SHA-256").digest(certs[0].toByteArray()))
    }
    @Suppress("DEPRECATION")
    private fun versionCode(info: PackageInfo): Long =
        if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()
    private fun checkPackage(file: File, args: ReaderUpdateArgs) {
        val pm = activity.packageManager
        @Suppress("DEPRECATION")
        val current = pm.getPackageInfo(PACKAGE, flags())
        @Suppress("DEPRECATION")
        val archive = pm.getPackageArchiveInfo(file.absolutePath, flags()) ?: throw IllegalArgumentException()
        require(current.packageName == PACKAGE && archive.packageName == PACKAGE)
        require(signer(current) == CERT && signer(archive) == CERT)
        require(archive.versionName == args.version && versionCode(archive) > versionCode(current))
        val application = archive.applicationInfo ?: throw IllegalArgumentException()
        require(application.flags and ApplicationInfo.FLAG_DEBUGGABLE == 0)
    }
    private fun checkDigest(file: File, args: ReaderUpdateArgs) {
        val sum = MessageDigest.getInstance("SHA-256")
        var count = 0L
        file.inputStream().use { input ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val n = input.read(buffer)
                if (n < 0) break
                count += n
                require(count <= args.size)
                sum.update(buffer, 0, n)
            }
        }
        require(count == args.size && hex(sum.digest()) == args.sha256)
    }
    private fun canInstall(): Boolean = Build.VERSION.SDK_INT < 26 || activity.packageManager.canRequestPackageInstalls()
    @Command fun cacheRoot(invoke: Invoke) {
        try {
            invoke.resolve(JSObject().apply { put("path", activity.cacheDir.canonicalPath) })
        } catch (_: Exception) { invoke.reject("Папка обновлений недоступна.") }
    }
    // Verification is deliberately separate from opening the installer, so
    // Rust can honour cancellation after expensive signature/file checks.
    @Command fun verify(invoke: Invoke) {
        prepared = null
        val args = try { invoke.parseArgs(ReaderUpdateArgs::class.java) } catch (_: Exception) {
            invoke.reject("Некорректное обновление."); return
        }
        thread(start = true, isDaemon = true, name = "reader-update-verify") {
            try {
                val file = validatedFile(args)
                checkDigest(file, args)
                checkPackage(file, args)
                prepared = Verified(file.canonicalPath, args.version, args.sha256, args.size, file.lastModified())
                invoke.resolve(status(if (canInstall()) "ready" else "permission-required"))
            } catch (_: Exception) {
                prepared = null
                invoke.reject("APK не прошёл проверку пакета, версии или подписи.")
            }
        }
    }
    @Command fun launch(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(ReaderUpdateArgs::class.java)
            val file = validatedFile(args)
            val verified = prepared ?: throw IllegalArgumentException()
            prepared = null
            require(verified == Verified(file.canonicalPath, args.version, args.sha256, args.size, file.lastModified()))
            require(canInstall())
            activity.runOnUiThread {
                try {
                    require(!activity.isFinishing && !activity.isDestroyed)
                    val uri = FileProvider.getUriForFile(activity, "$PACKAGE.updates.fileprovider", file)
                    val intent = Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    // The handoff must be an actual system APK installer, not
                    // a third-party handler or the generic ResolverActivity.
                    @Suppress("DEPRECATION")
                    val info = activity.packageManager.resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo
                        ?: throw IllegalStateException()
                    require(info.packageName != "android" && info.packageName != PACKAGE && info.exported &&
                        (info.applicationInfo.flags and (ApplicationInfo.FLAG_SYSTEM or ApplicationInfo.FLAG_UPDATED_SYSTEM_APP)) != 0)
                    intent.setClassName(info.packageName, info.name)
                    activity.startActivity(intent)
                    invoke.resolve(status("installer-opened"))
                } catch (_: Exception) { invoke.reject("Не найден безопасный системный установщик Android.") }
            }
        } catch (_: Exception) { invoke.reject("Подготовленное обновление больше недействительно.") }
    }
    @Command fun openSettings(invoke: Invoke) {
        if (Build.VERSION.SDK_INT < 26 || prepared == null || canInstall()) {
            invoke.resolve(JSObject().apply { put("opened", false) }); return
        }
        activity.runOnUiThread {
            try {
                require(!activity.isFinishing && !activity.isDestroyed)
                val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$PACKAGE"))
                @Suppress("DEPRECATION")
                val info = activity.packageManager.resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo
                    ?: throw IllegalStateException()
                require((info.applicationInfo.flags and (ApplicationInfo.FLAG_SYSTEM or ApplicationInfo.FLAG_UPDATED_SYSTEM_APP)) != 0)
                intent.setClassName(info.packageName, info.name)
                activity.startActivity(intent)
                invoke.resolve(JSObject().apply { put("opened", true) })
            } catch (_: Exception) { invoke.reject("Не удалось открыть системные настройки установки.") }
        }
    }
}
