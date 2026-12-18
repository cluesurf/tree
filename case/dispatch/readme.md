# Dispatch Service

Multi-module HTTP/1.1 and JSON logistics work-order dispatch service written in pure Term 4.0 with no external packages and no inline native code blocks.

## Modules

- `code/wire.term`: HTTP/1.1 request envelope parser, case-insensitive header lookup, query string extraction, bounded strict JSON object validator, and CRLF response encoder with exact UTF-8 `content-length`, `content-type: application/json`, optional CORS preflight headers, `allow` headers, and `connection: close`.
- `code/depots.term`: Handlers for `GET/POST /dispatch/depots`, `GET /dispatch/depots/:id`, `GET/POST /dispatch/depots/:id/update`, and `GET/POST /dispatch/depots/:id/archive`.
- `code/shipments.term`: Handlers for `OPTIONS/GET /shipments`, `GET/POST /dispatch/shipments`, `GET /dispatch/shipments/:id`, `GET/POST /dispatch/shipments/:id/update`, and `GET/POST /dispatch/shipments/:id/cancel`.
- `code/manifests.term`: Handlers for `GET/POST /dispatch/manifests`.
- `code/events.term`: Handlers for `GET/POST /dispatch/events`.
- `code/query.term`: Cross-resource filtered search for `GET /dispatch/query`.
- `code/router.term`: Top-level router composing all five resource modules alongside `GET /status`, `405 Method Not Allowed`, and `404 Not Found`.
- `code/base.term`: CLI entry point reading an HTTP/1.1 request envelope from `argv[1]` and writing the formatted wire response to standard output.

## Verify and Run

From the workspace root, format, typecheck, lint, test, and compile to a native binary:

```sh
node deck/term/deck/term/host/line.js format --check deck/term/deck/tree/case/dispatch/code deck/term/deck/tree/case/dispatch/test
node deck/term/deck/term/host/line.js check --strict deck/term/deck/tree/case/dispatch/code/base.term
node deck/term/deck/term/host/line.js lint --strict --all deck/term/deck/tree/case/dispatch/code deck/term/deck/tree/case/dispatch/test
node deck/term/deck/term/host/line.js test deck/term/deck/tree/case/dispatch/test/dispatch.term
node deck/term/deck/term/host/line.js build --emit rust --compile --dev --output tmp/dispatch-bin deck/term/deck/tree/case/dispatch/code/base.term
```
