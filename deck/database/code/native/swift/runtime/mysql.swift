// Swift MySQL native runtime shim wrapping `MySQLNIO`.
// Prepended via `bind mysql, name 'global:mysql'`.
import Foundation
#if canImport(MySQLNIO) && canImport(NIOCore) && canImport(NIOPosix) && canImport(NIOSSL)
import MySQLNIO
import NIOCore
import NIOPosix
import NIOSSL
#endif

enum mysql {
    static func connect(
        _ host: String,
        _ port: Int,
        _ user: String,
        _ password: String,
        _ database: String,
        _ tls: Bool,
        _ maxConnections: Int,
        _ connectTimeoutMilliseconds: Int
    ) async -> Any {
        let state = NSMutableDictionary()
        state["host"] = host
        state["port"] = port
        state["user"] = user
        state["password"] = password
        state["database"] = database
        state["tls"] = tls
        state["maxConnections"] = maxConnections
        state["connectTimeoutMilliseconds"] = connectTimeoutMilliseconds
        state["error"] = ""
        state["errorCode"] = ""
        state["sqlState"] = ""
        state["closed"] = false
        #if canImport(MySQLNIO) && canImport(NIOCore) && canImport(NIOPosix) && canImport(NIOSSL)
        do {
            let group = MultiThreadedEventLoopGroup(numberOfThreads: 1)
            let tlsConfig: TLSConfiguration? = tls ? TLSConfiguration.makeClientConfiguration() : nil
            let addr = try SocketAddress.makeAddressResolvingHost(host, port: port)
            let conn = try await MySQLConnection.connect(
                to: addr,
                username: user,
                database: database,
                password: password,
                tlsConfiguration: tlsConfig,
                on: group.next()
            ).get()
            state["group"] = group
            state["conn"] = conn
        } catch {
            state["error"] = String(describing: error)
            state["errorCode"] = "connection_failed"
            state["sqlState"] = "08S01"
        }
        #else
        state["error"] = "MySQLNIO is not linked in this Swift build"
        state["errorCode"] = "driver_unavailable"
        state["sqlState"] = "08001"
        #endif
        return state
    }

    static func close(_ handle: Any) async {
        guard let state = handle as? NSMutableDictionary else { return }
        state["closed"] = true
        #if canImport(MySQLNIO) && canImport(NIOPosix)
        if let conn = state["conn"] as? MySQLConnection {
            try? await conn.close().get()
            state.removeObject(forKey: "conn")
        }
        if let group = state["group"] as? MultiThreadedEventLoopGroup {
            try? await group.shutdownGracefully()
            state.removeObject(forKey: "group")
        }
        #endif
    }

    static func query(_ handle: Any, _ sql: String, _ parameters: SeedList<Any>) async -> [Any] {
        guard let state = handle as? NSMutableDictionary else { return [] }
        state["error"] = ""
        state["errorCode"] = ""
        state["sqlState"] = ""
        #if canImport(MySQLNIO)
        guard let conn = state["conn"] as? MySQLConnection else {
            state["error"] = "MySQL connection is not open"
            state["errorCode"] = "not_connected"
            state["sqlState"] = "08003"
            return []
        }
        do {
            let binds: [MySQLData] = parameters.data.map { item in
                if let s = item as? String { return MySQLData(string: s) }
                if let n = item as? Int { return MySQLData(int: n) }
                if let n64 = item as? Int64 { return MySQLData(int: Int(n64)) }
                if let d = item as? Double { return MySQLData(double: d) }
                if let b = item as? Bool { return MySQLData(bool: b) }
                return MySQLData.null
            }
            let rows = try await conn.query(sql, binds).get()
            return rows.map { row in
                var dict: [String: String?] = [:]
                for col in row.columnDefinitions {
                    dict[col.name] = row.column(col.name)?.string
                }
                return dict
            }
        } catch {
            state["error"] = String(describing: error)
            state["errorCode"] = "query_failed"
            state["sqlState"] = "HY000"
            return []
        }
        #else
        _ = (sql, parameters)
        state["error"] = "MySQLNIO is not linked in this Swift build"
        state["errorCode"] = "driver_unavailable"
        state["sqlState"] = "08001"
        return []
        #endif
    }

    static func execute(_ handle: Any, _ sql: String, _ parameters: SeedList<Any>) async -> Any {
        let empty: [String: Int] = ["affectedRows": 0, "insertId": 0, "warningCount": 0]
        guard let state = handle as? NSMutableDictionary else { return empty }
        state["error"] = ""
        state["errorCode"] = ""
        state["sqlState"] = ""
        #if canImport(MySQLNIO)
        guard let conn = state["conn"] as? MySQLConnection else {
            state["error"] = "MySQL connection is not open"
            state["errorCode"] = "not_connected"
            state["sqlState"] = "08003"
            return empty
        }
        do {
            let binds: [MySQLData] = parameters.data.map { item in
                if let s = item as? String { return MySQLData(string: s) }
                if let n = item as? Int { return MySQLData(int: n) }
                if let n64 = item as? Int64 { return MySQLData(int: Int(n64)) }
                if let d = item as? Double { return MySQLData(double: d) }
                if let b = item as? Bool { return MySQLData(bool: b) }
                return MySQLData.null
            }
            var affected = 0
            var insertId = 0
            _ = try await conn.query(sql, binds, onMetadata: { meta in
                affected = Int(meta.affectedRows)
                insertId = Int(meta.lastInsertID ?? 0)
            }).get()
            return ["affectedRows": affected, "insertId": insertId, "warningCount": 0]
        } catch {
            state["error"] = String(describing: error)
            state["errorCode"] = "execute_failed"
            state["sqlState"] = "HY000"
            return empty
        }
        #else
        _ = (sql, parameters)
        state["error"] = "MySQLNIO is not linked in this Swift build"
        state["errorCode"] = "driver_unavailable"
        state["sqlState"] = "08001"
        return empty
        #endif
    }

    static func resultAffected(_ raw: Any) -> Int {
        (raw as? [String: Int])?["affectedRows"] ?? 0
    }

    static func resultInsertId(_ raw: Any) -> Int {
        (raw as? [String: Int])?["insertId"] ?? 0
    }

    static func resultWarnings(_ raw: Any) -> Int {
        (raw as? [String: Int])?["warningCount"] ?? 0
    }

    static func checkout(_ handle: Any) async -> Any {
        handle
    }

    static func release(_ handle: Any) async {
        _ = handle
    }

    private static func runTxCommand(_ handle: Any, _ command: String, _ errorCode: String) async {
        #if canImport(MySQLNIO)
        if let state = handle as? NSMutableDictionary, let conn = state["conn"] as? MySQLConnection {
            do {
                _ = try await conn.simpleQuery(command).get()
            } catch {
                state["error"] = String(describing: error)
                state["errorCode"] = errorCode
                state["sqlState"] = "25000"
            }
        }
        #else
        _ = (handle, command, errorCode)
        #endif
    }

    static func begin(_ handle: Any) async {
        await runTxCommand(handle, "BEGIN", "transaction_begin_failed")
    }

    static func commit(_ handle: Any) async {
        await runTxCommand(handle, "COMMIT", "transaction_commit_failed")
    }

    static func rollback(_ handle: Any) async {
        await runTxCommand(handle, "ROLLBACK", "transaction_rollback_failed")
    }

    static func takeError(_ handle: Any) -> String {
        guard let s = handle as? NSMutableDictionary else { return "" }
        let m = (s["error"] as? String) ?? ""
        s["error"] = ""
        return m
    }

    static func takeErrorCode(_ handle: Any) -> String {
        guard let s = handle as? NSMutableDictionary else { return "" }
        let c = (s["errorCode"] as? String) ?? ""
        s["errorCode"] = ""
        return c
    }

    static func takeSqlState(_ handle: Any) -> String {
        guard let s = handle as? NSMutableDictionary else { return "" }
        let st = (s["sqlState"] as? String) ?? ""
        s["sqlState"] = ""
        return st
    }

    static func hasField(_ row: Any, _ name: String) -> Bool {
        (row as? [String: String?])?[name].flatMap { $0 } != nil
    }

    static func field(_ row: Any, _ name: String) -> String {
        (row as? [String: String?])?[name].flatMap { $0 } ?? ""
    }

    static func isNumber(_ row: Any, _ name: String) -> Bool {
        guard
            let s = (row as? [String: String?])?[name].flatMap({ $0 })?.trimmingCharacters(in: .whitespacesAndNewlines),
            !s.isEmpty,
            let d = Double(s)
        else { return false }
        return d.isFinite
    }

    static func toNumber(_ row: Any, _ name: String) -> Int {
        guard
            let s = (row as? [String: String?])?[name].flatMap({ $0 })?.trimmingCharacters(in: .whitespacesAndNewlines)
        else { return 0 }
        return Int(s) ?? Int(Double(s) ?? 0)
    }

    static func isBoolean(_ row: Any, _ name: String) -> Bool {
        guard
            let s = (row as? [String: String?])?[name].flatMap({ $0 })?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        else { return false }
        return s == "true" || s == "false" || s == "t" || s == "f" || s == "1" || s == "0"
    }

    static func toBoolean(_ row: Any, _ name: String) -> Bool {
        guard
            let s = (row as? [String: String?])?[name].flatMap({ $0 })?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        else { return false }
        return s == "true" || s == "t" || s == "1"
    }

    static func makeRow(
        _ keys: SeedList<String>,
        _ values: SeedList<String>,
        _ present: SeedList<Bool>
    ) -> Any {
        var dict: [String: String?] = [:]
        for idx in 0..<keys.data.count {
            let isPresent = idx < present.data.count ? present.data[idx] : false
            let val = isPresent && idx < values.data.count ? values.data[idx] : nil
            dict[keys.data[idx]] = val
        }
        return dict
    }
}
