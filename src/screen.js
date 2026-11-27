// Live screen capture of a real site, as a smooth mp4 for a laptop or browser inside a film.
//
//   film-kit screen tour.json out.mp4
//
// The page runs on a virtual clock (timers, rAF, Date/performance.now and CSS animations are
// stepped by exactly 1/fps per frame), then each frame is screenshotted. Scrolls, hovers and
// highlights are driven per frame, so the result is smooth and the same on every run.
// It never clicks, never submits a form and hides wallet providers: the only input is mouse
// movement (for hover states), scrolling, and typing into a field you name.
//
// tour.json:
// {
//   "url": "https://example.com",
//   "viewport": [1440, 900], "scale": 1.3333,      // CSS px and device scale → output 1920x1200
//   "fps": 60, "settle": 2500,                      // ms to let the page load before frame 0
//   "hide": ["#cookie-banner"],                     // CSS selectors hidden on load
//   "cursor": true,                                 // draw a mouse pointer (hover states still fire)
//   "accent": "#ccff00",                            // highlight colour (#rrggbb)
//   "steps": [                                      // run one after the other
//     { "wait": 0.6 },
//     { "scroll": 900, "dur": 3, "ease": "io" },    // to a y (px), or "#selector" (with "offset")
//     { "hover": "a[href='/docs']", "dur": 0.8 },   // glide the pointer onto an element (or [x, y])
//     { "highlight": ".card", "dur": 1.6, "label": "Every plan, side by side" },
//     { "type": "input[name=q]", "text": "hello", "dur": 0.9 },   // focus (no click) and type, key by key
//     { "press": 0.25 }                             // the pointer dips like a click; nothing is clicked
//   ],
//   "eval": "document.querySelector('.cookie')?.remove()"   // optional JS run once after load
// }
// Writes out.mp4 (H.264, CRF 16) and out.json (the timeline: each step's start and end, for syncing cues).
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { launchChromium } from "./browser.js";
import { ffmpegPath, threadArgs } from "./ffmpeg.js";

/** @type {Record<string, (x: number) => number>} */
const ease = {
  lin: (x) => x,
  io: (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2),
  out: (x) => 1 - Math.pow(1 - x, 3),
  sine: (x) => -(Math.cos(Math.PI * x) - 1) / 2,
};
const clamp01 = (/** @type {number} */ x) => Math.max(0, Math.min(1, x));

/**
 * @typedef {object} TourStep
 * @property {number} [wait]                      seconds of nothing
 * @property {number | string} [scroll]           to a y (px) or to a CSS selector
 * @property {number} [offset]                    px above a scroll target (default 100)
 * @property {string | [number, number]} [hover]  glide the pointer onto an element, or to [x, y]
 * @property {[number, number]} [at]              where on the hovered element (0–1, default centre)
 * @property {string} [highlight]                 ring an element
 * @property {string} [label]                     a tag above the highlight
 * @property {string} [type]                      focus this field (no click) and type `text`
 * @property {string} [text]
 * @property {number} [press]                     the pointer dips like a click, for this long
 * @property {number} [dur]                       seconds the step takes
 * @property {string} [ease]                      lin, io (default), out, sine
 */
/**
 * @typedef {object} Tour
 * @property {string} url
 * @property {[number, number]} [viewport]
 * @property {number} [scale]
 * @property {number} [fps]
 * @property {number} [settle]
 * @property {string[]} [hide]
 * @property {boolean} [cursor]
 * @property {string} [accent]
 * @property {"dark" | "light"} [colorScheme]
 * @property {boolean} [virtualTime]
 * @property {number} [tail]
 * @property {string} [eval]
 * @property {TourStep[]} [steps]
 */
/** @typedef {{ x: number, y: number, w: number, h: number }} Box */
/**
 * @typedef {TourStep & { t0: number, t1: number, y0?: number, y1?: number, box?: Box | null,
 *   m0?: [number, number], m1?: [number, number], y?: number, typed?: number, focused?: boolean }} PlannedStep
 */

/**
 * Records a tour of a live page into an mp4. Returns the timeline (also written as out.json).
 * @param {Tour} tour
 * @param {string} out
 * @param {{ log?: (msg: string) => void }} [o]
 */
export async function capture(tour, out, o = {}) {
  const log = o.log ?? console.log;
  if (!tour || typeof tour.url !== "string" || !/^https?:\/\//.test(tour.url)) throw new Error("tour.url must be an http(s) URL");
  const fps = tour.fps || 60, [vw, vh] = tour.viewport || [1440, 900], scale = tour.scale || 1;
  const accent = /^#[0-9a-f]{6}$/i.test(tour.accent || "") ? /** @type {string} */ (tour.accent) : "#ccff00";
  const browser = await launchChromium(["--hide-scrollbars"]);
  try {
    const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: scale, colorScheme: tour.colorScheme || "dark", reducedMotion: "no-preference" });
    const page = await ctx.newPage();
    // safety: no popups, no form submits, no clicks reach the page, no wallet provider
    await page.addInitScript(() => {
      const w = /** @type {any} */ (window);
      w.open = () => null;
      document.addEventListener("submit", (e) => { e.preventDefault(); e.stopPropagation(); }, true);
      document.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); }, true);
      delete w.ethereum;
    });
    // virtual clock: the page's time (timers, rAF, performance.now, Date.now, CSS/Web animations)
    // only moves when we step it, 1/fps per frame, so a slow screenshot never speeds the page up
    if (tour.virtualTime !== false) await page.addInitScript(() => {
      const w = /** @type {any} */ (window);
      /** @type {{ now: number, id: number, timers: { id: number, at: number, fn: any, a: any[], iv?: number }[], raf: { id: number, fn: (t: number) => void }[] }} */
      const V = { now: 0, timers: [], id: 1, raf: [] };
      const base = Date.now();
      performance.now = () => V.now;
      Date.now = () => base + V.now;
      w.setTimeout = (/** @type {any} */ fn, d = 0, /** @type {any[]} */ ...a) => { const id = V.id++; V.timers.push({ id, at: V.now + Math.max(0, +d || 0), fn, a }); return id; };
      w.setInterval = (/** @type {any} */ fn, d = 0, /** @type {any[]} */ ...a) => { const id = V.id++, iv = Math.max(4, +d || 0); V.timers.push({ id, at: V.now + iv, fn, a, iv }); return id; };
      w.clearTimeout = w.clearInterval = (/** @type {number} */ id) => { V.timers = V.timers.filter((t) => t.id !== id); };
      w.requestAnimationFrame = (/** @type {(t: number) => void} */ fn) => { const id = V.id++; V.raf.push({ id, fn }); return id; };
      w.cancelAnimationFrame = (/** @type {number} */ id) => { V.raf = V.raf.filter((r) => r.id !== id); };
      w.__fkStep = (/** @type {number} */ ms) => {
        const end = V.now + ms;
        for (let guard = 0; guard < 500; guard++) {
          V.timers.sort((x, y) => x.at - y.at);
          const t = V.timers[0];
          if (!t || t.at > end) break;
          V.now = Math.max(V.now, t.at);
          if (t.iv) t.at += t.iv; else V.timers.shift();
          try { typeof t.fn === "function" ? t.fn(...t.a) : (0, eval)(String(t.fn)); } catch {}
        }
        V.now = end;
        const r = V.raf; V.raf = [];
        for (const x of r) { try { x.fn(V.now); } catch {} }
        for (const an of /** @type {any[]} */ (document.getAnimations())) {
          if (an.__fkBase === undefined) { an.__fkBase = V.now - (Number(an.currentTime) || 0); an.pause(); }
          try { an.currentTime = V.now - an.__fkBase; } catch {}
        }
      };
    });
    const step = async (/** @type {number} */ ms) => {
      try { await page.evaluate((ms) => { const w = /** @type {any} */ (window); if (w.__fkStep) w.__fkStep(ms); }, ms); } catch {}
    };
    await page.goto(tour.url, { waitUntil: "commit", timeout: 60000 });
    { // let it load and settle: real time passes for the network, page time advances step by step
      const t0 = Date.now(), settle = tour.settle ?? 2500;
      let loaded = false;
      page.waitForLoadState("networkidle", { timeout: 60000 }).then(() => (loaded = true), () => (loaded = true));
      for (let k = 0; (k * 1000) / fps < settle || !loaded; k++) {
        await step(1000 / fps);
        await page.waitForTimeout(8);
        if (Date.now() - t0 > 90000) break;
      }
    }
    await page.evaluate(({ hide, accent }) => {
      document.documentElement.style.scrollBehavior = "auto";
      const st = document.createElement("style");
      st.textContent = `${(hide || []).join(",") || "#__none"}{display:none!important} html,body{scroll-behavior:auto!important} ::-webkit-scrollbar{display:none}
        #__fk_cur{position:fixed;left:0;top:0;width:26px;height:26px;z-index:2147483647;pointer-events:none;filter:drop-shadow(0 3px 6px rgba(0,0,0,.55))}
        #__fk_hl{position:fixed;z-index:2147483646;pointer-events:none;border:3px solid ${accent};border-radius:12px;box-shadow:0 0 34px ${accent}88;opacity:0}
        #__fk_tag{position:fixed;z-index:2147483647;pointer-events:none;padding:7px 15px;border-radius:999px;background:${accent};color:#0b0b0d;font:800 18px/1.1 system-ui,sans-serif;white-space:nowrap;opacity:0;box-shadow:0 8px 24px rgba(0,0,0,.45)}`;
      document.head.appendChild(st);
      const cur = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      cur.id = "__fk_cur";
      cur.setAttribute("viewBox", "0 0 24 24");
      cur.innerHTML = '<path d="M4 2 L4 20 L9 15 L12.5 22 L15.5 20.6 L12 13.8 L19 13.8 Z" fill="#fff" stroke="#000" stroke-width="1.4" stroke-linejoin="round"/>';
      document.body.appendChild(cur);
      for (const id of ["__fk_hl", "__fk_tag"]) { const d = document.createElement("div"); d.id = id; document.body.appendChild(d); }
    }, { hide: tour.hide, accent });
    if (tour.eval) await page.evaluate(tour.eval);

    // resolve targets (document coordinates) once the page has settled
    /** @returns {Promise<Box | null>} */
    const target = (/** @type {string} */ sel) => page.evaluate((sel) => {
      const e = document.querySelector(sel);
      if (!e) return null;
      const r = e.getBoundingClientRect();
      return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height };
    }, sel);
    const maxY = await page.evaluate(() => Math.max(0, document.documentElement.scrollHeight - innerHeight));
    let t = 0, y = await page.evaluate(() => scrollY), mx = vw * 0.72, my = vh * 0.82;
    /** @type {PlannedStep[]} */
    const plan = [];
    for (const s of tour.steps || []) {
      /** @type {PlannedStep} */
      const st = { ...s, t0: t, t1: t + (s.dur ?? s.wait ?? 0) };
      if (s.scroll !== undefined) {
        let to = typeof s.scroll === "number" ? s.scroll : null;
        if (to === null) {
          const r = await target(String(s.scroll));
          if (!r) log(`  scroll target not found: ${s.scroll}`);
          to = r ? r.y - (s.offset ?? 100) : y;
        }
        st.y0 = y;
        st.y1 = Math.max(0, Math.min(maxY, to));
        y = st.y1;
      }
      if (s.hover !== undefined || s.highlight !== undefined) {
        /** @type {Box | null} */
        let box = null;
        if (Array.isArray(s.hover)) box = { x: s.hover[0], y: s.hover[1] + y, w: 0, h: 0 };
        else {
          const sel = String(s.hover ?? s.highlight);
          box = await target(sel);
          if (!box) log(`  target not found: ${sel}`);
        }
        st.box = box;
        if (box && s.hover !== undefined) {
          st.m0 = [mx, my];
          st.m1 = [box.x + box.w * (s.at?.[0] ?? 0.5), box.y + box.h * (s.at?.[1] ?? 0.5) - y];
          [mx, my] = st.m1;
        }
        st.y = y;
      }
      if (s.press !== undefined) st.t1 = t + (Number(s.press) || 0.25);
      plan.push(st);
      t = st.t1;
    }
    const total = t + (tour.tail ?? 0.3);

    const W = Math.round((vw * scale) / 2) * 2, H = Math.round((vh * scale) / 2) * 2;
    const enc = spawn(ffmpegPath(), ["-hide_banner", "-v", "error", "-y", "-f", "image2pipe", "-framerate", String(fps), "-c:v", "mjpeg", "-i", "-",
      "-vf", `scale=${W}:${H}`, "-c:v", "libx264", "-preset", "medium", "-crf", "16", "-pix_fmt", "yuv420p", "-r", String(fps), ...threadArgs(), out], { stdio: ["pipe", "inherit", "inherit"] });
    /** @type {Promise<number | null>} */
    const closed = new Promise((r, no) => { enc.on("close", r); enc.on("error", no); });
    const n = Math.round(total * fps);
    let lastMouse = "";
    for (let i = 0; i < n; i++) {
      const tt = i / fps;
      // the state at tt
      let sy = plan.length && plan[0].y0 !== undefined ? plan[0].y0 : 0, cx = vw * 0.72, cy = vh * 0.82, press = 0;
      /** @type {(Box & { o: number, k: number, label?: string }) | null} */
      let hl = null;
      for (const s of plan) {
        if (tt < s.t0) break;
        const k = clamp01((tt - s.t0) / Math.max(1e-6, s.t1 - s.t0)), e = (ease[s.ease || "io"] || ease.io)(k);
        if (s.y0 !== undefined && s.y1 !== undefined) sy = s.y0 + (s.y1 - s.y0) * e;
        if (s.m0 && s.m1) { cx = s.m0[0] + (s.m1[0] - s.m0[0]) * e; cy = s.m0[1] + (s.m1[1] - s.m0[1]) * e; }
        if (s.press !== undefined && tt <= s.t1) press = Math.sin(Math.PI * k);
        if (s.type !== undefined) {
          const text = String(s.text ?? ""), want = Math.round(text.length * k);
          s.typed ??= 0;
          if (want > s.typed) {
            if (!s.focused) {
              await page.evaluate((sel) => { const el = /** @type {HTMLElement | null} */ (document.querySelector(sel)); el?.focus({ preventScroll: true }); }, s.type);
              s.focused = true;
            }
            await page.keyboard.type(text.slice(s.typed, want));
            s.typed = want;
          }
        }
        if (s.highlight !== undefined && s.box && tt <= s.t1 + 0.35) {
          const op = Math.min(clamp01((tt - s.t0) / 0.25), 1 - clamp01((tt - s.t1) / 0.35));
          hl = { ...s.box, o: op, label: s.label, k: ease.out(clamp01((tt - s.t0) / 0.35)) };
        }
      }
      await page.evaluate(({ sy, cx, cy, hl, curOn, press }) => {
        window.scrollTo(0, sy);
        const c = /** @type {HTMLElement} */ (/** @type {unknown} */ (document.getElementById("__fk_cur")));
        c.style.display = curOn ? "block" : "none";
        c.style.transform = `translate(${cx}px,${cy}px) scale(${1 - 0.2 * press})`;
        const b = /** @type {HTMLElement} */ (document.getElementById("__fk_hl")), g = /** @type {HTMLElement} */ (document.getElementById("__fk_tag"));
        if (hl) {
          const pad = 10 + 14 * (1 - hl.k);
          Object.assign(b.style, { left: `${hl.x - pad}px`, top: `${hl.y - scrollY - pad}px`, width: `${hl.w + 2 * pad}px`, height: `${hl.h + 2 * pad}px`, opacity: String(hl.o) });
          if (hl.label) {
            g.textContent = hl.label;
            Object.assign(g.style, { left: `${hl.x - pad}px`, top: `${hl.y - scrollY - pad - 46}px`, opacity: String(hl.o), transform: `scale(${0.8 + 0.2 * hl.k})` });
          } else g.style.opacity = "0";
        } else { b.style.opacity = "0"; g.style.opacity = "0"; }
      }, { sy, cx, cy, hl, curOn: tour.cursor !== false, press });
      const mk = `${cx.toFixed(1)},${cy.toFixed(1)}`;
      if (mk !== lastMouse) { await page.mouse.move(cx, cy); lastMouse = mk; }
      await step(1000 / fps);
      const buf = await page.screenshot({ type: "jpeg", quality: 92 });
      if (!enc.stdin.write(buf)) await new Promise((r) => enc.stdin.once("drain", r));
      if (i % (fps * 5) === 0) log(`  frame ${i}/${n}`);
    }
    enc.stdin.end();
    const code = await closed;
    if (code !== 0) throw new Error(`ffmpeg (screen) exited with ${code}`);
    const timeline = {
      url: tour.url, fps, total: +total.toFixed(3), size: [W, H],
      steps: plan.map(({ t0, t1, scroll, hover, highlight, label, wait, type, text, press }) => ({ t0: +t0.toFixed(3), t1: +t1.toFixed(3), scroll, hover, highlight, label, wait, type, chars: text ? String(text).length : undefined, press })),
    };
    writeFileSync(out.replace(/\.mp4$/i, "") + ".json", JSON.stringify(timeline, null, 2) + "\n");
    log(`ok ${out}  ${total.toFixed(2)}s  ${W}x${H}`);
    return timeline;
  } finally {
    await browser.close();
  }
}

/**
 * Reads a tour file.
 * @param {string} path
 * @returns {Tour}
 */
export function readTour(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}
