// Biometrics on AppKit and UIKit (device-layer-0021), docked by ../biometric.tree as `<global:native-biometric>`.
// LocalAuthentication with the biometric policy alone, so the sheet is Face ID or Touch ID and never falls back to the
// device passcode, which is not a biometric. An app that reaches this needs NSFaceIDUsageDescription in its Info.plist,
// which the build writes (device-declare.ts).

import Foundation
import LocalAuthentication

enum nativeBiometric {
    // the hardware, face, fingerprint or none, without showing anything. Whether anything is enrolled is authenticate's
    // to say
    static func kind() -> String {
        let context = LAContext()
        var error: NSError?
        // asked first, since biometryType is only filled once the policy has been evaluated for
        _ = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error)

        switch context.biometryType {
        case .faceID: return "face"
        case .touchID: return "fingerprint"
        case .none: return "none"
        default: return "unavailable"
        }
    }

    // passed:<method>, cancelled, not-enrolled, unavailable, locked, or failed:<reason>
    static func authenticate(_ reason: String) async -> String {
        let context = LAContext()
        var error: NSError?

        guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error) else {
            switch error?.code {
            case LAError.biometryNotEnrolled.rawValue, LAError.passcodeNotSet.rawValue:
                return "not-enrolled"
            case LAError.biometryLockout.rawValue:
                return "locked"
            case LAError.biometryNotAvailable.rawValue:
                return "unavailable"
            default:
                return "unavailable"
            }
        }

        let detectedMethod: String
        switch context.biometryType {
        case .faceID: detectedMethod = "face"
        case .touchID: detectedMethod = "fingerprint"
        default: detectedMethod = "biometric"
        }

        do {
            let matched = try await context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: reason)
            return matched ? "passed:\(detectedMethod)" : "failed:authentication-rejected"
        } catch let authError as LAError {
            switch authError.code {
            case .userCancel, .systemCancel, .appCancel, .userFallback:
                return "cancelled"
            case .biometryNotEnrolled, .passcodeNotSet:
                return "not-enrolled"
            case .biometryLockout:
                return "locked"
            case .biometryNotAvailable:
                return "unavailable"
            default:
                return "failed:\(authError.localizedDescription)"
            }
        } catch {
            return "failed:\(error.localizedDescription)"
        }
    }
}
