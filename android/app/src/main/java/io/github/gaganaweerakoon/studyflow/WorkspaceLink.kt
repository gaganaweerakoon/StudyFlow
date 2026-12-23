package io.github.gaganaweerakoon.studyflow

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import java.security.KeyStore
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal class ProtectedSettings(context: Context, name: String) {
    private val prefs = context.getSharedPreferences(name, Context.MODE_PRIVATE)
    private val alias = "studyflow-$name-v1"
    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance("AES", "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        }.generateKey()
    }

    fun save(value: JSONObject) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val encoded = cipher.iv + cipher.doFinal(value.toString().toByteArray())
        check(prefs.edit().putString("device", Base64.encodeToString(encoded, Base64.NO_WRAP)).commit())
    }
    fun read(): JSONObject? {
        val bytes = Base64.decode(prefs.getString("device", null) ?: return null, Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes, 0, 12))
        return JSONObject(String(cipher.doFinal(bytes, 12, bytes.size-12), Charsets.UTF_8))
    }
    fun clear() { check(prefs.edit().clear().commit()) }
}
internal class WorkspaceLink(context: Context) {
    private val store = ProtectedSettings(context,"lan")
    private fun save(value: JSONObject) = store.save(value)
    private fun read() = store.read()
    fun execute(input: JSONObject, work: WorkspaceRequest): JSONObject {
        work.checkActive()
        val action = input.getString("action")
        if (action == "forget") {
            work.whileActive { store.clear() }
            return JSONObject().put("removed", true)
        }
        if (action == "claim") {
            require(read() == null)
            val endpoint = JSONObject(input.getString("qr"))
            val token = (UUID.randomUUID().toString() + UUID.randomUUID().toString()).replace("-", "")
            val reply = LocalCompanion.request(endpoint.toString(), null,
                workspace = JSONObject().put("action", "workspace_claim").put("token", token), work = work)
            if (reply.optBoolean("paired") && reply.has("pairId")) {
                endpoint.remove("code")
                endpoint.remove("confirm")
                work.whileActive { save(endpoint.put("token", token).put("pairId", reply.getString("pairId"))) }
            } else if (reply.has("confirm")) {
                endpoint.remove("code")
                endpoint.remove("pairId")
                work.whileActive { save(endpoint.put("token", token).put("confirm",reply.getString("confirm"))) }
            }
            return reply
        }
        val endpoint = read() ?: return JSONObject().put("empty", true)
        if (action == "status") return JSONObject().put("pc",endpoint.getString("pc"))
            .put("confirm",endpoint.optString("confirm")).put("pin",endpoint.getString("pin")).put("pairId",endpoint.optString("pairId"))
        require(action in listOf("get","put","ping","revoke"))
        // Never redirect a staged request to credentials stored by a later pairing.
        if (action == "get" || action == "put" || input.has("pairId")) {
            val pair = endpoint.optString("pairId")
            if (endpoint.has("confirm") || pair.isBlank() || pair != input.optString("pairId") ||
                endpoint.getString("pin") != input.optString("pin")) {
                return JSONObject().put("error", "Pairing changed. Check the Windows connection.")
            }
        }
        val packet = JSONObject().put("action","workspace_$action")
        for (field in listOf("generation","chunk","offset","final")) if (input.has(field)) packet.put(field,input.get(field))
        val reply = LocalCompanion.request(endpoint.toString(),endpoint.getString("token"),workspace=packet,work=work)
        if (reply.optBoolean("removed") || reply.optBoolean("revoked")) work.whileActive { store.clear() }
        if (action == "ping" && reply.optBoolean("connected")) {
            val pair = reply.getString("pairId")
            require(pair.isNotBlank() && (!endpoint.has("pairId") || endpoint.getString("pairId") == pair))
            if (!endpoint.has("confirm") && endpoint.has("pairId")) return reply
            endpoint.put("pairId",pair)
            endpoint.remove("confirm")
            work.whileActive { save(endpoint) }
        }
        return reply
    }
}
