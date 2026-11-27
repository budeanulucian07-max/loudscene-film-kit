# Contributing

Thanks for helping. Bug reports, examples and pull requests are all welcome.

## Set up

```sh
git clone https://github.com/budeanulucian07-max/loudscene-film-kit && cd loudscene-film-kit
pnpm install                         # or npm install
pnpm exec playwright-core install chromium
pnpm typecheck && pnpm test
```

You also need ffmpeg on your PATH (or `FFMPEG_PATH`). Without Chromium or ffmpeg, the tests that need them are skipped, not failed, so check the summary.

## How the code is laid out

| Path | What it holds |
|---|---|
| `bin/film-kit.js` | The CLI: argument parsing and the commands |
| `src/render.js` | `build`, `stills`, `audio`: the render pipeline |
| `src/browser.js` | Starting Chromium, opening a film page, grabbing a frame |
| `src/spec.js` | The `FILM` object and cue lists: validation, defaults, expansion |
| `src/mix.js` | The SFX bus, the ffmpeg mix (sidechain, fades) and the loudness mastering |
| `src/vo/` | Voice-over: the engines, word timings, the film-length voice track |
| `src/screen.js` | Live site capture on a virtual clock |
| `src/wav.js`, `src/sfx.js`, `src/ffmpeg.js` | WAV I/O, the sound library, ffmpeg helpers |
| `browser/` | Scripts that run inside the film page: subtitles and the preview player |
| `sfx/` | The bundled sound effects and their index |
| `examples/` | Films that must always render end to end |

## Ground rules

- **Plain ESM JavaScript with JSDoc types.** `pnpm typecheck` runs `tsc` with `checkJs` and `strict`; keep it clean. No build step for the code itself.
- **One runtime dependency** (`playwright-core`). Add another only when the standard library cannot do the job.
- **Deterministic output.** The same page and the same options give the same frames and the same soundtrack. No `Math.random()`, no wall-clock time in anything that ends up in a film.
- **Tests for behaviour.** A fix comes with a test that fails without it. Audio tests use synthetic signals (sines, impulses) and measure the result, they do not compare files byte for byte.
- **No secrets anywhere.** Engines read keys from the environment and never print or store them. Tests use local servers and dummy values.
- **Errors say what to do.** "RUNPOD_ENDPOINT_ID is not set. Give the id of your own RunPod serverless TTS endpoint." beats "missing config".

## Pull requests

1. Branch from `main`, keep the change focused.
2. `pnpm typecheck && pnpm test` pass locally; CI runs them on Node 20, 22 and 24.
3. If you changed what users see (CLI, `FILM` fields, output), update `README.md` and add a line under "Unreleased" in `CHANGELOG.md`.
4. Commit messages: short imperative subject ("mix: keep the fade inside short films"), a body when the why is not obvious.

New examples are very welcome. Keep them short (under 10 s), original, free of real brands and real figures, and make sure `pnpm examples` renders them.

## Sound effects

The files in `sfx/` were synthesized by loudscene's own engine. A new effect needs to be your own work (or CC0) and levelled like the others: 48 kHz, stereo, 24-bit, true peak under −1 dBTP, with an `anchor` and a `lufsM` entry in `sfx/index.json`.
