package ru.ktl.mangoreader
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
@InvokeArg
class BrightnessArgs { var percent: Int? = null }
@InvokeArg
class KeepAwakeArgs { var enabled: Boolean = false }
@TauriPlugin
class PowerPlugin(private val activity: Activity): Plugin(activity) {
    @Command fun brightness(invoke: Invoke) {
        val percent = try { invoke.parseArgs(BrightnessArgs::class.java).percent }
        catch (_: Exception) { invoke.reject("Некорректная яркость"); return }
        if (percent != null && percent !in 5..100) { invoke.reject("Некорректная яркость"); return }
        activity.runOnUiThread {
            try {
                val params=activity.window.attributes
                params.screenBrightness=percent?.let { it / 100f } ?: android.view.WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
                activity.window.attributes=params
                invoke.resolve(JSObject())
            } catch (_: Exception) { invoke.reject("Яркость окна недоступна") }
        }
    }
    @Command fun keepAwake(invoke: Invoke) {
        val enabled = try { invoke.parseArgs(KeepAwakeArgs::class.java).enabled }
        catch (_: Exception) { invoke.reject("Некорректный режим экрана"); return }
        activity.runOnUiThread {
            try {
                val result = JSObject()
                result.put("active", (activity as? MainActivity)?.setReaderKeepAwake(enabled) ?: false)
                invoke.resolve(result)
            } catch (_: Exception) { invoke.reject("Режим экрана недоступен") }
        }
    }
    @Command fun level(invoke: Invoke) {
        val state = activity.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val present = state?.getBooleanExtra(BatteryManager.EXTRA_PRESENT, false) ?: false
        val level = state?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale = state?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
        val result=JSObject()
        if(present && level>=0 && scale>0 && level<=scale) result.put("percent", (100.0*level/scale).toInt())
        invoke.resolve(result)
    }
}
