import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const run = (/** @type {string[]} */ ...args) => spawnSync(process.execPath, ["bin/film-kit.js", ...args], { encoding: "utf8" });

describe("film-kit CLI", () => {
  it("prints its version and help", () => {
    expect(run("--version").stdout.trim()).toBe(pkg.version);
    const help = run("--help");
    expect(help.status).toBe(0);
    for (const cmd of ["build", "stills", "audio", "vo", "screen", "mix", "sfx", "doctor"]) expect(help.stdout).toContain(`film-kit ${cmd}`);
  });

  it("lists the sound library", () => {
    const r = run("sfx");
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/^whoosh-short\s+transition/m);
    expect(r.stdout).toContain("logo-2s");
    expect(Object.keys(JSON.parse(run("sfx", "--json").stdout))).toHaveLength(19);
  });

  it("fails clearly on bad input", () => {
    const unknown = run("frobnicate");
    expect(unknown.status).toBe(2);
    expect(unknown.stderr).toMatch(/unknown command "frobnicate"/);
    const missing = run("build");
    expect(missing.status).toBe(2);
    expect(missing.stderr).toMatch(/missing <film\.html>/);
    const nofile = run("stills", "does/not/exist.html");
    expect(nofile.status).toBe(1);
    expect(nofile.stderr).toMatch(/film page not found/);
  });
});
