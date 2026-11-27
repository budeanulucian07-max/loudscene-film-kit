// Opens a film page in headless Chromium, ready to call window.render(t).
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { normalizeFilm } from "./spec.js";

/** @typedef {import("playwright-core").Browser} Browser */
/** @typedef {import("playwright-core").Page} Page */
/** @typedef {import("./spec.js").Film} Film */

const SUBS_JS = resolve(dirname(fileURLToPath(import.meta.url)), "../browser/subs.js");

/**
 * Starts Chromium: `CHROMIUM_PATH` when set, else the browser Playwright installed
 * (`npx playwright install chromium`).
 * @param {string[]} [args]
 * @returns {Promise<Browser>}
 */
export async function launchChromium(args = []) {
  const { chromium } = await import("playwright-core");
  const executablePath = process.env.CHROMIUM_PATH || undefined;
  try {
    return await chromium.launch({ executablePath, args });
  } catch (e) {
    const why = e instanceof Error ? e.message.split("\n")[0] : String(e);
    throw new Error(`could not start Chromium (${why}).\nInstall it with: npx playwright install chromium\nor point CHROMIUM_PATH at a Chromium / Chrome binary.`);
  }
}

/** True when Chromium starts (it is launched and closed again: the only test that does not lie). */
export async function hasChromium() {
  try {
    const b = await launchChromium();
    await b.close();
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves the film page: a .html file, or a folder holding film.html.
 * @param {string} p
 */
export function resolveFilmPath(p) {
  const html = resolve(p.toLowerCase().endsWith(".html") ? p : join(p, "film.html"));
  if (!existsSync(html)) throw new Error(`film page not found: ${html}`);
  return html;
}

/**
 * Reads the voice timings a `vo` run wrote next to the page (vo/vo.json), if any.
 * @param {string} dir
 * @returns {import("./vo/index.js").VoMeta | null}
 */
export function readVoMeta(dir) {
  const p = join(dir, "vo", "vo.json");
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null;
}

/**
 * Opens the page. Before any of the page's scripts run, `window.Subs` (browser/subs.js) and,
 * when vo/vo.json exists, `window.VO_WORDS` are defined, so the page needs no script tags for them.
 * @param {string} html  absolute path to the film page
 * @param {{ size?: [number, number], quiet?: boolean }} [opts]
 * @returns {Promise<{ browser: Browser, page: Page, film: Film, dir: string }>}
 */
export async function openFilm(html, opts = {}) {
  const dir = dirname(html);
  const browser = await launchChromium(["--allow-file-access-from-files", "--autoplay-policy=no-user-gesture-required", "--hide-scrollbars"]);
  try {
    const [w, h] = opts.size || [1920, 1080];
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    /** @type {string[]} */
    const errors = [];
    page.on("pageerror", (e) => { errors.push(e.message); if (!opts.quiet) console.error(`page error: ${e.message}`); });
    await page.addInitScript({ content: readFileSync(SUBS_JS, "utf8") });
    const vo = readVoMeta(dir);
    if (vo) await page.addInitScript({ content: `window.VO_WORDS = ${JSON.stringify(vo)};` });
    const load = async () => {
      await page.goto(pathToFileURL(html).href, { waitUntil: "load" });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      // videos inside the film: wait until each has a frame to show (15 s at most)
      await page.evaluate(() => Promise.all([...document.querySelectorAll("video")].map((v) => (v.readyState >= 2 ? 0 : new Promise((r) => { v.addEventListener("loadeddata", r, { once: true }); setTimeout(r, 15000); })))));
    };
    await load();
    const hasRender = await page.evaluate(() => typeof (/** @type {any} */ (window)).render === "function");
    if (!hasRender) throw new Error(`${html}: the page must define window.render = async (t) => { ... }${errors.length ? `\npage errors:\n  ${errors.join("\n  ")}` : ""}`);
    const raw = await page.evaluate(() => JSON.parse(JSON.stringify((/** @type {any} */ (window)).FILM ?? null)));
    const film = normalizeFilm(raw);
    if (!opts.size && (film.size[0] !== w || film.size[1] !== h)) {
      // the page asked for another size: reload at that viewport, so its layout code sees the right one
      await page.setViewportSize({ width: film.size[0], height: film.size[1] });
      errors.length = 0;
      await load();
    }
    return { browser, page, film, dir };
  } catch (e) {
    await browser.close();
    throw e;
  }
}

/**
 * Draws the frame at `t` seconds and returns it as a JPEG.
 * @param {Page} page
 * @param {number} t
 * @param {{ path?: string, quality?: number }} [o]
 */
export async function grab(page, t, o = {}) {
  await page.evaluate(async (t) => { await (/** @type {any} */ (window)).render(t); }, t);
  return page.screenshot({ type: "jpeg", quality: o.quality ?? 93, path: o.path });
}
