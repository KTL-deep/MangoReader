package ru.ktl.mangoreader

import android.os.Bundle
import android.content.res.Configuration
import androidx.activity.enableEdgeToEdge
import androidx.activity.OnBackPressedCallback
import android.webkit.WebView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

class MainActivity : TauriActivity() {
  private var backInFlight = false
  private var readerWebView: WebView? = null
  private var readerResumed = false

  fun setReaderKeepAwake(enabled: Boolean): Boolean {
    val flag = android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
    val active = enabled && readerResumed && !isFinishing && !isDestroyed
    if (active) window.addFlags(flag) else window.clearFlags(flag)
    return !enabled || active
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    readerWebView = webView
    webView.overScrollMode = android.view.View.OVER_SCROLL_NEVER
    if (android.os.Build.VERSION.SDK_INT >= 26) webView.defaultFocusHighlightEnabled = false
    updateSafeTop()
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        if (backInFlight) return
        backInFlight = true
        webView.evaluateJavascript("typeof window.mangoAndroidBack === 'function' && window.mangoAndroidBack() === true") { result ->
          backInFlight = false
          if (isFinishing || isDestroyed || result == "true") return@evaluateJavascript
          // The library has no modal/menu to dismiss; use Android's usual back action.
          isEnabled = false
          try { onBackPressedDispatcher.onBackPressed() }
          finally { isEnabled = true }
        }
      }
    })
  }

  private fun updateSafeTop() {
    val web = readerWebView ?: return
    web.post {
      val insets = ViewCompat.getRootWindowInsets(window.decorView)
      val top = insets?.getInsetsIgnoringVisibility(
        WindowInsetsCompat.Type.statusBars() or WindowInsetsCompat.Type.displayCutout()
      )?.top ?: 0
      val dp = top / resources.displayMetrics.density
      web.evaluateJavascript("document.documentElement?.style.setProperty('--android-safe-top','${dp}px')", null)
    }
  }

  override fun onWebViewHistoryChanged(webView: WebView) {
    super.onWebViewHistoryChanged(webView)
    updateSafeTop()
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    applyFullscreen()
  }

  private fun applyFullscreen() {
    val controller = WindowCompat.getInsetsController(window, window.decorView)
    controller.systemBarsBehavior =
      WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    controller.hide(WindowInsetsCompat.Type.statusBars())
    updateSafeTop()
    // Keep navigation bar / gestures and transient notification access.
  }

  private fun notifyReaderLifecycle(event: String) {
    readerWebView?.evaluateJavascript("window.dispatchEvent(new Event('$event'))", null)
  }

  override fun onResume() {
    super.onResume()
    readerResumed = true
    applyFullscreen()
    notifyReaderLifecycle("mango-native-foreground")
  }

  override fun onPause() {
    readerResumed = false
    setReaderKeepAwake(false)
    notifyReaderLifecycle("mango-native-background")
    // This is a per-window override, never a system brightness change.
    val params=window.attributes
    params.screenBrightness=android.view.WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
    window.attributes=params
    WindowCompat.getInsetsController(window, window.decorView)
      .show(WindowInsetsCompat.Type.statusBars())
    super.onPause()
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    applyFullscreen()
  }
}
