# Tree

Universal domain framework built on top of [Term](https://github.com/cluesurf/term).

Tree holds domain decks that plug into `@term/base` without inflating the core language compiler or runtime. Each package lives under `deck/<name>/` with the same layout as `term`.

## Packages

- [`@tree/application`](deck/application/deck.term) holds DOM bindings, reactive views, rendering, HTTP server and client primitives, authentication, storage, cache, search, jobs, messaging, and observability.
- [`@tool/farm`](deck/farm/deck.term) holds mass-balance irrigation, growing conditions, greenhouse automation, crop lifecycles, and homestead operations.
- [`@tree/grammar`](deck/grammar/deck.term) holds extended binary (`blob/`), text (`text/`), and tree-dialect (`tree/`) format and language grammars built on `@term/grammar`.
- [`@tree/graphics/base`](deck/graphics/deck.term) holds WebGPU and software 2D/3D rendering math, shaders, buffers, and render passes.
- [`@tree/intelligence`](deck/intelligence/deck.term) holds classical ML, GBDT, clustering, anomaly detection, tensors, autograd, quantization, ONNX, LLM inference, RAG, structured outputs, evals, guardrails, agents, MCP client and server, NLP, computer vision, reinforcement learning, and ML operations.
- [`@tree/interface`](deck/interface/deck.term) holds declarative UI components, styling, fonts, layouts, and interactive interface logic.
- [`@tree/media/base`](deck/media/deck.term) holds image transforms, PNG/PPM codecs, Open Graph SVG rendering, PDF generation, WAV audio, and DSP filters.
- [`@tree/provider`](deck/provider/deck.term) holds thin third-party API connectors starting with live OpenAI, Anthropic, Gemini, local `llama.cpp`, and `vllm` streaming intelligence clients.
- [`@tree/robotics`](deck/robotics/deck.term) holds deterministic robotics foundations, safety invariants, simulation, hardware buses, sensors, actuators, controllers, estimation, SLAM, URDF/SDF robot descriptions, perception, voxel worlds, motion planning, missions, fleet dispatch, MCAP recording, and bridge adapters.

## Layout

```text
deck.term          workspace manifest (@tree/code)
deck/<name>/       domain packages (@tree/<name>)
test/<name>/       verification suites
```

## License

Apache-2.0. See [LICENSE](LICENSE).
