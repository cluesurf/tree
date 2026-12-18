import Foundation

// PostgreSQL adapter stub for Swift (fails loudly when libpq/PostgresNIO is not linked).
// Reached through `native/swift/database/postgres.term`.
enum postgres {
    static func takeError(_ dock: Any) -> String {
        guard let box = dock as? NSMutableDictionary else {
            return "invalid postgres handle"
        }
        let msg = (box["error"] as? String) ?? ""
        box["error"] = ""
        return msg
    }

    static func poolState(_ dock: Any) -> String {
        guard let box = dock as? NSMutableDictionary else {
            return "closed"
        }
        return (box["state"] as? String) ?? "closed"
    }

    static func makePool(_ url: String, _ limit: Int, _ idle: Int) -> Any {
        let box = NSMutableDictionary()
        box["url"] = url
        box["limit"] = limit
        box["idle"] = idle
        box["state"] = "unopened"
        box["error"] = ""
        return box
    }

    static func queryAll(_ dock: Any, _ sql: String, _ params: SeedList<Any>) async -> SeedList<Any> {
        _ = (sql, params)
        if let box = dock as? NSMutableDictionary {
            box["error"] = "swift-postgres-adapter-not-linked: link libpq or PostgresNIO to run PostgreSQL queries on Swift"
        }
        return SeedList<Any>([])
    }

    static func queryFirst(_ dock: Any, _ sql: String, _ params: SeedList<Any>) async -> Any {
        _ = (sql, params)
        if let box = dock as? NSMutableDictionary {
            box["error"] = "swift-postgres-adapter-not-linked: link libpq or PostgresNIO to run PostgreSQL queries on Swift"
        }
        return NSNull() as Any
    }

    static func execute(_ dock: Any, _ sql: String, _ params: SeedList<Any>) async -> Int {
        _ = (sql, params)
        if let box = dock as? NSMutableDictionary {
            box["error"] = "swift-postgres-adapter-not-linked: link libpq or PostgresNIO to execute PostgreSQL statements on Swift"
        }
        return 0
    }

    static func checkoutClient(_ dock: Any) async -> Any {
        _ = dock
        let box = NSMutableDictionary()
        box["state"] = "closed"
        box["error"] = "swift-postgres-adapter-not-linked: link libpq or PostgresNIO for PostgreSQL transactions on Swift"
        return box
    }

    static func releaseClient(_ dock: Any) {
        if let box = dock as? NSMutableDictionary {
            box["state"] = "closed"
        }
    }

    static func discardClient(_ dock: Any) {
        if let box = dock as? NSMutableDictionary {
            box["state"] = "closed"
        }
    }

    static func close(_ dock: Any) async {
        if let box = dock as? NSMutableDictionary {
            box["state"] = "closed"
        }
    }
}
