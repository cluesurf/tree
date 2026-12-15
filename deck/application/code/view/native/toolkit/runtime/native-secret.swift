// Secure storage on AppKit and UIKit (device-layer-0020), docked by ../secret.tree as `<global:native-secret>`. A
// generic password in the Keychain under this app's bundle identifier, readable only while the device is unlocked and
// never synced or restored to another device. A process with no bundle (a test binary) keeps its items under `term`.

import Foundation
import Security

enum nativeSecret {
    private static var service: String { Bundle.main.bundleIdentifier ?? "term" }

    private static func query(_ name: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: name]
    }

    // saved, locked, unavailable, or failed:<reason>. A secret written again under the same name replaces the one before
    static func save(_ name: String, _ value: String) -> String {
        let data = Data(value.utf8)
        let found = SecItemUpdate(query(name) as CFDictionary, [kSecValueData as String: data] as CFDictionary)

        if found == errSecSuccess {
            return "saved"
        }
        if found == errSecInteractionNotAllowed {
            return "locked"
        }
        if found == errSecNotAvailable {
            return "unavailable"
        }

        guard found == errSecItemNotFound else { return "failed:osstatus-\(found)" }
        var item = query(name)
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        let added = SecItemAdd(item as CFDictionary, nil)
        if added == errSecSuccess {
            return "saved"
        }
        if added == errSecInteractionNotAllowed {
            return "locked"
        }
        if added == errSecNotAvailable {
            return "unavailable"
        }
        return "failed:osstatus-\(added)"
    }

    // Tagged wire envelope: `value:<payload>`, `absent`, `unavailable`, `locked`, or `failed:<reason>`
    static func read(_ name: String) -> String {
        var item = query(name)
        item[kSecReturnData as String] = true
        item[kSecMatchLimit as String] = kSecMatchLimitOne
        var answer: CFTypeRef?
        let status = SecItemCopyMatching(item as CFDictionary, &answer)
        if status == errSecSuccess {
            guard let data = answer as? Data else { return "failed:invalid-data" }
            return "value:" + String(decoding: data, as: UTF8.self)
        }
        if status == errSecItemNotFound {
            return "absent"
        }
        if status == errSecInteractionNotAllowed {
            return "locked"
        }
        if status == errSecNotAvailable {
            return "unavailable"
        }
        return "failed:osstatus-\(status)"
    }

    // removed, absent, locked, unavailable, or failed:<reason>
    static func remove(_ name: String) -> String {
        let status = SecItemDelete(query(name) as CFDictionary)
        if status == errSecSuccess {
            return "removed"
        }
        if status == errSecItemNotFound {
            return "absent"
        }
        if status == errSecInteractionNotAllowed {
            return "locked"
        }
        if status == errSecNotAvailable {
            return "unavailable"
        }
        return "failed:osstatus-\(status)"
    }
}
