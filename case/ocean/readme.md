# Term Ocean

A photorealistic open-ocean physical simulator written in pure, readable Term 4.0 (`base.term`) with zero external dependencies and zero inline native code blocks. It compiles through the Term compiler directly to a native release binary and writes a lossless 24-bit RGB PNG.

## What It Simulates

- **Two-cascade 256x256 JONSWAP and Phillips wave synthesis**: Generates a 180-meter deep-swell cascade and a 23-meter wind-chop cascade using Box-Muller Gaussian harmonics, deep-water gravity dispersion quantized to exact 10.0-second periodic multiples (`t = 0.0` and `t = 10.0` match bit-for-bit), and a pure-Term radix-2 Cooley-Tukey 2D inverse FFT producing height, choppy horizontal displacement, analytical surface slopes, and central-difference folding Jacobian grids.
- **Conservative block-bound raymarch and bisection**: Precomputes a 32x32 3x3-dilated height bound grid to skip empty air above the waves, marches rays with contractive two-pass choppy displacement inversion in the near field (`<= 85 m`), and refines every surface intersection with 7-step bisection for artifact-free wave silhouettes.
- **Volumetric backlit sky and atmosphere**: Replaces a flat sky gradient with Rayleigh zenith-to-horizon scattering, broad and tight Mie solar aureoles, a crisp solar disk, domain-warped 5-octave backlit maritime cumulus clouds with shadowed undersides and warm silver rims, and high-altitude cirrus streaks reflected faithfully across the ocean surface.
- **Physically based ocean shading**: Combines distance-filtered cascade slopes, analytical foreground capillary micro-ripples, Schlick Fresnel sky and cloud reflections (`F0 = 0.0204`), deep sapphire troughs, backlit emerald-turquoise wave-crest subsurface scattering, dual-lobe Smith-GGX sun specular glint with distance roughness filtering, multi-scale perforated lacy whitecap foam and windblown spindrift driven by Jacobian folding, and marine horizon aerial haze.
- **Tone mapping and parallel pure-Term PNG encoding**: Applies ACES Filmic tone mapping and exact IEC 61966-2-1 sRGB encoding, renders 16 load-balanced horizontal bands in parallel (`walk ... mark parallel`) with a pure-sky fast path that skips FFT synthesis on sky-only threads, and encodes lossless multi-`IDAT` 24-bit RGB PNG chunks with per-band CRC-32 and homomorphic Adler-32 merging.

## Build and Run

Check, format, lint, and compile from the Term repository root:

```sh
node host/line.js check case/zerolang/ocean/base.term
node host/line.js format --check case/zerolang/ocean/base.term
node host/line.js lint --all case/zerolang/ocean/base.term
node host/line.js build --emit rust --compile --release --output tmp/ocean-bin case/zerolang/ocean/base.term
```

Run the compiled native binary:

```sh
TERM_OCEAN_OUTPUT=term-ocean.png \
TERM_OCEAN_WIDTH=1200 \
TERM_OCEAN_HEIGHT=1200 \
TERM_OCEAN_TIME=0.0 \
./tmp/ocean-bin/base
```

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `TERM_OCEAN_OUTPUT` | `term-ocean.png` | Output file path for the 24-bit RGB PNG |
| `TERM_OCEAN_WIDTH` | `1200` | Image width in pixels |
| `TERM_OCEAN_HEIGHT` | `1200` | Image height in pixels |
| `TERM_OCEAN_TIME` | `0.0` | Simulation phase time in seconds (exact 10.0-second seamless loop) |

## Measured Verification (`1200 x 1200`)

Measured on Apple Silicon (18-core ARM64, under shared host load average ~7-9):

| Metric | Zerolang `examples/ocean/ocean.hex` | Term `case/zerolang/ocean/base.term` |
| --- | --- | --- |
| Source form | 2,519 lines / 140 KB raw x86-64 machine-code hex | 2,536 formatted lines (1,863 code lines) / 71.3 KB readable Term 4.0 |
| Compiler and lint gates | Hand-assembled hex bytes | `check` 2 ms (0 errors, 0 warnings), `format --check` 0 unformatted, `lint --all` 0 findings |
| Native binary size | 16,384 B raw x86-64 ELF | 525,264 B (`term build --release`) / 453,328 B (`target-cpu=native`, fat LTO) |
| Render time (`1200 x 1200`) | 1,074 ms (Rosetta) / 2,220 ms (Xeon) | **385.6 ms median** (269.7 ms min) standard / **372.6 ms median** (264.7 ms min) native-tuned |
| Seamless loop (`64 x 64`) | Exact 10.0 s loop | Verified bit-exact (`t = 0.0` vs `t = 10.0` SHA-256 identical, 0/12,444 bytes differ, `t = 5.0` differs) |
| PNG integrity (`1200 x 1200`) | 24-bit RGB PNG | 4,321,857 bytes, 20 chunks, all CRC-32 and full zlib/Adler-32 decompression verified |
| Visual features | 2-cascade choppy sea, turquoise crest, flat grey-white sky | 2-cascade choppy sea, volumetric 5-octave backlit cumulus + cirrus sky reflected in water, foreground capillary ripples, emerald backlit SSS, lacy whitecap foam + spindrift |
