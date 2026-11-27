# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [semantic versioning](https://semver.org/).

## [Unreleased]

## [0.1.0] - 2026-11-28

The first public release of the film engine loudscene uses to finish its launch films.

### Added

- `film-kit build`: renders a `render(t)` page frame by frame in headless Chromium, streams the frames into ffmpeg, mixes and masters the soundtrack, encodes H.264 (BT.709, CRF 17, optional `--max-mb` budget with a 2-pass fallback) and writes a contact sheet and a JSON report.
- `film-kit stills` and `film-kit audio` for fast iteration: chosen frames as JPEGs, or the soundtrack alone.
- The mixer: SFX cues placed on their anchors, composite `type` and `ticks` cues, music fades, sidechain ducking under the voice, EBU R128 mastering to −14 LUFS with a 4x oversampled true-peak limiter under −1 dBTP.
- 19 sound effects synthesized by loudscene's own engine (transitions, UI, typing, drops, reveals, two sonic-logo stings), MIT licensed.
- `film-kit vo` with pluggable voice engines: `none` (default, timings only), `command` (any local TTS program), `http` (any TTS server), `runpod` (your own serverless worker) and plugin modules. Lines that run over their `max` are sped up to fit; every line is cached.
- Word-by-word subtitles (`browser/subs.js`), injected into every film page, timed from the voice or from the line timings.
- `browser/preview.js`: plays a film page in a normal browser with a scrubber.
- `film-kit screen`: smooth captures of live sites on a virtual clock, with scroll, hover, highlight and typing steps and no clicks.
- `film-kit mix`, `film-kit sfx` and `film-kit doctor`.
- Validation of the `FILM` object that lists every problem at once.
- Three examples (`hello`, `numbers`, `subtitles`), a Vitest suite (WAV round-trips, cue and `FILM` parsing, loudness and sidechain on synthetic signals, voice engines against local servers, an end-to-end render) and type declarations generated from JSDoc.

[Unreleased]: https://github.com/budeanulucian07-max/loudscene-film-kit/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/budeanulucian07-max/loudscene-film-kit/releases/tag/v0.1.0
