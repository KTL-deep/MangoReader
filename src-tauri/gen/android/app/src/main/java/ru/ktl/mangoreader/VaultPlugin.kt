package ru.ktl.mangoreader
import android.app.Activity
import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

@InvokeArg
class VaultArgs { var payload: String = "" }

@TauriPlugin
class VaultPlugin(private val activity: Activity): Plugin(activity) {
    private val alias = "ru.ktl.mangoreader.dav.aes.v1"
    private val storage = activity.getSharedPreferences("mango_dav_protected_v1", Context.MODE_PRIVATE)
    private fun store() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    private fun key(create: Boolean): SecretKey {
        val ks = store()
        val existing = ks.getKey(alias, null) as? SecretKey
        if(existing != null) return existing
        if(!create) throw IllegalStateException()
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256).setRandomizedEncryptionRequired(true).build())
        return generator.generateKey()
    }
    @Command fun save(invoke: Invoke) {
        try {
            val value=invoke.parseArgs(VaultArgs::class.java).payload
            require(value.toByteArray(Charsets.UTF_8).size <= 8192)
            val cipher=Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE,key(true))
            val ciphertext=cipher.doFinal(value.toByteArray(Charsets.UTF_8))
            val sealed=Base64.encodeToString(cipher.iv,Base64.NO_WRAP)+"."+Base64.encodeToString(ciphertext,Base64.NO_WRAP)
            check(storage.edit().putString("sealed",sealed).commit())
            invoke.resolve(JSObject())
        } catch (_:Exception){invoke.reject("Защищённое хранилище недоступно")}
    }
    @Command fun read(invoke: Invoke) {
        try {
            val sealed=storage.getString("sealed",null)
            val result=JSObject()
            if(sealed!=null) {
                val parts=sealed.split(".");require(parts.size==2)
                val iv=Base64.decode(parts[0],Base64.NO_WRAP);require(iv.size==12)
                val ciphertext=Base64.decode(parts[1],Base64.NO_WRAP);require(ciphertext.size<=8224)
                val cipher=Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.DECRYPT_MODE,key(false),GCMParameterSpec(128,iv))
                val plain=cipher.doFinal(ciphertext)
                try {result.put("payload",String(plain,Charsets.UTF_8))}finally{plain.fill(0)}
            }
            invoke.resolve(result)
        }catch(_:Exception){invoke.reject("Защищённое хранилище недоступно")}
    }
    @Command fun clear(invoke: Invoke) {
        try {
            check(storage.edit().remove("sealed").commit())
            val ks=store();if(ks.containsAlias(alias))ks.deleteEntry(alias)
            invoke.resolve(JSObject())
        }catch(_:Exception){invoke.reject("Защищённое хранилище недоступно")}
    }
}
