# Arena Allocator, Bounded Collections, and Arithmetic Kernel

Deterministic fixed-capacity bump allocator, four arena-backed bounded data structures, exact checked and saturating fixed-width arithmetic (`u32`, `i32`, `u64`, `i64`), and an exact integer number-theory kernel written in pure Term 4.0 with no external packages and no inline native code blocks.

## Modules

- `code/allocator.term`: Fixed-capacity `byte-arena` carving aligned slices from a preallocated byte slab with explicit `maybe` exhaustion returns, bounds-checked byte/u32/i32 accessors, and in-place reset.
- `code/structures.term`: Arena-backed `bounded-list`, double-ended circular `ring-queue`, unique `bounded-set`, and key-value `bounded-table`, each storing packed 32-bit words directly inside a carved arena slice.
- `code/arithmetic.term`: Checked and saturating arithmetic for `u32`, `i32`, `u64` (exact 2x32-bit limbs with 16-bit schoolbook multiplication), and `i64` (exact 2x32-bit two's complement), plus `gcd`, `lcm`, `checked-lcm`, `mod-multiply`, `mod-pow`, deterministic Miller-Rabin `is-prime`, `sqrt-floor`, `factorial`, `binomial`, `divisor-count`, and `euler-totient`.
- `code/base.term`: CLI entry point executing the full deterministic self-verification suite across every module, printing `arena verification ok` on success and exiting `1` on any mismatch.

## Verify and Run

From the workspace root, format, typecheck, lint, test, and compile to a native binary:

```sh
node deck/term/deck/term/host/line.js format --check deck/term/deck/tree/case/arena/code deck/term/deck/tree/case/arena/test
node deck/term/deck/term/host/line.js check --strict deck/term/deck/tree/case/arena/code/base.term
node deck/term/deck/term/host/line.js lint --strict --all deck/term/deck/tree/case/arena/code deck/term/deck/tree/case/arena/test
node deck/term/deck/term/host/line.js test deck/term/deck/tree/case/arena/test/arena.term
node deck/term/deck/term/host/line.js build --emit rust --compile --dev --output tmp/arena-bin deck/term/deck/tree/case/arena/code/base.term
```
