// SQLite driver over JVM JDBC (`jdbc:sqlite:`). Reached through `native/kotlin/database/sqlite.term`.
object sqlite {
    private fun bindParams(stmt: java.sql.PreparedStatement, params: List<Any>) {
        params.forEachIndexed { idx, item ->
            val pIdx = idx + 1
            when (item) {
                is String -> stmt.setString(pIdx, item)
                is Long -> stmt.setLong(pIdx, item)
                is Int -> stmt.setLong(pIdx, item.toLong())
                is Double -> stmt.setDouble(pIdx, item)
                is Float -> stmt.setDouble(pIdx, item.toDouble())
                is Boolean -> stmt.setLong(pIdx, if (item) 1L else 0L)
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

    fun takeError(dock: Any): String {
        @Suppress("UNCHECKED_CAST")
        val box = dock as? MutableMap<String, Any?> ?: return "invalid sqlite handle"
        val msg = (box["error"] as? String) ?: ""
        box["error"] = ""
        return msg
    }

    fun open(path: String): Any {
        val box = mutableMapOf<String, Any?>("conn" to null, "error" to "")
        try {
            val conn = java.sql.DriverManager.getConnection("jdbc:sqlite:" + path)
            box["conn"] = conn
        } catch (err: Throwable) {
            box["error"] = "sqlite open failed: " + (err.message ?: err.toString())
        }
        return box as Any
    }

    fun exec(dock: Any, sql: String, params: List<Any>): MutableList<Long> {
        @Suppress("UNCHECKED_CAST")
        val box = dock as? MutableMap<String, Any?> ?: return mutableListOf(0L, 0L)
        box["error"] = ""
        val conn = box["conn"] as? java.sql.Connection
        if (conn == null || conn.isClosed) {
            box["error"] = "sqlite connection is closed"
            return mutableListOf(0L, 0L)
        }
        return try {
            conn.prepareStatement(sql).use { stmt ->
                bindParams(stmt, params)
                val changes = stmt.executeUpdate().toLong()
                var lastId = 0L
                conn.createStatement().use { idStmt ->
                    idStmt.executeQuery("SELECT last_insert_rowid()").use { rs ->
                        if (rs.next()) lastId = rs.getLong(1)
                    }
                }
                mutableListOf(changes, lastId)
            }
        } catch (err: Throwable) {
            box["error"] = "sqlite exec failed: " + (err.message ?: err.toString())
            mutableListOf(0L, 0L)
        }
    }

    fun queryAll(dock: Any, sql: String, params: List<Any>): MutableList<Any> {
        @Suppress("UNCHECKED_CAST")
        val box = dock as? MutableMap<String, Any?> ?: return mutableListOf()
        box["error"] = ""
        val conn = box["conn"] as? java.sql.Connection
        if (conn == null || conn.isClosed) {
            box["error"] = "sqlite connection is closed"
            return mutableListOf()
        }
        return try {
            conn.prepareStatement(sql).use { stmt ->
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
            box["error"] = "sqlite query failed: " + (err.message ?: err.toString())
            mutableListOf()
        }
    }

    fun queryOne(dock: Any, sql: String, params: List<Any>): Any {
        @Suppress("UNCHECKED_CAST")
        val box = dock as? MutableMap<String, Any?> ?: return (Unit as Any)
        box["error"] = ""
        val conn = box["conn"] as? java.sql.Connection
        if (conn == null || conn.isClosed) {
            box["error"] = "sqlite connection is closed"
            return (Unit as Any)
        }
        return try {
            conn.prepareStatement(sql).use { stmt ->
                bindParams(stmt, params)
                stmt.executeQuery().use { rs ->
                    if (!rs.next()) return (Unit as Any)
                    val meta = rs.metaData
                    decodeRow(rs, meta, meta.columnCount) as Any
                }
            }
        } catch (err: Throwable) {
            box["error"] = "sqlite query failed: " + (err.message ?: err.toString())
            Unit as Any
        }
    }

    fun close(dock: Any) {
        @Suppress("UNCHECKED_CAST")
        val box = dock as? MutableMap<String, Any?> ?: return
        val conn = box["conn"] as? java.sql.Connection
        if (conn != null) {
            try { conn.close() } catch (_: Throwable) {}
            box["conn"] = null
        }
    }
}
