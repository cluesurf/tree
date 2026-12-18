import Foundation
#if canImport(SQLite3)
import SQLite3
#endif

// SQLite driver over Swift system SQLite3. Reached through `native/swift/database/sqlite.term`.
enum sqlite {
    static func takeError(_ dock: Any) -> String {
        guard let box = dock as? NSMutableDictionary else {
            return "invalid sqlite handle"
        }
        let msg = (box["error"] as? String) ?? ""
        box["error"] = ""
        return msg
    }

    static func open(_ path: String) -> Any {
        let box = NSMutableDictionary()
        box["error"] = ""
        #if canImport(SQLite3)
        var db: OpaquePointer? = nil
        let rc = sqlite3_open(path, &db)
        if rc == SQLITE_OK, let opened = db {
            box["db"] = opened
        } else {
            let errMsg = db != nil ? String(cString: sqlite3_errmsg(db)) : "sqlite3_open returned code \(rc)"
            if let opened = db { sqlite3_close(opened) }
            box["error"] = "sqlite open failed: \(errMsg)"
        }
        #else
        _ = path
        box["error"] = "swift-sqlite3-module-not-available"
        #endif
        return box
    }

    #if canImport(SQLite3)
    private static func bindParams(_ stmt: OpaquePointer?, _ params: SeedList<Any>) {
        let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
        for (idx, item) in params.data.enumerated() {
            let bindIdx = Int32(idx + 1)
            if let s = item as? String {
                sqlite3_bind_text(stmt, bindIdx, s, -1, transient)
            } else if let n = item as? Int {
                sqlite3_bind_int64(stmt, bindIdx, Int64(n))
            } else if let f = item as? Double {
                sqlite3_bind_double(stmt, bindIdx, f)
            } else if let b = item as? Bool {
                sqlite3_bind_int64(stmt, bindIdx, b ? 1 : 0)
            } else if let d = item as? Data {
                d.withUnsafeBytes { buf in
                    _ = sqlite3_bind_blob(stmt, bindIdx, buf.baseAddress, Int32(d.count), transient)
                }
            } else {
                sqlite3_bind_null(stmt, bindIdx)
            }
        }
    }

    private static func decodeRow(_ stmt: OpaquePointer?) -> [String: Any] {
        var row: [String: Any] = [:]
        let colCount = sqlite3_column_count(stmt)
        for c in 0..<colCount {
            let colName = sqlite3_column_name(stmt, c).map { String(cString: $0) } ?? "col_\(c)"
            switch sqlite3_column_type(stmt, c) {
            case SQLITE_INTEGER:
                row[colName] = Int(sqlite3_column_int64(stmt, c))
            case SQLITE_FLOAT:
                row[colName] = sqlite3_column_double(stmt, c)
            case SQLITE_TEXT:
                if let ptr = sqlite3_column_text(stmt, c) {
                    row[colName] = String(cString: ptr)
                } else {
                    row[colName] = ""
                }
            case SQLITE_BLOB:
                let len = Int(sqlite3_column_bytes(stmt, c))
                if let ptr = sqlite3_column_blob(stmt, c), len > 0 {
                    row[colName] = Data(bytes: ptr, count: len)
                } else {
                    row[colName] = Data()
                }
            default:
                row[colName] = NSNull()
            }
        }
        return row
    }
    #endif

    static func exec(_ dock: Any, _ sql: String, _ params: SeedList<Any>) -> SeedList<Int> {
        guard let box = dock as? NSMutableDictionary else {
            return SeedList<Int>([0, 0])
        }
        box["error"] = ""
        #if canImport(SQLite3)
        guard let db = box["db"] as? OpaquePointer else {
            box["error"] = "sqlite connection is closed"
            return SeedList<Int>([0, 0])
        }
        var stmt: OpaquePointer? = nil
        if sqlite3_prepare_v2(db, sql, -1, &stmt, nil) != SQLITE_OK {
            box["error"] = "sqlite prepare failed: \(String(cString: sqlite3_errmsg(db)))"
            return SeedList<Int>([0, 0])
        }
        defer { sqlite3_finalize(stmt) }
        bindParams(stmt, params)
        let stepRc = sqlite3_step(stmt)
        if stepRc != SQLITE_DONE && stepRc != SQLITE_ROW {
            box["error"] = "sqlite exec failed: \(String(cString: sqlite3_errmsg(db)))"
            return SeedList<Int>([0, 0])
        }
        return SeedList<Int>([Int(sqlite3_changes(db)), Int(sqlite3_last_insert_rowid(db))])
        #else
        _ = (sql, params)
        box["error"] = "swift-sqlite3-module-not-available"
        return SeedList<Int>([0, 0])
        #endif
    }

    static func queryAll(_ dock: Any, _ sql: String, _ params: SeedList<Any>) -> SeedList<Any> {
        guard let box = dock as? NSMutableDictionary else {
            return SeedList<Any>([])
        }
        box["error"] = ""
        #if canImport(SQLite3)
        guard let db = box["db"] as? OpaquePointer else {
            box["error"] = "sqlite connection is closed"
            return SeedList<Any>([])
        }
        var stmt: OpaquePointer? = nil
        if sqlite3_prepare_v2(db, sql, -1, &stmt, nil) != SQLITE_OK {
            box["error"] = "sqlite prepare failed: \(String(cString: sqlite3_errmsg(db)))"
            return SeedList<Any>([])
        }
        defer { sqlite3_finalize(stmt) }
        bindParams(stmt, params)
        var rows: [Any] = []
        while true {
            let stepRc = sqlite3_step(stmt)
            if stepRc == SQLITE_ROW {
                rows.append(decodeRow(stmt))
            } else if stepRc == SQLITE_DONE {
                break
            } else {
                box["error"] = "sqlite row step failed: \(String(cString: sqlite3_errmsg(db)))"
                return SeedList<Any>([])
            }
        }
        return SeedList<Any>(rows)
        #else
        _ = (sql, params)
        box["error"] = "swift-sqlite3-module-not-available"
        return SeedList<Any>([])
        #endif
    }

    static func queryOne(_ dock: Any, _ sql: String, _ params: SeedList<Any>) -> Any {
        guard let box = dock as? NSMutableDictionary else {
            return NSNull() as Any
        }
        box["error"] = ""
        #if canImport(SQLite3)
        guard let db = box["db"] as? OpaquePointer else {
            box["error"] = "sqlite connection is closed"
            return NSNull() as Any
        }
        var stmt: OpaquePointer? = nil
        if sqlite3_prepare_v2(db, sql, -1, &stmt, nil) != SQLITE_OK {
            box["error"] = "sqlite prepare failed: \(String(cString: sqlite3_errmsg(db)))"
            return NSNull() as Any
        }
        defer { sqlite3_finalize(stmt) }
        bindParams(stmt, params)
        let stepRc = sqlite3_step(stmt)
        if stepRc == SQLITE_ROW {
            return decodeRow(stmt) as Any
        } else if stepRc == SQLITE_DONE {
            return NSNull() as Any
        } else {
            box["error"] = "sqlite row step failed: \(String(cString: sqlite3_errmsg(db)))"
            return NSNull() as Any
        }
        #else
        _ = (sql, params)
        box["error"] = "swift-sqlite3-module-not-available"
        return NSNull() as Any
        #endif
    }

    static func close(_ dock: Any) {
        guard let box = dock as? NSMutableDictionary else { return }
        #if canImport(SQLite3)
        if let db = box["db"] as? OpaquePointer {
            sqlite3_close(db)
            box.removeObject(forKey: "db")
        }
        #endif
    }
}
