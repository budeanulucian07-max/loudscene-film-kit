// Minimal WAV reader and writer: PCM 16/24/32-bit and float32 in, any channel count in, stereo out.
import { readFileSync, writeFileSync } from "node:fs";

/** @typedef {{ sr: number, L: Float32Array, R: Float32Array }} Stereo */
/** @typedef {"f32" | "s16" | "s24"} WavFormat */

const WAVE_FORMAT_PCM = 1;
const WAVE_FORMAT_IEEE_FLOAT = 3;
const WAVE_FORMAT_EXTENSIBLE = 0xfffe;

/**
 * Decodes a WAV buffer. Mono is copied to both sides; channels past the second are dropped.
 * @param {Buffer} b
 * @param {string} [name]  for error messages
 * @returns {Stereo}
 */
export function decodeWav(b, name = "buffer") {
  if (b.length < 12 || b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WAVE") throw new Error(`not a WAV: ${name}`);
  let o = 12;
  /** @type {{ tag: number, ch: number, sr: number, bits: number } | null} */
  let fmt = null;
  /** @type {{ at: number, size: number } | null} */
  let data = null;
  while (o + 8 <= b.length) {
    const id = b.toString("ascii", o, o + 4), size = b.readUInt32LE(o + 4);
    if (id === "fmt ") {
      fmt = { tag: b.readUInt16LE(o + 8), ch: b.readUInt16LE(o + 10), sr: b.readUInt32LE(o + 12), bits: b.readUInt16LE(o + 22) };
      if (fmt.tag === WAVE_FORMAT_EXTENSIBLE && size >= 26) fmt.tag = b.readUInt16LE(o + 32); // the sub-format GUID starts with the real tag
    }
    if (id === "data") {
      data = { at: o + 8, size: Math.min(size, b.length - o - 8) };
      break;
    }
    o += 8 + size + (size & 1);
  }
  if (!fmt || !data) throw new Error(`bad WAV (no fmt or data chunk): ${name}`);
  const f = fmt;
  const bps = f.bits / 8, frames = Math.floor(data.size / (bps * f.ch));
  /** @type {((p: number) => number) | null} */
  const read = f.tag === WAVE_FORMAT_IEEE_FLOAT && f.bits === 32 ? (p) => b.readFloatLE(p)
    : f.tag === WAVE_FORMAT_PCM && f.bits === 16 ? (p) => b.readInt16LE(p) / 32768
    : f.tag === WAVE_FORMAT_PCM && f.bits === 24 ? (p) => b.readIntLE(p, 3) / 8388608
    : f.tag === WAVE_FORMAT_PCM && f.bits === 32 ? (p) => b.readInt32LE(p) / 2147483648
    : null;
  if (!read) throw new Error(`unsupported WAV (format ${f.tag}, ${f.bits}-bit): ${name}`);
  const L = new Float32Array(frames), R = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    const p = data.at + i * bps * f.ch;
    L[i] = read(p);
    R[i] = f.ch > 1 ? read(p + bps) : L[i];
  }
  return { sr: f.sr, L, R };
}

/**
 * Reads a WAV file.
 * @param {string} path
 * @returns {Stereo}
 */
export function readWav(path) {
  return decodeWav(readFileSync(path), path);
}

/**
 * Encodes stereo samples as a WAV buffer. Integer formats are clipped to [-1, 1]; float32 is not.
 * @param {number} sr
 * @param {Float32Array} L
 * @param {Float32Array} R
 * @param {WavFormat} [format]
 * @returns {Buffer}
 */
export function encodeWav(sr, L, R, format = "f32") {
  if (L.length !== R.length) throw new Error("encodeWav: L and R must have the same length");
  const bytes = format === "s16" ? 2 : format === "s24" ? 3 : 4;
  const n = L.length, block = bytes * 2, data = n * block, b = Buffer.alloc(44 + data);
  b.write("RIFF", 0, "ascii");
  b.writeUInt32LE(36 + data, 4);
  b.write("WAVE", 8, "ascii");
  b.write("fmt ", 12, "ascii");
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(format === "f32" ? WAVE_FORMAT_IEEE_FLOAT : WAVE_FORMAT_PCM, 20);
  b.writeUInt16LE(2, 22);
  b.writeUInt32LE(sr, 24);
  b.writeUInt32LE(sr * block, 28);
  b.writeUInt16LE(block, 32);
  b.writeUInt16LE(bytes * 8, 34);
  b.write("data", 36, "ascii");
  b.writeUInt32LE(data, 40);
  const clip = (/** @type {number} */ v) => (v > 1 ? 1 : v < -1 ? -1 : v);
  /** @type {(v: number, o: number) => void} */
  const put = format === "s16" ? (v, o) => { b.writeInt16LE(Math.min(32767, Math.round(clip(v) * 32768)), o); }
    : format === "s24" ? (v, o) => { b.writeIntLE(Math.min(8388607, Math.round(clip(v) * 8388608)), o, 3); }
    : (v, o) => { b.writeFloatLE(v, o); };
  for (let i = 0, o = 44; i < n; i++, o += block) {
    put(L[i], o);
    put(R[i], o + bytes);
  }
  return b;
}

/**
 * Writes a stereo WAV file.
 * @param {string} path
 * @param {number} sr
 * @param {Float32Array} L
 * @param {Float32Array} R
 * @param {WavFormat} [format]
 */
export function writeWav(path, sr, L, R, format = "f32") {
  writeFileSync(path, encodeWav(sr, L, R, format));
}

/**
 * Writes stereo float32 (no clipping: for intermediate buses).
 * @param {string} path
 * @param {number} sr
 * @param {Float32Array} L
 * @param {Float32Array} R
 */
export function writeWavF32(path, sr, L, R) {
  writeWav(path, sr, L, R, "f32");
}
