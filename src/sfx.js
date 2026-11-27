// The bundled sound-effect library (sfx/): names, files and anchors.
import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readWav } from "./wav.js";

/**
 * @typedef {object} SfxMeta
 * @property {string} file
 * @property {string} group
 * @property {number} anchor    seconds into the file where the sound's moment is
 * @property {number} duration
 * @property {number} lufsM     momentary loudness of its loudest 400 ms
 * @property {number} truePeak
 * @property {string} desc
 */

/** Folder of the bundled library. */
export const SFX_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../sfx");
export const SAMPLE_RATE = 48000;

/** @type {Record<string, SfxMeta> | null} */
let index = null;

/** The library index: name → metadata. */
export function sfxIndex() {
  if (!index) index = /** @type {{ sfx: Record<string, SfxMeta> }} */ (JSON.parse(readFileSync(join(SFX_DIR, "index.json"), "utf8"))).sfx;
  return index;
}

/** @typedef {import("./wav.js").Stereo & { anchor: number }} Sound */
/** @type {Map<string, Sound>} */
const cache = new Map();

/**
 * Loads one sound: a library name, or a path to a 48 kHz WAV (relative paths resolve against `base`).
 * @param {string} name
 * @param {string} [base]
 * @returns {Sound}
 */
export function loadSound(name, base = process.cwd()) {
  const meta = sfxIndex()[name];
  const path = meta ? join(SFX_DIR, meta.file) : isAbsolute(name) ? name : resolve(base, name);
  const hit = cache.get(path);
  if (hit) return hit;
  if (!existsSync(path)) throw new Error(`unknown sound "${name}": not in the library (film-kit sfx lists it) and no such file`);
  const w = readWav(path);
  if (w.sr !== SAMPLE_RATE) throw new Error(`${name}: ${w.sr} Hz; cue WAVs must be ${SAMPLE_RATE} Hz (ffmpeg -i in.wav -ar 48000 out.wav)`);
  const s = { ...w, anchor: meta ? meta.anchor : 0 };
  cache.set(path, s);
  return s;
}
