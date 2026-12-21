// Runtime SQL parameter boxing, decoding, and row access for Kotlin.
// Reached only through `@tree/database/value`.
object databaseValue {
    fun errorText(problem: Any): String = problem.toString()

    fun boxText(value: String): Any = value

    fun boxNumber(value: Long): Any = value

    fun boxFloat(value: Double): Any = value

    fun boxBooleanInt(value: Boolean): Any = if (value) 1L else 0L

    fun boxBooleanNative(value: Boolean): Any = value

    fun boxBytes(value: ByteArray): Any = value

    fun boxUuid(value: String): Any = value

    fun boxJsonb(value: String): Any = value

    fun boxTimestamp(value: String): Any = value

    fun boxTextArray(value: List<String>): Any = value

    fun boxUuidArray(value: List<String>): Any = value

    fun boxNull(): Any = Unit

    fun sqlKind(value: Any): String = when (value) {
        is Unit -> "null"
        is String -> "text"
        is Boolean -> "boolean"
        is Long, is Int -> "number"
        is Double, is Float -> "float"
        is ByteArray -> "bytes"
        is List<*> -> "text-array"
        else -> "text"
    }

    fun sqlAsText(value: Any): String = value.toString()

    fun sqlAsNumber(value: Any): Long = (value as? Number)?.toLong() ?: 0L

    fun sqlAsFloat(value: Any): Double = (value as? Number)?.toDouble() ?: 0.0

    fun sqlAsBoolean(value: Any): Boolean = (value as? Boolean) ?: false

    fun sqlAsBytes(value: Any): ByteArray = (value as? ByteArray) ?: ByteArray(0)

    fun sqlAsTextList(value: Any): MutableList<String> =
        ((value as? List<*>)?.map { it.toString() }?.toMutableList()) ?: mutableListOf()

    fun rowKeys(raw: Any): MutableList<String> =
        ((raw as? Map<*, *>)?.keys?.map { key -> key.toString() }?.toMutableList())
            ?: mutableListOf()

    fun rowGet(raw: Any, key: String): Any =
        ((raw as? Map<*, *>)?.get(key)) ?: Unit

    fun isPresent(value: Any): Boolean = value != Unit
}
