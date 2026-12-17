// Thin Kotlin runtime primitives for `@tree/intelligence` accelerator kernels.
// Bound via `bind accelerator-host, name 'global:accelerator-host'` in
// `../../../language-model/native/accelerator.term`.
object acceleratorHost {
    fun float32ToBits(value: Double): Long {
        return java.lang.Float.floatToRawIntBits(value.toFloat()).toLong() and 0xFFFFFFFFL
    }

    fun bitsToFloat32(bits: Long): Double {
        return java.lang.Float.intBitsToFloat(bits.toInt()).toDouble()
    }

    fun fastDot(left: MutableList<Double>, right: MutableList<Double>): Double {
        val count = minOf(left.size, right.size)
        var accumulator = 0.0
        for (index in 0 until count) {
            accumulator += left[index] * right[index]
        }
        return accumulator
    }

    fun fastMatvec(
        matrix: MutableList<Double>,
        rows: Long,
        columns: Long,
        vector: MutableList<Double>
    ): MutableList<Double> {
        val rowCount = rows.toInt()
        val columnCount = columns.toInt()
        val output = ArrayList<Double>(rowCount)
        for (row in 0 until rowCount) {
            val base = row * columnCount
            var accumulator = 0.0
            for (column in 0 until columnCount) {
                accumulator += matrix[base + column] * vector[column]
            }
            output.add(accumulator)
        }
        return output
    }

    fun backendName(): String {
        return "kotlin-jvm-vector"
    }
}
