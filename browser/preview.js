// Live preview for a render(t) page opened in a normal browser: plays the film in a loop,
// with a scrubber (drag to seek, space to pause, arrow keys to step a frame).
//
//   <script src="node_modules/loudscene-film-kit/browser/preview.js" defer></script>
//
// It does nothing when film-kit drives the page (navigator.webdriver is set), so the same
// page renders cleanly. Sound is not previewed: run `film-kit audio` for that.
(function () {
  "use strict";
  if (navigator.webdriver) return;
  const start = () => {
    const film = window.FILM || {};
    const total = Number(film.total) || 0;
    if (typeof window.render !== "function" || !(total > 0)) return;
    const fps = Number(film.fps) || 60;
    const bar = document.createElement("div");
    bar.style.cssText = "position:fixed;left:0;right:0;bottom:0;z-index:2147483647;display:flex;gap:12px;align-items:center;padding:8px 14px;background:rgba(10,10,12,.82);color:#eee;font:12px/1.2 ui-monospace,Menlo,Consolas,monospace";
    const btn = document.createElement("button");
    btn.style.cssText = "all:unset;cursor:pointer;width:18px;text-align:center";
    const range = document.createElement("input");
    range.type = "range"; range.min = "0"; range.max = String(total); range.step = String(1 / fps); range.style.flex = "1";
    const clock = document.createElement("span");
    bar.append(btn, range, clock);
    document.body.appendChild(bar);
    let t = 0, playing = true, last = performance.now(), busy = false;
    const draw = async () => {
      if (busy) return;
      busy = true;
      try { await window.render(t); } finally { busy = false; }
      range.value = String(t);
      clock.textContent = `${t.toFixed(2)} / ${total.toFixed(2)} s`;
      btn.textContent = playing ? "❚❚" : "▶";
    };
    const loop = (now) => {
      if (playing) { t = (t + (now - last) / 1000) % total; draw(); }
      last = now;
      requestAnimationFrame(loop);
    };
    range.addEventListener("input", () => { playing = false; t = Number(range.value); draw(); });
    btn.addEventListener("click", () => { playing = !playing; draw(); });
    addEventListener("keydown", (e) => {
      if (e.code === "Space") { playing = !playing; e.preventDefault(); }
      else if (e.code === "ArrowRight") { playing = false; t = Math.min(total, t + 1 / fps); }
      else if (e.code === "ArrowLeft") { playing = false; t = Math.max(0, t - 1 / fps); }
      else return;
      draw();
    });
    requestAnimationFrame(loop);
  };
  if (document.readyState === "complete") start();
  else addEventListener("load", start);
})();
