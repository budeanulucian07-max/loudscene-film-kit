// Voice engines. Each one turns a line of text into audio; the kit does the rest
// (trimming, fitting the line into its slot, levelling, word timings, the film-length track).
//
//   none     no audio: word timings estimated from the times you gave each line (the default)
//   command  any local TTS program (piper, espeak-ng, say...): FILM_KIT_TTS_CMD, text on stdin
//   http     any TTS server that takes JSON and answers with audio: FILM_KIT_TTS_URL (+ FILM_KIT_TTS_TOKEN)
//   runpod   your own RunPod serverless TTS worker: RUNPOD_ENDPOINT_ID + RUNPOD_API_KEY
//   <path>   a plugin module of your own (see README, "Voice engines")
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * @typedef {object} SynthRequest
 * @property {string} text     what to say (the line's `say`, else its `text`)
 * @property {string} [voice]
 * @property {string} [lang]
 * @property {number} index    which line
 * @property {string} out      a file path the engine may write to (extension: .wav)
 * @property {Record<string, unknown>} cfg  the FILM.vo object
 */

/**
 * @typedef {object} SynthResult
 * @property {Buffer} [audio]  encoded audio (WAV, MP3, FLAC, OGG: anything ffmpeg reads)
 * @property {string} [file]   or: the path of a file holding it
 * @property {{ w: string, t0: number }[]} [words]  word start times, seconds into the line, when the engine knows them
 */

/**
 * @typedef {object} VoEngine
 * @property {string} name
 * @property {boolean} [timingOnly]  true: makes no audio, only timings (the voice never goes into the mix)
 * @property {string} [cacheKey]     identifies the engine's setup for the line cache (never a secret)
 * @property {(req: SynthRequest) => Promise<SynthResult>} [synthesize]
 */

/** @type {VoEngine} */
const none = { name: "none", timingOnly: true };

/** Reads a required environment variable, with a hint when it is missing. */
function env(/** @type {string} */ k, /** @type {string} */ hint) {
  const v = process.env[k]?.trim();
  if (!v) throw new Error(`${k} is not set. ${hint}`);
  return v;
}

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Pulls audio out of a worker's or server's JSON answer:
 * `audio_base64` / `audio` (base64), or `audio_url` / `url` (fetched).
 * @param {any} o
 * @param {string} who
 * @returns {Promise<Buffer>}
 */
export async function audioFromJson(o, who) {
  if (typeof o === "string") return Buffer.from(o, "base64");
  if (o && typeof o === "object") {
    if (o.error) throw new Error(`${who}: ${typeof o.error === "string" ? o.error : JSON.stringify(o.error).slice(0, 300)}`);
    const b64 = o.audio_base64 ?? o.audio;
    if (typeof b64 === "string") return Buffer.from(b64.replace(/^data:[^,]*,/, ""), "base64");
    const url = o.audio_url ?? o.url;
    if (typeof url === "string") {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`${who}: audio_url answered ${r.status}`);
      return Buffer.from(await r.arrayBuffer());
    }
  }
  throw new Error(`${who}: no audio in the answer (expected audio_base64, audio or audio_url)`);
}

/** @returns {VoEngine} */
function runpod() {
  const id = env("RUNPOD_ENDPOINT_ID", "Give the id of your own RunPod serverless TTS endpoint.");
  const base = (process.env.RUNPOD_API_BASE || "https://api.runpod.ai/v2").replace(/\/$/, "");
  const timeoutMin = Number(process.env.RUNPOD_TIMEOUT_MIN) || 25;
  return {
    name: "runpod",
    cacheKey: `runpod:${id}`,
    async synthesize({ text, voice, lang, cfg }) {
      const key = env("RUNPOD_API_KEY", "Create one in the RunPod console (Settings, API Keys).");
      const H = { authorization: `Bearer ${key}`, "content-type": "application/json" };
      const extra = cfg.runpod && typeof cfg.runpod === "object" ? cfg.runpod : {};
      const input = { text, ...(voice ? { voice } : {}), ...(lang ? { lang } : {}), ...extra };
      const sub = await fetch(`${base}/${id}/run`, { method: "POST", headers: H, body: JSON.stringify({ input }) });
      if (!sub.ok) throw new Error(`runpod submit ${sub.status}: ${(await sub.text()).slice(0, 300)}`);
      const job = /** @type {{ id: string }} */ (await sub.json());
      const t0 = Date.now();
      let wait = 1500, said = 0;
      for (;;) {
        await sleep(wait);
        wait = Math.min(5000, wait * 1.5);
        const res = await fetch(`${base}/${id}/status/${job.id}`, { headers: H });
        if (!res.ok) throw new Error(`runpod status ${res.status}: ${(await res.text()).slice(0, 300)}`);
        const st = /** @type {{ status: string, output?: unknown, error?: unknown }} */ (await res.json());
        if (st.status === "COMPLETED") return { audio: await audioFromJson(st.output, "runpod") };
        if (["FAILED", "CANCELLED", "TIMED_OUT"].includes(st.status)) throw new Error(`runpod job ${st.status}: ${JSON.stringify(st.error ?? st.output ?? "").slice(0, 300)}`);
        const s = Math.round((Date.now() - t0) / 1000);
        if (s - said >= 60) { console.log(`  runpod ${job.id.slice(0, 8)}… ${st.status} ${s}s (a cold start can take minutes)`); said = s; }
        if (Date.now() - t0 > timeoutMin * 60e3) throw new Error(`runpod: no result in ${timeoutMin} min`);
      }
    },
  };
}

/** @returns {VoEngine} */
function http() {
  const url = env("FILM_KIT_TTS_URL", "Point it at a TTS server that takes POST { text, voice, lang } and answers with audio.");
  return {
    name: "http",
    cacheKey: `http:${url.replace(/[?#].*$/, "")}`,
    async synthesize({ text, voice, lang }) {
      const token = process.env.FILM_KIT_TTS_TOKEN?.trim();
      /** @type {Record<string, string>} */
      const H = { "content-type": "application/json", accept: "audio/*, application/json" };
      if (token) H.authorization = `Bearer ${token}`;
      const r = await fetch(url, { method: "POST", headers: H, body: JSON.stringify({ text, voice, lang }) });
      if (!r.ok) throw new Error(`tts server ${r.status}: ${(await r.text()).slice(0, 300)}`);
      const type = r.headers.get("content-type") || "";
      if (type.includes("json")) return { audio: await audioFromJson(await r.json(), "tts server") };
      return { audio: Buffer.from(await r.arrayBuffer()) };
    },
  };
}

/** Only plain tokens go into a command line (voice and language names). */
const safeToken = (/** @type {string | undefined} */ s) => (s && /^[\w.@:+-]+$/.test(s) ? s : "");

/** @returns {VoEngine} */
function command() {
  const tpl = env("FILM_KIT_TTS_CMD", 'For example: FILM_KIT_TTS_CMD="piper --model en_US-lessac-medium.onnx --output_file {out}"');
  if (!tpl.includes("{out}")) throw new Error("FILM_KIT_TTS_CMD must contain {out}, where the program writes its audio file");
  return {
    name: "command",
    cacheKey: `command:${tpl}`,
    synthesize({ text, voice, lang, out }) {
      // the text goes in on stdin, never into the command line
      const cmd = tpl.replaceAll("{out}", JSON.stringify(out)).replaceAll("{voice}", safeToken(voice)).replaceAll("{lang}", safeToken(lang));
      return new Promise((ok, no) => {
        const p = spawn(cmd, { shell: true, stdio: ["pipe", "ignore", "pipe"] });
        let err = "";
        p.stderr.on("data", (d) => (err += d));
        p.on("error", no);
        p.on("close", (code) => {
          if (code !== 0) return no(new Error(`FILM_KIT_TTS_CMD exited with ${code}: ${err.slice(-500)}`));
          if (!existsSync(out)) return no(new Error(`FILM_KIT_TTS_CMD wrote no file at {out}`));
          ok({ file: out });
        });
        p.stdin.end(text + "\n");
      });
    },
  };
}

/**
 * Loads a plugin module: its default export (or named `engine`) is a VoEngine,
 * or a function `synthesize(req)`.
 * @param {string} spec
 * @param {string} base
 * @returns {Promise<VoEngine>}
 */
async function plugin(spec, base) {
  const path = isAbsolute(spec) ? spec : resolve(base, spec);
  if (!existsSync(path)) throw new Error(`voice engine "${spec}" is not a built-in (none, command, http, runpod) and no such module: ${path}`);
  const mod = await import(pathToFileURL(path).href);
  const e = mod.default ?? mod.engine ?? mod;
  const engine = typeof e === "function" ? { name: spec, synthesize: e } : e;
  if (!engine || (typeof engine.synthesize !== "function" && !engine.timingOnly)) throw new Error(`${spec}: the module must export a voice engine ({ synthesize(req) }) or a synthesize function`);
  const digest = createHash("sha1").update(readFileSync(path)).digest("hex").slice(0, 12);
  return { ...engine, name: engine.name || spec, cacheKey: engine.cacheKey ?? `plugin:${spec}:${digest}` };
}

export const BUILTIN_ENGINES = ["none", "command", "http", "runpod"];

/**
 * Resolves an engine by name (a built-in, or a path to a plugin module).
 * @param {string | undefined} name
 * @param {string} [base]  folder a plugin path resolves against
 * @returns {Promise<VoEngine>}
 */
export async function getEngine(name, base = process.cwd()) {
  switch (name ?? "none") {
    case "none": return none;
    case "runpod": return runpod();
    case "http": return http();
    case "command": return command();
    default: return plugin(/** @type {string} */ (name), base);
  }
}
