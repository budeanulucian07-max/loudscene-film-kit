// Film soundtrack mixer: music bed + SFX cues + optional voice → one WAV at a loudness target
// (default -14 LUFS integrated, true peak under -1 dBTP), checked with ffmpeg's EBU R128 meter.
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ff } from "./ffmpeg.js";
import { SAMPLE_RATE as SR, loadSound } from "./sfx.js";
import { expandCues } from "./spec.js";
import { writeWavF32 } from "./wav.js";

/** @typedef {import("./spec.js").Cue} Cue */

/**
 * Sums the cues into one stereo float bus, `duration` seconds long.
 * Each cue's sound is placed so that its anchor lands on `t`.
 * @param {Cue[]} cues
 * @param {number} duration
 * @param {string} [base]  folder that relative WAV paths resolve against
 * @returns {{ L: Float32Array, R: Float32Array }}
 */
export function sfxBus(cues, duration, base) {
  const n = Math.round(duration * SR), L = new Float32Array(n), R = new Float32Array(n);
  for (const c of expandCues(cues)) {
    if (!Number.isFinite(c.t)) continue;
    const s = loadSound(c.sfx, base), g = Math.pow(10, (c.gain ?? 0) / 20), pan = Math.max(-1, Math.min(1, c.pan ?? 0));
    const gl = g * Math.min(1, 1 - pan), gr = g * Math.min(1, 1 + pan);
    const o = Math.round((c.t - s.anchor) * SR);
    for (let i = 0; i < s.L.length; i++) {
      const j = o + i;
      if (j < 0) continue;
      if (j >= n) break;
      L[j] += s.L[i] * gl;
      R[j] += s.R[i] * gr;
    }
  }
  return { L, R };
}

/** @typedef {{ I: number, TP: number, LRA: number }} Loudness */

/**
 * Parses the summary of ffmpeg's `ebur128` filter. Silence reads as I = -Infinity.
 * @param {string} log
 * @returns {Loudness}
 */
export function parseEbur128(log) {
  const sum = log.slice(log.lastIndexOf("Summary:"));
  const num = (/** @type {string | undefined} */ s) => (s === undefined ? NaN : s === "-inf" ? -Infinity : Number(s));
  return {
    I: num(/I:\s+(-?[\d.]+|-inf) LUFS/.exec(sum)?.[1]),
    TP: num(/True peak:\s+Peak:\s+(-?[\d.]+|-inf) dBFS/.exec(sum)?.[1]),
    LRA: num(/LRA:\s+(-?[\d.]+) LU/.exec(sum)?.[1]),
  };
}

/**
 * Integrated loudness (LUFS), true peak (dBTP) and loudness range (LU) of a media file.
 * @param {string} path
 * @returns {Loudness}
 */
export function measure(path) {
  return parseEbur128(ff(["-i", path, "-af", "ebur128=peak=true:framelog=quiet", "-f", "null", "-"], "measure", { quiet: false }));
}

/**
 * @typedef {object} MixOptions
 * @property {number} duration          seconds
 * @property {string} out               output WAV (48 kHz stereo, 24-bit)
 * @property {string | null} [music]    path to the music bed (any format ffmpeg reads); none = SFX and voice only
 * @property {number} [musicStart]      seconds into the track
 * @property {number} [musicGain]       dB on the bed
 * @property {Cue[]} [cues]
 * @property {string} [base]            folder that relative cue WAV paths resolve against
 * @property {number} [sfxGain]         dB on every cue (default +5)
 * @property {string | null} [vo]       path to the voice track
 * @property {number} [voGain]          dB on the voice
 * @property {number} [duck]            sidechain ratio: how hard the music dips under the voice (default 6; 0 = off)
 * @property {number} [fadeOut]         seconds of music fade at the end (default 2.5)
 * @property {number} [target]          integrated loudness, LUFS (default -14)
 * @property {number} [tp]              true-peak ceiling, dBTP (default -1)
 */

/**
 * Mixes and masters the soundtrack. Returns its measured loudness.
 * @param {MixOptions} opts
 * @returns {{ out: string } & Loudness}
 */
export function mix(opts) {
  const o = { musicStart: 0, musicGain: 0, sfxGain: 5, voGain: 0, duck: 6, fadeOut: 2.5, target: -14, tp: -1, cues: [], ...opts };
  const D = Number(o.duration);
  if (!(D > 0)) throw new Error("mix: duration is required (seconds > 0)");
  if (o.music && !existsSync(o.music)) throw new Error(`music not found: ${o.music}`);
  if (o.vo && !existsSync(o.vo)) throw new Error(`voice track not found: ${o.vo}`);
  const tmp = mkdtempSync(join(tmpdir(), "film-kit-mix-"));
  try {
    const bus = sfxBus(o.cues, D, o.base);
    const busPath = join(tmp, "sfx.wav");
    writeWavF32(busPath, SR, bus.L, bus.R);
    const inputs = o.music
      ? ["-ss", String(o.musicStart), "-i", o.music]
      : ["-f", "lavfi", "-t", String(D), "-i", `anullsrc=r=${SR}:cl=stereo`];
    inputs.push("-i", busPath);
    if (o.vo) inputs.push("-i", o.vo);
    const fmt = `aresample=${SR},aformat=sample_fmts=fltp:channel_layouts=stereo`;
    const fade = Math.min(o.fadeOut, D);
    const f = [
      `[0:a]${fmt},apad,atrim=0:${D}${o.music && fade > 0 ? `,afade=t=out:st=${Math.max(0, D - fade)}:d=${fade}` : ""},volume=${o.musicGain}dB[mus]`,
      `[1:a]${fmt},apad,atrim=0:${D},volume=${o.sfxGain}dB[sfx]`,
    ];
    if (o.vo) {
      f.push(`[2:a]${fmt},apad,atrim=0:${D},volume=${o.voGain}dB,asplit=2[vo][key]`);
      if (o.duck > 0) f.push(`[mus][key]sidechaincompress=threshold=0.025:ratio=${o.duck}:attack=25:release=450:knee=4[mduck]`);
      else f.push(`[key]anullsink`, `[mus]anull[mduck]`);
      f.push(`[mduck][sfx][vo]amix=inputs=3:normalize=0:duration=first[pre]`);
    } else f.push(`[mus][sfx]amix=inputs=2:normalize=0:duration=first[pre]`);
    const pre = join(tmp, "pre.wav");
    ff([...inputs, "-filter_complex", f.join(";"), "-map", "[pre]", "-c:a", "pcm_f32le", "-y", pre], "premix");

    // master: gain to the target, a true-peak limiter (4x oversampled) under the ceiling, re-measure, repeat
    const first = measure(pre);
    if (!Number.isFinite(first.I) || first.I <= -69.9) {
      // nothing to hear (ebur128 reads silence as -70 LUFS): no gain to find, write it as it is
      ff(["-i", pre, "-c:a", "pcm_s24le", "-y", o.out], "silent master");
      return { out: o.out, ...measure(o.out) };
    }
    let g = o.target - first.I;
    /** @type {Loudness} */
    let m = first;
    const limit = Math.pow(10, (o.tp - 0.6) / 20).toFixed(4);
    for (let i = 0; i < 5; i++) {
      ff(["-i", pre, "-af", `volume=${g.toFixed(2)}dB,aresample=192000,alimiter=limit=${limit}:attack=2:release=80:level=false:asc=1,aresample=${SR}`, "-c:a", "pcm_s24le", "-y", o.out], "master");
      m = measure(o.out);
      if (process.env.FILM_KIT_DEBUG) console.error("master pass", i, g.toFixed(2), m);
      if (Math.abs(m.I - o.target) <= 0.2 && m.TP <= o.tp - 0.05) break;
      g += o.target - m.I;
      if (m.TP > o.tp - 0.05) g -= 0.1;
    }
    return { out: o.out, ...m };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
