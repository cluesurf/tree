// PostgreSQL driver over JVM JDBC (`jdbc:postgresql://`). Reached through `native/kotlin/database/postgres.term`.
object postgres {
    private val placeholderRegex = Regex("\\$\\d+")

    private fun bindParams(stmt: java.sql.PreparedStatement, params: List<Any>) {
        params.forEachIndexed { idx, item ->
            val pIdx = idx + 1
            when (item) {
                is String -> stmt.setString(pIdx, item)
                is Long -> stmt.setLong(pIdx, item)
                is Int -> stmt.setLong(pIdx, item.toLong())
                is Double -> stmt.setDouble(pIdx, item)
                is Float -> stmt.setDouble(pIdx, item.toDouble())
                is Boolean -> stmt.setBoolean(pIdx, item)
                is ByteArray -> stmt.setBytes(pIdx, item)
                else -> stmt.setNull(pIdx, java.sql.Types.NULL)
            }
        }
    }

    private fun decodeRow(rs: java.sql.ResultSet, meta: java.sql.ResultSetMetaData, colCount: Int): LinkedHashMap<String, Any> {
        val row = LinkedHashMap<String, Any>()
        for (c in 1..colCount) {
            val name = meta.getColumnLabel(c)
            val rawVal = rs.getObject(c)
            row[name] = when (rawVal) {
                null -> Unit
                is Int -> rawVal.toLong()
                is Short -> rawVal.toLong()
                is Byte -> rawVal.toLong()
                is Float -> rawVal.toDouble()
                else -> rawVal
            }
        }
        return row
    }

    private fun ensureConnection(box: MutableMap<String, Any?>): java.sql.Connection {
        var conn = box["conn"] as? java.sql.Connection
        if (conn == null || conn.isClosed) {
            val jdbcUrl = (box["url"] as? String) ?: ""
            conn = java.sql.DriverManager.getConnection(jdbcUrl)
            box["conn"] = conn
            box["state"] = "ready"
        }
        return conn!!
    }

    fun takeError(dock: Any): String {
        @Suppress("UNCHECKED_CAST")
        val box = dock as? MutableMap<String, Any?> ?: return "invalid postgres handle"
        val msg = (box["error"] as? String) ?: ""
        box["error"] = ""
        return msg
    }

    fun poolState(dock: Any): String {
        val box = dock as? Map<*, *> ?: return "closed"
        return (box["state"] as? String) ?: "closed"
    }

    fun makePool(url: String, limit: Long, idle: Long): Any {
        val jdbcUrl = if (url.startsWith("jdbc:")) {
            url
        } else {
            url.replaceFirst(Regex("^postgres(?:ql)?://"), "jdbc:postgresql://")
        }
        return mutableMapOf<String, Any?>(
            "url" to jdbcUrl,
            "limit" to limit,
            "idle" to idle,
            "state" to "unopened",
            "conn" to null,
            "error" to "",
        ) as Any
    }

    suspend fun queryAll(dock: Any, sql: String, params: List<Any>): MutableList<Any> {
        @Suppress("UNCHECKED_CAST")
        val box = dock as? MutableMap<String, Any?> ?: return mutableListOf()
        box["error"] = ""
        if (box["state"] == "closed") {
            box["error"] = "postgres pool is closed"
            return mutableListOf()
        }
        return try {
            val conn = ensureConnection(box)
            val jdbcSql = sql.replace(placeholderRegex, "?")
            conn.prepareStatement(jdbcSql).use { stmt ->
                bindParams(stmt, params)
                stmt.executeQuery().use { rs ->
                    val meta = rs.metaData
                    val colCount = meta.columnCount
                    val out = mutableListOf<Any>()
                    while (rs.next()) {
                        out.add(decodeRow(rs, meta, colCount))
                    }
                    out
                }
            }
        } catch (err: Throwable) {
            box["error"] = "postgres query failed: " + (err.message ?: err.toString())
            mutableListOf()
        }
    }

    suspend fun queryFirst(dock: Any, sql: String, params: List<Any>): Any {
        @Suppress("UNCHECKED_CAST")
        val box = dock as? MutableMap<String, Any?> ?: return (Unit as Any)
        box["error"] = ""
        if (box["state"] == "closed") {
            box["error"] = "postgres pool is closed"
            return (Unit as Any)
        }
        return try {
            val conn = ensureConnection(box)
            val jdbcSql = sql.replace(placeholderRegex, "?")
            conn.prepareStatement(jdbcSql).use { stmt ->
                bindParams(stmt, params)
                stmt.executeQuery().use { rs ->
                    if (!rs.next()) return (Unit as Any)
                    val meta = rs.metaData
                    decodeRow(rs, meta, meta.columnCount) as Any
                }
            }
        } catch (err: Throwable) {
            box["error"] = "postgres query failed: " + (err.message ?: err.toString())
            Unit as Any
        }
    }

    suspend fun execute(dock: Any, sql: String, params: List<Any>): Long {
        @Suppress("UNCHECKED_CAST")
        val box = dock as? MutableMap<String, Any?> ?: return 0L
        box["error"] = ""
        if (box["state"] == "closed") {
            box["error"] = "postgres pool is closed"
            return 0L
        }
        return try {
            val conn = ensureConnection(box)
            val jdbcSql = sql.replace(placeholderRegex, "?")
            conn.prepareStatement(jdbcSql).use { stmt ->
                bindParams(stmt, params)
                stmt.executeUpdate().toLong()
            }
        } catch (err: Throwable) {
            box["error"] = "postgres execute failed: " + (err.message ?: err.toString())
            0L
        }
    }

    suspend fun checkoutClient(dock: Any): Any {
        val parent = dock as? Map<*, *>
        val jdbcUrl = (parent?.get("url") as? String) ?: ""
        val child = mutableMapOf<String, Any?>(
            "url" to jdbcUrl,
            "state" to "closed",
            "conn" to null,
            "error" to "",
        )
        if (parent == null || parent["state"] == "closed") {
            child["error"] = "postgres pool is closed"
            return child as Any
        }
        try {
            val conn = java.sql.DriverManager.getConnection(jdbcUrl)
            child["conn"] = conn
            child["state"] = "ready"
        } catch (err: Throwable) {
            child["error"] = "postgres checkout failed: " + (err.message ?: err.toString())
        }
        return child as Any
    }

    private fun closeConnection(dock: Any) {
        @Suppress("UNCHECKED_CAST")
        val box = dock as? MutableMap<String, Any?> ?: return
        val conn = box["conn"] as? java.sql.Connection
        if (conn != null) {
            try { conn.close() } catch (_: Throwable) {}
            box["conn"] = null
        }
        box["state"] = "closed"
    }

    fun releaseClient(dock: Any) {
        closeConnection(dock)
    }

    fun discardClient(dock: Any) {
        closeConnection(dock)
    }

    suspend fun close(dock: Any) {
        closeConnection(dock)
    }
}
