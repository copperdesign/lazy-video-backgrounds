// Browser check for the clip sequencer: does the playlist keep advancing past lap 1?
// Not published (package.json "files" lists only index.js, README.md, LICENSE) and not run by CI.
//
//   node test/sequence.mjs [--engine webkit|chromium|firefox] [--index path/to/index.js] [--laps 3] [--executable path/to/browser]
//                          [--scenario normal|idle] [--advance-when-not-ready true|false] [--expect advance|loop]
//
// --scenario idle   simulates an engine that never preloads an idle clip (iOS Safari, data saver):
//                   preload stays "none", load() and the preload setter do nothing, so a clip only
//                   loads when it is played. Readiness is never reached before the clip starts.
// --expect loop     the legacy path (advanceWhenNotReady: false) must keep replaying the first clip.
//                   Passes when the playlist never leaves clip 0 and clip 0 ends more than once.
//
// Playwright is NOT a dependency of this repo. Point PLAYWRIGHT_PATH at a playwright install
// (the directory containing index.mjs), or leave it unset to use the newest one in the npx cache.
// Exits 1 if fewer than laps * clips advances happen (the WebKit freeze after lap 1).
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > -1 ? process.argv[i + 1] : fallback; };
const engine = arg('engine', 'webkit');
const indexFile = path.resolve(arg('index', path.join(here, '..', 'index.js')));
const laps = +arg('laps', 3);
const scenario = arg('scenario', 'normal');
const expect = arg('expect', 'advance');
const advanceFlag = arg('advance-when-not-ready');
const clipCount = 3;
const idle = scenario === 'idle';
const options = { random: false, ...(advanceFlag ? { advanceWhenNotReady: advanceFlag === 'true' } : {}) };
const idleShim = idle ? `
// An engine that never preloads an idle clip: no load(), no preload, until play() starts it.
HTMLMediaElement.prototype.load = function () {};
Object.defineProperty(HTMLMediaElement.prototype, 'preload', { get() { return this.getAttribute('preload') || 'none'; }, set() {} });
` : '';

const findPlaywright = () => {
  if (process.env.PLAYWRIGHT_PATH) return process.env.PLAYWRIGHT_PATH;
  const npx = path.join(os.homedir(), '.npm', '_npx');
  const found = fs.existsSync(npx) ? fs.readdirSync(npx).map(d => path.join(npx, d, 'node_modules', 'playwright')).filter(p => fs.existsSync(path.join(p, 'index.mjs'))) : [];
  if (!found.length) throw new Error('Playwright not found: set PLAYWRIGHT_PATH or run `npx playwright --version` once');
  return found[0];
};
const pw = await import(pathToFileURL(path.join(findPlaywright(), 'index.mjs')).href);

const page = `<!doctype html><meta charset=utf-8><body style="margin:0"><div id=hero style="width:320px;height:180px;position:relative">
${[1, 2, 3].map(n => `<video muted playsinline preload="${idle ? 'none' : 'auto'}" style="position:absolute;inset:0;width:100%"><source src="/clips/clip-${n}.webm" type="video/webm"></video>`).join('')}
</div><script>${idleShim}</script><script type=module>
import lazyVideoBackgrounds from '/index.js';
const vids = [...document.querySelectorAll('video')];
window.__events = [];           // every media event, to show what the engine does and does not fire
window.__order = [];            // the clip that carries is-playing, each time it changes
const t0 = performance.now();
vids.forEach((v, i) => ['play', 'pause', 'ended'].forEach(type => v.addEventListener(type, () => window.__events.push(Math.round(performance.now() - t0) + 'ms ' + type + ' #' + i + ' ended=' + v.ended + ' paused=' + v.paused))));
new MutationObserver(() => {
  const i = vids.findIndex(v => v.classList.contains('is-playing'));
  if (i > -1 && window.__order.at(-1) !== i) window.__order.push(i);
}).observe(document.getElementById('hero'), { subtree: true, attributes: true, attributeFilter: ['class'] });
window.__teardown = lazyVideoBackgrounds(document.getElementById('hero'), ${JSON.stringify(options)});
window.__ready = true;
</script>`;

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/') { res.setHeader('content-type', 'text/html'); return res.end(page); }
  const file = url === '/index.js' ? indexFile : path.join(here, url);
  if (!file.startsWith(here) && file !== indexFile) { res.statusCode = 403; return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.statusCode = 404; return res.end(); }
    res.setHeader('content-type', file.endsWith('.js') ? 'text/javascript' : 'video/webm');
    res.end(data);
  });
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));

let failed = false;
try {
  const executablePath = arg('executable');
  const browser = await pw[engine].launch(executablePath ? { executablePath } : {});
  const p = await browser.newPage();
  const errors = [];
  p.on('pageerror', e => errors.push(String(e)));
  await p.goto(`http://127.0.0.1:${server.address().port}/`);
  await p.waitForFunction(() => window.__ready);
  const want = laps * clipCount;
  // Clips are 1.2 s; allow generous headroom, bail early once enough advances happened.
  // The loop expectation never advances, so it waits out the timeout instead.
  if (expect === 'advance') await p.waitForFunction(n => window.__order.length >= n, want, { timeout: want * 1200 + 4000 }).catch(() => {});
  else await new Promise(r => setTimeout(r, want * 1200));
  const order = await p.evaluate(() => window.__order);
  const events = await p.evaluate(() => window.__events);
  console.log(`[${engine}/${scenario}] index=${path.relative(process.cwd(), indexFile)} options=${JSON.stringify(options)} expect=${expect}`);
  console.log(`is-playing order: ${order.join(' ')}  (${order.length}/${want} clips shown)`);
  console.log(events.join('\n'));
  if (expect === 'loop') {
    const endsOnFirst = events.filter(e => e.includes('ended #0')).length;
    failed = order.some(i => i !== order[0]) || endsOnFirst < 2;
    console.log(`legacy loop: ${endsOnFirst} ends on clip #0, distinct clips shown: ${new Set(order).size}`);
  } else {
    failed = order.length < want || errors.length > 0;
  }
  if (errors.length) console.log('page errors:', errors);

  // Teardown contract: after it runs, nothing may advance, and a second call is silent.
  const afterTeardown = await p.evaluate(async () => {
    window.__teardown(); window.__teardown();
    const before = window.__order.length;
    await new Promise(r => setTimeout(r, 3500));
    return window.__order.length - before;
  });
  console.log(`advances after teardown: ${afterTeardown}`);
  if (afterTeardown > 0) failed = true;
  await browser.close();
} finally { server.close(); }
console.log(failed ? `FAIL [${engine}/${scenario}]` : `PASS [${engine}/${scenario}]`);
process.exit(failed ? 1 : 0);
