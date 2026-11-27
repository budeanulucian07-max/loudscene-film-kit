// ffmpeg helpers: where the binary is, how many threads it gets, and a synchronous runner.
import { spawnSync } from "node:child_process";

/** The ffmpeg binary: `FFMPEG_PATH`, else `ffmpeg` from the PATH. */
export function ffmpegPath() {
  return process.env.FFMPEG_PATH || "ffmpeg";
}

/**
 * Thread flags for every ffmpeg call. `FILM_KIT_THREADS` caps the encoder threads
 * (useful on machines with little RAM); unset means ffmpeg decides.
 * @returns {string[]}
 */
export function threadArgs() {
  const n = Number(process.env.FILM_KIT_THREADS);
  return Number.isInteger(n) && n > 0 ? ["-threads", String(n), "-filter_threads", "1"] : [];
}

/** True when ffmpeg can be started. */
export function hasFfmpeg() {
  try {
    const r = spawnSync(ffmpegPath(), ["-hide_banner", "-version"], { encoding: "utf8" });
    return r.status === 0;
  } catch {
    return false;
  }
}

/**
 * Runs ffmpeg and returns its stderr (where ffmpeg prints its reports).
 * Output options go before the last argument (the output file), so thread caps apply to the encoder.
 * @param {string[]} args
 * @param {string} what  short label for the error message
 * @param {{ quiet?: boolean }} [opts]
 * @returns {string}
 */
export function ff(args, what, opts = {}) {
  const head = ["-hide_banner", "-nostdin", ...(opts.quiet === false ? [] : ["-v", "error"])];
  const out = args.length ? [...args.slice(0, -1), ...threadArgs(), args[args.length - 1]] : args;
  const r = spawnSync(ffmpegPath(), [...head, ...out], { encoding: "utf8", maxBuffer: 64 << 20 });
  if (r.error) throw new Error(`ffmpeg (${what}) could not start: ${r.error.message}. Install ffmpeg or set FFMPEG_PATH.`);
  if (r.status !== 0) throw new Error(`ffmpeg (${what}) failed:\n${(r.stderr || "").slice(-2000)}`);
  return r.stderr || "";
}

/** The null output for this platform (two-pass encodes write their first pass there). */
export const NULL_OUT = process.platform === "win32" ? "NUL" : "/dev/null";
