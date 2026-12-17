// Thin Swift runtime primitives for `@tree/intelligence` llama.cpp native bridge.
// Bound via `bind llama-host, name 'global:llama-host'` in
// `../../../language-model/native/llama.term`.
import Foundation

enum llamaHost {
    static func probeBinary(_ binaryName: String) -> String {
        let manager = FileManager.default
        for directory in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"] {
            let candidate = "\(directory)/\(binaryName)"
            if manager.isExecutableFile(atPath: candidate) {
                return candidate
            }
        }
        return ""
    }

    static func probeLibrary() -> String {
        let manager = FileManager.default
        for directory in ["/opt/homebrew/lib", "/usr/local/lib", "/usr/lib"] {
            for name in ["libllama.dylib", "libllama.so"] {
                let candidate = "\(directory)/\(name)"
                if manager.fileExists(atPath: candidate) {
                    return candidate
                }
            }
        }
        return ""
    }

    static func accelerationLabel() -> String {
        return "metal"
    }

    static func fileBytes(_ targetPath: String) -> Int {
        return (try? FileManager.default.attributesOfItem(atPath: targetPath)[.size] as? Int) ?? 0
    }

    static func spawnQuantize(_ binaryPath: String, _ arguments: SeedList<String>) -> String {
        return "-1|swift target requires direct libllama linkage for quantization"
    }
}
