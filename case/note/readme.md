# note

A full-stack todo application and REST API written in pure Term, sharing one typed domain model across Web, Rust, iOS UIKit, and Android Jetpack Compose.

## Features

- Saves tasks to a JSON file configured by `NOTE_DATA` (defaults to `./data.json`)
- Serves a JSON REST API for creating, listing, filtering, updating, toggling, archiving, and deleting tasks, plus health and summary stats endpoints
- Renders a server-side HTML interface with light and dark theme tokens, automatic HTML escaping, status tabs, search, and progressive forms
- Proves domain invariants and list bounds at build time
- Compiles the shared reactive screen to Web, Rust, iOS UIKit, Android Jetpack Compose, and Compose Desktop

## Project layout

- [`code/model.term`](./code/model.term) defines the task domain types, filters, sorting, bounds checks, and compile-time proofs.
- [`code/store.term`](./code/store.term) handles JSON persistence, timestamps, and CRUD operations.
- [`code/view.term`](./code/view.term) and [`code/style/look.term`](./code/style/look.term) define the reactive web UI and light/dark stylesheet.
- [`code/api.term`](./code/api.term) handles REST routing, query parsing, JSON validation, and error responses.
- [`code/boot.term`](./code/boot.term) wires the HTTP server, REST API, and server-rendered pages together.
- [`code/screen.term`](./code/screen.term) and [`code/app.term`](./code/app.term) define the shared native screen for iOS, Android, and desktop.
- [`face/base.term`](./face/base.term) and [`code/cask.term`](./code/cask.term) mount the same reactive screen inside a native Cask WebView desktop window.
- [`test/todo.term`](./test/todo.term) runs unit tests, HTML escaping checks, persistence tests, and live HTTP integration tests.

## Sample commands

Install dependencies and start the development server with live rebuilds:

```sh
term install
term develop --port 3456
```

Run with an isolated data file:

```sh
NOTE_DATA=/tmp/note-demo.json term run --port 3456
```

Check types, sandbox purity, formatting, linting, proofs, and tests:

```sh
term check code/model.term
term check --sandbox pure code/model.term
term format --check
term lint
term prove
term test
```

Build native mobile and desktop targets from the shared screen:

```sh
term build --target uikit --entry code/app.term
term build --target compose --entry code/app.term
term build --target compose-android --entry code/app.term
```

## Live device and desktop runbook

### Web

Start the local server with live rebuilds on port 3456:

```sh
term develop --port 3456
```

### Expo (iOS and Android)

Emit the React Native + Expo project from `code/view.term` and `code/style/look.term`, then install packages and boot the iOS simulator or Android emulator:

```sh
term build --target expo --entry code/view.term --output host/expo
pnpm --dir host/expo install
pnpm --dir host/expo run ios
pnpm --dir host/expo run android
```

To run interactively with Expo Go on a physical iPhone or Android device:

```sh
pnpm --dir host/expo start
```

### Cask Native Desktop (macOS)

Build the relocatable macOS `.app` bundle (`host/macos/Note.app`) and open it:

```sh
term build --target macos --page face/base.term --entry code/cask.term
open host/macos/Note.app
```

Develop with live WebView hot swaps inside the native macOS window:

```sh
term develop --target macos --page face/base.term --entry code/cask.term
```

## REST API examples

Check server health and create a task:

```sh
curl http://127.0.0.1:3456/health
curl -X POST http://127.0.0.1:3456/api/todos \
  -H 'content-type: application/json' \
  -d '{"title":"Ship release","project":"Core","priority":"urgent","tags":["api","release"]}'
```

Filter, inspect, update, toggle, archive, check stats, and clean up:

```sh
curl 'http://127.0.0.1:3456/api/todos?status=open&priority=urgent&sort=priority'
curl http://127.0.0.1:3456/api/todos/1
curl -X PATCH http://127.0.0.1:3456/api/todos/1 \
  -H 'content-type: application/json' \
  -d '{"notes":"Verified on all targets"}'
curl -X POST http://127.0.0.1:3456/api/todos/1/toggle
curl -X POST http://127.0.0.1:3456/api/todos/1/archive
curl http://127.0.0.1:3456/api/stats
curl -X DELETE http://127.0.0.1:3456/api/todos/completed
curl -X DELETE http://127.0.0.1:3456/api/todos/1
```
