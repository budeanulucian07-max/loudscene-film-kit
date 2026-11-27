# Sound effects

19 sound effects for render(t) films. **We made every one of them**: they were synthesized by loudscene's in-house audio engine, with no samples and no third-party recordings. They ship under this repository's [MIT license](../LICENSE), so you can use them in commercial films without credit (credit is welcome).

- WAV, 48 kHz, stereo, 24-bit.
- Levelled: the loudest 400 ms of each sound sits at a set momentary loudness (the **M** column), with true peak under −1 dBTP and no clipping.
- **Anchor**: the moment that matters inside the sound, in seconds from the start of the file. A cue `{ t, sfx }` puts the anchor exactly on `t`, so a whoosh peaks on the cut and a riser ends on the drop.
- [`index.json`](index.json) holds the same data for the mixer. `film-kit sfx` prints it.

| Name | Group | Length | Anchor | M (LUFS) | Use it for |
|---|---|---|---|---|---|
| `whoosh-short` | transition | 1.10 s | 0.33 | −18 | A cut, a slide, a scene coming in |
| `whoosh-long` | transition | 2.35 s | 0.90 | −17 | A big move: a camera fly, a block wipe, a change of world |
| `card-swoosh` | transition | 0.37 s | 0.24 (the landing) | −19 | A card or panel flies in and lands |
| `glitch` | transition | 0.70 s | 0 | −18 | RGB split, text scrambling |
| `click` | ui | 0.12 s | 0 | −23 | A mouse click (press and release), on every cursor press |
| `tap` | ui | 0.07 s | 0 | −22 | A soft UI tap: a toggle, a chip lighting up, a row selected |
| `pop` | ui | 0.13 s | 0 | −21 | An element appears: a badge, a chip, a label |
| `tick` | ui | 0.03 s | 0 | −26 | Counters and lists (see `ticks` below) |
| `key-1` … `key-4` | typing | 0.08 s | 0 | −24 | One key; the mixer rotates the four |
| `typing-16` | typing | 1.17 s | 0 | −22 | Sixteen fast keys, ready-made |
| `impact` | drop | 3.20 s | 0 | −12 | Boom and sub drop for the drop or the big reveal |
| `riser` | drop | 2.01 s | 2.0 (its end) | −17 | Climbs for 2 s and stops on the cue: put the cue on the drop |
| `shimmer` | reveal | 2.20 s | 0 | −20 | Sparkle on a verified badge, a seal, a reveal |
| `seal` | reveal | 2.24 s | 0 | −18 | A stamp landing with a shimmer: verified, approved, done |
| `logo-1s` | logo | 1.15 s | 0.25 (the hit) | −12 | A short sonic-logo sting |
| `logo-2s` | logo | 2.18 s | 0.80 (the hit) | −12 | A longer sting, answered an octave up |

The two logo stings are loudscene's own sonic logo. You may use them, but if your film is about your brand, a sting of your own will serve it better.

## Composite cues

These exist only in the mixer:

- `{ t, sfx: "type", chars: 24, dur: 1.1 }`: 24 keys over 1.1 s, with steady, human variations in rhythm, level and pan.
- `{ t, sfx: "ticks", n: 16, dur: 1.3 }`: a counter rolling and slowing down as it settles.

Both are deterministic: the same cue gives the same sound on every render.

## Levels in the mix

Music libraries are mastered around −14 LUFS. Over a bed like that, the mixer lifts every cue by `sfxGain` (+5 dB by default), then applies each cue's own `gain`: 0 for the big moments, about −5 for transitions, −10 to −15 for small details.

## Your own sounds

`sfx` also takes a path to any 48 kHz WAV, relative to the film page: `{ t: 2, sfx: "sounds/door.wav", gain: -6 }`. Its anchor is 0 (the start of the file).
