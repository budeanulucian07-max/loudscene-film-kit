import { describe, expect, it } from "vitest";
import { FilmError, checkCues, expandCues, normalizeFilm, parseCues } from "../src/spec.js";

describe("normalizeFilm", () => {
  it("fills the defaults", () => {
    expect(normalizeFilm({ total: 6 })).toEqual({
      total: 6, fps: 60, size: [1920, 1080], music: null, sfxGain: 5, cues: [], vo: null, master: { target: -14, tp: -1 },
    });
  });

  it("keeps what the page gives", () => {
    const f = normalizeFilm({
      total: 10, fps: 30, size: [1080, 1920], sfxGain: 2,
      music: { src: "bed.mp3", gain: -3 },
      cues: [{ t: 1, sfx: "impact" }],
      vo: { engine: "command", lines: [{ text: "Hi.", start: 0.5, max: 1 }] },
      master: { target: -16 },
    });
    expect(f.fps).toBe(30);
    expect(f.size).toEqual([1080, 1920]);
    expect(f.music).toEqual({ src: "bed.mp3", start: 0, gain: -3, underVoice: -4, fadeOut: 2.5 });
    expect(f.vo?.engine).toBe("command");
    expect(f.master).toEqual({ target: -16, tp: -1 });
  });

  it("lists every problem at once", () => {
    /** @type {unknown} */
    let err;
    try {
      normalizeFilm({ total: -1, fps: 0, size: [10], cues: [{ t: "x" }], vo: { lines: [{ text: "", start: -2 }] }, music: { track: "name" } });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(FilmError);
    const p = /** @type {FilmError} */ (err).problems;
    for (const re of [/^total/, /^fps/, /^size/, /^cues\[0\]\.t/, /^cues\[0\]\.sfx/, /^music\.track/, /^vo\.lines\[0\]\.text/, /^vo\.lines\[0\]\.start/]) {
      expect(p.some((x) => re.test(x)), `expected a problem matching ${re}`).toBe(true);
    }
  });

  it("refuses a missing FILM and a line after the end", () => {
    expect(() => normalizeFilm(null)).toThrow(/window\.FILM is missing/);
    expect(() => normalizeFilm({ total: 4, vo: { lines: [{ text: "late", start: 5 }] } })).toThrow(/after the film ends/);
  });
});

describe("cues", () => {
  it("parses an array or { cues }", () => {
    expect(parseCues('[{"t":0,"sfx":"pop"}]')).toEqual([{ t: 0, sfx: "pop" }]);
    expect(parseCues({ cues: [{ t: 1.5, sfx: "click", gain: -3 }] })).toEqual([{ t: 1.5, sfx: "click", gain: -3 }]);
    expect(() => parseCues("{}")).toThrow(FilmError);
    expect(() => parseCues('[{"t":1}]')).toThrow(/sfx/);
  });

  it("checks pans and tick rolls", () => {
    expect(checkCues([{ t: 0, sfx: "pop", pan: 2 }])).toEqual(["cues[0].pan must be between -1 and 1"]);
    expect(checkCues([{ t: 0, sfx: "ticks", n: 5 }])).toEqual(['cues[0]: a "ticks" cue needs dur > 0']);
    expect(checkCues([{ t: 0, sfx: "pop" }])).toEqual([]);
  });

  it("expands a typing run, deterministically", () => {
    const a = expandCues([{ t: 2, sfx: "type", chars: 12, dur: 1.2 }]);
    expect(a).toHaveLength(12);
    expect(new Set(a.map((c) => c.sfx))).toEqual(new Set(["key-1", "key-2", "key-3", "key-4"]));
    for (const c of a) {
      expect(c.t).toBeGreaterThanOrEqual(2 - 0.05);
      expect(c.t).toBeLessThanOrEqual(3.2);
      expect(Math.abs(c.pan ?? 0)).toBeLessThanOrEqual(0.16);
    }
    expect(expandCues([{ t: 2, sfx: "type", chars: 12, dur: 1.2 }])).toEqual(a);
  });

  it("expands a tick roll that slows down", () => {
    const a = expandCues([{ t: 1, sfx: "ticks", n: 10, dur: 2 }]);
    expect(a).toHaveLength(10);
    expect(a.every((c) => c.sfx === "tick")).toBe(true);
    const gaps = a.slice(1).map((c, i) => c.t - a[i].t);
    for (let i = 1; i < gaps.length; i++) expect(gaps[i]).toBeGreaterThan(gaps[i - 1]);
    expect(a[0].t).toBe(1);
    expect(a[9].t).toBeLessThan(3);
  });

  it("passes plain cues through", () => {
    const c = { t: 3, sfx: "impact", gain: -2 };
    expect(expandCues([c])).toEqual([c]);
  });
});
