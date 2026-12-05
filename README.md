# Chipwave.js
Endless Offline Chiptune Music Generator
<img width="1362" height="629" alt="{BE266E14-FD4F-4211-B9AD-F9A75BC33BEA}" src="https://github.com/user-attachments/assets/56226618-3933-4b64-bbe9-8d50f7925a9c" />


Endless procedural chiptune in one JavaScript file. No audio files, no sample
data, no dependencies, no network. The station writes its own music live from
a seed and a small music model: drums, bass, arpeggios, lead lines, sections,
fills and echo. The same seed always plays the same music, note for note.

Demo: [ChipWave 24/7 Radio](https://omodaka9375.github.io/chipwave/)

```html
<script src="chipwave.js"></script>
<script>
  var radio = Chipwave.create();
  radio.play();          // endless. it never repeats a bar.
</script>
```

Or with npm:

```text
npm i chipwave
```

```js
import Chipwave from "chipwave";
const radio = Chipwave.create({ seed: "dawn patrol" });
radio.play();
```

## Who is this for

- **Game developers** - endless background music for jam games, roguelikes,
  prototypes and itch.io pages. One file, no assets folder, no licenses to
  clear. Every save code can carry a seed, so a level can ship with its own
  soundtrack.
- **Web developers** - a lo-fi radio that plays forever in one ~65 KB script
  tag. Good for landing pages, dashboards, offline demos and "ambience" tabs.
- **Creative coders** - a seedable, deterministic music source for generative
  art, live coding and visualizers. Same seed, same song, every time.
- **Teachers and learners** - the whole thing is one readable file built on
  plain Web Audio: oscillators, noise, envelopes, scheduling. No build step,
  nothing to install before you can read the source.
- **Tinkerers** - want lofi instead of chiptune, 90 instead of 140 bpm, a
  locked genre or a custom seed? It is all one call away (see `tune`,
  `setTempo`, `setGenreLock`, `setSeed`).

## Commands

| call | what it does |
| --- | --- |
| `play()` | start the station (returns a promise; call from a click for autoplay rules) |
| `stop()` | silence |
| `toggle()` | play or stop |
| `next()` | next track in the queue. The queue is a pure function of the seed |
| `random()` | jump to a brand new seed |
| `up()` / `down()` | volume up or down by 0.1 (pass a number for another step) |
| `setVolume(v)` | 0 to 1 |
| `setMuted(b)` | mute without losing the level |
| `setTempo(bpm)` | 80 to 180, live |
| `setSeed(v)` | number or string. Same seed, same station |
| `tune({key, scale, tempo})` | pick the key (0-11, C=0) and scale by name |
| `state()` | a plain object: track, key, bpm, progression, bar, section, seed |
| `stats()` | notes played, bars played, playing |
| `analyser()` | the AnalyserNode, for meters and scopes |
| `plan` | the current bar's note plan (bass, arp, lead, drums, pad, trem), for piano rolls and visualisers. null before the first bar |
| `on(event, fn)` / `off(event, fn)` | events: `play`, `stop`, `track`, `rate`, `blocked` |
| `dispose()` | stop and close the audio context |
| `like()` / `dislike()` | rate the current track (+1 / -1), same again clears |
| `rate(v)` | rate explicitly: +1, -1, or 0 to clear. Ratings persist across reloads |
| `ratingsMap()` | a copy of every rating: `{ "1234": 1, "5678": -1 }` (seed keys, ±1 values) |
| `setGenreLock(name)` / `setGenreLock(null)` | lock into one genre band, or unlock |
| `getGenreLock()` | the locked genre name, or null |
| `Chipwave.create(options)` | static factory, same as `new Chipwave(options)` |
| `Chipwave.GENRES` | the six genre bands with their bpm ranges |

## How the music works

Every track is a pure function of a 32 bit seed, through a mulberry32
generator. The seed picks a genre-weighted scale, a key, a chord family and a
full set of performance habits, so two tracks sound like different records, not
the same record in a different order. Slow genres favour dorian, pentatonic and
major colours; faster genres lean minor and harmonic, with rare insen colour:

- each track opens with its own intro: drone, arp only, bass and hats, or a
  soft build. Four shapes, chosen by the seed.
- each track walks its own arrangement template (ten variants, from long
  builds to break-openers and halftime/double-time pairs), so the story of
  the track differs too.
- the chord line is a Markov walk over chord functions; dominant chords get
  triple weight at the end of every four-bar phrase, so progressions cadence
  back home instead of wandering. Slow genres favour dorian, pentatonic and
  major colours; faster genres lean minor and harmonic, with rare insen colour.
- each track gets its own lead synth patch: square, pluck, saw, flute, bell
  or brass, with its own envelope, filter feel, slide amount, vibrato depth
  and pan motion. Chords in lead-heavy sections use sevenths.
- six lead rhythm families with syncopated patterns; beat one and three land
  on the nearest chord tone instead of always the root.
- arps carry their own contour (twelve shapes), accent strong beats, follow
  the phrase arc, and sit in their own register under the lead.
- pads are voice-led: every bar picks the chord inversion that moves least
  from the last one, so they glide instead of jumping octaves.
- three pulse wave voices (12.5%, 25%, 50% duty) plus band-limited saw,
  triangle and bell waves, optional detune per note, ghost drum notes, and
  tiny high sparkle blips. All of it driven by the seed.
- drums use square blip kick, noise snare, bandpass hats, with fills every
  eighth bar in build sections. Kicks duck the mix (sidechain pump), so the
  bass and pads breathe under the beat without a compressor.
- a master compressor (where the engine has one), a lowpass that opens and
  closes per section, and a tempo synced echo on the lead and arps.
- primary leads stay below MIDI 92; high notes use softer pulse waves,
  per-note lowpass filtering (9 kHz down to 4 kHz) and a gradual gain taper.
- a vinyl noise bed under lofi tracks, gated off the moment you press stop.

Volume 0.75, tempo 125, seed `"chipwave"` if you pass nothing at all. Tempo lives in an 80-180 bpm box.

If the browser rejects autoplay, `play()` resolves but `state().blocked` becomes true,
the transport stops and the `blocked` event fires. Call `play()` again from a user
gesture to retry. While a tab is hidden, the scheduler plans 1.25 seconds ahead so
one-second timer throttling does not leave gaps between scheduler wakeups.

## Using it from a CDN

```html
<script src="https://unpkg.com/chipwave/chipwave.js"></script>
<script src="https://cdn.jsdelivr.net/npm/chipwave/chipwave.js"></script>
```

## Releases

**1.2.2** - mix rebalance: kick, snare and bass pulled down toward the
melodic voices and the sidechain pump shallowed, so drums stop burying
the mix.

**1.2.1** - track transitions no longer step in loudness: the outgoing fade
lands on a blend floor and the incoming track recovers over the fade window
(the compressor was innocent; the gain schedule was the bug).

**1.2.0** - ratings persist across reloads (localStorage, guarded), new
`ratingsMap()` for building on the thumbs, vinyl bed toned down, and
summing nodes pin explicit stereo so track starts no longer click.

**1.1.0** - per-track lead synth patches, genre-weighted scales and rhythms,
cadence-weighted chord harmony, voice-led pads, sidechain pump, arpeggio
rework, autoplay rejection surfaced (`blocked` event), background-tab
scheduling, NaN-safe clamps, `plan` getter with full type definitions.

## One file, six voices, no deps

`chipwave.js` is one UMD file that works as a script tag, an AMD module or a
CommonJS require, and it is the whole package. It uses only Web Audio, so it
runs in every modern browser.

## Development

The `tools/` folder is the dev kit. Clone the repo, then:

```
npm test              # smoke suite: determinism, scheduling, ratings, API contract
npm run demo          # local server at http://localhost:8123/docs/
node tools/motifcheck.js   # melody-quality sweep over 300 seeds
node tools/density.js      # notes-per-bar arrangement profile for one seed
```

`smoke.js` mocks Web Audio, so the whole engine runs in node with no browser.
The demo in `docs/` is served straight from the repo; `docs/chipwave.js` is a
copy of the root engine file and must stay in sync.

## License

MIT.
