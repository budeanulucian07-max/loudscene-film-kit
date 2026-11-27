// Word-by-word subtitles for render(t) films (most feeds play with the sound off).
//
// film-kit defines window.Subs (and window.VO_WORDS, after a `vo` run) before the page's own
// scripts run, so a film page only needs:
//
//   Subs.mount({ lines: FILM.vo.lines });   // once
//   Subs.render(t);                         // inside window.render(t)
//
// To preview the page in a normal browser, load this file yourself:
//   <script src="node_modules/loudscene-film-kit/browser/subs.js"></script>
//
// With window.VO_WORDS (word times from the voice track), each word lands on the voice. Without
// it, times are estimated from each line's start and length (~3.6 syllables a second).
// Lines are cut into one-row pages; each word rises in as it is said and the current word takes
// the accent colour. Deterministic: the same t always draws the same frame.
(function () {
  "use strict";
  const CSS = `.fk-subs{position:absolute;left:0;right:0;bottom:var(--subs-bottom,70px);display:flex;justify-content:center;pointer-events:none;z-index:60}
.fk-subs .pill{display:inline-flex;flex-wrap:nowrap;white-space:nowrap;justify-content:center;gap:0 .3em;padding:14px 30px 16px;border-radius:20px;background:var(--subs-bg,rgba(8,9,11,.66));-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);box-shadow:0 12px 40px rgba(0,0,0,.35),0 0 0 1px rgba(255,255,255,.07);font-weight:650;font-size:var(--subs-size,42px);line-height:1.2;letter-spacing:-.01em;color:var(--subs-color,#f5f3ee);transform-origin:50% 100%}
.fk-subs .w{display:inline-block;will-change:transform,opacity}
.fk-subs .w.now{color:var(--subs-accent,#ccff00)}`;
  const cl = (v) => Math.max(0, Math.min(1, v));
  const oc = (x) => 1 - Math.pow(1 - x, 3);
  function syl(w) {
    const s = w.toLowerCase().replace(/[^a-z0-9.$]/g, "");
    if (/[.$\d]/.test(s)) return Math.max(1, Math.round(s.length / 2.2));
    const g = s.replace(/e$/, "").match(/[aeiouy]+/g);
    return Math.max(1, g ? g.length : 1);
  }
  function estimate(lines) {
    return lines.map((ln) => {
      const ws = ln.text.split(/\s+/).filter(Boolean);
      const wt = ws.map((x) => syl(x) + (/[,;:]$/.test(x) ? 0.8 : /[.!?]$/.test(x) ? 1.2 : 0) + 0.25);
      const tot = wt.reduce((a, b) => a + b, 0);
      const len = Math.min(ln.max || 99, tot / 3.6);
      let t = ln.start + 0.08;
      return { text: ln.text, start: ln.start, words: ws.map((w, i) => { const d = (wt[i] / tot) * len; const r = { w, t0: t, t1: t + d }; t += d; return r; }) };
    });
  }
  function pages(lines, maxChars) {
    const out = [];
    for (const ln of lines) {
      let cur = [];
      const push = () => { if (cur.length) out.push(cur); cur = []; };
      ln.words.forEach((w, i) => {
        cur.push(w);
        const chars = cur.map((x) => x.w).join(" ").length;
        const next = ln.words[i + 1];
        if (!next) return;
        // one row (~44 characters, 8 words), but never leave one or two words alone on the next page
        const rem = ln.words.length - (i + 1), add = chars + 1 + next.w.length;
        const over = cur.length >= 8 || add > maxChars, hard = add > maxChars * 1.3;
        if (hard || (over && rem > 2) || (/[.,;:!?]$/.test(w.w) && cur.length >= 3 && rem >= 2)) push();
      });
      push();
    }
    return out.map((ws) => ({ ws, t0: ws[0].t0 - 0.12, t1: ws[ws.length - 1].t1 + 0.5 })).map((p, i, a) => {
      if (a[i + 1] && p.t1 > a[i + 1].t0 - 0.02) p.t1 = a[i + 1].t0 - 0.02;
      return p;
    });
  }
  let root = null, pill = null, P = [], shown = -1, els = [];
  window.Subs = {
    /** opts: { lines, font?, size?, bottom?, accent?, color?, background?, maxChars?, parent? } */
    mount(opts = {}) {
      if (root) root.remove();
      if (!document.getElementById("fk-subs-css")) {
        const st = document.createElement("style");
        st.id = "fk-subs-css";
        st.textContent = CSS;
        document.head.appendChild(st);
      }
      root = document.createElement("div");
      root.className = "fk-subs";
      if (opts.font) root.style.fontFamily = opts.font;
      if (opts.bottom !== undefined) root.style.setProperty("--subs-bottom", opts.bottom + "px");
      if (opts.size) root.style.setProperty("--subs-size", opts.size + "px");
      if (opts.accent) root.style.setProperty("--subs-accent", opts.accent);
      if (opts.color) root.style.setProperty("--subs-color", opts.color);
      if (opts.background) root.style.setProperty("--subs-bg", opts.background);
      pill = document.createElement("div");
      pill.className = "pill";
      root.appendChild(pill);
      (opts.parent || document.body).appendChild(root);
      const real = window.VO_WORDS && window.VO_WORDS.lines;
      this.source = real ? `voice (${window.VO_WORDS.engine})` : "estimated";
      P = pages(real ? window.VO_WORDS.lines : estimate(opts.lines || []), opts.maxChars || 44);
      this.pages = P;
      shown = -1;
      root.style.opacity = 0;
    },
    /** Draws the subtitles at t. `gate` (0–1) fades them, e.g. under a full-screen title. */
    render(t, gate = 1) {
      if (!root) return;
      const i = P.findIndex((p) => t >= p.t0 && t < p.t1);
      if (i < 0) { root.style.opacity = 0; return; }
      const p = P[i];
      if (i !== shown) {
        pill.textContent = "";
        els = p.ws.map((w) => { const s = document.createElement("span"); s.className = "w"; s.textContent = w.w; pill.appendChild(s); return s; });
        shown = i;
      }
      const a = oc(cl((t - p.t0) / 0.16)), z = 1 - cl((t - (p.t1 - 0.18)) / 0.18);
      root.style.opacity = Math.min(a, z) * gate;
      pill.style.transform = `translateY(${(1 - a) * 12}px) scale(${0.96 + 0.04 * a})`;
      p.ws.forEach((w, k) => {
        const q = oc(cl((t - w.t0 + 0.05) / 0.14));
        els[k].style.opacity = 0.15 + 0.85 * q;
        els[k].style.transform = `translateY(${(1 - q) * 9}px)`;
        els[k].classList.toggle("now", t >= w.t0 - 0.03 && t < w.t1);
      });
    },
    source: "none",
    pages: [],
  };
})();
