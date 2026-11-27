// Voice-over: lines with start times → one film-length voice track + word timings for the subtitles.
//
// Writes into <outdir>:
//   vo.json      engine, voice, and every line with its words and their times (always)
//   vo-words.js  the same as `window.VO_WORDS = {...}`, for previewing a page in a browser (always)
//   vo.wav       48 kHz stereo, the whole film long, speech levelled to -16 LUFS (only when an engine made audio)
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ff } from "../ffmpeg.js";
import { readWav, writeWavF32 } from "../wav.js";
import { getEngine } from "./engines.js";

const SR = 48000;

/** @typedef {import("../spec.js").VoLine} VoLine */
/** @typedef {{ w: string, t0: number, t1: number }} Word */
/** @typedef {{ text: string, say: string, start: number, end: number, words: Word[] }} VoMetaLine */
/**
 * @typedef {object} VoMeta
 * @property {string} engine
 * @property {string | null} voice
 * @property {boolean} timingOnly   true: no audio was made, the timings are estimates
 * @property {number} duration
 * @property {VoMetaLine[]} lines
 */

/**
 * Syllables in a word, roughly (English-leaning; URLs, tickers and numbers are spelled out).
 * @param {string} w
 */
export function syllables(w) {
  const s = w.toLowerCase().replace(/[^a-z0-9.$]/g, "");
  if (/[.$\d]/.test(s)) return Math.max(1, Math.round(s.length / 2.2));
  const g = s.replace(/e$/, "").match(/[aeiouy]+/g);
  return Math.max(1, g ? g.length : 1);
}

/** Relative weight of a word in time: its syllables, plus a pause after punctuation. */
const weight = (/** @type {string} */ x) => syllables(x) + (/[,;:]$/.test(x) ? 0.8 : /[.!?]$/.test(x) ? 1.2 : 0) + 0.25;

/**
 * Word times for a line without audio: ~3.6 syllables a second from `start`, squeezed into `max`.
 * Times are absolute (seconds into the film).
 * @param {VoLine} ln
 * @returns {Word[]}
 */
export function estimateWords(ln) {
  const ws = ln.text.split(/\s+/).filter(Boolean);
  const wt = ws.map(weight), tot = wt.reduce((a, b) => a + b, 0);
  const len = Math.min(ln.max ?? Infinity, tot / 3.6);
  let t = ln.start + 0.08;
  return ws.map((w, i) => {
    const d = (wt[i] / tot) * len;
    const r = { w, t0: +t.toFixed(3), t1: +(t + d).toFixed(3) };
    t += d;
    return r;
  });
}

/**
 * Where speech starts and ends inside a clip (RMS envelope, -40 dB from its loudest 20 ms).
 * @param {import("../wav.js").Stereo} w
 * @returns {[number, number]}
 */
export function speechSpan(w) {
  const hop = Math.round(w.sr * 0.02), e = [];
  for (let i = 0; i + hop <= w.L.length; i += hop) {
    let s = 0;
    for (let j = i; j < i + hop; j++) s += w.L[j] * w.L[j];
    e.push(Math.sqrt(s / hop));
  }
  if (!e.length) return [0, w.L.length / w.sr];
  const th = Math.max(...e, 1e-6) * 0.01;
  const a = e.findIndex((v) => v > th), b = e.length - 1 - [...e].reverse().findIndex((v) => v > th);
  return [Math.max(0, a) * 0.02, Math.max(a + 1, b + 1) * 0.02];
}

/**
 * Display words with times inside a clip: the engine's word starts when it gave one per word,
 * else spread over the speech by syllables. Times are relative to the clip.
 * @param {string} text
 * @param {import("../wav.js").Stereo} w
 * @param {{ w: string, t0: number }[] | null | undefined} bounds
 * @returns {Word[]}
 */
export function wordTimes(text, w, bounds) {
  const words = text.split(/\s+/).filter(Boolean);
  const [s0, s1] = speechSpan(w);
  if (bounds && bounds.length === words.length && words.length > 0) {
    return words.map((x, i) => ({ w: x, t0: +bounds[i].t0.toFixed(3), t1: +(i + 1 < bounds.length ? bounds[i + 1].t0 : s1).toFixed(3) }));
  }
  const wt = words.map(weight), tot = wt.reduce((a, b) => a + b, 0);
  let t = s0;
  return words.map((x, i) => {
    const d = (wt[i] / tot) * (s1 - s0);
    const r = { w: x, t0: +t.toFixed(3), t1: +(t + d).toFixed(3) };
    t += d;
    return r;
  });
}

/**
 * @typedef {object} VoConfig
 * @property {number} duration    the film length, seconds
 * @property {VoLine[]} lines
 * @property {string} [engine]
 * @property {string} [voice]
 * @property {string} [lang]
 * @property {number} [maxTempo]  how much faster a line may be said to fit its `max` (default 1.25)
 * @property {Record<string, unknown>} [runpod]  extra input fields for a RunPod worker
 */

/**
 * @typedef {object} VoOptions
 * @property {string} [engine]     overrides cfg.engine
 * @property {string} [voice]      overrides cfg.voice
 * @property {string} [base]       folder a plugin engine path resolves against
 * @property {string | null} [cacheDir]  per-line audio cache (same line, same engine and voice = made once); null = off
 * @property {(msg: string) => void} [log]
 */

/**
 * Makes the voice-over for a film.
 * @param {VoConfig} cfg
 * @param {string} outdir
 * @param {VoOptions} [o]
 * @returns {Promise<VoMeta>}
 */
export async function makeVo(cfg, outdir, o = {}) {
  const log = o.log ?? console.log;
  const D = Number(cfg.duration);
  if (!(D > 0)) throw new Error("vo: duration is required");
  if (!cfg.lines?.length) throw new Error("vo: there are no lines (FILM.vo.lines)");
  const engine = await getEngine(o.engine ?? cfg.engine, o.base);
  const voice = o.voice ?? cfg.voice ?? null;
  mkdirSync(outdir, { recursive: true });

  /** @param {VoMeta} meta */
  const write = (meta) => {
    writeFileSync(join(outdir, "vo.json"), JSON.stringify(meta, null, 2) + "\n");
    writeFileSync(join(outdir, "vo-words.js"), `window.VO_WORDS = ${JSON.stringify(meta)};\n`);
    return meta;
  };

  if (engine.timingOnly || !engine.synthesize) {
    rmSync(join(outdir, "vo.wav"), { force: true });
    const lines = cfg.lines.map((ln) => {
      const words = estimateWords(ln);
      return { text: ln.text, say: ln.say || ln.text, start: ln.start, end: words.length ? words[words.length - 1].t1 : ln.start, words };
    });
    return write({ engine: engine.name, voice, timingOnly: true, duration: D, lines });
  }

  const synth = engine.synthesize;
  const tmp = mkdtempSync(join(tmpdir(), "film-kit-vo-"));
  try {
    const maxTempo = cfg.maxTempo ?? 1.25;
    if (o.cacheDir) mkdirSync(o.cacheDir, { recursive: true });
    const n = Math.round(D * SR), L = new Float32Array(n), R = new Float32Array(n);
    /** @type {VoMetaLine[]} */
    const outLines = [];
    for (let i = 0; i < cfg.lines.length; i++) {
      const ln = cfg.lines[i], said = (ln.say || ln.text).trim();
      const key = createHash("sha1").update(JSON.stringify([engine.cacheKey ?? engine.name, voice, cfg.lang ?? null, said])).digest("hex").slice(0, 16);
      const cached = o.cacheDir ? join(o.cacheDir, `${key}.audio`) : null;
      const raw = join(tmp, `raw-${i}`);
      /** @type {{ w: string, t0: number }[] | undefined} */
      let words;
      if (cached && existsSync(cached)) copyFileSync(cached, raw);
      else {
        const r = await synth({ text: said, voice: voice ?? undefined, lang: cfg.lang, index: i, out: join(tmp, `engine-${i}.wav`), cfg: /** @type {any} */ (cfg) });
        if (r.audio) writeFileSync(raw, r.audio);
        else if (r.file) copyFileSync(r.file, raw);
        else throw new Error(`${engine.name}: line ${i + 1} came back without audio`);
        words = r.words;
        if (cached) copyFileSync(raw, cached);
      }
      // decode, trim the silence at both ends, 48 kHz stereo
      const line = join(tmp, `line-${i}.wav`);
      const trim = "silenceremove=start_periods=1:start_threshold=-50dB,areverse,silenceremove=start_periods=1:start_threshold=-50dB,areverse";
      ff(["-i", raw, "-af", `aresample=${SR},aformat=channel_layouts=stereo,${trim}`, "-c:a", "pcm_f32le", "-y", line], `line ${i + 1}`);
      let w = readWav(line), len = w.L.length / SR;
      if (ln.max && len > ln.max * 1.03) {
        const k = Math.min(maxTempo, len / ln.max);
        log(`  line ${i + 1}: ${len.toFixed(2)}s > max ${ln.max}s, said ${k.toFixed(2)}x faster`);
        const fast = join(tmp, `fast-${i}.wav`);
        ff(["-i", line, "-af", `atempo=${k.toFixed(4)}`, "-c:a", "pcm_f32le", "-y", fast], `tempo ${i + 1}`);
        w = readWav(fast);
        len = w.L.length / SR;
        if (words) words = words.map((x) => ({ w: x.w, t0: x.t0 / k }));
      }
      if (ln.max && len > ln.max + 0.05) log(`  line ${i + 1} runs ${len.toFixed(2)}s, over its max ${ln.max}s: give it more time or fewer words`);
      const at = Math.round(ln.start * SR);
      for (let j = 0; j < w.L.length && at + j < n; j++) { L[at + j] += w.L[j]; R[at + j] += w.R[j]; }
      // word times: only when the voice says the displayed words (say = text)
      const bounds = ln.say && ln.say !== ln.text ? null : words;
      const wt = wordTimes(ln.text, w, bounds).map((x) => ({ w: x.w, t0: +(ln.start + x.t0).toFixed(3), t1: +(ln.start + x.t1).toFixed(3) }));
      outLines.push({ text: ln.text, say: ln.say || ln.text, start: ln.start, end: +(ln.start + len).toFixed(3), words: wt });
    }
    for (let i = 1; i < outLines.length; i++) {
      if (outLines[i].start < outLines[i - 1].end) log(`  line ${i + 1} starts at ${outLines[i].start}s while line ${i} still runs (to ${outLines[i - 1].end}s)`);
    }
    const mixed = join(tmp, "vo-raw.wav");
    writeWavF32(mixed, SR, L, R);
    // level the speech to -16 LUFS; the mixer masters the whole film afterwards
    ff(["-i", mixed, "-af", "loudnorm=I=-16:TP=-2:LRA=7:linear=true,aresample=48000", "-c:a", "pcm_s24le", "-y", join(outdir, "vo.wav")], "level");
    return write({ engine: engine.name, voice, timingOnly: false, duration: D, lines: outLines });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
