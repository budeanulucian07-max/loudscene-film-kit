// End to end: renders examples/hello with Chromium and ffmpeg. Skipped when either is missing.
import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasChromium } from "../src/browser.js";
import { measure } from "../src/mix.js";
import { audio, build, stills } from "../src/render.js";
import { ff } from "../src/ffmpeg.js";
import { FFMPEG, tempDir } from "./helpers.js";

const CHROMIUM = FFMPEG && (await hasChromium());
const HELLO = resolve("examples/hello/film.html");
const tmp = tempDir();
afterAll(tmp.done);
const quiet = () => {};

describe.skipIf(!CHROMIUM)("render examples/hello (Chromium + ffmpeg)", () => {
  /** @type {import("../src/render.js").BuildReport} */
  let report;
  beforeAll(async () => {
    report = await build(HELLO, join(tmp.dir, "hello.mp4"), { fps: 12, log: quiet });
  });

  it("writes an MP4 of the right length and size", () => {
    expect(existsSync(report.out)).toBe(true);
    expect(report.seconds).toBe(6);
    expect(report.fps).toBe(12);
    expect(report.size).toEqual([1920, 1080]);
    const probe = ff(["-i", report.out, "-f", "null", "-"], "probe", { quiet: false });
    expect(probe).toMatch(/Video: h264.*1920x1080/);
    expect(probe).toMatch(/Audio: aac.*48000 Hz, stereo/);
    const dur = /Duration: (\d+):(\d+):([\d.]+)/.exec(probe);
    expect(dur && Number(dur[3])).toBeCloseTo(6, 0);
  });

  it("masters the soundtrack to -14 LUFS under -1 dBTP", () => {
    expect(Math.abs(report.loudness.I - -14)).toBeLessThanOrEqual(0.5);
    expect(report.loudness.TP).toBeLessThanOrEqual(-0.9);
    expect(report.voice).toBe(false);
  });

  it("writes the contact sheet and the report, and cleans up", () => {
    expect(report.sheet && statSync(report.sheet).size).toBeGreaterThan(10_000);
    expect(existsSync(join(tmp.dir, "hello-report.json"))).toBe(true);
    expect(existsSync(join(tmp.dir, "hello.work"))).toBe(false);
  });

  it("renders the same frame for the same t", async () => {
    const [a] = await stills(HELLO, { times: [1.5], outDir: join(tmp.dir, "a"), log: quiet });
    const [b] = await stills(HELLO, { times: [1.5], outDir: join(tmp.dir, "b"), log: quiet });
    const diff = ff(["-i", a, "-i", b, "-lavfi", "psnr", "-f", "null", "-"], "psnr", { quiet: false });
    expect(diff).toMatch(/average:inf|average:(\d{2,})/);
  });

  it("makes the soundtrack alone", async () => {
    const r = await audio(HELLO, join(tmp.dir, "hello.wav"), { log: quiet });
    expect(Math.abs(measure(r.out).I - -14)).toBeLessThanOrEqual(0.3);
  });
});
