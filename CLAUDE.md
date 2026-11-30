# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A single-file, zero-dependency browser ES module published as `@copperdesign/lazy-video-backgrounds`. The entire module is `index.js` (~130 lines). There is no build step, no bundler, no transpile, no `npm install` (no deps, runtime or dev).

## Running and testing

There is no test suite and no dev server config. The module is exercised against `example.html` in a real browser:

```sh
python3 -m http.server 8000
# visit http://localhost:8000/example.html
```

The `clips/` directory referenced by `example.html` is gitignored — drop a few short `.mp4` files in there to exercise sequencing locally.

File-protocol won't work (ES modules require `http(s)://`).

`test/sequence.mjs` is a headless check that the playlist keeps advancing for 3 laps (the WebKit regression) and that `teardown()` stops it. `--scenario idle` simulates an engine that never preloads an idle clip (no `load()`, `preload` stays `none`); `--advance-when-not-ready false --expect loop` checks the legacy path still loops the first clip. It is not published and not run by CI; Playwright is not a dependency, so point `PLAYWRIGHT_PATH` at an install (see the script header).

CI (`.github/workflows/ci.yml`) does only smoke checks: `node --check index.js`, validates `package.json`, confirms the `exports` map points at a real file, and asserts the `/*! ... */` license banner on line 1 is intact. Run any of these locally if you suspect breakage.

## Architecture — the non-obvious parts

The naive "swap video on `ended`" approach has two failure modes that drive almost every design choice in `index.js`. Understanding them is the difference between editing this file safely and breaking the core invariant.

1. **`preload` is a hint, and neither value is safe on its own.** With `preload="auto"`, Chromium, Firefox and WebKit all buffer every clip on page load (measured 2026-11-03: five clips, 8.9 MB, all at `readyState 4` within 1.5 s). With `preload="none"` — the recommended markup — an unplayed clip sits at `readyState 0`, and `load()` alone may not take it to `canplaythrough`: Firefox honours `none` after `load()` (one stall in eight runs), and Chromium suspends and restarts the fetch (40–60 % extra bytes). Waiting for `canplaythrough` on the next clip loops forever unless something raises its hint.
2. **`canplaythrough` is fire-and-forget.** With small clips and `preload="auto"`, it can fire before the listener attaches — gone by the time the handler runs.

The module handles both by:

- **Seeding readiness from both directions.** `video.canplaythru` is set from `readyState >= 4` AT init (catches the already-fired case) AND updated by the `canplaythrough` listener (keeps it accurate as buffering progresses). Don't replace one with the other — the race needs both.
- **Warming exactly one clip ahead.** `warm(next)` runs when the current clip starts playing (`onPlay`) and again in `onEnded` if next still isn't ready: it raises `next.preload` to `auto` and calls `load()` at most once per clip, and never on one already fetching (`networkState` 2) — a second `load()` discards buffered data. Raising the hint is what makes `preload="none"` markup work across engines; don't reduce it back to a bare `load()`. Clips further down keep `none` and download nothing.
- **Advancing on `ended` OR `timeupdate` with `ended && !paused`, once per play-through.** WebKit (Safari, every iOS browser) fires `pause`/`ended` only the first time a given `<video>` reaches its end; on later laps it sits on its last frame with no event, so an `ended`-only advance freezes after one lap. The `advanced` WeakSet dedupes the two signals and is cleared on `play`/`seeked`. `advance()` sets the playing class itself and pauses the stale clip, because WebKit fires no `play` for a clip it still counts as playing. `onPause` ignores clips in `advanced` so that pause can't strip the class from the new clip.
- **Advancing on `ended` even when next isn't ready** (`advanceWhenNotReady`, default true). Readiness is judged live (`readyState` or the flag) because engines that never preload an idle clip (iOS Safari, data saver) never fire `canplaythrough`; waiting for it replayed one clip forever. `advanceWhenNotReady: false` keeps the legacy loop-while-buffering path (rewind + replay until next is ready). A clip that already played starts from 0 when it is advanced to.

`IntersectionObserver` on the root handles pause-when-offscreen. It targets the active video by querying for `.${cls.playing}, .${cls.paused}` — those CSS class names are not just hooks for the host site's styling, they're how the module re-finds the active element after scroll changes. Renaming `classNames.playing`/`paused` via options is fine; just know the observer relies on the same names.

The returned `teardown()` must remove every listener and disconnect the observer — it's contractually idempotent-safe and used by SPA hosts. Any new listener added inside the main `forEach` needs a matching push to `teardowns`.

## Conventions that matter here

- **One file, zero deps, no build step.** These three constraints are load-bearing (see `CONTRIBUTING.md`'s "Hard no" list). Don't split `index.js`, don't introduce a bundler, don't add a runtime dep.
- **Preserve the `/*! ... */` header on line 1 of `index.js`.** It's the license notice that survives minification, and CI asserts it.
- **Comment WHY, not what.** The existing comments document browser quirks (preload behavior, event-ordering races, why both `readyState` and the event are needed). Match that register — don't narrate the next line, do explain hidden constraints.
- **Long descriptive names over clever short ones.** `playNextWhenReady` over `pnwr`.
- **`IntersectionObserver` is the floor.** No polyfills for browsers without it.

## Release flow

The repo is master-first; commits go straight to `main`. Releases are tag-triggered:

```sh
npm version patch        # bumps package.json, commits, tags vX.Y.Z
git push --follow-tags
gh release create vX.Y.Z --generate-notes
```

`.github/workflows/release.yml` publishes to npm with provenance from the tag, authenticated by npm Trusted Publishing (OIDC, configured on npmjs.com for `release.yml`). No token secret; it needs Node 24 for npm >= 11.5.1.
