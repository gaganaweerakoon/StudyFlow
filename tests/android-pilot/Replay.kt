// Offline conformance check for the shared SYNC-01 trace. Only consumes synthetic fixtures.
import kotlinx.serialization.json.*
import java.io.File
import java.security.MessageDigest
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

private fun JsonObject.str(key: String) = getValue(key).jsonPrimitive.content
private fun canonical(value: JsonElement): String = when (value) {
    is JsonObject -> value.keys.sorted().joinToString(",", "{", "}") {
        JsonPrimitive(it).toString() + ":" + canonical(value.getValue(it))
    }
    is JsonArray -> value.joinToString(",", "[", "]") { canonical(it) }
    else -> value.toString()
}

private fun digest(op: JsonObject): String {
    val input = canonical(JsonObject(op - "payloadDigest")).toByteArray(Charsets.UTF_8)
    return MessageDigest.getInstance("SHA-256").digest(input).joinToString("") { "%02x".format(it) }
}

private fun result(status: String, details: JsonObjectBuilder.() -> Unit = {}) = buildJsonObject {
    put("status", status)
    details()
}

private fun JsonObject.fields() = getValue("changedFields").jsonObject
private fun List<JsonObject>.merged() = fold(JsonObject(emptyMap())) { state, op ->
    JsonObject(state + op.fields())
}

private class Replay(val changes: MutableList<JsonObject> = mutableListOf()) {
    fun history(id: String) = changes.filter { it.str("entityId") == id }

    private fun receipt(index: Int): JsonObject {
        val op = changes[index]
        return result("accepted") {
            put("operationId", op.str("operationId"))
            put("payloadDigest", op.str("payloadDigest"))
            put("sequence", index + 1)
            put("revision", changes.take(index + 1).count { it["entityId"] == op["entityId"] })
        }
    }

    fun submit(actor: JsonObject?, op: JsonObject): JsonObject {
        if (actor == null || actor.str("uid") != "ownerA" || actor.str("workspaceId") != "pilot1" ||
            actor["uid"] != op["ownerUid"] || actor["workspaceId"] != op["workspaceId"] ||
            actor["deviceId"] != op["deviceId"]) return result("denied")
        if (digest(op) != op.str("payloadDigest")) return result("digest")
        val previous = changes.indexOfFirst { it["operationId"] == op["operationId"] }
        if (previous >= 0) return if (changes[previous] == op) receipt(previous) else result("reused")

        val id = op.str("entityId")
        val log = history(id)
        val base = op.getValue("baseRevision").jsonPrimitive.int
        if (base > log.size) return result("rebaseline")
        val overlap = log.drop(base).any { change -> change.fields().keys.any { it in op.fields() } }
        if (log.lastOrNull()?.str("action") == "delete" ||
            (base != log.size && (op.str("action") != "edit" || overlap))) {
            return result("conflict") { put("revision", log.size) }
        }
        if (op.str("action") == "delete") {
            val blockers = changes.groupBy { it.str("entityId") }.filterValues { related ->
                val row = related.merged()
                related.last().str("action") != "delete" &&
                    listOf("subjectId", "taskId").any { row[it] == op["entityId"] }
            }.keys
            if (blockers.isNotEmpty()) return result("linked") {
                put("blockedBy", JsonArray(blockers.map { JsonPrimitive(it) }))
            }
        }
        changes.add(op)
        return receipt(changes.lastIndex)
    }
}

private fun JsonObject.span() = FocusSpan(Instant.parse(str("start")), Instant.parse(str("end")))

private fun JsonObject.buckets() = focusBuckets(
    span(), getValue("breaks").jsonArray.map { it.jsonObject.span() }, ZoneId.of(str("zone"))
)

private fun dailyMillis(record: JsonObject) = record.buckets().entries
    .groupBy { it.key.day }.mapValues { (_, entries) -> entries.sumOf { it.value } }

private fun checkDesktopCases(path: String) {
    val cases = Json.parseToJsonElement(File(path).readText()).jsonArray
    require(cases.isNotEmpty())
    for (entry in cases) {
        val input = entry.jsonObject
        val actual = runCatching { input.getValue("past").jsonObject.buckets() }
        val expected = input.getValue("expected")
        if (expected == JsonNull) {
            check(actual.exceptionOrNull() is IllegalArgumentException) { input.str("name") }
        } else {
            val millis = actual.getOrThrow().mapKeys { (key, _) -> "${key.day}/${key.hour}" }
            check(millis == expected.jsonObject.mapValues { it.value.jsonPrimitive.long }) {
                "${input.str("name")}: $millis vs $expected"
            }
        }
    }
    println("Matched ${cases.size} desktop interval cases")
}

fun main(args: Array<String>) {
    if (args.isNotEmpty()) checkDesktopCases(args.single())
    val fixture = Json.parseToJsonElement(File("contracts/sync/v1/pilot.json").readText()).jsonObject
    val operations = fixture.getValue("operations").jsonObject
    var journal = Replay()
    val steps = fixture.getValue("steps").jsonArray
    for ((index, item) in steps.withIndex()) {
        val step = item.jsonObject
        val operation = operations.getValue(step.str("operation")).jsonObject
        val actual = journal.submit(step.getValue("principal") as? JsonObject, operation)
        check(actual == step["expected"]) { "Step $index returned $actual" }
        if (step.getValue("loseReply").jsonPrimitive.boolean) {
            val snapshot = JsonArray(journal.changes).toString()
            journal = Replay(Json.parseToJsonElement(snapshot).jsonArray.map { it.jsonObject }.toMutableList())
        }
    }
    val task = journal.history("T1")
    check(task.merged().str("title") == "Algebra" && task.merged().getValue("completed").jsonPrimitive.boolean)
    val days = dailyMillis(journal.history("F1").merged())
    check(days == mapOf(LocalDate.parse("2026-12-12") to 600000L, LocalDate.parse("2026-12-13") to 900000L))
    val summary = buildJsonObject {
        put("changes", journal.changes.size)
        put("taskRevision", task.size)
        put("taskDeleted", task.last().str("action") == "delete")
        put("plannerTaskId", journal.history("P1").merged().getValue("taskId"))
        put("focusSeconds", days.values.sum() / 1000)
    }
    check(summary == fixture["final"])
    val study = Json.parseToJsonElement(File("src/study/parity.json").readText()).jsonObject
    val past = study.getValue("past").jsonObject
    val split = dailyMillis(past)
    val expected = study.getValue("minutes").jsonObject.entries.associate { (date, minutes) ->
        LocalDate.parse(date) to minutes.jsonPrimitive.long * 60000L
    }
    check(split == expected && split.values.sum() == study.getValue("total").jsonPrimitive.long * 60000L)
    val corrected = JsonObject(past + ("breaks" to JsonArray(emptyList())))
    check(dailyMillis(corrected).values.sum() == 1800000L)
    println("New Year split in milliseconds $split")
    println("Matched ${steps.size} receipts, $summary, daily milliseconds $days")
}
