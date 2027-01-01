package ru.ktl.mangoreader
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
@TauriPlugin
class PowerPlugin(private val activity: Activity): Plugin(activity) {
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
