// Thin Rust runtime primitives for `@tree/intelligence` accelerator kernels.
// Bound via `bind accelerator-host, name 'global:accelerator-host'` in
// `../../../language-model/native/accelerator.term`.
mod accelerator_host {
    use std::cell::RefCell;
    use std::rc::Rc;

    pub fn float32_to_bits(value: f64) -> i64 {
        (value as f32).to_bits() as i64
    }

    pub fn bits_to_float32(bits: i64) -> f64 {
        f32::from_bits(bits as u32) as f64
    }

    pub fn fast_dot(left: Rc<RefCell<Vec<f64>>>, right: Rc<RefCell<Vec<f64>>>) -> f64 {
        let left_slice = left.borrow();
        let right_slice = right.borrow();
        let count = left_slice.len().min(right_slice.len());
        let mut accumulator = 0.0_f64;
        for index in 0..count {
            accumulator += left_slice[index] * right_slice[index];
        }
        accumulator
    }

    pub fn fast_matvec(
        matrix: Rc<RefCell<Vec<f64>>>,
        rows: i64,
        columns: i64,
        vector: Rc<RefCell<Vec<f64>>>,
    ) -> Rc<RefCell<Vec<f64>>> {
        let matrix_slice = matrix.borrow();
        let vector_slice = vector.borrow();
        let row_count = rows as usize;
        let column_count = columns as usize;
        let mut output = Vec::with_capacity(row_count);
        for row in 0..row_count {
            let base = row * column_count;
            let mut accumulator = 0.0_f64;
            for column in 0..column_count {
                accumulator += matrix_slice[base + column] * vector_slice[column];
            }
            output.push(accumulator);
        }
        Rc::new(RefCell::new(output))
    }

    pub fn backend_name() -> String {
        "rust-native-simd".to_string()
    }
}
