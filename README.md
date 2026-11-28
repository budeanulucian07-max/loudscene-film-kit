<h1 align="center">loudscene-film-kit</h1>

<p align="center"><strong>Write a web page. Get a finished film.</strong><br>
Frame-exact capture, a mixed and mastered soundtrack, word-timed subtitles, one MP4.</p>

<p align="center">
  <a href="https://github.com/budeanulucian07-max/loudscene-film-kit/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/budeanulucian07-max/loudscene-film-kit/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://www.npmjs.com/package/loudscene-film-kit"><img alt="npm" src="https://img.shields.io/npm/v/loudscene-film-kit?color=ccff00&labelColor=0d0c10&label=npm"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-ccff00?labelColor=0d0c10"></a>
  <img alt="Node >= 20.11" src="https://img.shields.io/badge/node-%3E%3D20.11-ccff00?labelColor=0d0c10">
</p>

<p align="center">
  <img src="docs/demo.gif" alt="Two of the bundled examples: a 6-second hello film and a stat card with rolling counters and a bar chart" width="640">
</p>

You describe a film as an HTML page with one function, `render(t)`, that draws the frame at `t` seconds. film-kit opens the page in headless Chromium, calls `render` for every frame and pipes the frames straight into ffmpeg. It mixes your music, the sound-effect cues and an optional voice-over, masters the result to −14 LUFS with true peak under −1 dBTP, fits the MP4 to a size budget if you give one, and writes a contact sheet and a JSON report.

It is the film engine [loudscene](https://www.loudscene.com) uses to finish launch films, opened up so you can run it on your own machine.

- **Deterministic.** The same `t` always draws the same frame. No screen recording, no dropped frames, no timing drift: a slow machine renders slower, never worse.
- **Any web tech.** CSS, SVG, canvas, WebGL, a `<video>` you seek. If Chromium can draw it, it can be a frame.
- **Sound that lands.** Cues are written from the same constants as the animation, so a whoosh peaks on the cut. 19 bundled effects, each with an anchor (the moment that matters inside the sound).
- **Broadcast-level loudness.** EBU R128 measured, a 4x oversampled true-peak limiter, music that ducks under the voice through a sidechain.
- **Subtitles for sound-off feeds.** Word by word, timed from the voice when there is one and from your line timings when there is not.
- **No account, no API key.** The default voice engine is "none"; plug in a local TTS program, an HTTP server or your own RunPod worker when you want a voice.

## Quickstart

You need Node 20.11+ and ffmpeg on your PATH ([download](https://ffmpeg.org/download.html), `brew install ffmpeg`, `apt install ffmpeg` or `winget install ffmpeg`).

```sh
git clone https://github.com/budeanulucian07-max/loudscene-film-kit && cd loudscene-film-kit
npm install && npx playwright install chromium
npx film-kit build examples/hello
```

That renders `examples/hello/film.mp4` (6 s, 1920x1080, 60 fps) with `film-sheet.jpg` and `film-report.json` next to it:

```
music: none (give FILM.music.src or --music <file> for a bed)
soundtrack soundtrack.wav: I -14.1 LUFS, TP -1.6 dBTP
ok examples/hello/film.mp4  2.6 MB  I -14.1 LUFS  TP -1.2 dBTP  LRA 2.1 LU  (44s)
```

If something does not start, `npx film-kit doctor` checks ffmpeg and Chromium. When Playwright's browser does not match the installed `playwright-core`, `npx playwright-core install chromium` fetches the exact build it expects; `CHROMIUM_PATH` points film-kit at any Chromium or Chrome you already have.

In your own project: `npm install loudscene-film-kit`, then `npx film-kit build path/to/film.html`.

<p align="center"><img src="docs/contact-sheet.jpg" alt="Contact sheet of the numbers example: twelve frames from the first title to the final stamp" width="800"></p>

## The idea: `render(t)`

A film page sets two things on `window`:

```html
<div id="title">Hello, film.</div>
<script>
  const title = document.getElementById("title");

  // Draw the frame at t seconds. Same t, same frame: no timers, no CSS transitions.
  window.render = async (t) => {
    const k = Math.min(1, t / 0.8);                      // 0 → 1 over the first 0.8 s
    title.style.opacity = k;
    title.style.transform = `translateY(${(1 - k) * 40}px)`;
  };

  window.FILM = {
    total: 4,                                            // seconds
    cues: [{ t: 0.4, sfx: "whoosh-short" }, { t: 2.5, sfx: "logo-1s" }],
  };
</script>
```

Rules that keep a page deterministic:

- Compute everything from `t`. Do not use `Date.now()`, `setTimeout`, `requestAnimationFrame`, CSS transitions or CSS animations to move things.
- `render` may be `async`: await an image decode, or seek a `<video>` (`video.currentTime = t - start`) and wait for `seeked`.
- Randomness is fine if it is seeded: hash the frame number or an index, never `Math.random()`.
- Keep the timing in one object (`const T = { title: 0.5, drop: 2.4 }`) and write both the animation and `FILM.cues` from it.

To preview a page in a normal browser, add `<script src="node_modules/loudscene-film-kit/browser/preview.js" defer></script>`: it plays `render(t)` in a loop with a scrubber (space pauses, arrow keys step one frame) and switches itself off when film-kit renders the page.

## `FILM` schema

| Field | Type | Default | What it does |
|---|---|---|---|
| `total` | seconds | required | Length of the film |
| `fps` | number | `60` | Frames a second (`--fps` overrides it) |
| `size` | `[w, h]` | `[1920, 1080]` | Viewport in CSS px. `[1080, 1920]` for 9:16, `[1080, 1080]` for 1:1 |
| `music.src` | path | none | Your music bed, relative to the page. Any format ffmpeg reads. The repo ships no music |
| `music.start` | seconds | `0` | Where in the track to start |
| `music.gain` | dB | `0` | Level of the bed before mastering |
| `music.underVoice` | dB | `-4` | Extra level on the bed while a voice is in the mix |
| `music.fadeOut` | seconds | `2.5` | Fade at the end |
| `sfxGain` | dB | `5` | Lift on every cue (the library is levelled for beds around −14 LUFS) |
| `cues` | array | `[]` | Sound effects, see below |
| `vo.lines` | array | none | Voice-over lines: `{ text, say?, start, max? }` |
| `vo.engine` | string | `"none"` | `none`, `command`, `http`, `runpod`, or a path to your own engine module |
| `vo.voice`, `vo.lang` | string | none | Passed to the engine |
| `master.target` | LUFS | `-14` | Integrated loudness of the final mix |
| `master.tp` | dBTP | `-1` | True-peak ceiling |

The page is validated before anything renders; every problem is listed at once (`cues[3].t must be a number of seconds >= 0`).

### Cues

```js
{ t: 2.4, sfx: "impact" }                          // the sound's anchor lands on t
{ t: 1.0, sfx: "whoosh-short", gain: -6, pan: -0.3 }
{ t: 3.1, sfx: "type", chars: 24, dur: 1.1 }       // 24 keystrokes over 1.1 s
{ t: 4.0, sfx: "ticks", n: 16, dur: 1.4 }          // a counter rolling and settling
{ t: 5.0, sfx: "sounds/door.wav" }                 // any 48 kHz WAV, relative to the page
```

`npx film-kit sfx` lists the library. Every effect in [`sfx/`](sfx/README.md) was synthesized by loudscene's own audio engine (no samples, no third-party recordings) and ships under the MIT license.

### Voice-over and subtitles

```js
window.FILM = {
  total: 8,
  vo: {
    lines: [
      { text: "Most feeds play with the sound off.", start: 0.5, max: 2.2 },
      { text: "Read the docs at example.com.", say: "Read the docs at example dot com.", start: 3.0 },
    ],
  },
};
Subs.mount({ lines: FILM.vo.lines });   // once
// ...and inside render(t): Subs.render(t);
```

- `text` is what the subtitles show, `say` what the voice says (URLs, tickers, acronyms).
- `max` is the most time a line may take. A voice line that runs over is said up to 1.25x faster to fit, and you are told when it still does not.
- film-kit defines `window.Subs` before your scripts run. `Subs.mount` takes `font`, `size`, `bottom`, `accent`, `color`, `background` and `maxChars`.

`npx film-kit vo film.html` writes `vo/vo.json` (and `vo/vo.wav` when an engine made audio). On the next `build`, the subtitles follow those timings and the voice goes into the mix, with the music ducking under it.

### Voice engines

| Engine | Needs | Notes |
|---|---|---|
| `none` (default) | nothing | No audio. Word timings are estimated from each line's `start` and `max`, so subtitles work right away |
| `command` | `FILM_KIT_TTS_CMD` | Any local TTS program. The text goes in on stdin; `{out}` is the WAV path to write, `{voice}` and `{lang}` are filled in. Example: `piper --model en_US-lessac-medium.onnx --output_file {out}` |
| `http` | `FILM_KIT_TTS_URL`, optional `FILM_KIT_TTS_TOKEN` | `POST { text, voice, lang }` as JSON. The server answers with audio, or JSON with `audio_base64` / `audio_url` |
| `runpod` | `RUNPOD_ENDPOINT_ID`, `RUNPOD_API_KEY` | Your own RunPod serverless TTS worker. It receives `{ input: { text, voice, lang, ...FILM.vo.runpod } }` and returns `audio_base64` or `audio_url` in its output |
| `./my-engine.js` | your module | Exports `{ name, synthesize({ text, voice, lang, out }) }` returning `{ audio: Buffer }` or `{ file }`, and optional `words: [{ w, t0 }]` |

Each line is cached in `.film-kit-cache/` next to the page (same text, engine and voice: made once), so a re-render does not pay twice. `--no-cache` turns it off. Keys are read from the environment and never written anywhere.

## CLI

```
film-kit build  <film.html> [out.mp4]   frames, soundtrack, MP4, contact sheet, report
film-kit stills <film.html> [times]     frames at the given seconds (0,1.5,4) into stills/
film-kit audio  <film.html> [out.wav]   the soundtrack only, in seconds
film-kit vo     <film.html>             voice-over and word timings from FILM.vo
film-kit screen <tour.json> <out.mp4>   a smooth capture of a live site, for a screen inside a film
film-kit mix    --duration <s> --out <file.wav> [--cues cues.json] [--music file] [--vo file]
film-kit sfx                            the sound library
film-kit doctor                         check ffmpeg and Chromium
```

| Option | For | |
|---|---|---|
| `--fps <n>` | build | Overrides `FILM.fps` |
| `--crf <n>` | build | x264 quality, lower is better (default 17) |
| `--max-mb <n>` | build | Fit the MP4 under this size; a 2-pass encode when the first one runs over |
| `--music <file>` | build, audio, mix | Overrides `FILM.music.src` |
| `--voice auto\|on\|off` | build, audio | `auto` puts the voice in the mix when an engine made audio |
| `--engine <name>`, `--voice-id <id>` | vo | Overrides `FILM.vo.engine` and `FILM.vo.voice` |
| `--no-sheet`, `--keep-work` | build | Skip the contact sheet; keep the intermediate files |
| `--threads <n>` | all | Cap ffmpeg's threads (or `FILM_KIT_THREADS`), for machines short on RAM |
| `--low-priority` | all | Run at low CPU priority so the machine stays usable during a long render |

Environment: `CHROMIUM_PATH` (a Chromium or Chrome binary, instead of the one Playwright installs) and `FFMPEG_PATH` (instead of `ffmpeg` from the PATH).

### Live screens

`film-kit screen` records a real website for a laptop or phone inside your film. The page runs on a virtual clock (timers, `requestAnimationFrame`, `Date`, CSS animations all step exactly one frame at a time), so scrolls and hovers come out smooth at 60 fps. It never clicks, never submits a form and hides wallet providers; the only input is pointer movement, scrolling and typing into a field you name. The tour format is documented at the top of [`src/screen.js`](src/screen.js).

## As a library

```js
import { build, stills, mix, makeVo } from "loudscene-film-kit";

const report = await build("examples/numbers/film.html", "out/numbers.mp4", { maxMb: 8 });
console.log(report.loudness); // { I: -14.2, TP: -1.4, LRA: 3.7 }
```

Types ship with the package (`types/`, generated from the JSDoc).

## Examples

| | | |
|---|---|---|
| [`examples/hello`](examples/hello/film.html) | 6 s | The smallest complete film: a title, a typed line of code, a clock, four cues |
| [`examples/numbers`](examples/numbers/film.html) | 8 s | A stat card: counters that roll and settle with tick cues, a bar chart, a stamp on a riser |
| [`examples/subtitles`](examples/subtitles/film.html) | 8 s | Word-by-word subtitles from `FILM.vo` with no voice engine, and a waveform that follows the words |

`npm run examples` renders all three, one after the other.

## Performance

Rendering is one screenshot per frame, so time grows with frames and pixels: the 6-second hello film (360 frames at 1920x1080) takes about 45 s on a mid-range laptop. Use `film-kit stills` and `film-kit audio` while you iterate; both take seconds. Frames never touch the disk: they stream into ffmpeg, and the intermediate files are deleted after the encode.

## loudscene

[loudscene](https://www.loudscene.com) makes launch films, memes and community managers for crypto projects from one contract address. This kit is the open, local part of that work: you write the page, film-kit finishes it. If you would rather have the film made for you, the loudscene CLI ([github.com/budeanulucian07-max/loudscene](https://github.com/budeanulucian07-max/loudscene)) makes one from a contract or a website, from your terminal or an AI agent:

```sh
npx loudscene film <contract address or link> --open
```

## Contributing

Issues and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). Security reports go through private reporting, see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE), code and sound effects alike. Copyright (c) 2026 loudscene (built by Nextry).
