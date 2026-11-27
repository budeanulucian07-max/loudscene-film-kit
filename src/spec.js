// The FILM object a page declares, and the cue list: validation, defaults and expansion.

/**
 * @typedef {object} Cue
 * @property {number} t        seconds into the film; the sound's anchor lands here
 * @property {string} sfx      a library name (`whoosh-short`, `impact`, ...), `type`, `ticks`, or a path to a WAV
 * @property {number} [gain]   dB on this cue
 * @property {number} [pan]    -1 (left) to 1 (right)
 * @property {number} [chars]  `type` only: how many keys
 * @property {number} [n]      `ticks` only: how many ticks
 * @property {number} [dur]    `type` / `ticks`: over how many seconds
 */

/**
 * @typedef {object} VoLine
 * @property {string} text     what the subtitles show
 * @property {string} [say]    what the voice says, when it differs (URLs, tickers, acronyms)
 * @property {number} start    seconds into the film
 * @property {number} [max]    the most seconds the line may take
 */

/**
 * @typedef {object} FilmVo
 * @property {string} [engine]  `none`, `runpod`, `http`, `command`, or a path to a plugin module
 * @property {string} [voice]
 * @property {string} [lang]
 * @property {VoLine[]} lines
 * @property {Record<string, unknown>} [runpod]   extra input fields for the RunPod worker
 */

/**
 * @typedef {object} FilmMusic
 * @property {string} [src]         an audio file, relative to the film page
 * @property {number} [start]       seconds into the track
 * @property {number} [gain]        dB on the bed
 * @property {number} [underVoice]  extra dB on the bed when a voice is in the mix (default -4)
 * @property {number} [fadeOut]     seconds of fade at the end (default 2.5)
 */

/**
 * @typedef {object} Film
 * @property {number} total               seconds
 * @property {number} fps                 frames a second
 * @property {[number, number]} size      viewport, CSS px
 * @property {FilmMusic | null} music
 * @property {number} sfxGain             dB on every cue (default +5: the library is levelled for beds at -14 LUFS)
 * @property {Cue[]} cues
 * @property {FilmVo | null} vo
 * @property {{ target: number, tp: number }} master
 */

const isNum = (/** @type {unknown} */ v) => typeof v === "number" && Number.isFinite(v);

/** Thrown when a FILM object or a cue list does not validate; `problems` lists every issue. */
export class FilmError extends Error {
  /** @param {string[]} problems */
  constructor(problems) {
    super(`invalid FILM:\n  - ${problems.join("\n  - ")}`);
    this.name = "FilmError";
    this.problems = problems;
  }
}

/**
 * Checks one cue list and returns the problems found (empty when it is fine).
 * @param {unknown} cues
 * @param {string} [where]
 * @returns {string[]}
 */
export function checkCues(cues, where = "cues") {
  if (!Array.isArray(cues)) return [`${where} must be an array`];
  /** @type {string[]} */
  const p = [];
  cues.forEach((c, i) => {
    const at = `${where}[${i}]`;
    if (!c || typeof c !== "object") return p.push(`${at} must be an object`);
    if (!isNum(c.t) || c.t < 0) p.push(`${at}.t must be a number of seconds >= 0`);
    if (typeof c.sfx !== "string" || !c.sfx) p.push(`${at}.sfx must be a sound name or a WAV path`);
    for (const k of ["gain", "pan", "chars", "n", "dur"]) if (c[k] !== undefined && !isNum(c[k])) p.push(`${at}.${k} must be a number`);
    if (isNum(c.pan) && Math.abs(c.pan) > 1) p.push(`${at}.pan must be between -1 and 1`);
    if (c.sfx === "ticks" && !(isNum(c.dur) && c.dur > 0)) p.push(`${at}: a "ticks" cue needs dur > 0`);
  });
  return p;
}

/**
 * Parses a cue file's content: an array, or `{ cues: [...] }`.
 * @param {string | unknown} json
 * @returns {Cue[]}
 */
export function parseCues(json) {
  const v = typeof json === "string" ? JSON.parse(json) : json;
  const cues = Array.isArray(v) ? v : v && typeof v === "object" && "cues" in v ? /** @type {{ cues: unknown }} */ (v).cues : null;
  const p = checkCues(cues ?? null);
  if (p.length) throw new FilmError(p);
  return /** @type {Cue[]} */ (cues);
}

/**
 * Validates the FILM object read from a page and fills in the defaults.
 * @param {unknown} raw
 * @returns {Film}
 */
export function normalizeFilm(raw) {
  /** @type {string[]} */
  const p = [];
  if (!raw || typeof raw !== "object") throw new FilmError(["window.FILM is missing: the page must set window.FILM = { total, ... }"]);
  const f = /** @type {Record<string, any>} */ (raw);
  if (!isNum(f.total) || f.total <= 0) p.push("total must be the film length in seconds (> 0)");
  if (f.fps !== undefined && !(isNum(f.fps) && f.fps > 0 && f.fps <= 240)) p.push("fps must be a number between 1 and 240");
  if (f.size !== undefined && !(Array.isArray(f.size) && f.size.length === 2 && f.size.every((x) => Number.isInteger(x) && x >= 16 && x <= 7680))) p.push("size must be [width, height] in whole pixels");
  if (f.sfxGain !== undefined && !isNum(f.sfxGain)) p.push("sfxGain must be a number (dB)");
  p.push(...checkCues(f.cues ?? [], "cues"));

  /** @type {FilmMusic | null} */
  let music = null;
  if (f.music !== undefined && f.music !== null) {
    if (typeof f.music !== "object") p.push("music must be an object { src, start?, gain? }");
    else {
      const m = f.music;
      if (m.track !== undefined && m.src === undefined) p.push("music.track is not supported: give music.src, a path to your audio file");
      if (m.src !== undefined && typeof m.src !== "string") p.push("music.src must be a path to an audio file");
      for (const k of ["start", "gain", "underVoice", "fadeOut"]) if (m[k] !== undefined && !isNum(m[k])) p.push(`music.${k} must be a number`);
      music = { src: m.src, start: m.start ?? 0, gain: m.gain ?? 0, underVoice: m.underVoice ?? -4, fadeOut: m.fadeOut ?? 2.5 };
    }
  }

  /** @type {FilmVo | null} */
  let vo = null;
  if (f.vo !== undefined && f.vo !== null) {
    if (typeof f.vo !== "object" || !Array.isArray(f.vo.lines)) p.push("vo must be { lines: [{ text, start, max? }] }");
    else {
      f.vo.lines.forEach((/** @type {any} */ ln, /** @type {number} */ i) => {
        const at = `vo.lines[${i}]`;
        if (!ln || typeof ln !== "object") return p.push(`${at} must be an object`);
        if (typeof ln.text !== "string" || !ln.text.trim()) p.push(`${at}.text must be a non-empty string`);
        if (ln.say !== undefined && typeof ln.say !== "string") p.push(`${at}.say must be a string`);
        if (!isNum(ln.start) || ln.start < 0) p.push(`${at}.start must be a number of seconds >= 0`);
        if (ln.max !== undefined && !(isNum(ln.max) && ln.max > 0)) p.push(`${at}.max must be a number of seconds > 0`);
        if (isNum(f.total) && isNum(ln.start) && ln.start >= f.total) p.push(`${at} starts at ${ln.start}s, after the film ends (${f.total}s)`);
      });
      vo = { ...f.vo, lines: f.vo.lines };
    }
  }

  const master = { target: -14, tp: -1, ...(f.master && typeof f.master === "object" ? f.master : {}) };
  if (!isNum(master.target) || master.target > 0) p.push("master.target must be a loudness in LUFS (< 0)");
  if (!isNum(master.tp) || master.tp > 0) p.push("master.tp must be a true-peak ceiling in dBTP (<= 0)");

  if (p.length) throw new FilmError(p);
  return {
    total: f.total,
    fps: f.fps ?? 60,
    size: f.size ?? [1920, 1080],
    music,
    sfxGain: f.sfxGain ?? 5,
    cues: f.cues ?? [],
    vo,
    master,
  };
}

/**
 * Expands typing runs and tick rolls into single sounds. Deterministic: no Math.random,
 * so the same cue list always gives the same soundtrack.
 *
 *   { t, sfx: "type", chars, dur? }  `chars` keys over `dur` seconds (default 0.06 s a key), rotating key-1..key-4
 *   { t, sfx: "ticks", n, dur }      `n` ticks over `dur` seconds, slowing down like a counter that settles
 *
 * @param {Cue[]} cues
 * @returns {Cue[]}
 */
export function expandCues(cues) {
  /** @type {Cue[]} */
  const out = [];
  for (const c of cues) {
    if (c.sfx === "type") {
      const n = Math.max(1, Math.round(c.chars ?? 10));
      const step = c.dur ? c.dur / n : 0.06;
      for (let i = 0; i < n; i++) {
        const j = ((i * 7919) % 13) / 13 - 0.5; // stable jitter, a human rhythm
        out.push({ t: c.t + i * step + j * step * 0.35, sfx: `key-${((i * 3) % 4) + 1}`, gain: (c.gain ?? 0) - 1 + (((i * 5) % 7) - 3) * 0.5, pan: (((i * 3) % 9) - 4) * 0.04 });
      }
    } else if (c.sfx === "ticks") {
      const n = Math.max(1, Math.round(c.n ?? 10));
      const d = c.dur ?? 1;
      for (let i = 0; i < n; i++) out.push({ t: c.t + d * Math.pow(i / n, 1.6), sfx: "tick", gain: (c.gain ?? 0) - 2 * (i / n), pan: c.pan });
    } else out.push(c);
  }
  return out;
}
