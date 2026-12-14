import java.io.File
import java.math.BigInteger
import java.nio.ByteBuffer
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.PublicKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPrivateKeySpec
import java.security.spec.ECPublicKeySpec
import java.util.Base64
import java.util.Locale
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long

private val base64 = Base64.getUrlEncoder().withoutPadding()
private val parameters = AlgorithmParameters.getInstance("EC").run {
    init(ECGenParameterSpec("secp256r1"))
    getParameterSpec(ECParameterSpec::class.java)
}
private val ec = KeyFactory.getInstance("EC")

private fun JsonObject.text(key: String) = getValue(key).jsonPrimitive.content
private fun JsonObject.number(key: String) = getValue(key).jsonPrimitive.long
private fun JsonObject.obj(key: String) = getValue(key).jsonObject
private fun b64(bytes: ByteArray) = base64.encodeToString(bytes)
private fun bytes(value: String, length: Int? = null): ByteArray {
    val decoded = Base64.getUrlDecoder().decode(value)
    check(b64(decoded) == value && (length == null || decoded.size == length)) { "Base64url encoding" }
    return decoded
}

private fun point(jwk: JsonObject): ByteArray {
    check(jwk.text("kty") == "EC" && jwk.text("crv") == "P-256")
    return byteArrayOf(4) + bytes(jwk.text("x"), 32) + bytes(jwk.text("y"), 32)
}
private fun publicKey(point: ByteArray): PublicKey {
    check(point.size == 65 && point[0] == 4.toByte())
    val spec = ECPublicKeySpec(ECPoint(BigInteger(1, point.copyOfRange(1, 33)),
        BigInteger(1, point.copyOfRange(33, 65))), parameters)
    return ec.generatePublic(spec)
}
private fun privateKey(jwk: JsonObject): PrivateKey =
    ec.generatePrivate(ECPrivateKeySpec(BigInteger(1, bytes(jwk.text("d"), 32)), parameters))
private fun derive(private: PrivateKey, public: PublicKey): ByteArray = KeyAgreement.getInstance("ECDH").run {
    init(private)
    doPhase(public, true)
    generateSecret()
}

private fun domain(vararg fields: Any): ByteArray {
    val values = listOf("studyflow-lan", 1, *fields).map { value ->
        when (value) {
            is String -> JsonPrimitive(value)
            is Int -> JsonPrimitive(value)
            is Long -> JsonPrimitive(value)
            else -> error("Unsupported domain field")
        }
    }
    return JsonArray(values).toString().toByteArray(Charsets.UTF_8)
}
private fun hash(input: ByteArray) = MessageDigest.getInstance("SHA-256").digest(input)
private fun mac(key: ByteArray, input: ByteArray): ByteArray = Mac.getInstance("HmacSHA256").run {
    init(SecretKeySpec(key, "HmacSHA256"))
    doFinal(input)
}
private fun hkdf(ikm: ByteArray, salt: ByteArray, info: ByteArray, length: Int): ByteArray {
    val pseudorandomKey = mac(salt, ikm)
    val result = ByteArray(length)
    var block = byteArrayOf()
    for (index in 1..((length + 31) / 32)) {
        block = mac(pseudorandomKey, block + info + byteArrayOf(index.toByte()))
        val start = (index - 1) * 32
        block.copyInto(result, start, 0, minOf(32, length - start))
    }
    return result
}

private fun derSignature(raw: ByteArray): ByteArray {
    check(raw.size == 64)
    fun integer(from: Int): ByteArray {
        val value = BigInteger(1, raw.copyOfRange(from, from + 32)).toByteArray()
        return byteArrayOf(0x02, value.size.toByte()) + value
    }
    val pair = integer(0) + integer(32)
    return byteArrayOf(0x30, pair.size.toByte()) + pair
}
private fun signature(key: PublicKey, data: ByteArray, raw: ByteArray, der: Boolean): Boolean {
    val algorithm = if (der) "SHA256withECDSA" else "SHA256withECDSAinP1363Format"
    return Signature.getInstance(algorithm).run {
        initVerify(key)
        update(data)
        verify(if (der) derSignature(raw) else raw)
    }
}
private fun verifyBothEncodings(key: PublicKey, data: ByteArray, raw: ByteArray) {
    check(signature(key, data, raw, der = false)) { "P1363 signature" }
    check(signature(key, data, raw, der = true)) { "DER signature" }
}

private fun aes(mode: Int, key: ByteArray, kind: String, transcript: String, role: String,
                sequence: Long, input: ByteArray): ByteArray = Cipher.getInstance("AES/GCM/NoPadding").run {
    val nonce = ByteBuffer.allocate(12).putInt(0).putLong(sequence).array()
    init(mode, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
    updateAAD(domain(kind, transcript, role, sequence))
    doFinal(input)
}
private fun other(role: String) = if (role == "host") "client" else "host"
private fun rejects(label: String, block: () -> Unit) {
    try {
        block()
        error("Accepted invalid AES-GCM data: $label")
    } catch (_: AEADBadTagException) {
        // Expected for independent ciphertext, tag, role, nonce and transcript mutations.
    }
}
private fun flip(bytes: ByteArray, at: Int): ByteArray = bytes.copyOf().also { copy ->
    copy[at] = (copy[at].toInt() xor 1).toByte()
}
private fun verifyAes(key: ByteArray, kind: String, transcript: String, role: String, sequence: Long,
                      ciphertext: ByteArray): String {
    fun open(from: ByteArray = ciphertext, withRole: String = role, withSequence: Long = sequence,
             withTranscript: String = transcript): ByteArray =
        aes(Cipher.DECRYPT_MODE, key, kind, withTranscript, withRole, withSequence, from)
    val plaintext = open()
    check(aes(Cipher.ENCRYPT_MODE, key, kind, transcript, role, sequence, plaintext).contentEquals(ciphertext)) {
        "$role $kind $sequence is not byte-identical after encryption"
    }
    rejects("$role $kind $sequence ciphertext") { open(from = flip(ciphertext, 0)) }
    rejects("$role $kind $sequence tag") { open(from = flip(ciphertext, ciphertext.lastIndex)) }
    rejects("$role $kind $sequence wrong role") { open(withRole = other(role)) }
    rejects("$role $kind $sequence wrong sequence") { open(withSequence = sequence + 1) }
    rejects("$role $kind $sequence wrong transcript") { open(withTranscript = "$transcript#") }
    return plaintext.toString(Charsets.UTF_8)
}

private data class Peer(val owner: List<String>, val device: String, val platform: String, val key: String)
private fun verifyProof(plaintext: String, authority: PublicKey, transcript: String, role: String, now: Long): Peer {
    val proof = Json.parseToJsonElement(plaintext).jsonObject
    check(proof.keys == setOf("credential", "signature"))
    val credential = proof.obj("credential")
    val textFields = listOf("project", "uid", "workspace", "deviceId", "platform", "label", "publicKey")
    check(credential.keys == (textFields + listOf("expiresAt", "proof")).toSet())
    val expiry = credential.number("expiresAt")
    check(now < expiry)
    val strings = textFields.map(credential::text)
    val identity = (strings + listOf<Any>(expiry)).toTypedArray<Any>()
    val enrollment = bytes(credential.text("proof"), 64)
    verifyBothEncodings(authority, domain("enrollment", *identity), enrollment)
    val changed = identity.copyOf().also { it[1] = "differentSyntheticOwner" }
    check(!signature(authority, domain("enrollment", *changed), enrollment, der = false))
    val key = publicKey(bytes(credential.text("publicKey"), 65))
    val proofBytes = bytes(proof.text("signature"), 64)
    verifyBothEncodings(key, domain("owner-proof", transcript, role, *identity, credential.text("proof")), proofBytes)
    check(!signature(key, domain("owner-proof", transcript, other(role), *identity, credential.text("proof")),
        proofBytes, der = false))
    return Peer(strings.take(3), credential.text("deviceId"), credential.text("platform"), credential.text("publicKey"))
}

private data class Verified(val mode: String, val pairId: String, val resume: String, val transcript: String,
                            val host: Peer, val client: Peer, val frameKey: ByteArray, val reverseFrameKey: ByteArray,
                            val ciphertext: ByteArray)
private fun verifyVector(vector: JsonObject, authority: PublicKey, now: Long): Verified {
    val mode = vector.text("mode")
    val hello = vector.obj("hello")
    val reply = vector.obj("reply")
    val pairId = hello.text("pairId")
    val secret = vector.text("secret")
    val key = bytes(secret, if (mode == "pair") 20 else 32)
    check(hello.number("version") == 1L && hello.text("feature") == "sync-v1" && hello.text("mode") == mode)
    check(reply.number("version") == 1L && bytes(pairId, 16).size == 16)
    if (mode == "pair") check(b64(hash(domain("invitation", secret)).copyOf(16)) == pairId)
    val clientPoint = hello.text("ephemeralKey")
    val hostPoint = reply.text("ephemeralKey")
    val clientJwk = vector.obj("clientEphemeralJwk")
    val hostJwk = vector.obj("hostEphemeralJwk")
    check(b64(point(clientJwk)) == clientPoint && b64(point(hostJwk)) == hostPoint)
    val authenticator = bytes(hello.text("authenticator"), 32)
    val header = domain("hello", "sync-v1", mode, pairId, clientPoint)
    check(MessageDigest.isEqual(mac(key, header), authenticator)) { "$mode hello HMAC" }
    check(!MessageDigest.isEqual(mac(key, domain("hello", "sync-v1", "$mode#", pairId, clientPoint)), authenticator))
    val transcript = b64(hash(domain("handshake", "sync-v1", mode, pairId, clientPoint, hostPoint)))
    check(transcript == vector.text("transcript")) { "$mode transcript" }
    val sharedFromHost = derive(privateKey(hostJwk), publicKey(bytes(clientPoint, 65)))
    val sharedFromClient = derive(privateKey(clientJwk), publicKey(bytes(hostPoint, 65)))
    check(sharedFromHost.size == 32 && MessageDigest.isEqual(sharedFromHost, sharedFromClient)) { "$mode P-256 ECDH" }
    val material = hkdf(sharedFromHost, hash(domain("salt", secret)), domain("keys", transcript), 192)
    val resume = b64(material.copyOfRange(128, 160))
    val digits = ByteBuffer.wrap(material, 160, 4).int.toLong() and 0xffffffffL
    val code = String.format(Locale.ROOT, "%06d", digits % 1_000_000)
    check(resume == vector.text("derivedResumeSecret") && code == vector.text("code")) { "$mode HKDF or code" }
    val hostControl = material.copyOfRange(0, 32)
    val clientControl = material.copyOfRange(32, 64)
    val hostProof = verifyAes(hostControl, "control", transcript, "host", 0, bytes(reply.text("ciphertext")))
    val clientProof = verifyAes(clientControl, "control", transcript, "client", 0, bytes(vector.obj("proof").text("ciphertext")))
    val host = verifyProof(hostProof, authority, transcript, "host", now)
    val client = verifyProof(clientProof, authority, transcript, "client", now)
    check(host.owner == client.owner && host.device != client.device && host.key != client.key)
    check(host.platform == "windows" && client.platform == "android")
    val confirmation = bytes(vector.obj("confirmation").text("ciphertext"))
    val ready = bytes(vector.obj("ready").text("ciphertext"))
    check(verifyAes(clientControl, "control", transcript, "client", 1, confirmation) == "\"confirmed\"")
    check(verifyAes(hostControl, "control", transcript, "host", 1, ready) == "\"ready\"")
    val frame = vector.obj("frame")
    check(frame.number("version") == 1L && frame.number("sequence") == 1L)
    val ciphertext = bytes(frame.text("ciphertext"))
    val frameKey = material.copyOfRange(64, 96)
    val payload = verifyAes(frameKey, "frame", transcript, "host", 1, ciphertext)
    check(payload == vector.obj("framePlaintext").toString()) { "$mode AES frame plaintext" }
    println("$mode passed: hello HMAC, transcript, ECDH in both directions, HKDF, comparison code, resumption secret, " +
        "two enrollment and two owner signatures in P1363 and DER, four AES controls and one application frame, 25 AES negatives")
    return Verified(mode, pairId, resume, transcript, host, client, frameKey, material.copyOfRange(96, 128), ciphertext)
}

fun main(args: Array<String>) {
    require(args.size in 1..2) { "Supply published LAN vectors and optionally synthetic reverse-frame vectors" }
    val input = File(args.first()).readBytes()
    val suite = Json.parseToJsonElement(input.toString(Charsets.UTF_8)).jsonObject
    check(suite.getValue("version").jsonPrimitive.int == 1 && suite.getValue("synthetic").jsonPrimitive.boolean)
    val authority = publicKey(bytes(suite.text("authorityPublicKey"), 65))
    val vectors = suite.getValue("vectors").jsonArray.map { it.jsonObject }
    check(vectors.map { it.text("mode") } == listOf("pair", "resume"))
    val pair = verifyVector(vectors[0], authority, suite.number("now"))
    val resume = verifyVector(vectors[1], authority, suite.number("now"))
    check(pair.pairId == resume.pairId && pair.resume == vectors[1].text("secret"))
    check(pair.host == resume.host && pair.client == resume.client)
    check(pair.transcript != resume.transcript && !pair.frameKey.contentEquals(resume.frameKey))
    rejects("initial ciphertext in resumed channel") {
        aes(Cipher.DECRYPT_MODE, resume.frameKey, "frame", resume.transcript, "host", 1, pair.ciphertext)
    }
    rejects("resumed ciphertext in initial channel") {
        aes(Cipher.DECRYPT_MODE, pair.frameKey, "frame", pair.transcript, "host", 1, resume.ciphertext)
    }
    println("Resumption preserved pair and key pins, used fresh traffic keys, and rejected both cross-session ciphertexts")
    if (args.size == 2) {
        val reverseFrames = Json.parseToJsonElement(File(args[1]).readText()).jsonArray.map { it.jsonObject }
        check(reverseFrames.map { it.text("mode") } == listOf(pair.mode, resume.mode))
        for ((verified, output) in listOf(pair, resume).zip(reverseFrames)) {
            val frame = output.obj("frame")
            check(frame.number("version") == 1L && frame.number("sequence") == 1L)
            val ciphertext = bytes(frame.text("ciphertext"))
            val plaintext = verifyAes(verified.reverseFrameKey, "frame", verified.transcript, "client", 1, ciphertext)
            check(plaintext == output.obj("plaintext").toString()) { "${verified.mode} reverse AES frame plaintext" }
            rejects("${verified.mode} client frame under host key") {
                aes(Cipher.DECRYPT_MODE, verified.frameKey, "frame", verified.transcript, "client", 1, ciphertext)
            }
            println("${verified.mode} supplemental client data frame matched Node Web Crypto, including Unicode and quotes")
        }
    }
    val digest = hash(input).joinToString("") { "%02x".format(it.toInt() and 0xff) }
    println("Fixture SHA-256 $digest")
    println("Providers ${KeyAgreement.getInstance("ECDH").provider.name} and ${Cipher.getInstance("AES/GCM/NoPadding").provider.name}")
}
