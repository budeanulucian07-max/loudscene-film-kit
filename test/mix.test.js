import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { measure, mix, parseEbur128, sfxBus } from "../src/mix.js";
import { loadSound, sfxIndex } from "../src/sfx.js";
import { readWav, writeWavF32 } from "../src/wav.js";
import { FFMPEG, SR, sine, tempDir, toneLevel } from "./helpers.js";

const tmp = tempDir();
afterAll(tmp.done);

describe("sfxBus", () => {
  it("puts a sound's anchor on its cue time", () => {
    const riser = sfxIndex().riser; // anchor 2.0: it ends on the cue
    const bus = sfxBus([{ t: 3, sfx: "riser" }], 6);
    const s = loadSound("riser"), o = Math.round((3 - riser.anchor) * SR);
    // sample for sample, the sound sits at t - anchor
    for (const k of [0, 1000, 48000, s.L.length - 1]) expect(bus.L[o + k]).toBe(s.L[k]);
    expect(bus.L.slice(0, o).every((v) => v === 0)).toBe(true);
    expect(bus.L.slice(o + s.L.length).every((v) => v === 0)).toBe(true);
  });

  it("applies gain and pan exactly", () => {
    const n = 100, L = new Float32Array(n), R = new Float32Array(n);
    L[0] = R[0] = 1;
    writeWavF32(join(tmp.dir, "impulse.wav"), SR, L, R);
    const bus = sfxBus([{ t: 0.5, sfx: "impulse.wav", gain: -20 * Math.log10(2), pan: 1 }], 1, tmp.dir);
    const at = 0.5 * SR;
    expect(bus.L[at]).toBe(0);
    expect(bus.R[at]).toBeCloseTo(0.5, 6);
    expect(bus.R.reduce((a, v) => a + Math.abs(v), 0)).toBeCloseTo(0.5, 6);
  });

  it("cuts sounds at the film's end and at its start", () => {
    const bus = sfxBus([{ t: 0.1, sfx: "whoosh-long" }, { t: 0.95, sfx: "impact" }], 1);
    expect(bus.L.length).toBe(SR);
    expect(bus.L.some((v) => v !== 0)).toBe(true);
  });

  it("names a missing sound", () => {
    expect(() => sfxBus([{ t: 0, sfx: "no-such-sound" }], 1)).toThrow(/unknown sound "no-such-sound"/);
  });
});

describe("parseEbur128", () => {
  it("reads ffmpeg's summary", () => {
    const log = `[Parsed_ebur128_0 @ 0x1] Summary:

  Integrated loudness:
    I:         -14.1 LUFS
    Threshold: -24.3 LUFS

  Loudness range:
    LRA:         2.1 LU

  True peak:
    Peak:       -1.2 dBFS`;
    expect(parseEbur128(log)).toEqual({ I: -14.1, TP: -1.2, LRA: 2.1 });
    expect(parseEbur128(log.replace("-14.1", "-inf").replace("-1.2", "-inf")).I).toBe(-Infinity);
  });
});

describe.skipIf(!FFMPEG)("mix (ffmpeg)", () => {
  const D = 6;
  const bed = join(tmp.dir, "bed.wav");
  const voice = join(tmp.dir, "voice.wav");
  {
    const m = sine(220, D, 0.1);
    writeWavF32(bed, SR, m.L, m.R);
    // a 1 kHz "voice" from 2 s to 4 s, with soft edges
    const v = sine(1000, D, 0.1, (t) => (t < 2 || t > 4 ? 0 : Math.min(1, (t - 2) / 0.02, (4 - t) / 0.02)));
    writeWavF32(voice, SR, v.L, v.R);
  }

  it("masters to -14 LUFS with true peak under -1 dBTP", () => {
    const r = mix({ duration: D, music: bed, cues: [{ t: 1, sfx: "impact" }, { t: 3, sfx: "whoosh-short" }], out: join(tmp.dir, "a.wav") });
    expect(Math.abs(r.I - -14)).toBeLessThanOrEqual(0.3);
    expect(r.TP).toBeLessThanOrEqual(-1);
    const again = measure(r.out);
    expect(again.I).toBeCloseTo(r.I, 1);
    const w = readWav(r.out);
    expect(w.sr).toBe(48000);
    expect(w.L.length / SR).toBeCloseTo(D, 2);
  });

  it("hits another target", () => {
    const r = mix({ duration: D, music: bed, target: -20, tp: -2, out: join(tmp.dir, "b.wav") });
    expect(Math.abs(r.I - -20)).toBeLessThanOrEqual(0.3);
    expect(r.TP).toBeLessThanOrEqual(-2);
  });

  it("ducks the music under the voice (sidechain), and only there", () => {
    const ratio = (/** @type {number} */ duck) => {
      const r = mix({ duration: D, music: bed, vo: voice, duck, fadeOut: 0, out: join(tmp.dir, `duck-${duck}.wav`) });
      const w = readWav(r.out);
      const under = toneLevel(w.L, 220, 2.6, 3.6), clear = toneLevel(w.L, 220, 0.5, 1.5);
      return { under: under / clear, voice: toneLevel(w.L, 1000, 2.6, 3.6) };
    };
    const ducked = ratio(6), flat = ratio(0);
    expect(flat.under).toBeGreaterThan(0.9);
    expect(ducked.under).toBeLessThan(0.6);
    expect(ducked.voice).toBeGreaterThan(0.05);
  });

  it("fades the music out at the end", () => {
    const r = mix({ duration: D, music: bed, fadeOut: 2, out: join(tmp.dir, "fade.wav") });
    const w = readWav(r.out);
    expect(toneLevel(w.L, 220, D - 0.3, D)).toBeLessThan(toneLevel(w.L, 220, 1, 2) * 0.25);
  });

  it("handles a film with nothing to hear", () => {
    const r = mix({ duration: 2, out: join(tmp.dir, "silent.wav") });
    expect(r.I).toBeLessThanOrEqual(-70);
    expect(readWav(r.out).L.every((v) => v === 0)).toBe(true);
  });

  it("refuses missing inputs", () => {
    expect(() => mix({ duration: 2, music: join(tmp.dir, "nope.mp3"), out: join(tmp.dir, "x.wav") })).toThrow(/music not found/);
    expect(() => mix({ duration: 0, out: join(tmp.dir, "x.wav") })).toThrow(/duration/);
  });
});
