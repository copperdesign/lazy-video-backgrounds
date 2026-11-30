# @copperdesign/lazy-video-backgrounds

[![npm version](https://img.shields.io/npm/v/@copperdesign/lazy-video-backgrounds.svg)](https://www.npmjs.com/package/@copperdesign/lazy-video-backgrounds)
[![bundle size](https://img.shields.io/bundlephobia/minzip/@copperdesign/lazy-video-backgrounds)](https://bundlephobia.com/package/@copperdesign/lazy-video-backgrounds)
[![license](https://img.shields.io/npm/l/@copperdesign/lazy-video-backgrounds.svg)](./LICENSE)

Sequentially-looping background-video playlist with progressive lazy loading and pause-when-offscreen.

Drop a row of `<video>` elements into a container, point this at the container, and they'll play one at a time, advance when each one ends (even if the next is still buffering), and pause automatically when you scroll away. No framework. No build step. ~1 KB minified.

```html
<div id="hero">
  <video preload="none" poster="clip-1.jpg" muted playsinline>
    <source src="clip-1.mp4" type="video/mp4">
  </video>
  <video preload="none" poster="clip-2.jpg" muted playsinline>
    <source src="clip-2.mp4" type="video/mp4">
  </video>
  <video preload="none" poster="clip-3.jpg" muted playsinline>
    <source src="clip-3.mp4" type="video/mp4">
  </video>
</div>

<script type="module">
  import lazyVideoBackgrounds from '@copperdesign/lazy-video-backgrounds';
  lazyVideoBackgrounds(document.getElementById('hero'));
</script>
```

That's the whole API.

## What it does

- **Plays one clip at a time.** Children of the root are taken in DOM order.
- **Lazy-loads the rest.** When a clip starts, only the *next* one is told to buffer (its `preload` raised to `auto`, then `load()`), so by the time the current finishes, the next is ready — and clips further down download nothing until their turn.
- **Advances on `ended`, judging readiness live.** The next clip counts as ready if its `readyState` is `HAVE_ENOUGH_DATA` or `canplaythrough` fired. If it isn't ready (iOS Safari, data saver and slow links never preload an idle clip), it starts anyway from 0 and may stall briefly while it buffers — better than replaying one clip forever. Set `advanceWhenNotReady: false` for the legacy behaviour (loop the current clip until the next reports ready).
- **Restarts replayed clips.** A clip that already played (wrap-around) starts again from 0; a one-clip playlist loops itself.
- **Pauses when offscreen.** An `IntersectionObserver` on the root pauses the active video when it scrolls out of view and resumes when it scrolls back in.
- **Tags state in CSS.** The currently-active video gets `.is-playing` or `.is-paused` — use these in your own styles for fades, overlays, etc.

## Install

```sh
npm install @copperdesign/lazy-video-backgrounds
```

Or vendor [`index.js`](./index.js) directly — it's a single file with no dependencies.

## API

```js
import lazyVideoBackgrounds from '@copperdesign/lazy-video-backgrounds';

const teardown = lazyVideoBackgrounds(root, options);
```

### `root`

The container element. Its direct `<video>` children are the playlist. Non-video children are ignored, so you can sprinkle in overlays, captions, etc.

### `options`

| Option | Default | Description |
|---|---|---|
| `autoplay` | `true` | Pick a starting clip and play it on init. Set `false` to take over playback control yourself. |
| `random` | `true` | Starting clip is random. Set `false` to start at the first child. |
| `pauseWhenOffscreen` | `true` | Pause the active video when the root scrolls out of the viewport. |
| `advanceWhenNotReady` | `true` | At `ended`, move on to the next clip even if it hasn't buffered enough (brief stall possible). `false` loops the current clip until the next is ready — which never happens on engines that don't preload idle clips. |
| `classNames.playing` | `'is-playing'` | Class added to the active, playing video. |
| `classNames.paused` | `'is-paused'` | Class added to the active, paused video. |

### Return value

A `teardown()` function. Call it to remove every event listener and disconnect the observer — useful in SPAs when the host element is unmounted.

```js
const teardown = lazyVideoBackgrounds(root);
// ...later
teardown();
```

## Markup recommendations

- Use `preload="none"` and a `poster` on every video. With `preload="auto"`, current Chromium, Firefox and WebKit buffer *every* clip at once — five clips, five downloads, before the first has finished. With `none`, nothing downloads until a clip is about to play: the module starts the first, and raises the next one's `preload` to `auto` as each clip begins. The poster (the clip's first frame) fills the gap while the first clip loads, and stays as the still frame if playback never starts.
- `preload="auto"` still works — the playlist behaves the same, it just costs every clip's bytes on page load.
- Use `muted` and `playsinline` — without them, mobile and autoplay policies will reject `play()`.
- Don't put `loop` on the videos. The script chains them on `ended`; `loop` would prevent that event from firing.
- List the smaller format first. The browser takes the first `<source>` it can play.

```html
<video preload="none" poster="clip.jpg" muted playsinline>
  <source src="clip.webm" type='video/webm; codecs="vp9"'>
  <source src="clip.mp4" type="video/mp4">
</video>
```

## CSS hooks

The currently active video carries `.is-playing` or `.is-paused`. Stack the videos absolutely, default them to `opacity: 0`, and fade in the playing one:

```css
#hero { position: relative; }
#hero video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  opacity: 0;
  transition: opacity 200ms ease-out;
}
#hero video.is-playing { opacity: 1; }
```

## Why this exists

A common hero pattern: several short clips that play back-to-back as a moving background. The naive implementation — five `<video>` tags and a sequencer that swaps them on `ended` — falls into two traps:

1. **`preload` is a hint, and both ends of it hurt.** With `preload="auto"`, browsers buffer every clip on page load, whether it plays in five seconds or never. With `preload="none"`, a clip that hasn't been played sits at `readyState 0` — and even `load()` may not move it past "can play" (Firefox honours `none` after `load()`). The naive sequencer either downloads everything up front or waits for a `canplaythrough` that never comes.
2. **`canplaythrough` is a fire-and-forget event.** If it fires before your handler attaches (a real race with small clips), you'll never observe it.

This module fixes both: it seeds readiness from `readyState` *and* listens for the event, and when a clip starts playing it raises the next clip's `preload` to `auto` and calls `load()` (once, and never on a clip that is already fetching, so buffered data isn't discarded) — so exactly one clip buffers ahead. Readiness is re-read from `readyState` at `ended`, and an unready next clip no longer blocks the playlist.

## Contributing

PRs and issues welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for setup,
the PR workflow, and what fits the scope of the module. The repo follows
the [Contributor Covenant](CODE_OF_CONDUCT.md).

Quick version: fork, branch off `main`, exercise your change against
`example.html` in at least one non-Chromium browser, open a PR. I
(@copperdesign) review and merge.

## Releasing (maintainer notes)

The package is published to npm as
[`@copperdesign/lazy-video-backgrounds`](https://www.npmjs.com/package/@copperdesign/lazy-video-backgrounds)
and installable in any project with:

```sh
npm install @copperdesign/lazy-video-backgrounds
```

For future releases:

```sh
npm version patch        # or minor / major — bumps package.json, commits, tags vX.Y.Z
git push --follow-tags
gh release create vX.Y.Z --generate-notes
```

The `release.yml` GitHub Actions workflow handles the rest: it smoke-checks
the module, verifies the tag matches `package.json`, and publishes to npm
with provenance. It authenticates through npm Trusted Publishing (OIDC),
so there is no token to rotate; the trusted publisher is configured on the
package's settings page on npmjs.com.

## License

MIT — see [LICENSE](./LICENSE).

Created by [Christian Fillies](https://www.christianfillies.com).
