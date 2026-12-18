package io.github.gaganaweerakoon.studyflow

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.os.SystemClock
import android.provider.Settings
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebView
import org.json.JSONArray
import org.json.JSONObject
import java.io.DataInputStream
import java.io.DataOutputStream
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.util.concurrent.Executors
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

// Only the separate debug ID and its packaged top-level document have this
// interface. One disposable enrollment per app sandbox, no account selector.
class PilotBridge(private val view: WebView) : AutoCloseable {
    private val app = view.context.applicationContext
    private val worker = Executors.newSingleThreadExecutor()
    private val database = Store(app)
    private val binding = "demo-studyflow/studentC/journey1/phone1/v1"
    private val signer = "$binding/signer"
    private val keys by lazy { KeyStore.getInstance("AndroidKeyStore").apply { load(null) } }
    @Volatile private var closed = false
    @Volatile private var socket: Socket? = null
    private val slots = setOf("replica", "timer", "peers", "confirmation", "delivery", "pin")

    private class Store(app: Context) : SQLiteOpenHelper(app, "pilot-v1.db", null, 1) {
        override fun onCreate(db: SQLiteDatabase) {
            db.execSQL("CREATE TABLE pilot(name TEXT PRIMARY KEY, rev INTEGER NOT NULL, body BLOB NOT NULL)")
            db.execSQL("CREATE TABLE receipts(nonce TEXT PRIMARY KEY, digest TEXT NOT NULL)")
        }
        override fun onUpgrade(db: SQLiteDatabase, old: Int, new: Int) = error("Unsupported pilot schema")
    }

    private fun encode(bytes: ByteArray) = Base64.encodeToString(bytes, Base64.NO_WRAP or Base64.NO_PADDING or Base64.URL_SAFE)
    private fun vault(): SecretKey {
        if (!keys.containsAlias(binding)) {
            database.readableDatabase.rawQuery("SELECT 1 FROM pilot LIMIT 1", null).use { check(!it.moveToFirst()) }
            val generator = KeyGenerator.getInstance("AES", "AndroidKeyStore")
            generator.init(KeyGenParameterSpec.Builder(binding, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes("GCM").setEncryptionPaddings("NoPadding").setKeySize(256).build())
            return generator.generateKey()
        }
        return keys.getKey(binding, null) as SecretKey
    }

    private fun crypt(name: String, rev: Long, input: ByteArray, save: Boolean): ByteArray {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        if (save) cipher.init(Cipher.ENCRYPT_MODE, vault())
        else cipher.init(Cipher.DECRYPT_MODE, vault(), GCMParameterSpec(128, input.copyOfRange(0,12)))
        cipher.updateAAD("$binding/$name/$rev".toByteArray())
        return if (save) cipher.iv + cipher.doFinal(input) else cipher.doFinal(input, 12, input.size-12)
    }

    private fun read(db: SQLiteDatabase, name: String): JSONObject? {
        require(name in slots)
        db.rawQuery("SELECT rev,body FROM pilot WHERE name=?", arrayOf(name)).use {
            if (!it.moveToFirst()) return null
            val rev = it.getLong(0)
            return JSONObject().put("revision", rev).put("json", String(crypt(name, rev, it.getBlob(1), false), Charsets.UTF_8))
        }
    }

    private fun save(request: JSONObject): Long {
        val name = request.getString("name")
        val expected = request.getLong("expected")
        val nonce = request.getString("nonce")
        val json = request.getString("json")
        require(name in slots && expected >= 0 && nonce.length == 36 && json.length <= 4_000_000)
        if (name == "replica") {
            val row = JSONObject(json)
            val journal = row.getJSONObject("journal")
            require(row.getInt("version")==1 && row.getString("project")=="demo-studyflow" &&
                journal.getString("ownerUid")=="studentC" && journal.getString("workspaceId")=="journey1")
            val local = row.getJSONArray("local")
            for (i in 0 until local.length()) {
                val op = local.getJSONObject(i).getJSONObject("operation")
                require(op.getString("deviceId")=="phone1" && op.getString("origin")=="android")
            }
        }
        val hash = encode(MessageDigest.getInstance("SHA-256").digest("$name/$expected/$json".toByteArray()))
        val db = database.writableDatabase
        db.beginTransaction()
        try {
            val replay = db.rawQuery("SELECT digest FROM receipts WHERE nonce=?", arrayOf(nonce)).use {
                if (it.moveToFirst()) { check(it.getString(0)==hash); true } else false
            }
            if (!replay) {
                check((read(db,name)?.getLong("revision") ?: 0L) == expected)
                val body = crypt(name, expected+1, json.toByteArray(), true)
                db.execSQL("INSERT OR REPLACE INTO pilot VALUES (?,?,?)", arrayOf(name,expected+1,body))
                db.execSQL("INSERT INTO receipts VALUES (?,?)", arrayOf(nonce,hash))
            }
            synchronized(this) { check(!closed); db.setTransactionSuccessful() }
        } finally { db.endTransaction() }
        return expected+1
    }

    private fun publicPoint(): String {
        if (!keys.containsAlias(signer)) {
            check(read(database.readableDatabase,"pin")==null)
            val generator = KeyPairGenerator.getInstance("EC","AndroidKeyStore")
            generator.initialize(KeyGenParameterSpec.Builder(signer, KeyProperties.PURPOSE_SIGN)
                .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256).build())
            generator.generateKeyPair()
        }
        val point = keys.getCertificate(signer).publicKey.encoded.takeLast(65).toByteArray()
        check(point[0].toInt()==4)
        return encode(point)
    }

    private fun sign(text: String): String {
        require(text.length <= 2048)
        val fields = JSONArray(text)
        require(fields.getString(0)=="studyflow-lan" && fields.getInt(1)==1)
        when (fields.getString(2)) {
            "enrollment-challenge" -> require(fields.length()==14 && fields.getString(5)=="demo-studyflow" &&
                fields.getString(6)=="studentC" && fields.getString(7)=="journey1" && fields.getString(8)=="phone1" &&
                fields.getString(9)=="android" && fields.getString(11)==publicPoint())
            "owner-proof" -> require(fields.length()==14 && fields.getString(4)=="client" &&
                fields.getString(5)=="demo-studyflow" && fields.getString(6)=="studentC" &&
                fields.getString(7)=="journey1" && fields.getString(8)=="phone1" &&
                fields.getString(9)=="android" && fields.getString(11)==publicPoint())
            else -> error("Unknown signature domain")
        }
        val signature = Signature.getInstance("SHA256withECDSA")
        signature.initSign(keys.getKey(signer,null) as PrivateKey)
        signature.update(text.toByteArray())
        val der = signature.sign()
        // Keystore emits a DER sequence. The existing LAN protocol uses P1363.
        var cursor = 2
        val raw = ByteArray(64)
        for (i in 0..1) {
            check(der[cursor++].toInt()==2)
            val size = der[cursor++].toInt()
            check(size in 1..33)
            val n = minOf(32,size)
            der.copyInto(raw,32*(i+1)-n,cursor+size-n,cursor+size)
            cursor += size
        }
        check(cursor==der.size)
        return encode(raw)
    }

    private fun dispatch(r: JSONObject): Any {
        check(!closed)
        return when (r.getString("action")) {
            "read" -> read(database.readableDatabase,r.getString("name")) ?: JSONObject.NULL
            "save" -> save(r)
            "public" -> publicPoint()
            "sign" -> sign(r.getString("text"))
            "clock" -> JSONObject().put("wall",System.currentTimeMillis()).put("elapsed",SystemClock.elapsedRealtime())
                .put("boot",Settings.Global.getInt(app.contentResolver, Settings.Global.BOOT_COUNT))
            "dial" -> {
                val parts = r.getString("host").split(".")
                require(parts.size==4 && parts.all { it.matches(Regex("[0-9]{1,3}")) && it.toInt() in 0..255 })
                val address = InetAddress.getByAddress(parts.map { it.toInt().toByte() }.toByteArray())
                val port = r.getInt("port")
                require(address.isSiteLocalAddress && port in 1024..65535)
                socket?.close()
                val s = Socket()
                socket = s
                s.soTimeout = 30000
                s.connect(InetSocketAddress(address,port),5000)
                true
            }
            "send" -> {
                val s = checkNotNull(socket)
                val data = r.getString("frame").toByteArray()
                require(data.size in 1..98304)
                DataOutputStream(s.getOutputStream()).apply { writeInt(data.size);write(data);flush() }
                if (r.getBoolean("reply")) {
                    val input = DataInputStream(s.getInputStream())
                    val n = input.readInt()
                    require(n in 1..98304)
                    String(ByteArray(n).also { input.readFully(it) },Charsets.UTF_8)
                } else true
            }
            "disconnect" -> { socket?.close();socket=null;true }
            else -> error("Unknown pilot operation")
        }
    }

    @JavascriptInterface fun call(raw: String) {
        if (closed || raw.length>8_000_000) return
        worker.execute {
            val r = JSONObject(raw)
            val result = JSONObject().put("id",r.getString("id"))
            try { result.put("value", dispatch(r)) } catch (_: Exception) { result.put("failed",true) }
            view.post {
                if (!closed && view.url=="https://appassets.androidplatform.net/assets/index.html")
                    view.evaluateJavascript("window.__pilotResult?.($result)",null)
            }
        }
    }
    @Synchronized override fun close() {
        if (closed) return
        closed=true
        socket?.close()
        worker.execute { database.close() }
        worker.shutdown()
    }
}
