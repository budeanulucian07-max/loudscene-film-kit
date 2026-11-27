import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { decodeWav, encodeWav, readWav, writeWav } from "../src/wav.js";
import { SR, sine, tempDir } from "./helpers.js";

const tmp = tempDir();
afterAll(tmp.done);

describe("wav", () => {
  const { L, R } = sine(440, 0.25, 0.8);
  R.forEach((_, i) => (R[i] = -L[i] * 0.5)); // make the two sides differ

  it("round-trips float32 exactly", () => {
    const p = join(tmp.dir, "f32.wav");
    writeWav(p, SR, L, R, "f32");
    const w = readWav(p);
    expect(w.sr).toBe(SR);
    expect(w.L).toEqual(L);
    expect(w.R).toEqual(R);
  });

  it.each([
    ["s16", 0.5 / 32768],
    ["s24", 0.5 / 8388608],
  ])("round-trips %s within half a step", (format, step) => {
    const w = decodeWav(encodeWav(SR, L, R, /** @type {"s16" | "s24"} */ (format)));
    expect(w.L.length).toBe(L.length);
    let worst = 0;
    for (let i = 0; i < L.length; i++) worst = Math.max(worst, Math.abs(w.L[i] - L[i]), Math.abs(w.R[i] - R[i]));
    expect(worst).toBeLessThanOrEqual(step * 1.01);
  });

  it("writes a standard 44-byte header", () => {
    const b = encodeWav(SR, L, R, "s16");
    expect(b.toString("ascii", 0, 4)).toBe("RIFF");
    expect(b.toString("ascii", 8, 12)).toBe("WAVE");
    expect(b.readUInt16LE(20)).toBe(1); // PCM
    expect(b.readUInt16LE(22)).toBe(2); // stereo
    expect(b.readUInt32LE(24)).toBe(SR);
    expect(b.readUInt32LE(40)).toBe(L.length * 4);
    expect(b.length).toBe(44 + L.length * 4);
  });

  it("clips integer formats, not float", () => {
    const hot = new Float32Array([1.5, -2]);
    expect(Array.from(decodeWav(encodeWav(SR, hot, hot, "s16")).L)).toEqual([32767 / 32768, -1]);
    expect(Array.from(decodeWav(encodeWav(SR, hot, hot, "f32")).L)).toEqual([1.5, -2]);
  });

  it("copies mono to both sides and skips unknown chunks", () => {
    // a mono 16-bit file with a LIST chunk before the data
    const fmt = Buffer.alloc(24);
    fmt.write("fmt ", 0, "ascii");
    fmt.writeUInt32LE(16, 4);
    fmt.writeUInt16LE(1, 8);
    fmt.writeUInt16LE(1, 10);
    fmt.writeUInt32LE(SR, 12);
    fmt.writeUInt32LE(SR * 2, 16);
    fmt.writeUInt16LE(2, 20);
    fmt.writeUInt16LE(16, 22);
    const list = Buffer.alloc(12);
    list.write("LIST", 0, "ascii");
    list.writeUInt32LE(4, 4);
    list.write("abcd", 8, "ascii");
    const data = Buffer.alloc(8 + 6);
    data.write("data", 0, "ascii");
    data.writeUInt32LE(6, 4);
    [16384, -16384, 0].forEach((v, i) => data.writeInt16LE(v, 8 + i * 2));
    const body = Buffer.concat([Buffer.from("WAVE", "ascii"), fmt, list, data]);
    const head = Buffer.alloc(8);
    head.write("RIFF", 0, "ascii");
    head.writeUInt32LE(body.length, 4);
    const w = decodeWav(Buffer.concat([head, body]));
    expect(Array.from(w.L)).toEqual([0.5, -0.5, 0]);
    expect(Array.from(w.R)).toEqual(Array.from(w.L));
  });

  it("reads the bundled library", () => {
    const w = readWav(join(import.meta.dirname, "../sfx/click.wav"));
    expect(w.sr).toBe(48000);
    expect(w.L.length).toBeGreaterThan(1000);
  });

  it("rejects what is not a WAV", () => {
    expect(() => decodeWav(Buffer.from("hello world, not audio"))).toThrow(/not a WAV/);
  });
});
