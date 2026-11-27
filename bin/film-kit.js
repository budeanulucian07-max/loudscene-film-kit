#!/usr/bin/env node
// film-kit: the command line for loudscene-film-kit.
import { readFileSync } from "node:fs";
import { constants as OS, setPriority } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { audio, build, stills } from "../src/render.js";
import { hasChromium, openFilm, resolveFilmPath } from "../src/browser.js";
import { ffmpegPath, hasFfmpeg } from "../src/ffmpeg.js";
import { mix } from "../src/mix.js";
import { capture, readTour } from "../src/screen.js";
import { sfxIndex } from "../src/sfx.js";
import { FilmError, parseCues } from "../src/spec.js";
import { makeVo } from "../src/vo/index.js";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

const HELP = `film-kit ${pkg.version}: turn a render(t) web page into a finished film

Usage
  film-kit build  <film.html> [out.mp4]   render the film: frames, soundtrack, MP4, contact sheet, report
  film-kit stills <film.html> [times]     frames at the given seconds (e.g. 0,1.5,4) into stills/
  film-kit audio  <film.html> [out.wav]   the soundtrack only (fast: no video)
  film-kit vo     <film.html>             voice-over and word timings from FILM.vo, into vo/
  film-kit screen <tour.json> <out.mp4>   record a smooth capture of a live site
  film-kit mix    --duration <s> --out <file.wav> [--cues cues.json] [--music file] [--vo file]
  film-kit sfx                            list the bundled sound effects
  film-kit doctor                         check ffmpeg and Chromium

Options
  --fps <n>            frames a second (default FILM.fps, else 60)          build
  --crf <n>            x264 quality, lower is better (default 17)            build
  --max-mb <n>         fit the MP4 under this size (2-pass when needed)      build
  --no-sheet           skip the contact sheet                                build
  --keep-work          keep the intermediate files                           build
  --music <file>       music bed, overrides FILM.music.src                   build, audio, mix
  --voice auto|on|off  put the voice in the mix (auto: when an engine made audio)   build, audio
  --engine <name>      none | command | http | runpod | ./my-engine.js      vo
  --voice-id <id>      the voice to ask the engine for                       vo
  --no-cache           make every line again                                 vo
  --threads <n>        cap ffmpeg's threads (or FILM_KIT_THREADS)
  --low-priority       run at low CPU priority, so the machine stays usable
  -h, --help           this help
  -v, --version        the version

Environment
  CHROMIUM_PATH        a Chromium / Chrome binary (default: npx playwright install chromium)
  FFMPEG_PATH          the ffmpeg binary (default: ffmpeg from PATH)
  FILM_KIT_TTS_CMD     command engine, e.g. "piper --model voice.onnx --output_file {out}"
  FILM_KIT_TTS_URL     http engine (FILM_KIT_TTS_TOKEN for a bearer token)
  RUNPOD_ENDPOINT_ID   runpod engine, with RUNPOD_API_KEY

Docs: ${pkg.homepage}`;

const { values: v, positionals: args } = parseArgs({
  allowPositionals: true,
  options: {
    fps: { type: "string" },
    crf: { type: "string" },
    "max-mb": { type: "string" },
    "no-sheet": { type: "boolean" },
    "keep-work": { type: "boolean" },
    music: { type: "string" },
    voice: { type: "string" },
    "voice-id": { type: "string" },
    engine: { type: "string" },
    "no-cache": { type: "boolean" },
    threads: { type: "string" },
    "low-priority": { type: "boolean" },
    duration: { type: "string" },
    out: { type: "string" },
    cues: { type: "string" },
    vo: { type: "string" },
    target: { type: "string" },
    json: { type: "boolean" },
    help: { type: "boolean", short: "h" },
    version: { type: "boolean", short: "v" },
  },
});

/** @param {string | undefined} s @param {string} name */
function num(s, name) {
  if (s === undefined) return undefined;
  const n = Number(s);
  if (!Number.isFinite(n)) throw new UsageError(`--${name} must be a number, got "${s}"`);
  return n;
}
/** @returns {"auto" | "on" | "off"} */
function voiceMode() {
  const m = v.voice ?? "auto";
  if (m !== "auto" && m !== "on" && m !== "off") throw new UsageError(`--voice must be auto, on or off (the voice to synthesize is --voice-id)`);
  return m;
}
class UsageError extends Error {}

async function main() {
  const [cmd, a1, a2] = args;
  if (v.version) return console.log(pkg.version);
  if (v.help || !cmd || cmd === "help") return console.log(HELP);
  if (v.threads) process.env.FILM_KIT_THREADS = String(num(v.threads, "threads"));
  if (v["low-priority"]) {
    // child processes (Chromium, ffmpeg) inherit it
    try { setPriority(0, OS.priority.PRIORITY_LOW); } catch {}
  }
  const need = (/** @type {string | undefined} */ x, /** @type {string} */ what) => {
    if (!x) throw new UsageError(`missing ${what}\n\n${HELP.split("\n").slice(2, 11).join("\n")}`);
    return x;
  };

  switch (cmd) {
    case "build": {
      const report = await build(need(a1, "<film.html>"), a2, {
        fps: num(v.fps, "fps"), crf: num(v.crf, "crf"), maxMb: num(v["max-mb"], "max-mb"),
        sheet: !v["no-sheet"], keepWork: v["keep-work"], music: v.music, voice: voiceMode(),
      });
      if (v.json) console.log(JSON.stringify(report, null, 2));
      return;
    }
    case "stills": {
      const times = a2 ? a2.split(",").map((s) => num(s.trim(), "times") ?? 0) : undefined;
      await stills(need(a1, "<film.html>"), { times });
      return;
    }
    case "audio":
      await audio(need(a1, "<film.html>"), a2, { music: v.music, voice: voiceMode() });
      return;
    case "vo": {
      const html = resolveFilmPath(need(a1, "<film.html>"));
      const { browser, film, dir } = await openFilm(html);
      await browser.close();
      if (!film.vo?.lines.length) throw new UsageError("FILM.vo.lines is empty: add { vo: { lines: [{ text, start, max? }] } } to the page");
      const meta = await makeVo({ duration: film.total, ...film.vo }, join(dir, "vo"), {
        engine: v.engine, voice: v["voice-id"], base: dir, cacheDir: v["no-cache"] ? null : join(dir, ".film-kit-cache", "vo"),
      });
      for (const l of meta.lines) console.log(`  ${l.start.toFixed(2)}–${l.end.toFixed(2)}  ${l.text}`);
      console.log(`ok vo: engine ${meta.engine}${meta.timingOnly ? " (timings only, no audio)" : ""} → ${join(dir, "vo")}`);
      return;
    }
    case "screen":
      await capture(readTour(need(a1, "<tour.json>")), resolve(need(a2, "<out.mp4>")));
      return;
    case "mix": {
      const duration = num(need(v.duration, "--duration <seconds>"), "duration") ?? 0;
      const cues = v.cues ? parseCues(readFileSync(v.cues, "utf8")) : [];
      const r = mix({ duration, cues, base: v.cues ? resolve(v.cues, "..") : process.cwd(), music: v.music ? resolve(v.music) : null, vo: v.vo ? resolve(v.vo) : null, target: num(v.target, "target"), out: resolve(need(v.out, "--out <file.wav>")) });
      console.log(`ok ${r.out}  I ${r.I} LUFS  TP ${r.TP} dBTP  LRA ${r.LRA} LU`);
      return;
    }
    case "sfx": {
      const idx = sfxIndex();
      if (v.json) return console.log(JSON.stringify(idx, null, 2));
      const w = Math.max(...Object.keys(idx).map((k) => k.length));
      for (const [name, m] of Object.entries(idx)) console.log(`${name.padEnd(w)}  ${m.group.padEnd(10)} ${m.duration.toFixed(2).padStart(5)} s  anchor ${m.anchor.toFixed(2)}  ${m.desc}`);
      console.log(`\ncomposite cues: { t, sfx: "type", chars, dur? }  { t, sfx: "ticks", n, dur }`);
      return;
    }
    case "doctor": {
      const ff = hasFfmpeg(), ch = await hasChromium();
      console.log(`node      ${process.version}`);
      console.log(`ffmpeg    ${ff ? `ok (${ffmpegPath()})` : "missing: install ffmpeg (https://ffmpeg.org/download.html) or set FFMPEG_PATH"}`);
      console.log(`chromium  ${ch ? `ok${process.env.CHROMIUM_PATH ? ` (${process.env.CHROMIUM_PATH})` : ""}` : "missing: npx playwright install chromium, or set CHROMIUM_PATH"}`);
      if (!ff || !ch) process.exitCode = 1;
      return;
    }
    default:
      throw new UsageError(`unknown command "${cmd}" (film-kit --help lists them)`);
  }
}

main().catch((e) => {
  if (e instanceof UsageError || e instanceof FilmError) console.error(`film-kit: ${e.message}`);
  else console.error(`film-kit: ${e instanceof Error ? e.stack || e.message : e}`);
  process.exitCode = e instanceof UsageError ? 2 : 1;
});
