// loudscene-film-kit: turn a render(t) web page into a finished film.
export { stills, audio, build, soundtrack, contactSheet } from "./render.js";
export { openFilm, grab, launchChromium, hasChromium, resolveFilmPath, readVoMeta } from "./browser.js";
export { mix, measure, sfxBus, parseEbur128 } from "./mix.js";
export { normalizeFilm, parseCues, checkCues, expandCues, FilmError } from "./spec.js";
export { makeVo, estimateWords, wordTimes, syllables, speechSpan } from "./vo/index.js";
export { getEngine, audioFromJson, BUILTIN_ENGINES } from "./vo/engines.js";
export { capture, readTour } from "./screen.js";
export { sfxIndex, loadSound, SFX_DIR, SAMPLE_RATE } from "./sfx.js";
export { readWav, writeWav, writeWavF32, decodeWav, encodeWav } from "./wav.js";
export { ffmpegPath, hasFfmpeg } from "./ffmpeg.js";

/** @typedef {import("./spec.js").Film} Film */
/** @typedef {import("./spec.js").Cue} Cue */
/** @typedef {import("./spec.js").VoLine} VoLine */
/** @typedef {import("./vo/index.js").VoMeta} VoMeta */
/** @typedef {import("./vo/engines.js").VoEngine} VoEngine */
/** @typedef {import("./vo/engines.js").SynthRequest} SynthRequest */
/** @typedef {import("./vo/engines.js").SynthResult} SynthResult */
/** @typedef {import("./render.js").BuildReport} BuildReport */
/** @typedef {import("./screen.js").Tour} Tour */
