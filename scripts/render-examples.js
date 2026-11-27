// Renders every example, one after the other (renders are heavy: never in parallel).
//
//   node scripts/render-examples.js          examples/*/film.mp4 (+ sheet and report)
//   node scripts/render-examples.js --gif    also docs/demo.gif and docs/contact-sheet.jpg for the README
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { openFilm } from "../src/browser.js";
import { ff } from "../src/ffmpeg.js";
import { build } from "../src/render.js";
import { makeVo } from "../src/vo/index.js";

const root = resolve(import.meta.dirname, "..");
const examples = readdirSync(join(root, "examples"), { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(join(root, "examples", d.name, "film.html")))
  .map((d) => d.name);

for (const name of examples) {
  const html = join(root, "examples", name, "film.html");
  console.log(`\n== ${name}`);
  const { browser, film, dir } = await openFilm(html);
  await browser.close();
  if (film.vo?.lines.length) await makeVo({ duration: film.total, ...film.vo }, join(dir, "vo"), { base: dir });
  await build(html);
}

if (process.argv.includes("--gif")) {
  const docs = join(root, "docs");
  mkdirSync(docs, { recursive: true });
  const hello = join(root, "examples/hello/film.mp4"), numbers = join(root, "examples/numbers/film.mp4");
  ff(["-y", "-i", hello, "-i", numbers, "-filter_complex",
    "[0:v]trim=0:5.6,setpts=PTS-STARTPTS,fps=10,scale=640:-2:flags=lanczos[a];" +
    "[1:v]trim=0.4:7.6,setpts=PTS-STARTPTS,fps=10,scale=640:-2:flags=lanczos[b];" +
    "[a][b]concat=n=2:v=1:a=0,split[x][y];[x]palettegen=max_colors=48:stats_mode=full[p];" +
    "[y][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle",
    join(docs, "demo.gif")], "demo gif");
  ff(["-y", "-i", join(root, "examples/numbers/film-sheet.jpg"), "-vf", "scale=1600:-2", "-q:v", "4", join(docs, "contact-sheet.jpg")], "sheet");
  console.log(`\nok docs/demo.gif, docs/contact-sheet.jpg`);
}
