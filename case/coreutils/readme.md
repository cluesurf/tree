# Coreutils Showcase

Standalone, idiomatic Term 4.0 command-line utilities implementing classic POSIX and GNU coreutils workloads. Every program is written in pure readable Term using `@term/base` with zero inline native code blocks, zero raw machine-code hex, zero infix operators, and zero per-line string allocations on the hot path.

## Programs

| File | Lines | Counterpart | Algorithm and Supported Surface |
| --- | --- | --- | --- |
| [`wc.term`](./code/wc.term) | 379 | GNU `wc` | Single-pass raw byte scan counting lines (`0x0A`), ASCII words, and bytes. Supports `-l`, `-w`, `-c`, combined clusters, `--`, `-`, stdin, multi-file `total`, GNU column-width alignment, and POSIX error handling. |
| [`sort.term`](./code/sort.term) | 881 | GNU `sort` (`LC_ALL=C`) | Zero-copy line indexing over one flat byte buffer. Adaptive iterative MSD radix sort (257 buckets with common-prefix skip and stable insertion sort for small runs) for byte order, plus stable bottom-up mergesort for `-n`. Supports `-r`, `-n`, `-u`, `-s`, `--`, `-`, stdin, and multiple files. |
| [`grep-scan.term`](./code/grep-scan.term) | 448 | POSIX `grep -F` | Zero-allocation Boyer-Moore-Horspool substring search over raw bytes. With no arguments, runs the built-in self-test check and prints `grep scan ok`. With `<pattern> [file...]`, scans files or stdin with `-c` (`--count`), `-n` (`--line-number`), `--`, and POSIX exit codes (`0`, `1`, `2`). |

## Build and Run

Typecheck, lint, and verify formatting from the repository root:

```sh
term check case/coreutils/code/wc.term
term check case/coreutils/code/sort.term
term check case/coreutils/code/grep-scan.term
term lint case/coreutils/code/wc.term case/coreutils/code/sort.term case/coreutils/code/grep-scan.term
term format --check case/coreutils/code/wc.term case/coreutils/code/sort.term case/coreutils/code/grep-scan.term
```

Build native release binaries via the Rust emitter:

```sh
RUSTFLAGS="-C opt-level=3 -C target-cpu=native" term build -e rust --compile --release case/coreutils/code/wc.term -o out/wc
RUSTFLAGS="-C opt-level=3 -C target-cpu=native" term build -e rust --compile --release case/coreutils/code/sort.term -o out/sort
RUSTFLAGS="-C opt-level=3 -C target-cpu=native" term build -e rust --compile --release case/coreutils/code/grep-scan.term -o out/grep-scan
```

For stripped LTO binaries from the emitted `.rs` source:

```sh
rustc --edition 2021 -C opt-level=3 -C target-cpu=native -C lto=fat -C codegen-units=1 -C strip=symbols -A warnings out/wc/wc.rs -o out/wc/wc-native
```

## Measured Parity and Performance

Measured on Apple Silicon (macOS arm64), warm median of 5 runs after 1 warmup run, with `LC_ALL=C`:

| Utility | Workload | Term 4.0 Native | GNU Reference | BSD Reference | Output Parity |
| --- | --- | --- | --- | --- | --- |
| `wc` | 150,000 lines, 11.1 MB | 29.98 ms | 31.64 ms (`gwc`) | 38.82 ms (`wc`) | 22/22 cases byte-exact vs `gwc` |
| `sort` | 50,000 shuffled lines, 1.2 MB | 19.32 ms | 23.06 ms (`gsort`) | 24.51 ms (`sort`) | Byte-exact vs `gsort` + 21/21 edge cases |
| `grep-scan -c 0075000` | 150,000 lines, 11.1 MB (1 match) | 19.49 ms | n/a | 149.91 ms (`grep -F -c`) | 6/6 corpus cases byte-exact vs `grep -F` |
| `grep-scan -c fox` | 150,000 lines, 11.1 MB (150k matches) | 24.48 ms | n/a | 39.04 ms (`grep -F -c`) | 6/6 corpus cases byte-exact vs `grep -F` |
| `grep-scan` (no args) | Built-in self-test sample | 7.27 ms | n/a | n/a | Exact `grep scan ok` output |

## Binary Sizes

| Utility | `term build -e rust --compile --release` | Stripped LTO (`rustc -C opt-level=3 -C lto=fat -C strip=symbols`) |
| --- | --- | --- |
| `wc` | 602,960 B | 386,528 B |
| `sort` | 604,768 B | 403,072 B |
| `grep-scan` | 605,392 B | 403,072 B |
