import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.ChronoUnit

/** Half-open spans in absolute time. Keep millisecond precision through aggregation. */
data class FocusSpan(val start: Instant, val end: Instant) {
    init { require(start < end) }
}

data class LocalHour(val day: LocalDate, val hour: Int)

fun focusBuckets(session: FocusSpan, breaks: List<FocusSpan>, zone: ZoneId): Map<LocalHour, Long> {
    val buckets = linkedMapOf<LocalHour, Long>()
    var cursor = session.start
    fun credit(until: Instant) {
        require(until in cursor..session.end)
        while (cursor < until) {
            val local = cursor.atZone(zone)
            val nextHour = local.toLocalDateTime().truncatedTo(ChronoUnit.HOURS)
                .plusHours(1).toInstant(local.offset)
            // An offset change can split an hour or repeat its label.
            val transition = zone.rules.nextTransition(cursor)?.instant ?: until
            val next = minOf(until, nextHour, transition)
            val key = LocalHour(local.toLocalDate(), local.hour)
            buckets[key] = (buckets[key] ?: 0L) + (next.toEpochMilli() - cursor.toEpochMilli())
            cursor = next
        }
    }
    for (pause in breaks) {
        credit(pause.start)
        require(pause.end <= session.end)
        cursor = pause.end
    }
    credit(session.end)
    require(buckets.isNotEmpty())
    return buckets
}
