// stills, audio and build: the three things you do with a render(t) page.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { grab, openFilm, readVoMeta, resolveFilmPath } from "./browser.js";
import { NULL_OUT, ff, ffmpegPath, threadArgs } from "./ffmpeg.js";
import { measure, mix } from "./mix.js";

/** @typedef {import("./spec.js").Film} Film */
/** @typedef {"auto" | "on" | "off"} VoiceMode */
/** @typedef {(msg: string) => void} Log */

const BT709 = ["-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"];
const stem = (/** @type {string} */ p) => p.slice(0, p.length - extname(p).length);

/**
 * Frames at the given times, as JPEGs in `<film dir>/stills/`. Returns the files written.
 * @param {string} filmPath
 * @param {{ times?: number[], outDir?: string, log?: Log }} [o]
 */
export async function stills(filmPath, o = {}) {
  const log = o.log ?? console.log;
  const { browser, page, film, dir } = await openFilm(resolveFilmPath(filmPath));
  try {
    const times = o.times?.length ? o.times : [0, 0.25, 0.5, 0.75, 0.98].map((k) => +(film.total * k).toFixed(2));
    const out = o.outDir ? resolve(o.outDir) : join(dir, "stills");
    mkdirSync(out, { recursive: true });
    const files = [];
    for (const t of times) {
      if (!(t >= 0 && t <= film.total)) throw new Error(`still at ${t}s is outside the film (0–${film.total}s)`);
      const file = join(out, `f-${t}.jpg`);
      await grab(page, t, { path: file });
      files.push(file);
    }
    log(`ok ${files.length} stills in ${out}`);
    return files;
  } finally {
    await browser.close();
  }
}

/**
 * @typedef {object} SoundtrackOptions
 * @property {VoiceMode} [voice]  auto: the voice goes in when a real engine made it; on / off force it
 * @property {string} [music]     overrides FILM.music.src
 * @property {Log} [log]
 */

/**
 * Builds the film's soundtrack from FILM (music, cues, voice) into `out`.
 * @param {Film} film
 * @param {string} dir   the film page's folder (relative paths resolve against it)
 * @param {string} out
 * @param {SoundtrackOptions} [o]
 */
export function soundtrack(film, dir, out, o = {}) {
  const log = o.log ?? console.log;
  const vo = readVoMeta(dir), want = o.voice ?? "auto";
  const voWav = join(dir, "vo", "vo.wav");
  const useVoice = !!vo && existsSync(voWav) && (want === "on" || (want === "auto" && !vo.timingOnly));
  if (vo && !useVoice && want !== "off") log(`voice: ${vo.engine} gives timings only; the subtitles use them, the mix has no voice`);
  const m = film.music;
  const src = o.music ? resolve(o.music) : m?.src ? resolve(dir, m.src) : null;
  if (!src) log("music: none (give FILM.music.src or --music <file> for a bed)");
  const r = mix({
    music: src,
    musicStart: m?.start ?? 0,
    musicGain: (m?.gain ?? 0) + (useVoice ? m?.underVoice ?? -4 : 0),
    fadeOut: m?.fadeOut ?? 2.5,
    sfxGain: film.sfxGain,
    duration: film.total,
    cues: film.cues,
    base: dir,
    vo: useVoice ? voWav : null,
    target: film.master.target,
    tp: film.master.tp,
    out,
  });
  log(`soundtrack ${basename(out)}: I ${fmtDb(r.I)} LUFS, TP ${fmtDb(r.TP)} dBTP${useVoice ? ", with voice" : ""}`);
  return { ...r, voice: useVoice };
}

const fmtDb = (/** @type {number} */ v) => (Number.isFinite(v) ? v.toFixed(1) : String(v));

/**
 * The soundtrack only (fast: no video).
 * @param {string} filmPath
 * @param {string} [out]  default: <film>.wav next to the page
 * @param {SoundtrackOptions} [o]
 */
export async function audio(filmPath, out, o = {}) {
  const html = resolveFilmPath(filmPath);
  const { browser, film, dir } = await openFilm(html);
  await browser.close();
  return soundtrack(film, dir, out ? resolve(out) : stem(html) + ".wav", o);
}

/**
 * @typedef {object} BuildOptions
 * @property {number} [fps]        overrides FILM.fps
 * @property {number} [crf]        x264 quality, lower is better (default 17)
 * @property {number} [maxMb]      size budget; the encode is capped (2-pass when needed) to fit
 * @property {boolean} [sheet]     write a contact sheet (default true)
 * @property {boolean} [keepWork]  keep the intermediate files
 * @property {VoiceMode} [voice]
 * @property {string} [music]
 * @property {Log} [log]
 */

/**
 * @typedef {object} BuildReport
 * @property {string} out
 * @property {number} seconds
 * @property {number} fps
 * @property {[number, number]} size
 * @property {number} sizeMB
 * @property {import("./mix.js").Loudness} loudness
 * @property {boolean} voice
 * @property {number} renderSeconds
 * @property {string | null} sheet
 */

/**
 * Renders the film to an MP4: every frame through Chromium, piped straight into ffmpeg
 * (nothing is written per frame), the soundtrack mixed and mastered, the size fitted,
 * then a contact sheet and a JSON report.
 * @param {string} filmPath
 * @param {string} [out]  default: <film>.mp4 next to the page
 * @param {BuildOptions} [o]
 * @returns {Promise<BuildReport>}
 */
export async function build(filmPath, out, o = {}) {
  const log = o.log ?? console.log;
  const html = resolveFilmPath(filmPath);
  const mp4 = out ? resolve(out) : stem(html) + ".mp4";
  mkdirSync(dirname(mp4), { recursive: true });
  const work = stem(mp4) + ".work";
  mkdirSync(work, { recursive: true });
  const t0 = Date.now();
  try {
    const { browser, page, film, dir } = await openFilm(html);
    const fps = o.fps ?? film.fps, n = Math.round(fps * film.total);
    const video = join(work, "video.mp4");
    try {
      // an intermediate at near-lossless quality; the final encode below fits it to the budget
      const enc = spawn(ffmpegPath(), ["-hide_banner", "-v", "error", "-y", "-f", "image2pipe", "-framerate", String(fps), "-c:v", "mjpeg", "-i", "-",
        "-vf", "scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p", "-c:v", "libx264", "-preset", "medium", "-crf", "12",
        "-pix_fmt", "yuv420p", "-color_range", "tv", "-r", String(fps), ...threadArgs(), video], { stdio: ["pipe", "inherit", "inherit"] });
      /** @type {Promise<number | null>} */
      const closed = new Promise((r, no) => { enc.on("close", r); enc.on("error", no); });
      const step = Math.max(1, Math.round(fps * 10));
      for (let i = 0; i < n; i++) {
        const buf = await grab(page, i / fps);
        if (!enc.stdin.write(buf)) await new Promise((r) => enc.stdin.once("drain", r));
        if (i % step === 0) log(`  frame ${i}/${n}  ${Math.round((Date.now() - t0) / 1000)}s`);
      }
      enc.stdin.end();
      const code = await closed;
      if (code !== 0) throw new Error(`ffmpeg (frames) exited with ${code}`);
    } finally {
      await browser.close();
    }

    const wav = join(work, "soundtrack.wav");
    const st = soundtrack(film, dir, wav, o);

    const aK = 256, crf = o.crf ?? 17;
    const common = ["-i", video, "-i", wav, "-map", "0:v", "-map", "1:a", "-c:a", "aac", "-b:a", `${aK}k`, "-ar", "48000", "-movflags", "+faststart", "-shortest"];
    if (o.maxMb) {
      // CRF capped at the budget; a 2-pass at the budget if it still runs over
      const budgetK = Math.max(200, Math.floor((o.maxMb * 0.96 * 8 * 1000) / film.total - aK));
      ff(["-y", ...common, "-c:v", "libx264", "-preset", "slow", "-crf", String(crf), "-maxrate", `${budgetK}k`, "-bufsize", `${budgetK * 2}k`, "-pix_fmt", "yuv420p", ...BT709, mp4], "encode");
      if (statSync(mp4).size > o.maxMb * 1e6) {
        log(`  over ${o.maxMb} MB, 2-pass at ${budgetK} kb/s`);
        const passlog = join(work, "x264");
        ff(["-y", "-i", video, "-c:v", "libx264", "-preset", "slow", "-b:v", `${budgetK}k`, "-pass", "1", "-passlogfile", passlog, "-an", "-f", "mp4", NULL_OUT], "pass 1");
        ff(["-y", ...common, "-c:v", "libx264", "-preset", "slow", "-b:v", `${budgetK}k`, "-pass", "2", "-passlogfile", passlog, "-pix_fmt", "yuv420p", ...BT709, mp4], "pass 2");
      }
    } else {
      ff(["-y", ...common, "-c:v", "libx264", "-preset", "slow", "-crf", String(crf), "-pix_fmt", "yuv420p", ...BT709, mp4], "encode");
    }

    const loud = measure(mp4), mb = statSync(mp4).size / 1e6;
    let sheet = null;
    if (o.sheet !== false) {
      sheet = stem(mp4) + "-sheet.jpg";
      contactSheet(mp4, film.total, fps, sheet);
    }
    /** @type {BuildReport} */
    const report = { out: mp4, seconds: film.total, fps, size: film.size, sizeMB: +mb.toFixed(2), loudness: loud, voice: st.voice, renderSeconds: Math.round((Date.now() - t0) / 1000), sheet };
    writeFileSync(stem(mp4) + "-report.json", JSON.stringify(report, null, 2) + "\n");
    log(`ok ${mp4}  ${mb.toFixed(1)} MB  I ${fmtDb(loud.I)} LUFS  TP ${fmtDb(loud.TP)} dBTP  LRA ${fmtDb(loud.LRA)} LU  (${report.renderSeconds}s)`);
    return report;
  } finally {
    if (!o.keepWork) rmSync(work, { recursive: true, force: true });
  }
}

/**
 * Twelve frames, evenly spaced, tiled 4x3.
 * @param {string} mp4
 * @param {number} total
 * @param {number} fps
 * @param {string} out
 */
export function contactSheet(mp4, total, fps, out) {
  const last = Math.max(0, Math.round(total * fps) - 1);
  const sel = Array.from({ length: 12 }, (_, i) => `eq(n\\,${Math.min(last, Math.round(((total * (i + 0.5)) / 12) * fps))})`).join("+");
  ff(["-y", "-i", mp4, "-fps_mode", "vfr", "-vf", `select='${sel}',scale=640:-2,tile=4x3:padding=6:color=0x0b0b0d`, "-frames:v", "1", "-q:v", "3", out], "contact sheet");
  return out;
}
