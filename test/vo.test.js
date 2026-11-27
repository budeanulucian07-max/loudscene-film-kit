import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { audioFromJson, getEngine } from "../src/vo/engines.js";
import { estimateWords, makeVo, syllables, wordTimes } from "../src/vo/index.js";
import { encodeWav, readWav } from "../src/wav.js";
import { FFMPEG, SR, sine, tempDir } from "./helpers.js";

const tmp = tempDir();
afterAll(tmp.done);
const quiet = () => {};

/** A WAV of `seconds` of tone, as an engine would return it. */
const toneWav = (seconds = 1.5, hz = 300) => { const s = sine(hz, seconds, 0.3); return encodeWav(SR, s.L, s.R, "s16"); };

describe("word timings", () => {
  it("counts syllables, spelling out numbers and URLs", () => {
    expect(syllables("film")).toBe(1);
    expect(syllables("subtitles")).toBe(3);
    expect(syllables("example.com")).toBeGreaterThan(3);
  });

  it("estimates words from the line's start, inside its max", () => {
    const w = estimateWords({ text: "Most feeds play with the sound off.", start: 2, max: 1.5 });
    expect(w.map((x) => x.w)).toEqual(["Most", "feeds", "play", "with", "the", "sound", "off."]);
    expect(w[0].t0).toBeCloseTo(2.08, 3);
    expect(w[w.length - 1].t1).toBeLessThanOrEqual(2 + 0.08 + 1.5 + 1e-6);
    for (let i = 1; i < w.length; i++) expect(w[i].t0).toBeCloseTo(w[i - 1].t1, 3);
  });

  it("uses the engine's word starts when there is one per word", () => {
    const s = sine(200, 1, 0.3);
    const w = wordTimes("one two three", { sr: SR, ...s }, [{ w: "one", t0: 0 }, { w: "two", t0: 0.3 }, { w: "three", t0: 0.6 }]);
    expect(w.map((x) => [x.t0, x.t1])).toEqual([[0, 0.3], [0.3, 0.6], [0.6, 1]]);
  });
});

describe("engines", () => {
  it("decodes audio from JSON answers", async () => {
    const b = Buffer.from("RIFF");
    expect(await audioFromJson({ audio_base64: b.toString("base64") }, "x")).toEqual(b);
    expect(await audioFromJson({ audio: `data:audio/wav;base64,${b.toString("base64")}` }, "x")).toEqual(b);
    await expect(audioFromJson({ error: "out of credit" }, "x")).rejects.toThrow(/out of credit/);
    await expect(audioFromJson({}, "x")).rejects.toThrow(/no audio/);
  });

  it("says which variable is missing", async () => {
    const keep = { ...process.env };
    delete process.env.RUNPOD_ENDPOINT_ID;
    delete process.env.FILM_KIT_TTS_URL;
    delete process.env.FILM_KIT_TTS_CMD;
    await expect(getEngine("runpod")).rejects.toThrow(/RUNPOD_ENDPOINT_ID/);
    await expect(getEngine("http")).rejects.toThrow(/FILM_KIT_TTS_URL/);
    await expect(getEngine("command")).rejects.toThrow(/FILM_KIT_TTS_CMD/);
    await expect(getEngine("./nope.js", tmp.dir)).rejects.toThrow(/not a built-in/);
    Object.assign(process.env, keep);
  });
});

describe("makeVo, engine none", () => {
  it("writes timings only, and no audio", async () => {
    const out = join(tmp.dir, "none");
    const meta = await makeVo({ duration: 6, lines: [{ text: "Hello there.", start: 0.5 }, { text: "Second line, here.", say: "second line here", start: 3, max: 1 }] }, out, { log: quiet });
    expect(meta.engine).toBe("none");
    expect(meta.timingOnly).toBe(true);
    expect(existsSync(join(out, "vo.wav"))).toBe(false);
    expect(meta.lines[1].say).toBe("second line here");
    expect(meta.lines[1].end).toBeLessThanOrEqual(3 + 0.08 + 1 + 1e-6);
    expect(JSON.parse(readFileSync(join(out, "vo.json"), "utf8"))).toEqual(meta);
    expect(readFileSync(join(out, "vo-words.js"), "utf8")).toMatch(/^window\.VO_WORDS = \{/);
  });
});

describe.skipIf(!FFMPEG)("makeVo with audio (ffmpeg)", () => {
  const env = { ...process.env };
  afterEach(() => { for (const k of Object.keys(process.env)) if (!(k in env)) delete process.env[k]; Object.assign(process.env, env); });
  const lines = [{ text: "First line.", start: 0.5 }, { text: "A second line that must fit.", start: 3, max: 1.2 }];

  it("runs a plugin engine, fits a long line and caches it", async () => {
    const plugin = join(tmp.dir, "engine.js");
    let calls = 0;
    writeFileSync(plugin, `import { encodeWav } from ${JSON.stringify(pathToFileURL(resolve("src/wav.js")).href)};
export default { name: "tone", async synthesize({ text }) {
  globalThis.__calls = (globalThis.__calls || 0) + 1;
  const sr = 48000, n = Math.round(sr * 1.5), L = new Float32Array(n);
  for (let i = 0; i < n; i++) L[i] = 0.3 * Math.sin(2 * Math.PI * 300 * i / sr);
  return { audio: encodeWav(sr, L, L, "s16") };
} };\n`);
    const out = join(tmp.dir, "plugin"), cacheDir = join(tmp.dir, "cache");
    const meta = await makeVo({ duration: 6, lines }, out, { engine: plugin, cacheDir, log: quiet });
    calls = /** @type {any} */ (globalThis).__calls;
    expect(calls).toBe(2);
    expect(meta.timingOnly).toBe(false);
    expect(meta.lines[0].end - meta.lines[0].start).toBeCloseTo(1.5, 1);
    expect(meta.lines[1].end - meta.lines[1].start).toBeLessThanOrEqual(1.25);
    const w = readWav(join(out, "vo.wav"));
    expect(w.L.length / SR).toBeCloseTo(6, 2);
    // second run: every line comes from the cache
    await makeVo({ duration: 6, lines }, out, { engine: plugin, cacheDir, log: quiet });
    expect(/** @type {any} */ (globalThis).__calls).toBe(2);
  });

  it("runs a command engine, text on stdin", async () => {
    const script = join(tmp.dir, "tts.mjs");
    writeFileSync(script, `import { writeFileSync } from "node:fs";
import { encodeWav } from ${JSON.stringify(pathToFileURL(resolve("src/wav.js")).href)};
let text = ""; process.stdin.on("data", (d) => (text += d)); process.stdin.on("end", () => {
  const sr = 48000, n = Math.round(sr * 0.2 * text.trim().split(/\\s+/).length), L = new Float32Array(n);
  for (let i = 0; i < n; i++) L[i] = 0.3 * Math.sin(2 * Math.PI * 250 * i / sr);
  writeFileSync(process.argv[2], encodeWav(sr, L, L, "s16"));
});\n`);
    process.env.FILM_KIT_TTS_CMD = `${JSON.stringify(process.execPath)} ${JSON.stringify(script)} {out}`;
    const meta = await makeVo({ duration: 6, lines: [{ text: "one two three four five", start: 1 }] }, join(tmp.dir, "cmd"), { engine: "command", cacheDir: null, log: quiet });
    expect(meta.engine).toBe("command");
    expect(meta.lines[0].end - 1).toBeCloseTo(1, 1);
    expect(meta.lines[0].words).toHaveLength(5);
  });

  it("runs the http and runpod engines against a local server", async () => {
    /** @type {any[]} */
    const seen = [];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (d) => (body += d));
      req.on("end", () => {
        seen.push({ url: req.url, auth: req.headers.authorization, body: body ? JSON.parse(body) : null });
        if (req.url === "/tts") { res.setHeader("content-type", "audio/wav"); return res.end(toneWav(1)); }
        if (req.url === "/v2/ep123/run") { res.setHeader("content-type", "application/json"); return res.end(JSON.stringify({ id: "job-1" })); }
        if (req.url === "/v2/ep123/status/job-1") { res.setHeader("content-type", "application/json"); return res.end(JSON.stringify({ status: "COMPLETED", output: { audio_base64: toneWav(1.2).toString("base64") } })); }
        res.statusCode = 404;
        res.end("not found");
      });
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", () => r(null)));
    const port = /** @type {import("node:net").AddressInfo} */ (server.address()).port;
    try {
      process.env.FILM_KIT_TTS_URL = `http://127.0.0.1:${port}/tts`;
      process.env.FILM_KIT_TTS_TOKEN = "local-test-token";
      const a = await makeVo({ duration: 4, voice: "v1", lang: "en", lines: [{ text: "Over http.", start: 0.5 }] }, join(tmp.dir, "http"), { engine: "http", cacheDir: null, log: quiet });
      expect(a.lines[0].end - 0.5).toBeCloseTo(1, 1);
      expect(seen[0]).toMatchObject({ url: "/tts", auth: "Bearer local-test-token", body: { text: "Over http.", voice: "v1", lang: "en" } });

      process.env.RUNPOD_API_BASE = `http://127.0.0.1:${port}/v2`;
      process.env.RUNPOD_ENDPOINT_ID = "ep123";
      process.env.RUNPOD_API_KEY = "local-test-key";
      const b = await makeVo({ duration: 4, lines: [{ text: "Over a worker.", start: 1 }], runpod: { task: "tts", format: "wav" } }, join(tmp.dir, "runpod"), { engine: "runpod", cacheDir: null, log: quiet });
      expect(b.lines[0].end - 1).toBeCloseTo(1.2, 1);
      const run = seen.find((s) => s.url === "/v2/ep123/run");
      expect(run).toMatchObject({ auth: "Bearer local-test-key", body: { input: { text: "Over a worker.", task: "tts", format: "wav" } } });
    } finally {
      server.close();
    }
  });
});
