# term-render3d

Physically based multi-bounce Monte Carlo path tracer written in pure Term 4.0 with zero raw hex, zero inline foreign code, and a self-contained lossless 24-bit RGB PNG encoder.

## Scene and Rendering Pipeline

`base.term` renders four hero spheres resting on an analytically anti-aliased infinite warm-ivory and deep-slate checkerboard plane beneath a golden-hour Rayleigh/Mie sky dome with a glowing solar disk and horizon haze.

- Center hero crystal glass sphere (`IOR = 1.5`) using exact Snell refraction, Schlick Fresnel reflection, total internal reflection, aqua-emerald Beer-Lambert volume absorption, direct specular catchlight, and transmitted caustic focusing on the checkerboard plane
- Left hero mirror chrome metallic sphere reflecting the crystal glass orb, brushed gold orb, checkerboard, and sky
- Right hero brushed GGX gold metallic sphere (`roughness = 0.14`) using Trowbridge-Reitz microfacet half-vector sampling and conductor Fresnel shading
- Foreground-right warm terracotta matte sphere with multi-bounce indirect diffuse light and soft area-light sun shadows
- Deterministic PCG32 + Roberts R2 low-discrepancy stratified sampling up to 6 bounces, deterministic floor Fresnel clearcoat reflection, atmospheric horizon fog, ACES filmic tone mapping, exact IEC 61966-2-1 sRGB encoding, and pure-Term streaming lossless 24-bit RGB PNG output (IEEE CRC-32, Adler-32, and stored DEFLATE)

## Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `TERM_RENDER3D_WIDTH` | `1024` | Output image width in pixels |
| `TERM_RENDER3D_HEIGHT` | `1024` | Output image height in pixels |
| `TERM_RENDER3D_SAMPLES` | `16` | Monte Carlo paths per pixel |
| `TERM_RENDER3D_OUTPUT` | `term-render3d.png` | Destination PNG file path |

## Check and Build

```sh
term check --strict case/zerolang/render3d/base.term
term format --check case/zerolang/render3d/base.term
term lint --strict case/zerolang/render3d/base.term

RUSTFLAGS="-C target-cpu=native" term build -e rust --compile --release -o host/render3d case/zerolang/render3d/base.term
```

## Run

Render the default `1024 x 1024` 16-SPP scene:

```sh
./host/render3d/base
```

Run the apples-to-apples `32 x 32` 4-SPP benchmark mode:

```sh
TERM_RENDER3D_WIDTH=32 TERM_RENDER3D_HEIGHT=32 TERM_RENDER3D_SAMPLES=4 TERM_RENDER3D_OUTPUT=term-render3d-32.png ./host/render3d/base
```

## Comparison vs Zerolang `examples/render3d`

| Metric | Zerolang `examples/render3d` | `term-render3d` (Term 4.0) |
| --- | --- | --- |
| Source format | Raw x86-64 machine hex | Pure readable Term 4.0 (0 inline foreign code, 0 hex) |
| Default resolution and SPP | `32 x 32`, 4 SPP (4,096 rays) | `1024 x 1024`, 16 SPP (16,777,216 primary rays) |
| Scene complexity | 1 diffuse orange sphere | 4 PBR spheres (glass + caustic, chrome, brushed GGX gold, terracotta), filtered checkerboard, floor reflections, Rayleigh/Mie sky |
| `32 x 32` 4-SPP warm median | ~7 ms | 6.43 ms (5.72 ms on idle CPU) |
| `1024 x 1024` 16-SPP warm median | Not supported | 2,485.88 ms (2.49 s single-threaded) |
| Stripped native release binary | 12,288 B raw hex | 460,880 B native binary |
