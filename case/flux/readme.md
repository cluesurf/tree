# flux

Conway's Game of Life and configurable cellular automata written in pure Term, with build-time proven grid bounds, population conservation laws, terminal and web interfaces, and identical deterministic output across Node, Rust, Swift, and Kotlin.

## Features

- Runs Conway's Game of Life by default and parses custom birth/survival rules such as HighLife, Seeds, and Day & Night
- Includes six classic presets: glider, blinker, toad, pulsar, r-pentomino, and the Gosper glider gun
- Switches between toroidal wrap-around grids and bounded dead-wall edges
- Renders ASCII grids, Unicode half-block frames, and live terminal animations
- Serves an interactive reactive web UI using Term's declarative views and stylesheets
- Proves grid indexing bounds and population conservation at build time with zero runtime bounds errors
- Produces byte-identical simulation results across Node, Rust, Swift, and Kotlin

## Project layout

- [`code/grid.term`](./code/grid.term) defines the grid model, rule parser, neighbor step engine, presets, and compile-time proofs.
- [`code/render.term`](./code/render.term) renders ASCII and Unicode half-block frames.
- [`code/boot.term`](./code/boot.term) defines the CLI schema and simulation runner.
- [`code/view.term`](./code/view.term) and [`code/style/look.term`](./code/style/look.term) define the interactive web UI and stylesheet.
- [`code/web.term`](./code/web.term) serves the interactive web view.
- [`test/flux.term`](./test/flux.term) tests oscillators, gliders, custom rules, presets, renderers, and reactive views.

## Sample commands

Install dependencies and inspect all available CLI flags:

```sh
term install
term run -- flux --help
```

Run the default 20-generation glider simulation:

```sh
term run -- flux
```

Try classic presets and Unicode half-block rendering:

```sh
term run -- flux --preset pulsar --steps 12 --blocks
term run -- flux --preset gosper --steps 30 --blocks
term run -- flux --preset toad --steps 6
```

Run custom rules, custom dimensions, and bounded edges:

```sh
term run -- flux --preset r-pentomino --rule "B36/S23" --steps 20 --bounded
term run -- flux --preset blinker --rule "B2/S" --width 16 --height 8 --steps 4
term run -- flux --preset pulsar --rule "B3678/S34678" --steps 6 --blocks
```

Watch a live terminal animation:

```sh
term run -- flux --preset r-pentomino --steps 60 --animate --delay 80
```

Start the interactive web UI:

```sh
term run code/web.term --port 4901
```

Check types, sandbox purity, formatting, linting, tests, proofs, and compile a native Rust binary:

```sh
term check code/grid.term
term check --sandbox pure code/grid.term
term format --check
term lint
term test
term prove
term build code/boot.term --emit rust --compile
```
