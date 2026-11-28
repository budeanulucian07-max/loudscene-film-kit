# Security

## Reporting a problem

If you find a security issue in film-kit, please report it privately through [GitHub's private vulnerability reporting](https://github.com/budeanulucian07-max/loudscene-film-kit/security/advisories/new) instead of opening a public issue. Include the steps to reproduce and what an attacker could do with it. We reply as soon as we can, fix it in a patch release and credit you in the changelog if you want.

## What film-kit trusts

- **Film pages run with file access.** film-kit opens your page in Chromium with `--allow-file-access-from-files`, so the page can read local files next to it (images, videos, fonts). Render only pages you wrote or reviewed, as you would run only scripts you trust.
- **`film-kit screen` visits live sites.** It blocks clicks, form submits and popups, and removes `window.ethereum`, but the page's own scripts still run in a headless browser. Do not point it at a site you would not open yourself.
- **The `command` voice engine runs `FILM_KIT_TTS_CMD` through your shell.** The line text goes in on stdin and is never put into the command line; only plain voice and language names (`[A-Za-z0-9._@:+-]`) are substituted. The command itself comes from your environment: treat it like any script you run.
- **Plugin engines are code.** `--engine ./my-engine.js` imports that module. Use modules you trust.

## Keys

The `http` and `runpod` engines read `FILM_KIT_TTS_TOKEN` and `RUNPOD_API_KEY` from the environment. film-kit never prints them, never writes them to the cache, `vo.json` or the build report, and the cache key holds the endpoint id or URL only. Never paste a key into an issue; if one leaked, revoke it with its provider and make a new one.

## Dependencies

The package has one runtime dependency, `playwright-core`. Dependabot keeps it and the dev dependencies current (`.github/dependabot.yml`: npm weekly, grouped), CI runs `pnpm audit --prod` on every push, and the audit runs again before every release.

## Supported versions

Security fixes go into the latest minor release.
