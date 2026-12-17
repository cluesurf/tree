// Thin Node runtime primitives for `@tree/intelligence` accelerator kernels.
// Bound via `bind accelerator-host, name 'global:accelerator-host'` in
// `../../../language-model/native/accelerator.term`.
const acceleratorHost = (() => {
  const floatView = new DataView(new ArrayBuffer(4))

  return {
    float32ToBits(value: number): number {
      floatView.setFloat32(0, value, true)
      return floatView.getUint32(0, true)
    },

    bitsToFloat32(bits: number): number {
      floatView.setUint32(0, bits >>> 0, true)
      return floatView.getFloat32(0, true)
    },

    fastDot(left: number[], right: number[]): number {
      const n = Math.min(left.length, right.length)
      let s0 = 0
      let s1 = 0
      let s2 = 0
      let s3 = 0
      let i = 0
      const limit = n - 3
      for (; i < limit; i += 4) {
        s0 += left[i]! * right[i]!
        s1 += left[i + 1]! * right[i + 1]!
        s2 += left[i + 2]! * right[i + 2]!
        s3 += left[i + 3]! * right[i + 3]!
      }
      let total = s0 + s1 + (s2 + s3)
      for (; i < n; i++) {
        total += left[i]! * right[i]!
      }
      return total
    },

    fastMatvec(matrix: number[], rows: number, columns: number, vector: number[]): number[] {
      const output = new Array<number>(rows)
      for (let row = 0; row < rows; row++) {
        const base = row * columns
        let accumulator = 0
        for (let column = 0; column < columns; column++) {
          accumulator += matrix[base + column]! * vector[column]!
        }
        output[row] = accumulator
      }
      return output
    },

    backendName(): string {
      return 'node-v8-simd'
    },
  }
})()
