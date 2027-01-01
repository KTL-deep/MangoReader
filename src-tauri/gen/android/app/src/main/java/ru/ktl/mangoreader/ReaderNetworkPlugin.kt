package ru.ktl.mangoreader

import android.app.Activity
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.net.InetAddress
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

@InvokeArg
class ReaderNetworkArgs { var host: String = "" }

@TauriPlugin(permissions = [Permission(alias = "localNetwork", strings = ["android.permission.ACCESS_LOCAL_NETWORK"])])
class ReaderNetworkPlugin(private val activity: Activity): Plugin(activity) {
    private val permission = "android.permission.ACCESS_LOCAL_NETWORK"
    private fun granted(): Boolean = Build.VERSION.SDK_INT < 37 ||
        activity.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED
    private fun local(address: InetAddress): Boolean {
        val b = address.address
        val ula = b.size == 16 && (b[0].toInt() and 0xfe) == 0xfc
        val cgn = b.size == 4 && (b[0].toInt() and 0xff) == 100 && (b[1].toInt() and 0xc0) == 64
        return address.isSiteLocalAddress || address.isLinkLocalAddress || address.isLoopbackAddress ||
            address.isAnyLocalAddress || ula || cgn
    }
    @Command fun inspect(invoke: Invoke) {
        val host=invoke.parseArgs(ReaderNetworkArgs::class.java).host
        if(host.isBlank()||host.length>253){invoke.reject("Некорректный адрес");return}
        val done=AtomicBoolean(false)
        fun finish(route:String){
            if(done.compareAndSet(false,true)){
                val info=JSObject()
                info.put("route",route);info.put("permissionNeeded",Build.VERSION.SDK_INT>=37&&!granted())
                invoke.resolve(info)
            }
        }
        // DNS is only for the explicitly requested WebDAV hostname, never device discovery.
        Handler(Looper.getMainLooper()).postDelayed({finish("unknown")},4000)
        thread(start=true,isDaemon=true,name="reader-dav-resolve"){
            try{
                val addresses=InetAddress.getAllByName(host)
                val route=when{addresses.isEmpty()->"unknown";addresses.all{local(it)}->"local";addresses.any{local(it)}->"mixed";else->"public"}
                finish(route)
            }catch(_:Exception){finish("unknown")}
        }
    }
    @Command fun requestLocal(invoke: Invoke) {
        if(granted()){permissionResult(invoke);return}
        activity.runOnUiThread { requestPermissionForAlias("localNetwork",invoke,"permissionResult") }
    }
    @PermissionCallback fun permissionResult(invoke: Invoke) {
        val result=JSObject();result.put("granted",granted());invoke.resolve(result)
    }
}
