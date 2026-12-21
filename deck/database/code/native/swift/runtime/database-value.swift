// Runtime SQL parameter boxing, decoding, and row access for Swift.
// Reached only through `@tree/database/value`.
import Foundation

enum databaseValue {
    static func errorText(_ problem: Any) -> String {
        String(describing: problem)
    }

    static func boxText(_ value: String) -> Any {
        value as Any
    }

    static func boxNumber(_ value: Int) -> Any {
        value as Any
    }

    static func boxFloat(_ value: Double) -> Any {
        value as Any
    }

    static func boxBooleanInt(_ value: Bool) -> Any {
        (value ? 1 : 0) as Any
    }

    static func boxBooleanNative(_ value: Bool) -> Any {
        value as Any
    }

    static func boxBytes(_ value: Data) -> Any {
        value as Any
    }

    static func boxUuid(_ value: String) -> Any {
        value as Any
    }

    static func boxJsonb(_ value: String) -> Any {
        value as Any
    }

    static func boxTimestamp(_ value: String) -> Any {
        value as Any
    }

    static func boxTextArray(_ value: SeedList<String>) -> Any {
        value as Any
    }

    static func boxUuidArray(_ value: SeedList<String>) -> Any {
        value as Any
    }

    static func boxNull() -> Any {
        NSNull() as Any
    }

    static func sqlKind(_ value: Any) -> String {
        if value is NSNull { return "null" }
        if value is String { return "text" }
        if value is Bool { return "boolean" }
        if value is Int { return "number" }
        if value is Double { return "float" }
        if value is Data { return "bytes" }
        if value is SeedList<String> { return "text-array" }
        return "text"
    }

    static func sqlAsText(_ value: Any) -> String {
        String(describing: value)
    }

    static func sqlAsNumber(_ value: Any) -> Int {
        (value as? Int) ?? 0
    }

    static func sqlAsFloat(_ value: Any) -> Double {
        (value as? Double) ?? 0.0
    }

    static func sqlAsBoolean(_ value: Any) -> Bool {
        (value as? Bool) ?? false
    }

    static func sqlAsBytes(_ value: Any) -> Data {
        (value as? Data) ?? Data()
    }

    static func sqlAsTextList(_ value: Any) -> SeedList<String> {
        (value as? SeedList<String>) ?? SeedList<String>([])
    }

    static func rowKeys(_ raw: Any) -> SeedList<String> {
        SeedList<String>(Array(((raw as? [String: Any]) ?? [:]).keys))
    }

    static func rowGet(_ raw: Any, _ key: String) -> Any {
        ((raw as? [String: Any])?[key]) ?? (NSNull() as Any)
    }

    static func isPresent(_ value: Any) -> Bool {
        !(value is NSNull)
    }
}
