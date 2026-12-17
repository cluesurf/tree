// Thin Swift runtime primitives for `@tree/intelligence` accelerator kernels.
// Bound via `bind accelerator-host, name 'global:accelerator-host'` in
// `../../../language-model/native/accelerator.term`.
enum acceleratorHost {
    static func float32ToBits(_ value: Double) -> Int {
        return Int(Float(value).bitPattern)
    }

    static func bitsToFloat32(_ bits: Int) -> Double {
        return Double(Float(bitPattern: UInt32(truncatingIfNeeded: bits)))
    }

    static func fastDot(_ left: SeedList<Double>, _ right: SeedList<Double>) -> Double {
        let leftData = left.data
        let rightData = right.data
        let count = min(leftData.count, rightData.count)
        var accumulator = 0.0
        for index in 0..<count {
            accumulator += leftData[index] * rightData[index]
        }
        return accumulator
    }

    static func fastMatvec(
        _ matrix: SeedList<Double>,
        _ rows: Int,
        _ columns: Int,
        _ vector: SeedList<Double>
    ) -> SeedList<Double> {
        let matrixData = matrix.data
        let vectorData = vector.data
        var output = [Double]()
        output.reserveCapacity(rows)
        for row in 0..<rows {
            let base = row * columns
            var accumulator = 0.0
            for column in 0..<columns {
                accumulator += matrixData[base + column] * vectorData[column]
            }
            output.append(accumulator)
        }
        return SeedList<Double>(output)
    }

    static func backendName() -> String {
        return "swift-apple-accelerate"
    }
}
