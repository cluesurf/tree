// Kotlin MySQL native runtime shim wrapping JDBC (`java.sql.DriverManager`).
// Prepended via `bind mysql, name 'global:mysql'`.
object mysql {
    suspend fun connect(
        host: String,
        port: Long,
        user: String,
        password: String,
        database: String,
        tls: Boolean,
        maxConnections: Long,
        connectTimeoutMilliseconds: Long,
    ): Any {
        val state = mutableMapOf<String, Any?>(
            "conn" to null,
            "error" to "",
            "errorCode" to "",
            "sqlState" to "",
            "closed" to false,
            "maxConnections" to maxConnections,
        )
        try {
            val sslFlag = if (tls) "true" else "false"
            val jdbcUrl =
                "jdbc:mysql://$host:$port/$database?useSSL=$sslFlag&connectTimeout=$connectTimeoutMilliseconds"
            val props = java.util.Properties()
            props.setProperty("user", user)
            props.setProperty("password", password)
            props.setProperty("useSSL", sslFlag)
            state["jdbcUrl"] = jdbcUrl
            state["props"] = props
            state["conn"] = java.sql.DriverManager.getConnection(jdbcUrl, props)
        } catch (err: Exception) {
            state["error"] = err.message ?: err.toString()
            state["errorCode"] = "connection_failed"
            state["sqlState"] = (err as? java.sql.SQLException)?.sqlState ?: "08S01"
        }
        return state as Any
    }

    suspend fun close(handle: Any) {
        @Suppress("UNCHECKED_CAST")
        val state = handle as? MutableMap<String, Any?> ?: return
        state["closed"] = true
        try {
            (state["conn"] as? java.sql.Connection)?.close()
            state["conn"] = null
        } catch (err: Exception) {
            state["error"] = err.message ?: err.toString()
            state["errorCode"] = "close_failed"
            state["sqlState"] = (err as? java.sql.SQLException)?.sqlState ?: "08006"
        }
    }

    suspend fun query(handle: Any, sql: String, parameters: List<Any>): MutableList<Any> {
        @Suppress("UNCHECKED_CAST")
        val state = handle as? MutableMap<String, Any?> ?: return mutableListOf()
        state["error"] = ""
        state["errorCode"] = ""
        state["sqlState"] = ""
        val conn = state["conn"] as? java.sql.Connection
        if (conn == null || state["closed"] == true) {
            state["error"] = "MySQL connection is not open"
            state["errorCode"] = "not_connected"
            state["sqlState"] = "08003"
            return mutableListOf()
        }
        val rows = mutableListOf<Any>()
        try {
            conn.prepareStatement(sql).use { stmt ->
                for (i in parameters.indices) {
                    val v = parameters[i]
                    if (v == Unit) stmt.setObject(i + 1, null) else stmt.setObject(i + 1, v)
                }
                stmt.executeQuery().use { rs ->
                    val meta = rs.metaData
                    val colCount = meta.columnCount
                    while (rs.next()) {
                        val map = mutableMapOf<String, String?>()
                        for (c in 1..colCount) {
                            val label = meta.getColumnLabel(c)
                            val raw = rs.getObject(c)
                            map[label] = raw?.toString()
                        }
                        rows.add(map)
                    }
                }
            }
        } catch (err: Exception) {
            state["error"] = err.message ?: err.toString()
            state["errorCode"] = "query_failed"
            state["sqlState"] = (err as? java.sql.SQLException)?.sqlState ?: "HY000"
        }
        return rows
    }

    suspend fun execute(handle: Any, sql: String, parameters: List<Any>): Any {
        val empty = mapOf("affectedRows" to 0L, "insertId" to 0L, "warningCount" to 0L)
        @Suppress("UNCHECKED_CAST")
        val state = handle as? MutableMap<String, Any?> ?: return empty
        state["error"] = ""
        state["errorCode"] = ""
        state["sqlState"] = ""
        val conn = state["conn"] as? java.sql.Connection
        if (conn == null || state["closed"] == true) {
            state["error"] = "MySQL connection is not open"
            state["errorCode"] = "not_connected"
            state["sqlState"] = "08003"
            return empty
        }
        return try {
            conn.prepareStatement(sql, java.sql.Statement.RETURN_GENERATED_KEYS).use { stmt ->
                for (i in parameters.indices) {
                    val v = parameters[i]
                    if (v == Unit) stmt.setObject(i + 1, null) else stmt.setObject(i + 1, v)
                }
                val affected = stmt.executeUpdate().toLong()
                var insertId = 0L
                stmt.generatedKeys.use { keys ->
                    if (keys.next()) insertId = keys.getLong(1)
                }
                mapOf("affectedRows" to affected, "insertId" to insertId, "warningCount" to 0L)
            }
        } catch (err: Exception) {
            state["error"] = err.message ?: err.toString()
            state["errorCode"] = "execute_failed"
            state["sqlState"] = (err as? java.sql.SQLException)?.sqlState ?: "HY000"
            empty
        }
    }

    fun resultAffected(raw: Any): Long =
        ((raw as? Map<*, *>)?.get("affectedRows") as? Number)?.toLong() ?: 0L

    fun resultInsertId(raw: Any): Long =
        ((raw as? Map<*, *>)?.get("insertId") as? Number)?.toLong() ?: 0L

    fun resultWarnings(raw: Any): Long =
        ((raw as? Map<*, *>)?.get("warningCount") as? Number)?.toLong() ?: 0L

    suspend fun checkout(handle: Any): Any {
        @Suppress("UNCHECKED_CAST")
        val state = handle as? MutableMap<String, Any?>
            ?: return mutableMapOf<String, Any?>(
                "error" to "MySQL pool is not connected",
                "errorCode" to "not_connected",
                "sqlState" to "08003",
            )
        val tx = mutableMapOf<String, Any?>(
            "conn" to null,
            "error" to "",
            "errorCode" to "",
            "sqlState" to "",
            "closed" to false,
        )
        try {
            val url = state["jdbcUrl"] as? String
                ?: throw IllegalStateException("MySQL pool is not connected")
            val props = state["props"] as? java.util.Properties ?: java.util.Properties()
            tx["conn"] = java.sql.DriverManager.getConnection(url, props)
        } catch (err: Exception) {
            tx["error"] = err.message ?: err.toString()
            tx["errorCode"] = "checkout_failed"
            tx["sqlState"] = (err as? java.sql.SQLException)?.sqlState ?: "08001"
        }
        return tx as Any
    }

    suspend fun release(handle: Any) {
        @Suppress("UNCHECKED_CAST")
        val state = handle as? MutableMap<String, Any?> ?: return
        try {
            (state["conn"] as? java.sql.Connection)?.close()
        } catch (_: Exception) {
        }
        state["conn"] = null
        state["closed"] = true
    }

    suspend fun begin(handle: Any) {
        @Suppress("UNCHECKED_CAST")
        val state = handle as? MutableMap<String, Any?> ?: return
        try {
            (state["conn"] as? java.sql.Connection)?.autoCommit = false
        } catch (err: Exception) {
            state["error"] = err.message ?: err.toString()
            state["errorCode"] = "transaction_begin_failed"
            state["sqlState"] = (err as? java.sql.SQLException)?.sqlState ?: "25000"
        }
    }

    suspend fun commit(handle: Any) {
        @Suppress("UNCHECKED_CAST")
        val state = handle as? MutableMap<String, Any?> ?: return
        try {
            val conn = state["conn"] as? java.sql.Connection
            conn?.commit()
            conn?.autoCommit = true
        } catch (err: Exception) {
            state["error"] = err.message ?: err.toString()
            state["errorCode"] = "transaction_commit_failed"
            state["sqlState"] = (err as? java.sql.SQLException)?.sqlState ?: "25000"
        }
    }

    suspend fun rollback(handle: Any) {
        @Suppress("UNCHECKED_CAST")
        val state = handle as? MutableMap<String, Any?> ?: return
        try {
            val conn = state["conn"] as? java.sql.Connection
            conn?.rollback()
            conn?.autoCommit = true
        } catch (err: Exception) {
            state["error"] = err.message ?: err.toString()
            state["errorCode"] = "transaction_rollback_failed"
            state["sqlState"] = (err as? java.sql.SQLException)?.sqlState ?: "25000"
        }
    }

    fun takeError(handle: Any): String {
        @Suppress("UNCHECKED_CAST")
        val s = handle as? MutableMap<String, Any?> ?: return ""
        val m = (s["error"] as? String) ?: ""
        s["error"] = ""
        return m
    }

    fun takeErrorCode(handle: Any): String {
        @Suppress("UNCHECKED_CAST")
        val s = handle as? MutableMap<String, Any?> ?: return ""
        val c = (s["errorCode"] as? String) ?: ""
        s["errorCode"] = ""
        return c
    }

    fun takeSqlState(handle: Any): String {
        @Suppress("UNCHECKED_CAST")
        val s = handle as? MutableMap<String, Any?> ?: return ""
        val st = (s["sqlState"] as? String) ?: ""
        s["sqlState"] = ""
        return st
    }

    fun hasField(row: Any, name: String): Boolean =
        (row as? Map<*, *>)?.get(name) != null

    fun field(row: Any, name: String): String =
        (row as? Map<*, *>)?.get(name)?.toString() ?: ""

    fun isNumber(row: Any, name: String): Boolean {
        val s = ((row as? Map<*, *>)?.get(name)?.toString() ?: return false).trim()
        return s.isNotEmpty() && s.toDoubleOrNull()?.isFinite() == true
    }

    fun toNumber(row: Any, name: String): Long {
        val s = ((row as? Map<*, *>)?.get(name)?.toString() ?: return 0L).trim()
        return s.toLongOrNull() ?: s.toDoubleOrNull()?.toLong() ?: 0L
    }

    fun isBoolean(row: Any, name: String): Boolean {
        val s = ((row as? Map<*, *>)?.get(name)?.toString() ?: return false).trim().lowercase()
        return s == "true" || s == "false" || s == "t" || s == "f" || s == "1" || s == "0"
    }

    fun toBoolean(row: Any, name: String): Boolean {
        val s = ((row as? Map<*, *>)?.get(name)?.toString() ?: return false).trim().lowercase()
        return s == "true" || s == "t" || s == "1"
    }

    fun makeRow(keys: List<String>, values: List<String>, present: List<Boolean>): Any {
        val map = mutableMapOf<String, String?>()
        for (i in keys.indices) {
            map[keys[i]] = if (i < present.size && present[i] && i < values.size) values[i] else null
        }
        return map as Any
    }
}
