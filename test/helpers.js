// Shared test helpers: synthetic signals and capability checks.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hasFfmpeg } from "../src/ffmpeg.js";

export const SR = 48000;
export const FFMPEG = hasFfmpeg();

/** A fresh temp folder and its cleanup. */
export function tempDir(prefix = "film-kit-test-") {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  return { dir, done: () => rmSync(dir, { recursive: true, force: true }) };
}

/**
 * A stereo sine.
 * @param {number} hz
 * @param {number} seconds
 * @param {number} [amp]
 * @param {(t: number) => number} [env]  gain over time
 */
export function sine(hz, seconds, amp = 0.5, env = () => 1) {
  const n = Math.round(seconds * SR), L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR, v = amp * env(t) * Math.sin(2 * Math.PI * hz * t);
    L[i] = v;
    R[i] = v;
  }
  return { L, R };
}

/**
 * Amplitude of one frequency in a window of a signal (Goertzel), as a linear peak estimate.
 * @param {Float32Array} x
 * @param {number} hz
 * @param {number} t0
 * @param {number} t1
 */
export function toneLevel(x, hz, t0, t1) {
  const a = Math.round(t0 * SR), b = Math.min(x.length, Math.round(t1 * SR)), n = b - a;
  const w = (2 * Math.PI * hz) / SR, c = 2 * Math.cos(w);
  let s1 = 0, s2 = 0;
  for (let i = a; i < b; i++) {
    const s = x[i] + c * s1 - s2;
    s2 = s1;
    s1 = s;
  }
  const power = s1 * s1 + s2 * s2 - c * s1 * s2;
  return (2 * Math.sqrt(Math.max(0, power))) / n;
}

/**
 * RMS of a window.
 * @param {Float32Array} x
 * @param {number} t0
 * @param {number} t1
 */
export function rms(x, t0, t1) {
  const a = Math.round(t0 * SR), b = Math.min(x.length, Math.round(t1 * SR));
  let s = 0;
  for (let i = a; i < b; i++) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, b - a));
}
