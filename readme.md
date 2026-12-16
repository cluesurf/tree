# Tree

Universal domain framework built on top of [Term](https://github.com/cluesurf/term).

Tree holds domain decks that plug into `@term/base` without inflating the core language compiler or runtime. Each package lives under `deck/<name>/` with the same layout as `term`.

## Packages

- [`@tree/build`](deck/build/deck.term) holds content-addressed incremental DAG build graph and artifact cache primitives.
- [`@tree/call`](deck/call/deck.term) holds declarative REST resource query, select, filter, cursor pagination, and mutation primitives.
- [`@tree/cluster`](deck/cluster/deck.term) holds job queues, leases, retries, cron schedules, and durable workflows.
- [`@tree/container`](deck/container/deck.term) holds OCI Image Spec v1.1 manifest, config, layer, and registry primitives.
- [`@tree/data`](deck/data/deck.term) holds data validation schemas and runtime validators.
- [`@tree/database`](deck/database/deck.term) holds SQL drivers, connection pools, migrations, queries, and outbox primitives.
- [`@tree/display`](deck/display/deck.term) holds cross-target DOM, view, terminal, desktop, and mobile display bridges.
- [`@tree/grammar`](deck/grammar/deck.term) holds extended binary (`blob/`), text (`text/`), and tree-dialect (`tree/`) format and language grammars built on `@term/grammar`.
- [`@tree/graphics/base`](deck/graphics/deck.term) holds WebGPU and software 2D/3D rendering math, shaders, buffers, and render passes.
- [`@tree/identity`](deck/identity/deck.term) holds authentication, sessions, authorization policies, and enterprise federation.
- [`@tree/infrastructure`](deck/infrastructure/deck.term) holds declarative infrastructure stacks, OpenTofu JSON compiler, plan analyzer, and deploy rollback pipelines.
- [`@tree/intelligence`](deck/intelligence/deck.term) holds classical ML, GBDT, clustering, anomaly detection, tensors, autograd, quantization, ONNX, LLM inference, RAG, structured outputs, evals, guardrails, agents, MCP client and server, NLP, computer vision, reinforcement learning, and ML operations.
- [`@tree/interface`](deck/interface/deck.term) holds headless user interface components, styling, fonts, layouts, and interactive interface logic.
- [`@tree/media/base`](deck/media/deck.term) holds image transforms, PNG/PPM codecs, Open Graph SVG rendering, PDF generation, WAV audio, and DSP filters.
- [`@tree/messaging`](deck/messaging/deck.term) holds email, SMTP, notifications, realtime presence, and webhooks.
- [`@tree/network`](deck/network/deck.term) holds HTTP server, routing, middleware, cookies, CORS, CSRF, WebSockets, and HTML escaping.
- [`@tree/provider`](deck/provider/deck.term) holds thin third-party API connectors for AI inference, cloud, payments, communications, and developer platforms.
- [`@tree/robotics`](deck/robotics/deck.term) holds deterministic robotics foundations, safety invariants, simulation, hardware buses, sensors, actuators, controllers, estimation, SLAM, URDF/SDF robot descriptions, perception, voxel worlds, motion planning, missions, fleet dispatch, MCAP recording, and bridge adapters.
- [`@tree/secret`](deck/secret/deck.term) holds encrypted secret manifests, keychains, vaults, zero-plaintext injection, and leak guards.
- [`@tree/security`](deck/security/deck.term) holds PII and secret redaction, CSP and security headers, WAF request guard, consent and erasure sweeps, hash-chained audit logs, and CycloneDX SBOM.
- [`@tree/storage`](deck/storage/deck.term) holds object storage, SigV4 signing, uploads, attachments, and caching.
- [`@tree/telemetry`](deck/telemetry/deck.term) holds structured application metrics and observability hooks.
- [`@tree/web`](deck/web/deck.term) holds web client routing, loaders, islands, progressive forms, offline sync, and request scopes.
- [`@tree/workspace`](deck/workspace/deck.term) holds multi-tenant administration, billing, flags, retention, and isolation laws.

## Layout

```text
deck.term          workspace manifest (@tree/code)
deck/<name>/       domain packages (@tree/<name>)
test/<name>/       verification suites
```

## License

Apache-2.0. See [LICENSE](LICENSE).
