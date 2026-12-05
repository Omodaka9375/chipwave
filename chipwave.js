/*  Chipwave
 *  Endless procedural chiptune for the browser. One file, no dependencies,
 *  no audio files, no sample data. The station writes its own music live from
 *  a seed and a small music model, so the same seed plays the same notes, in
 *  the same order, at the same tempo, every time.
 *
 *  Script tag:  <script src="chipwave.js"></script>
 *               var w = Chipwave.create();  w.play();
 *  npm:         npm i chipwave
 *               import Chipwave from "chipwave";
 *
 *  Commands:  play() stop() toggle() next() random() up() down()
 *  Tuning:    setVolume(x) setTempo(x) setSeed(v) setMuted(b) tune({key,scale,tempo})
 *  Info:      state() stats() analyser() on(event, fn) off(event, fn)
 */
(function (root, factory) {
  "use strict";
  if (typeof module === "object" && module.exports) module.exports = factory();
  else if (typeof define === "function" && define.amd) define([], factory);
  else root.Chipwave = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var VERSION = "1.2.1";

  /* ----------------------------------------------------------------- model */

  var STEPS = 16;          // sixteenth notes per bar
  var LOOKAHEAD = 0.26;    // seconds scheduled ahead of the audio clock
  var FADE_FLOOR = 0.12;   // crossfade bottom: a blend, not a dropout
  var BG_LOOKAHEAD = 1.25; // hidden tabs clamp timers to about 1 Hz
  var TICK_MS = 25;        // scheduler wake up interval

  var NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

  /* The station's tempo box. Everything clamps to this. */
  var BPM_MIN = 80;
  var BPM_MAX = 180;

  var SCALES = {
    minor: [0, 2, 3, 5, 7, 8, 10],
    dorian: [0, 2, 3, 5, 7, 9, 10],
    phrygian: [0, 1, 3, 5, 7, 8, 10],
    major: [0, 2, 4, 5, 7, 9, 11],
    mixolydian: [0, 2, 4, 5, 7, 9, 10],
    lydian: [0, 2, 4, 6, 7, 9, 11],
    harmonic: [0, 2, 3, 5, 7, 8, 11],
    minorPent: [0, 3, 5, 7, 10],
    insen: [0, 1, 5, 7, 10]
  };
  var SCALE_NAMES = Object.keys(SCALES);
  /* Genre-weighted palettes. Each entry is [scale, weight]; one seeded pick. */
  var GENRE_SCALES = {
    lofi: [["dorian", 4], ["minorPent", 3], ["major", 2], ["minor", 1]],
    drift: [["dorian", 4], ["minorPent", 3], ["major", 2], ["minor", 1]],
    chill: [["dorian", 4], ["minorPent", 3], ["major", 2], ["minor", 1]],
    groove: [["dorian", 4], ["mixolydian", 3], ["minorPent", 3], ["major", 1]],
    turbo: [["minor", 4], ["harmonic", 2], ["phrygian", 1], ["minorPent", 2]],
    frenzy: [["minor", 4], ["harmonic", 3], ["phrygian", 2], ["minorPent", 1]]
  };
  /* In sen is a rare colour, never a whole station's default flavour. */
  Object.keys(GENRE_SCALES).forEach(function (g) { GENRE_SCALES[g].push(["insen", 0.25]); });

  /* Harmony. A Markov chain of chord moves. Each row is "from degree" and
   * the columns are weighted chances for "to degree". The chain walks a new
   * chord every bar; the walk is seeded, so it never loops exactly but
   * always sounds like the same song's grammar. */
  var CHORD_MOVES = [
    /* from 0 (i)  -> */ [[0, 3], [1, 2], [3, 3], [4, 3], [5, 4], [6, 1], [2, 1]],
    /* from 1 (ii) -> */ [[4, 5], [0, 3], [3, 2], [6, 1]],
    /* from 2 (iii) -> */ [[5, 5], [0, 3], [4, 2], [1, 1]],
    /* from 3 (iv) -> */ [[0, 3], [4, 4], [1, 1], [5, 2], [2, 1]],
    /* from 4 (v)  -> */ [[0, 4], [5, 3], [3, 2], [1, 1], [6, 1]],
    /* from 5 (vi) -> */ [[3, 4], [4, 4], [1, 2], [0, 1], [2, 1]],
    /* from 6 (vii) -> */ [[0, 5], [5, 4], [1, 1]]
  ];

  /* Bass figures, in sixteenth note positions. */
  var BASS_PATTERNS = {
    roots: [[0], [0, 8]],
    pump: [[0, 4, 8, 12], [0, 4, 8, 10], [0, 3, 8, 12]],
    walk: [[0, 6, 8, 11], [0, 4, 8, 12], [0, 5, 8, 10]],
    roll: [[0, 3, 6, 8, 11, 14], [0, 2, 6, 8, 11, 14], [0, 4, 7, 8, 11, 15]]
  };

  /* Lead rhythms, in sixteenth note positions. Mix of on-beat, syncopated,
   * and pickup figures so different tracks do not all share the same cadence. */
  var LEAD_RHYTHMS = {
    sparse: [
      [0, 8], [0, 4, 12], [0, 10], [0, 6, 12],
      [2, 8, 14], [0, 6, 10], [4, 10, 14], [0, 3, 8]
    ],
    full: [
      [0, 4, 7, 8, 12, 14], [0, 2, 6, 8, 10, 12], [0, 3, 6, 10, 12, 14], [0, 4, 8, 11, 12, 14],
      [2, 4, 8, 10, 14], [0, 3, 6, 8, 11], [0, 6, 8, 12, 15], [2, 6, 10, 12, 14],
      [0, 2, 5, 8, 12], [0, 4, 6, 11, 14]
    ],
    fast: [
      [0, 2, 4, 6, 8, 10, 12, 14], [0, 3, 4, 6, 10, 11, 14], [0, 2, 3, 6, 8, 12, 14], [0, 4, 6, 8, 10, 12],
      [0, 2, 5, 6, 8, 10, 13, 14], [2, 3, 6, 8, 10, 11, 14, 15], [0, 2, 4, 7, 8, 10, 12, 15]
    ]
  };

  /* Per-track lead instruments: waveform, envelope shape, filter feel,
   * articulation and octave bias. Keeps each track's lead distinct. */
  var LEAD_VOICES = {
    square: { wave: "w50", alt: "w25", at: 0.006, dec: 0.12, sus: 0.48, rel: 0.025, cut: 1.0,  q: 0.35, gate: 0.92, vib: 10, slide: 0.30, oct: 0,   gain: 0.95 },
    pluck:  { wave: "w25", alt: "w12", at: 0.003, dec: 0.07, sus: 0.14, rel: 0.020, cut: 0.92, q: 0.70, gate: 0.62, vib: 0,  slide: 0.12, oct: 0,   gain: 1.00 },
    saw:    { wave: "saw", alt: "w25", at: 0.008, dec: 0.14, sus: 0.56, rel: 0.030, cut: 0.76, q: 0.65, gate: 0.95, vib: 12, slide: 0.42, oct: 0,   gain: 0.92 },
    flute:  { wave: "tri", alt: "tri", at: 0.024, dec: 0.16, sus: 0.72, rel: 0.060, cut: 0.62, q: 0.25, gate: 0.98, vib: 15, slide: 0.48, oct: 0,   gain: 1.08 },
    bell:   { wave: "bell", alt: "w25", at: 0.002, dec: 0.18, sus: 0.08, rel: 0.080, cut: 0.88, q: 0.45, gate: 0.85, vib: 0,  slide: 0.05, oct: 0,   gain: 0.98 },
    brass:  { wave: "w25", alt: "saw", at: 0.022, dec: 0.14, sus: 0.66, rel: 0.035, cut: 0.82, q: 0.80, gate: 0.94, vib: 8,  slide: 0.22, oct: -12, gain: 0.94 }
  };
  var GENRE_LEADS = {
    lofi:   [["flute", 4], ["bell", 3], ["pluck", 2], ["square", 1]],
    drift:  [["flute", 3], ["bell", 3], ["pluck", 2], ["saw", 1], ["square", 1]],
    chill:  [["pluck", 3], ["flute", 3], ["bell", 2], ["square", 2], ["brass", 1]],
    groove: [["square", 3], ["pluck", 3], ["brass", 3], ["saw", 2], ["bell", 1]],
    turbo:  [["saw", 4], ["square", 3], ["pluck", 2], ["brass", 2]],
    frenzy: [["saw", 4], ["square", 3], ["pluck", 3], ["brass", 1]]
  };

  /* Sections. A track walks these. Each entry says what plays, how open the
   * master filter sits, and how much echo is on the send. */
  /* Flags per section keep the layers in balance: ghost = ghost drum notes,
   * spark = high sparkle blips, trem = the 047 chord shimmer, echo = the
   * half-bar note echo, twin = detuned unison lead. dens scales the arp
   * density, lgain ducks the lead where the section is already busy. */
  var SECTION = {
    lift: { bass: "pump", arp: "16th", lead: "sparse", kick: [0, 10], snare: [12], hat: [2, 6, 10, 14], open: [14], cut: 5200, wet: 0.18, oct: 0, fill: true, ghost: true, spark: true, trem: false, echo: true, twin: true, dens: 0.8, lgain: 1 },
    main: { bass: "walk", arp: "16th", lead: "full", kick: [0, 6, 10], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14], open: [14], cut: 11000, wet: 0.12, oct: 0, ghost: true, spark: true, trem: true, echo: true, twin: true, dens: 1, lgain: 1 },
    drop: { bass: "pump", arp: "16th", lead: "fast", kick: [0, 5, 10, 13], snare: [4, 12], hat: [0, 3, 6, 8, 11, 14], open: [7], cut: 15000, wet: 0.10, oct: 12, ghost: true, spark: true, trem: true, echo: true, twin: true, dens: 1, lgain: 0.85 },
    break: { bass: "roots", arp: "16th", lead: "sparse", kick: [], snare: [], hat: [8], open: [], cut: 1500, wet: 0.36, oct: 0, ghost: true, spark: false, trem: false, echo: false, twin: false, dens: 0.6, lgain: 1 },
    drive: { bass: "roll", arp: "16th", lead: "fast", kick: [0, 8, 10, 11], snare: [4, 12, 15], hat: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], open: [15], cut: 17000, wet: 0.08, oct: 0, ghost: false, spark: false, trem: false, echo: true, twin: false, dens: 1, lgain: 0.85 },
    /* Half-time: same tempo, drums feel twice as slow, wide and heavy. */
    halftime: { bass: "pump", arp: "8th", lead: "sparse", kick: [0, 10], snare: [8], hat: [2, 6, 10, 14], open: [14], cut: 7000, wet: 0.16, oct: 0, ghost: true, spark: false, trem: true, echo: true, twin: true, dens: 0.7, lgain: 1 },
    /* Double-time: drums feel twice as fast, sprint section. */
    dbltime: { bass: "roll", arp: "16th", lead: "fast", kick: [0, 4, 8, 12], snare: [2, 6, 10, 14], hat: [1, 3, 5, 7, 9, 11, 13, 15], open: [], cut: 16000, wet: 0.1, oct: 0, ghost: false, spark: false, trem: false, echo: true, twin: false, dens: 1, lgain: 0.85 }
  };

  /* Every track opens differently. Intros stay bare: no ghosts, sparkles,
   * tremolo or echoes, so the first bars breathe. */
  var INTROS = {
    drone: { bass: "roots", arp: null, lead: null, kick: [], snare: [], hat: [8], open: [], cut: 1900, wet: 0.3, oct: 0, pad: true, ghost: false, spark: false, trem: false, echo: false, twin: false, dens: 0.7, lgain: 1 },
    arpOnly: { bass: null, arp: "16th", lead: null, kick: [], snare: [], hat: [4, 12], open: [], cut: 3400, wet: 0.26, oct: 12, pad: false, ghost: false, spark: false, trem: false, echo: false, twin: false, dens: 0.7, lgain: 1 },
    bassHat: { bass: "pump", arp: "8th", lead: null, kick: [], snare: [], hat: [2, 6, 10, 14], open: [], cut: 4200, wet: 0.14, oct: 0, pad: false, ghost: false, spark: false, trem: false, echo: false, twin: false, dens: 0.7, lgain: 1 },
    soft: { bass: "roots", arp: "16th", lead: "sparse", kick: [0], snare: [], hat: [2, 6, 10, 14], open: [14], cut: 2600, wet: 0.22, oct: 0, pad: true, ghost: false, spark: false, trem: false, echo: false, twin: false, dens: 0.7, lgain: 1 }
  };

  /* Track arrangements. Bars 0-7 are the intro; after that the track walks
   * its own template, so two tracks rarely share the same story. */
  var ARRANGEMENTS = [
    ["lift", "main", "drop", "break", "drive", "main"],
    ["main", "drop", "lift", "main", "break", "drop"],
    ["lift", "main", "main", "drive", "break", "drop"],
    ["main", "lift", "drop", "main", "drive", "main"],
    ["drop", "main", "break", "main", "lift", "drive"],
    ["lift", "halftime", "main", "dbltime", "drop", "main"],
    ["main", "halftime", "drop", "main", "dbltime", "break"],
    ["lift", "lift", "main", "main", "drop", "main", "break", "main"],
    ["break", "lift", "main", "drop", "break", "drive", "main"],
    ["main", "main", "halftime", "main", "dbltime", "dbltime", "break", "main"]
  ];

  /* Arp contour variants, as chord-tone indices. Mixed directions and
   * pedals so consecutive tracks do not all shimmer the same way. */
  var ARP_SHAPES = [
    [0, 1, 2, 1], [0, 2, 1, 2], [0, 1, 2, 3], [2, 1, 0, 1], [0, 2, 1, 0],
    [0, 1, 2, 3, 2, 1], [2, 3, 0, 3], [0, 2, 1, 3], [0, 0, 1, 2], [1, 2, 3, 2],
    [0, 2, 3, 2, 1, 2], [3, 2, 1, 0]
  ];

  /* Track names, the way trackers wrote them: lowercase, "v2", "(lost mix)". */
  var WORD_A = ["neon", "pixel", "static", "lunar", "copper", "violet", "midnight", "turbo",
    "wire", "crystal", "amber", "glitch", "solar", "paper", "hollow", "iron", "velvet", "cobalt",
    "chrome", "gravity", "electric", "silent", "broken", "last", "glass", "rust", "hazel", "quiet",
    "digital", "wax", "cinder", "polar", "faded", "north", "summer", "tender", "cassette",
    "porcelain", "obsidian", "salt"];
  var WORD_B = ["circuit", "bounce", "cathode", "halcyon", "ferry", "meadow", "signal", "rover",
    "marble", "lantern", "tundra", "beacon", "ricochet", "carousel", "monolith", "canal", "fable",
    "droplet", "skyline", "voyage", "echoes", "highway", "mirage", "storm", "harbour", "prism",
    "willow", "orchard", "parallax", "arcade", "shoal", "meridian", "attic", "coastline", "veil",
    "thrift", "compass", "canyon", "static", "birdhouse", "gel", "harbor", "fuse", "drift",
    "meadowlark", "orchid", "atlas", "cove"];
  var SUFFIX = ["", "", "", "", " v2", " (lost mix)", " '98", " (night mix)", " (intro mix)",
    " (reprise)", " (dub)", " [tape]", " (dawn edit)", " '01", " (single version)", " (slowed)"];

  /* Genres. A genre is a tempo band with a name. The station draws a feel
   * per track, so the radio moves between moods instead of sitting on one
   * bpm forever. bpm is the genre. */
  var GENRES = [
    { name: "lofi",   lo: 80,  hi: 95 },
    { name: "drift",  lo: 95,  hi: 108 },
    { name: "chill",  lo: 108, hi: 122 },
    { name: "groove", lo: 122, hi: 140 },
    { name: "turbo",  lo: 140, hi: 160 },
    { name: "frenzy", lo: 160, hi: 180 }
  ];

  function genreOf(bpm) {
    for (var i = 0; i < GENRES.length; i++) {
      if (bpm < GENRES[i].hi) return GENRES[i];
    }
    return GENRES[GENRES.length - 1];
  }

  /* The next track's feel: genre band plus a bpm inside it, drawn from the
   * track's own seed so the radio schedule is deterministic per station.
   * A genre lock narrows every pick to one band. */
  function pickFeel(seed, lock) {
    var r = makeRng((seed ^ 0x2545f491) >>> 0);
    var g = null, k;
    if (lock) {
      for (k = 0; k < GENRES.length; k++) if (GENRES[k].name === lock) g = GENRES[k];
      if (!g) g = GENRES[0];
    } else {
      g = GENRES[Math.floor(r() * GENRES.length)];
    }
    return { genre: g.name, bpm: Math.round(g.lo + r() * (g.hi - g.lo)) };
  }

  /* ---------------------------------------------------------------- helpers */

  function clamp(v, lo, hi) {
    return typeof v === "number" && isFinite(v) ? (v < lo ? lo : (v > hi ? hi : v)) : lo;
  }

  /* Any seed (number or string) to a 32 bit integer. */
  function seedOf(value) {
    if (typeof value === "number" && isFinite(value)) return (value >>> 0) || 1;
    var s = String(value === null || value === undefined ? "" : value), h = 2166136261;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0) || 1;
  }

  /* mulberry32. Small, fast, good enough for music. */
  function makeRng(seed) {
    var a = seed >>> 0 || 1;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function pick(rng, arr) { return arr[Math.floor(rng() * arr.length)]; }
  function chance(rng, p) { return rng() < p; }

  /* ------------------------------------------------------- ratings store
   * Thumbs survive reloads: a tiny localStorage map { "<seed>": +/-1 }, guarded
   * so headless environments (node smoke, builders) fall back to memory. */
  var RATE_KEY = "chipwave.ratings";
  function loadRatings() {
    try {
      if (typeof localStorage === "undefined") return {};
      var raw = JSON.parse(localStorage.getItem(RATE_KEY) || "{}");
      if (!raw || typeof raw !== "object") return {};
      var out = {};
      for (var k in raw) {
        var v = Number(raw[k]);
        var seed = Number(k);
        if ((v === 1 || v === -1) && isFinite(seed)) out[seed] = v;
      }
      return out;
    } catch (e) { return {}; }
  }
  function saveRatings(map) {
    try {
      if (typeof localStorage === "undefined") return;
      localStorage.setItem(RATE_KEY, JSON.stringify(map));
    } catch (e) { /* quota or privacy mode: ratings stay session-only */ }
  }

  /* Musical phrase arc: 0 at the barline, swelling to 1 mid-phrase, easing
   * back at the end. Pure function, so it is deterministic. */
  function phraseArc(bar, len) {
    var ph = (bar % len) / (len - 1);
    return Math.sin(ph * Math.PI);
  }
  function pickWeighted(rng, entries) {
    var total = entries.reduce(function (sum, e) { return sum + e[1]; }, 0);
    var at = rng() * total;
    for (var i = 0; i < entries.length; i++) {
      at -= entries[i][1];
      if (at < 0) return entries[i][0];
    }
    return entries[entries.length - 1][0];
  }
  function freq(midi) { return 440 * Math.pow(2, (midi - 69) / 12); }

  /* Bright pulse harmonics become fatiguing above the treble register. Roll
   * level and cutoff down gradually rather than hard-limiting the melody. */
  function highLeadGain(midi) {
    var x = Math.min(1, Math.max(0, (midi - 84) / 24));
    return 1 - 0.45 * x;
  }
  function highLeadCutoff(midi) {
    if (midi <= 84) return 9000;
    if (midi >= 108) return 4000;
    var x = (midi - 84) / 24;
    return 9000 * Math.exp(Math.log(4000 / 9000) * x);
  }

  /* Scale degree to semitones above tonic. Accepts any integer degree. */
  function scaleNote(scale, degree) {
    var n = scale.length;
    return scale[((degree % n) + n) % n] + 12 * Math.floor(degree / n);
  }

  /* Chord tones built by stacking scale thirds. */
  function chordTones(scale, degree, seventh) {
    var out = [
      scaleNote(scale, degree),
      scaleNote(scale, degree + 2),
      scaleNote(scale, degree + 4)
    ];
    if (seventh) out.push(scaleNote(scale, degree + 6));
    return out;
  }

  /* Voice leading: from the raw chord tones, try every inversion across the
   * band and keep the voicing whose total movement from the previous chord
   * is minimal (plus a small drift-home pull). This is what stops pads and
   * arps jumping an octave every bar. prev may be null. */
  function voiceLead(tones, prev, lo, hi) {
    var best = null, bestCost = 1 / 0;
    for (var inv = 0; inv < tones.length; inv++) {
      var v = [], k = tones[inv];
      for (var j = 0; j < tones.length; j++) {
        var n = tones[(inv + j) % tones.length];
        while (n < k) n += 12;
        while (j > 0 && n < v[v.length - 1]) n += 12;   // keep ascending
        v.push(n);
      }
      /* Mirror into the band so pads stay in register. The top-down pass can
       * push the bottom voice below lo again, so alternate passes until it
       * fits (bounded: the span is well under an octave). */
      for (var guard2 = 0; guard2 < 4 && (v[0] < lo || v[v.length - 1] > hi); guard2++) {
        if (v[v.length - 1] > hi) { for (var m2 = 0; m2 < v.length; m2++) v[m2] -= 12; }
        else { for (var m = 0; m < v.length; m++) v[m] += 12; }
      }
      /* A seventh voicing can span more than the band; fold every voice into
       * range by octaves and re-sort, so all candidates are in-register. */
      for (var f2 = 0; f2 < v.length; f2++) {
        while (v[f2] > hi) v[f2] -= 12;
        while (v[f2] < lo) v[f2] += 12;
      }
      v.sort(function (a, b) { return a - b; });
      var cost = 0;
      if (prev) {
        for (var p = 0; p < v.length && p < prev.length; p++) cost += Math.abs(v[p] - prev[p]);
      }
      cost += Math.abs(v[0] - (lo + 2)) * 0.15;          // gentle drift-home pull
      if (cost < bestCost) { bestCost = cost; best = v.slice(); }
    }
    return best;
  }

  function roman(n) {
    return ["i", "ii", "iii", "iv", "v", "vi", "vii"][((n % 7) + 7) % 7];
  }

  /* Fold a note into a register band with octave shifts. */
  function foldRegister(n, lo, hi) {
    while (n > hi) n -= 12;
    while (n < lo) n += 12;
    return n;
  }

  /* ------------------------------------------------------------------ audio */

  var waveCache = new WeakMap();

  function pulseWave(ac, duty) {
    var byAc = waveCache.get(ac);
    if (!byAc) waveCache.set(ac, byAc = {});
    if (byAc[duty]) return byAc[duty];
    var n = 18, real = new Float32Array(n + 1), imag = new Float32Array(n + 1);
    for (var k = 1; k <= n; k++) imag[k] = (2 / (k * Math.PI)) * Math.sin(k * Math.PI * duty);
    return byAc[duty] = ac.createPeriodicWave(real, imag);
  }

  function namedWave(ac, kind) {
    var byAc = waveCache.get(ac);
    if (!byAc) waveCache.set(ac, byAc = {});
    if (byAc[kind]) return byAc[kind];
    var n = 18, real = new Float32Array(n + 1), imag = new Float32Array(n + 1), k;
    if (kind === "saw") {
      for (k = 1; k <= n; k++) imag[k] = (k % 2 ? 1 : -1) * (1 / (k * Math.PI));
    } else if (kind === "tri") {
      /* Warm triangle with a gentle 2nd harmonic so it reads clearly in a mix. */
      for (k = 1; k <= n; k += 2) imag[k] = (((k - 1) / 2) % 2 ? -1 : 1) / (k * k);
      imag[2] = 0.14;
    } else if (kind === "bell") {
      /* Glassy chip bell / organ: fundamental + 2nd, 3rd, 5th, 7th overtones. */
      imag[1] = 1.0; imag[2] = 0.36; imag[3] = 0.24; imag[5] = 0.14; imag[7] = 0.08;
    }
    return byAc[kind] = ac.createPeriodicWave(real, imag);
  }

  var noiseCache = new WeakMap();

  function noiseBuffer(ac) {
    var b = noiseCache.get(ac);
    if (b) return b;
    var len = Math.floor(ac.sampleRate * 1.5);
    b = ac.createBuffer(1, len, ac.sampleRate);
    var d = b.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    noiseCache.set(ac, b);
    return b;
  }

  /* ------------------------------------------------------------------- ctor */

  function Chipwave(options) {
    if (!(this instanceof Chipwave)) return new Chipwave(options);
    var o = this.opts = options || {};
    this.ctx = null;
    this.timer = null;
    this.playing = false;
    this.blocked = false;           // last AudioContext.resume() was rejected
    this._resumeSeq = 0;             // invalidates obsolete resume attempts
    this._visibilityHandler = null;
    this.muted = false;
    this.volume = clamp(o.volume === undefined ? 0.75 : o.volume, 0, 1);
    /* Radio mode: the station advances itself when the track has played
     * in full. A full song is the intro (8 bars) plus its whole arrangement
     * template, once or more. Pass radioBars to force a fixed cutoff. */
    this.radio = o.radio === undefined ? true : !!o.radio;
    this.radioLoops = clamp(o.radioLoops === undefined ? 1 : o.radioLoops, 1, 4);
    this.radioBars = o.radioBars === undefined ? 0 : clamp(o.radioBars, 16, 256);
    /* Crossfade at the track change: fade this many bars out and back in. */
    this.fadeBars = clamp(o.fadeBars === undefined ? 4 : o.fadeBars, 1, 16);
    this.trackEnd = this.radioBars;   // recomputed per track in applyTake
    this.trackBars = 0;
    /* Genre lock: when set, every station pick stays inside one band. */
    this.genreLock = null;
    this.baseSeed = seedOf(o.seed === undefined ? "chipwave" : o.seed);
    if (o.tempo === undefined) {
      var feel = pickFeel(this.baseSeed, this.genreLock);
      this.tempo = clamp(feel.bpm, BPM_MIN, BPM_MAX);
      this.genre = feel.genre;
    } else {
      this.tempo = clamp(o.tempo, BPM_MIN, BPM_MAX);
      this.genre = genreOf(this.tempo).name;
    }
    o.genre = this.genre;   // the song builder reads the genre flavour
    this.seed = this.baseSeed;
    this.trackNo = 0;
    this.notes = 0;
    this.stepIdx = 0;
    this.nextTime = 0;
    this.sectionKind = null;
    this.sectionStart = -1;
    /* Eight takes, best pick: keygen's quality floor. The winner supplies
     * the song model and the motif; the streams fork from the seed so the
     * rest of the track still develops exactly the same every time. */
    this.applyTake(this.baseSeed, bestTake(this.baseSeed, o));
    this.plan = null;
    this.events = {};
    this.ratings = loadRatings();   // seed -> +1 | -1, persisted across reloads
    this._voices = [];
    this.name = trackName(this.seed, 0);
  }

  function buildSong(rng, o) {
    var lofi = o.genre === "lofi";
    var scaleName = o.scale && SCALES[o.scale] ? o.scale :
      (GENRE_SCALES[o.genre] ? pickWeighted(rng, GENRE_SCALES[o.genre]) : pick(rng, SCALE_NAMES));
    return {
      scaleName: scaleName,
      scale: SCALES[scaleName],
      root: o.key === undefined ? Math.floor(rng() * 12) : ((o.key % 12) + 12) % 12,
      chordDeg: 0,
      arpMode: chance(rng, 0.25) ? "lift" : "16th",
      /* Lo-fi swings harder, keeps the sevenths, thins the density. */
      swing: lofi ? 0.06 + rng() * 0.08 : (chance(rng, 0.4) ? 0.04 + rng() * 0.07 : 0),
      seventh: lofi ? true : chance(rng, 0.5),
      density: lofi ? 0.5 + rng() * 0.25 : 0.6 + rng() * 0.4,
      /* Track flavour. This is what makes two tracks sound like different
       * records rather than different bar orders of the same record. */
      intro: pick(rng, Object.keys(INTROS)),
      arrangement: pick(rng, ARRANGEMENTS).slice(),
      arpShape: pick(rng, ARP_SHAPES),
      pad: chance(rng, 0.7),
      padGain: 0.04 + rng() * 0.025,
      detune: chance(rng, 0.6) ? 3 + rng() * 8 : 0,
      ghost: lofi ? 0.22 + rng() * 0.12 : 0.08 + rng() * 0.2,
      sparkle: chance(rng, 0.6),
      bassWave: chance(rng, 0.3) ? "w25" : "w50",
      hatVel: lofi ? 0.3 + rng() * 0.15 : 0.45 + rng() * 0.3,
      lofi: lofi,
      /* Call and response: the lead leaves a gap and the arp answers it. */
      callRsp: chance(rng, 0.5),
      /* Detuned unison: the lead doubled a few cents apart, chip chorus. */
      unison: chance(rng, 0.4),
      /* Per-track lead synth patch and stereo motion. */
      leadVoice: GENRE_LEADS[o.genre] ? pickWeighted(rng, GENRE_LEADS[o.genre]) : "square",
      leadPan: pick(rng, ["center", "pingpong", "drift"]),
      /* A short motif the lead keeps returning to: the hook. */
      motif: null
    };
  }

  /* One step of the chord Markov chain. Weighted pick from the from-row.
   * cadence (0..3 = position inside the 4-bar phrase) triples the pull of
   * dominant-function chords (v, vii) at the phrase end, so progressions
   * resolve on the downbeat instead of wandering forever. */
  function nextChord(from, rng, cadence) {
    var moves = CHORD_MOVES[from % CHORD_MOVES.length];
    var w = [], total = 0, k;
    var boost = cadence === 3 ? 3 : (cadence === 2 ? 1.6 : 1);
    for (k = 0; k < moves.length; k++) {
      var to = moves[k][0], weight = moves[k][1];
      if (boost > 1 && (to === 4 || to === 6)) weight *= boost;
      w.push(weight);
      total += weight;
    }
    var r = rng() * total;
    for (k = 0; k < moves.length; k++) {
      r -= w[k];
      if (r < 0) return moves[k][0];
    }
    return moves[0][0];
  }

  /* Build the lead's motif: a short degree contour over the tonic chord,
   * drawn from the melody stream so the hook is a seed property. The lead
   * develops this every phrase instead of re-randomizing. */
  function buildMotif(mrng, deg) {
    var len = 4 + Math.floor(mrng() * 4);          // 4-7 notes
    var degs = [], cur = deg;
    for (var i = 0; i < len; i++) {
      if (i === 0) {
        cur = deg + pick(mrng, [0, 2, 4, 7]);      // start on root, third, fifth or octave
      } else {
        var step = [-3, -2, -1, -1, 0, 1, 1, 2, 3][Math.floor(mrng() * 9)];
        cur += step;
      }
      degs.push(cur);
    }
    /* Each section density owns its own picked rhythm shape from the motif stream. */
    return {
      deg: degs,
      rh: pick(mrng, LEAD_RHYTHMS.full),
      rhSparse: pick(mrng, LEAD_RHYTHMS.sparse),
      rhFast: pick(mrng, LEAD_RHYTHMS.fast)
    };
  }

  function trackName(seed, n) {
    var r = makeRng((seed ^ 0x9e3779b9) >>> 0);
    var name = pick(r, WORD_A) + " " + pick(r, WORD_B);
    if (n > 0) name += " " + (n + 1);
    return name + pick(r, SUFFIX);
  }

  /* ------------------------------------------------------------ takes
   * Keygen's quality floor: every song is written eight times and you hear
   * the take whose notes sit best together. Here a take is a fork of the
   * seed's harmony and melody streams; the score is a few plain numbers:
   * singable steps, no big leaps, a contour that turns, a sane register.
   * The pick is deterministic: same seed, same take, same song. */
  var TAKES = 8;

  function scoreTake(song, motif) {
    var scale = song.scale, deg = motif.deg, score = 0, i;
    var dirs = 0, lastDir = 0;
    for (i = 1; i < deg.length; i++) {
      var d = deg[i] - deg[i - 1];
      var dir = d > 0 ? 1 : d < 0 ? -1 : 0;
      if (dir !== 0 && lastDir !== 0 && dir !== lastDir) dirs++;
      if (dir !== 0) lastDir = dir;
      var semis = Math.abs(scaleNote(scale, deg[i]) - scaleNote(scale, deg[i - 1]));
      if (semis > 7) score -= 2;          // leaps the hand cannot sing
      else if (semis <= 2) score += 1;    // steps sing
    }
    if (dirs === 0) score -= 3;           // a monotone line is not a hook
    score += dirs * 0.5;
    var lo = 1 / 0, hi = -1 / 0;
    for (i = 0; i < deg.length; i++) {
      var p = scaleNote(scale, deg[i]);
      if (p < lo) lo = p;
      if (p > hi) hi = p;
    }
    var spread = hi - lo;
    if (spread > 12) score -= 2;          // wider than an octave
    if (spread < 2) score -= 2;           // a drone is not a hook
    var start = ((deg[0] % scale.length) + scale.length) % scale.length;
    if (start === 0 || start === 2 || start === 4) score += 1;  // chord-tone start
    if (deg[deg.length - 1] === deg[0]) score += 0.5;           // gentle return bonus
    return score;
  }

  /* One candidate: forked harmony and melody streams for this take. */
  function buildTake(seed, take, o) {
    var salt = ((take + 1) * 0x9e3779b9) >>> 0;
    var rng = makeRng((seed ^ salt) >>> 0);
    var song = buildSong(rng, o);
    var mrng = makeRng((seed ^ 0x51ed270b ^ salt) >>> 0);
    var motif = buildMotif(mrng, 0);
    return { song: song, motif: motif, score: scoreTake(song, motif) };
  }

  /* The winner. Ties keep the first take, so the pick is stable. */
  function bestTake(seed, o) {
    var best = null, bestK = 0;
    for (var k = 0; k < TAKES; k++) {
      var t = buildTake(seed, k, o);
      if (!best || t.score > best.score) { best = t; bestK = k; }
    }
    best.take = bestK;
    return best;
  }

  Chipwave.prototype = {
    constructor: Chipwave,
    version: VERSION,

    /* --- commands -------------------------------------------------------- */

    play: function () {
      var self = this;
      this.ensure();
      if (this.playing) return this.resume();
      this.playing = true;
      this.nextTime = this.ctx.currentTime + 0.06;
      this.timer = setInterval(function () { self.tick(); }, TICK_MS);
      this.tick();
      this.emit("play", this.state());
      return this.resume();
    },

    stop: function () {
      this.playing = false;
      this._resumeSeq++;
      if (this.timer) { clearInterval(this.timer); this.timer = null; }
      this.killVoices(0.03);
      /* The vinyl bed is a looping source, not a remembered voice; it must
       * be gated here or the hiss keeps playing after Stop. */
      if (this.vinyl) this.vinyl.gain.setTargetAtTime(0, this.ctx ? this.ctx.currentTime : 0, 0.05);
      this.emit("stop", this.state());
    },

    toggle: function () { return this.playing ? (this.stop(), Promise.resolve()) : this.play(); },

    /* Next in the queue. The queue is a pure function of the seed, so the same
     * seed always produces the same playlist. Each track draws its own feel. */
    next: function () { return this.nextAt(); },

    /* Internal: advance to the next track, keeping notes queued before atTime. */
    nextAt: function (atTime) {
      this.trackNo++;
      var t = (this.baseSeed + Math.imul(this.trackNo, 0x9e3779b9)) >>> 0;
      var feel = pickFeel(t, this.genreLock);
      this.genre = feel.genre;
      this.tempo = clamp(feel.bpm, BPM_MIN, BPM_MAX);
      return this.jump(t, atTime);
    },

    /* A new seed from the machine clock. Breaks determinism on purpose. */
    random: function () {
      this.trackNo++;
      var t = (Math.random() * 4294967295) >>> 0;
      var feel = pickFeel(t, this.genreLock);
      this.genre = feel.genre;
      this.tempo = clamp(feel.bpm, BPM_MIN, BPM_MAX);
      return this.jump(t);
    },

    up: function (amount) { return this.setVolume(this.volume + (amount === undefined ? 0.1 : amount)); },
    down: function (amount) { return this.setVolume(this.volume - (amount === undefined ? 0.1 : amount)); },

    setSeed: function (value) {
      this.baseSeed = seedOf(value);
      this.trackNo = 0;
      if (this.opts.tempo === undefined) {
        var feel = pickFeel(this.baseSeed, this.genreLock);
        this.genre = feel.genre;
        this.tempo = clamp(feel.bpm, BPM_MIN, BPM_MAX);
      }
      return this.jump(this.baseSeed);
    },

    /* Push volume/mute state to the master gain. */
    applyGain: function (tc) {
      if (this.out) this.out.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, tc);
      return this;
    },

    setVolume: function (v) {
      this.volume = clamp(v, 0, 1);
      return this.applyGain(0.03);
    },

    setMuted: function (on) {
      this.muted = !!on;
      return this.applyGain(0.02);
    },

    setTempo: function (bpm) {
      this.tempo = clamp(bpm, BPM_MIN, BPM_MAX);
      this.genre = genreOf(this.tempo).name;
      return this;
    },

    /* Change key, scale or tempo in place. */
    tune: function (o) {
      o = o || {};
      if (o.tempo) {
        this.tempo = clamp(o.tempo, BPM_MIN, BPM_MAX);
        this.genre = genreOf(this.tempo).name;
        this.opts.genre = this.genre;
      }
      if (o.scale) this.opts.scale = o.scale;
      if (o.key !== undefined) this.opts.key = o.key;
      if (o.scale || o.key) {
        this.applyTake(this.seed, bestTake(this.seed, this.opts));
      }
      return this;
    },

    /* Install a take winner: song model, motif, streams and counters.
     * One place for this, so no caller forgets the motif again. */
    applyTake: function (seed, win) {
      this.take = win.take;
      this.rng = makeRng(seed);
      this.song = win.song;
      var s0 = seed >>> 0;
      this.mrng = makeRng((s0 ^ 0x51ed270b) >>> 0);   // melody stream
      this.drng = makeRng((s0 ^ 0x85ebca6b) >>> 0);   // drums stream
      this.crng = makeRng((s0 ^ 0xc2b2ae35) >>> 0);   // colour stream
      this.song.motif = win.motif;
      this.motifPos = 0;
      this.chordTrail = [0];
      this.lastPad = null;
      this.trackBars = 0;
      /* A track plays in full: intro plus its arrangement, n loops. A fixed
       * radioBars option overrides the natural length. */
      this.trackEnd = this.radioBars ||
        (8 + this.song.arrangement.length * 8 * this.radioLoops);
      /* Vinyl bed rides only on lo-fi tracks. */
      if (this.ctx && this.vinyl) {
        this.vinyl.gain.setTargetAtTime(this.song.lofi ? 0.009 : 0, this.ctx.currentTime, 0.3);
      }
      /* New track fades back in over its first fadeBars bars (the same
       * window the old track faded out over), so the boundary is a blend
       * and not a step. */
      if (this.ctx && this.bus) {
        this.bus.gain.cancelScheduledValues(this.ctx.currentTime);
        this.bus.gain.setValueAtTime(FADE_FLOOR, this.ctx.currentTime);
        this.bus.gain.linearRampToValueAtTime(
          1, this.ctx.currentTime + this.fadeBars * this.stepDur() * 16);
      }
      return this;
    },

    /* Lock the station to one genre. null unlocks. */
    setGenreLock: function (name) {
      this.genreLock = name || null;
      if (this.opts.tempo === undefined) {
        var feel = pickFeel(this.baseSeed, this.genreLock);
        this.genre = feel.genre;
        this.tempo = clamp(feel.bpm, BPM_MIN, BPM_MAX);
      }
      return this;
    },

    /* The lock, for UIs drawing a tag cloud. */
    getGenreLock: function () { return this.genreLock; },

    jump: function (seed, atTime) {
      this.opts.genre = this.genre;      // rebuild with the CURRENT feel, not the ctor's
      this.seed = seed >>> 0 || 1;
      this.applyTake(this.seed, bestTake(this.seed, this.opts));
      this.plan = null;
      this.stepIdx = 0;
      this.sectionKind = null;
      this.sectionStart = -1;
      this.name = trackName(this.seed, this.trackNo);
      if (this.ctx) {
        if (atTime === undefined) {
          this.killVoices(0.02);
          this.nextTime = Math.max(this.nextTime, this.ctx.currentTime + 0.02);
        } else {
          // Automatic boundary: keep voices already queued before the cutoff.
          this.nextTime = Math.max(this.nextTime, atTime);
        }
      }
      this.emit("track", this.state());
      return this;
    },

    /* --- info ------------------------------------------------------------ */

    state: function () {
      var s = this.song;
      return {
        playing: this.playing,
        muted: this.muted,
        seed: this.seed,
        track: this.name,
        trackNo: this.trackNo,
        bpm: Math.round(this.tempo),
        genre: this.genre,
        radio: this.radio,
        key: NOTE_NAMES[s.root] + " " + s.scaleName,
        progression: this.chordTrail.map(function (d) { return roman(d); }).join(" "),
        bar: Math.floor(this.stepIdx / STEPS),
        step: this.stepIdx,
        section: this.sectionKind || "-",
        take: this.take,
        rating: this.ratings[this.seed] || 0,
        volume: this.volume,
        swing: +s.swing.toFixed(3),
        blocked: this.blocked
      };
    },

    /* Thumbs. A rating rides with the track, like keygen's + and -. */
    like: function () { return this.rate(1); },
    dislike: function () { return this.rate(-1); },
    rate: function (v) {
      v = v > 0 ? 1 : (v < 0 ? -1 : 0);
      if (v === 0 || v === this.ratings[this.seed]) delete this.ratings[this.seed];
      else this.ratings[this.seed] = v;
      saveRatings(this.ratings);
      this.emit("rate", this.state());
      return this;
    },

    /* The full rating map, for apps that want to build on it (skip lists,
     * like-shuffles). Keys are seed numbers, values +1 / -1. */
    ratingsMap: function () {
      var out = {};
      for (var k in this.ratings) out[k] = this.ratings[k];
      return out;
    },

    stats: function () {
      return { notes: this.notes, bars: Math.floor(this.stepIdx / STEPS), playing: this.playing };
    },

    on: function (name, fn) { (this.events[name] || (this.events[name] = [])).push(fn); return this; },
    off: function (name, fn) {
      var l = this.events[name];
      if (l) this.events[name] = l.filter(function (f) { return f !== fn; });
      return this;
    },
    emit: function (name, data) {
      var l = this.events[name] || [];
      for (var i = 0; i < l.length; i++) {
        try { l[i](data); } catch (e) { /* a bad listener must not kill audio */ }
      }
    },

    /* AnalyserNode for meters, scopes, or a test that audio is running. */
    analyser: function () { this.ensure(); return this.ana; },

    dispose: function () {
      this.stop();
      if (this._visibilityHandler && typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", this._visibilityHandler);
        this._visibilityHandler = null;
      }
      if (this.ctx) { try { this.ctx.close(); } catch (e) { } this.ctx = null; }
      return this;
    },

    /* --- graph ----------------------------------------------------------- */

    ensure: function () {
      if (this.ctx) return this.ctx;
      var AC = (typeof AudioContext !== "undefined" && AudioContext) ||
        (typeof webkitAudioContext !== "undefined" && webkitAudioContext);
      if (!AC) throw new Error("Chipwave: Web Audio is not available here");
      var ac = this.ctx = new AC({ latencyHint: "interactive" });
      if (typeof document !== "undefined" && document.addEventListener && !this._visibilityHandler) {
        var self = this;
        this._visibilityHandler = function () { if (self.playing) self.tick(); };
        document.addEventListener("visibilitychange", this._visibilityHandler);
      }

      var bus = this.bus = ac.createGain();
      /* Master chain: rumble filter -> glue compressor -> make-up gain ->
       * limiter -> analyser -> volume. The limiter catches the peaks that
       * stack when all four channels hit together, so the mix stays balanced
       * instead of clipping. Compressors are optional: engines without them
       * just skip those stages. */
      var hasComp = typeof ac.createDynamicsCompressor === "function";

      var hp = this.hp = ac.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 32;    // kill subsonic slide rumble, keep the kick
      hp.Q.value = 0.5;

      var head = hp;              // first node after the bus
      if (hasComp) {
        var glue = this.comp = ac.createDynamicsCompressor();
        glue.threshold.value = -18;
        glue.knee.value = 12;
        glue.ratio.value = 2.5;
        glue.attack.value = 0.004;
        glue.release.value = 0.18;

        /* Compression brings the level down; this brings the body back. */
        var makeup = this.makeup = ac.createGain();
        makeup.gain.value = 1.25;

        var limiter = this.limiter = ac.createDynamicsCompressor();
        limiter.threshold.value = -2;
        limiter.knee.value = 0;
        limiter.ratio.value = 12;
        limiter.attack.value = 0.001;
        limiter.release.value = 0.08;

        glue.connect(makeup);
        makeup.connect(limiter);
        head = glue;
      }

      var ana = this.ana = ac.createAnalyser();
      ana.fftSize = 2048;

      var out = this.out = ac.createGain();
      out.gain.value = this.muted ? 0 : this.volume;

      bus.connect(hp);
      ana.connect(out);
      out.connect(ac.destination);
      if (hasComp) {
        /* Serial mastering: bus -> hp -> glue -> makeup -> limiter -> ana.
         * The limiter is the last stage before the analyser, so the scope
         * shows exactly what leaves the station. */
        hp.connect(glue);
        glue.connect(makeup);
        makeup.connect(limiter);
        limiter.connect(ana);
      } else {
        hp.connect(ana);
      }

      /* Sidechain pump: everything except the lead and the kick ride this
       * gain, ducked on every kick. Fast attack, curved release; the classic
       * pump without a compressor. Created before lp so wiring below is valid. */
      var duck = this.duck = ac.createGain();
      duck.gain.value = 1;
      duck.connect(bus);

      var lp = this.lp = ac.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 11000;
      lp.Q.value = 0.4;
      lp.connect(duck);

      var wet = this.wet = ac.createGain();
      wet.gain.value = 0.12;
      var dly = this.dly = ac.createDelay(1);
      dly.delayTime.value = Math.min(0.95, this.stepDur() * 3);
      var fb = this.fb = ac.createGain();
      fb.gain.value = 0.34;
      var lp2 = ac.createBiquadFilter();
      lp2.type = "lowpass";
      lp2.frequency.value = 3800;
      wet.connect(dly);
      dly.connect(fb);
      fb.connect(lp2);
      lp2.connect(dly);          // feedback: the echo repeats
      lp2.connect(bus);

      var bassBus = this.bassBus = ac.createGain();
      bassBus.gain.value = 0.9;
      var bassLp = this.bassLp = ac.createBiquadFilter();
      bassLp.type = "lowpass";
      bassLp.frequency.value = 780;
      bassLp.connect(bassBus);
      bassBus.connect(duck);      // bass ducks under the kick: the classic pump

      /* Vinyl bed for lo-fi tracks: filtered noise at a whisper, always on,
       * gain follows the genre. */
      var vinyl = this.vinyl = ac.createGain();
      vinyl.gain.value = 0;
      var vn = ac.createBufferSource();
      vn.buffer = noiseBuffer(ac);
      vn.loop = true;
      var vlp = ac.createBiquadFilter();
      vlp.type = "lowpass";
      vlp.frequency.value = 2000;
      vn.connect(vlp);
      vlp.connect(vinyl);
      vinyl.connect(bus);
      vn.start();
      this.w25 = pulseWave(ac, 0.25);
      this.w50 = pulseWave(ac, 0.5);
      this.w12 = pulseWave(ac, 0.125);
      this.saw = namedWave(ac, "saw");
      this.tri = namedWave(ac, "tri");
      this.bell = namedWave(ac, "bell");

      /* Dedicated lead tone path. Per-note pitch-dependent low-pass keeps
       * high pulse harmonics smooth without dulling the arp or drums. */
      var leadBus = this.leadBus = ac.createGain();
      leadBus.gain.value = 1;
      leadBus.connect(lp);

      /* Channel stability: these nodes sum mono and stereo voices. Pin them
       * to explicit stereo so the computed channel count never changes when
       * voices start or stop (that recompute clicks and logs the browser's
       * "channel count changes" warning, usually at track start). Mono
       * inputs are up-mixed to both channels instead. */
      var summing = [bus, duck, hp, lp, wet, lp2, bassBus, leadBus, vinyl];
      for (var sn = 0; sn < summing.length; sn++) {
        if ("channelCount" in summing[sn]) {
          summing[sn].channelCount = 2;
          summing[sn].channelCountMode = "explicit";
        }
      }
      return ac;
    },

    resume: function () {
      var self = this, ac = this.ctx, seq = ++this._resumeSeq;
      if (!ac) return Promise.resolve();
      if (ac.state === "running") {
        this.blocked = false;
        return Promise.resolve();
      }
      /* Autoplay rules: surface rejection instead of leaving a silent LIVE UI. */
      return ac.resume().then(function () {
        if (seq === self._resumeSeq && self.ctx === ac) self.blocked = false;
      }, function () {
        // A stop or retry makes this attempt obsolete; it must not cancel the new one.
        if (seq !== self._resumeSeq || self.ctx !== ac || !self.playing) return;
        self.blocked = true;
        self.stop();
        self.emit("blocked", self.state());
      });
    },

    /* --- scheduler ------------------------------------------------------- */

    stepDur: function () { return 60 / this.tempo / 4; },

    tick: function () {
      if (!this.playing || !this.ctx) return;
      var ac = this.ctx, dur = this.stepDur(), now = ac.currentTime;
      if (this.nextTime < now - 0.5) this.nextTime = now + 0.03;   // clock resync
      /* Radio mode: fade the last fadeBars bars, then change track. */
      var bar = Math.floor(this.stepIdx / STEPS);
      if (this.radio && bar >= this.trackEnd) {
        this.nextAt(this.nextTime);
        dur = this.stepDur();
        bar = 0;
      }
      if (this.radio && bar >= this.trackEnd - this.fadeBars) this.rampTrack(bar);
      this.syncEcho();
      var ahead = (typeof document !== "undefined" && document.hidden) ? BG_LOOKAHEAD : LOOKAHEAD;
      var guard = 0;
      while (this.nextTime < now + ahead && guard++ < 256) {
        // The lookahead can cross a track boundary. Switch here so old-track
        // notes are never scheduled past it and killed on the next wakeup.
        if (this.radio && this.stepIdx >= this.trackEnd * STEPS) {
          this.nextAt(this.nextTime);
          dur = this.stepDur();
          this.syncEcho();
        }
        if (this.stepIdx % STEPS === 0) this.writeBar(Math.floor(this.stepIdx / STEPS));
        this.playStep(this.plan, this.stepIdx % STEPS, this.nextTime, dur);
        this.stepIdx++;
        this.nextTime += dur;
      }
    },

    /* Crossfade ramp for the current track: 1 -> FADE_FLOOR over the fade
     * window, evaluated so the LAST bar before the boundary actually lands
     * on the floor (the previous +1-off-by-one left it at 25% while still
     * sounding, which made every incoming track seem louder). */
    rampTrack: function (bar) {
      var left = this.trackEnd - bar;           // bars remaining
      var f = FADE_FLOOR + (1 - FADE_FLOOR) * Math.max(0, Math.min(1, (left - 1) / this.fadeBars));
      if (this.bus) this.bus.gain.setTargetAtTime(f, this.ctx.currentTime, this.stepDur() * 2);
    },

    syncEcho: function () {
      if (!this.dly) return;
      var want = Math.min(0.95, this.stepDur() * 3);
      if (Math.abs(this.dly.delayTime.value - want) > 0.001) {
        this.dly.delayTime.setTargetAtTime(want, this.ctx.currentTime, 0.05);
      }
    },

    /* --- form ------------------------------------------------------------ */

    /* Section config lookup. The intro comes from the track's own flavour. */
    cfgOf: function (kind) {
      return kind === "intro" ? INTROS[this.song.intro] : SECTION[kind];
    },

    writeBar: function (bar) {
      var s = this.song;
      var start = Math.floor(bar / 8) * 8;
      if (start !== this.sectionStart) {
        this.sectionStart = start;
        var kind = bar === 0 ? "intro" : s.arrangement[(Math.floor(bar / 8) - 1) % s.arrangement.length];
        if (kind !== this.sectionKind) {
          this.sectionKind = kind;
          this.applySection();
        }
      }
      /* The chord chain walks one bar at a time - except the intro, which
       * holds the tonic so the opening establishes the key instead of
       * wandering. Bar 8 re-anchors on the tonic so the first lead phrase
       * starts where the motif was scored. */
      s.chordDeg = bar === 0 || bar % 8 === 0 ? 0 : nextChord(s.chordDeg || 0, this.rng, bar % 4);
      this.chordTrail.push(s.chordDeg);
      if (this.chordTrail.length > 4) this.chordTrail.shift();
      this.fill = bar % 8 === 7 && this.sectionKind !== "intro" && !!SECTION[this.sectionKind].fill;
      this.plan = this.planBar(bar);
    },

    planBar: function (bar) {
      var s = this.song, rng = this.rng, cfg = this.cfgOf(this.sectionKind);
      var deg = s.chordDeg || 0;
      var tones = chordTones(s.scale, deg, s.seventh);
      var plan = { bass: [], arp: [], lead: [], drums: [], pad: [], trem: [] };
      var i, oct;

      if (cfg.bass) {
        var bp = pick(rng, BASS_PATTERNS[cfg.bass]);
        for (i = 0; i < bp.length; i++) {
          var deg2 = (i === bp.length - 1 && chance(rng, 0.25)) ? deg + 2 : deg;
          oct = (bp.length > 2 && chance(rng, 0.15)) ? 12 : 0;
          plan.bass.push({
            pos: bp[i],
            n: 36 + s.root + scaleNote(s.scale, deg2) + oct,
            steps: (bp.length > 3 ? 3 : 7) * (chance(rng, 0.3) ? 1.3 : 1)
          });
        }
      }

      if (cfg.arp) {
        var rate = cfg.arp === "16th" ? 1 : 2;
        var shape = s.arpMode === "lift" ? [0, 1, 2, 1, 2, 1] : s.arpShape;
        /* The arp breathes with the bar: rises to the 3rd/5th on the back
         * half, drops back at the barline, with gentle ghost skips. */
        var lift = phraseArc(bar, 8);           // 0..1 through the phrase
        var skip = chance(rng, 0.5) ? 12 : 0;   // one octave colour per bar
        var last = -99;
        for (i = 0; i < STEPS; i += rate) {
          if (!chance(rng, Math.min(1, s.density * cfg.dens))) continue;
          var step = shape[(i / rate) % shape.length] % tones.length;
          /* Smooth voice leading: never jump more than an octave from the
           * previous arp note, fold into the arp band (below the lead). */
          var raw = 72 + s.root + cfg.oct + scaleNote(s.scale, deg + step) + skip;
          var an = foldRegister(raw, 60, 88);
          if (last > -90 && Math.abs(an - last) > 14) an = foldRegister(raw - 12, 60, 88);
          last = an;
          /* Accent the strong steps, soften off-beats: 0.5..1.0 velocity. */
          var vel = (i % 4 === 0 ? 1 : i % 2 === 0 ? 0.78 : 0.6) * (0.9 + lift * 0.2);
          plan.arp.push({
            pos: i,
            n: an,
            steps: rate * 0.85,
            vel: vel
          });
        }
      }

      if (cfg.lead) {
        /* Call and response: odd phrases the lead rests and the arp answers.
         * The gap shrinks as the phrase matures, so energy builds. */
        var phraseBar = bar % 8;
        var rest = s.callRsp && (phraseBar % 2 === 1);
        var prevNote = 0;
        var motif = s.motif;   // applyTake always installs one
        var lv = LEAD_VOICES[s.leadVoice] || LEAD_VOICES.square;
        /* Section-specific rhythm: sparse, full and fast now play distinct
         * rhythmic figures instead of slicing the same pattern. */
        var baseRh = cfg.lead === "sparse" ? motif.rhSparse :
          (cfg.lead === "fast" ? motif.rhFast : motif.rh);
        var rh = baseRh.slice();
        if (rest) rh = rh.slice(0, Math.max(2, Math.ceil(rh.length / 2)));
        /* Motif development: every phrase picks a treatment of the hook.
         * plain, inverted, colour-tone lean, or single-note mutation. */
        var dev = this.motifPos++ % 4;
        var mDeg = motif.deg, mLen = mDeg.length;
        /* Question and answer: the hook rises in the first half of the
         * phrase and settles in the second, so 8 bars breathe. */
        var arc = phraseBar < 4 ? 1 : -1;
        /* Each track keeps its own lead patch; contrasting phrases flip to its
         * alternate timbre instead of cycling every track through the same pulse. */
        var phraseWave = (dev === 2 || rest) ? lv.alt : lv.wave;
        var chordDegs = s.seventh ? [0, 2, 4, 6] : [0, 2, 4];
        for (i = 0; i < rh.length; i++) {
          var mIdx = i % mLen;
          var md = mDeg[mIdx];
          if (dev === 1) md = mDeg[0] * 2 - md;                // invert around motif anchor
          else if (dev === 2) md = md + (i % 2 ? 1 : -1);      // colour tone lean
          else if (dev === 3 && i === mIdx) md += arc;         // mutation leans with the arc
          var degAbs = deg + md - mDeg[0];                     // transpose onto chord
          if (dev === 0) degAbs = deg + md;
          /* Soft chord-tone landing: beat 1 / 3 snap to the nearest chord tone
           * (root, 3rd, 5th, 7th) instead of collapsing every bar onto the root. */
          if (rh[i] % 8 === 0) {
            var rel = degAbs - deg;
            var best = chordDegs[0], bestDist = 99, octShift = Math.floor(rel / s.scale.length) * s.scale.length;
            for (var c = 0; c < chordDegs.length; c++) {
              var cand = octShift + chordDegs[c];
              var dist = Math.abs(rel - cand);
              if (dist < bestDist) { bestDist = dist; best = cand; }
            }
            degAbs = deg + best;
          }
          if (arc < 0 && phraseBar === 7 && i === rh.length - 1) degAbs = deg;  // cadence at phrase end
          var note = foldRegister(72 + s.root + cfg.oct + lv.oct + scaleNote(s.scale, degAbs), 60, 91);
          var rawSteps = (i + 1 < rh.length ? Math.min(rh[i + 1] - rh[i], 6) : 4);
          var steps = Math.max(0.5, rawSteps * lv.gate);
          var notePan = s.leadPan === "center" ? 0 :
            (s.leadPan === "drift" ? Math.sin((bar * 4 + i) * 0.7) * 0.35 : (i % 2 ? 0.35 : -0.35));
          plan.lead.push({
            pos: rh[i],
            n: note,
            steps: steps,
            gain: (0.9 + rng() * 0.35) * cfg.lgain * lv.gain * (arc < 0 ? 0.92 : 1),
            /* Keep the thin 12.5% pulse in low phrases and quiet echoes,
             * but soften it when the primary melody climbs high. */
            wave: phraseWave === "w12" && note >= 84 ? "w25" : phraseWave,
            twin: s.unison && cfg.twin && s.leadVoice !== "flute" && s.leadVoice !== "bell",
            pan: notePan,
            /* Articulation follows the lead patch (slide probability + vibrato depth). */
            slideFrom: (prevNote && lv.slide > 0 && chance(rng, lv.slide)) ? prevNote : 0,
            vib: lv.vib > 0 && steps >= 2.5 ? lv.vib : 0
          });
          prevNote = note;
        }
        /* Note echo, the Famicom trick: the last lead note copied half a bar
         * later at half volume, into the silence. Quiet sections skip it. */
        if (cfg.echo && plan.lead.length && chance(this.crng, 0.4)) {
          var last = plan.lead[plan.lead.length - 1];
          var echoPos = last.pos + 8;
          if (echoPos < STEPS) {
            plan.lead.push({
              pos: echoPos, n: last.n, steps: 2, gain: last.gain * 0.45,
              wave: "w12", pan: -last.pan, slideFrom: 0, vib: false
            });
          }
        }
        /* Response: the arp answers the call phrase in the gap. */
        if (rest && plan.arp.length) {
          var ansDeg = deg + 7;   // answer lands on the fifth above
          for (i = 0; i < 2; i++) {
            plan.arp.push({
              pos: 12 + i * 2,
              n: foldRegister(72 + s.root + scaleNote(s.scale, ansDeg + (i === 1 ? 2 : 0)), 60, 88),
              steps: 2,
              vel: 0.9
            });
          }
        }
      }

      /* FT2 arpeggio trick: one held note cycling the chord tones fast,
     * the classic 047 effect. One per bar, on a strong step. Busy sections
     * skip it: the shimmer only has room where the mix is open. */
      if (cfg.lead && cfg.trem && chance(this.drng, 0.5)) {
        var tPos = pick(this.drng, [0, 8, 4]);
        plan.trem.push({
          pos: tPos,
          tones: [
            72 + s.root + tones[0],
            72 + s.root + tones[1],
            72 + s.root + tones[2]
          ],
          steps: 4
        });
      }

      /* Pad: a soft sustained chord under the section, one bar long.
       * Voice-led: each bar keeps the inversion that moves least from the
       * last one, so the pad glides instead of jumping octaves. */
      if (cfg.pad && s.pad) {
        var padRaw = tones.map(function (t) { return 60 + s.root + t; });
        var padVoiced = voiceLead(padRaw, this.lastPad, 60, 74);
        this.lastPad = padVoiced;
        plan.pad.push({
          pos: 0,
          tones: padVoiced,
          steps: STEPS,
          gain: s.padGain
        });
      }

      var hit = function (type, pos, vel) {
        if (pos >= 0 && pos < STEPS) plan.drums.push({ pos: pos, type: type, vel: vel });
      };
      for (i = 0; i < cfg.kick.length; i++) hit("kick", cfg.kick[i], 1);
      for (i = 0; i < cfg.snare.length; i++) hit("snare", cfg.snare[i], 1);
      for (i = 0; i < cfg.hat.length; i++) {
        hit("hat", cfg.hat[i], (cfg.hat.length > 8 ? 0.6 : s.hatVel) * (0.75 + this.drng() * 0.5));
      }
      for (i = 0; i < cfg.open.length; i++) hit("open", cfg.open[i], 0.7);
      /* Ghost notes: quiet in-between hits, the human feel. Sparse sections
       * skip them so the space stays open. */
      if (cfg.ghost) {
        for (i = 0; i < STEPS; i++) {
          if (!chance(this.drng, s.ghost)) continue;
          var r = this.drng();
          if (r < 0.4) hit("hat", i, s.hatVel * 0.6);
          else if (r < 0.7) hit("snare", i, 0.25);
          else hit("kick", i, 0.4);
        }
      }
      /* Sparkles: tiny high blips over the top. */
      if (cfg.lead && cfg.spark && s.sparkle) {
        var ns = 1 + Math.floor(this.crng() * 2);
        for (var sp = 0; sp < ns; sp++) {
          var sPos = 2 + 2 * Math.floor(this.crng() * 7);
          var sN = foldRegister(96 + s.root + scaleNote(s.scale, deg + 7 + Math.floor(this.crng() * 5)), 84, 108);
          plan.lead.push({ pos: sPos, n: sN, steps: 1, gain: 0.42, wave: "w12", pan: this.crng() < 0.5 ? -0.5 : 0.5 });
        }
      }
      if (this.fill) {
        for (i = 12; i < STEPS; i++) {
          plan.drums.push({ pos: i, type: "snare", vel: i === 12 ? 1 : 0.5 + (i - 12) * 0.16 });
          if (i === 14) plan.drums.push({ pos: i, type: "kick", vel: 0.9 });
          if (i === 15) plan.drums.push({ pos: 15, type: "open", vel: 0.8 });
        }
      }
      return plan;
    },

    playStep: function (plan, pos, t, sd) {
      if (!plan) return;
      var s = this.song;
      if (s.swing && pos % 2 === 1) t += sd * s.swing;
      var i;
      for (i = 0; i < plan.pad.length; i++) if (plan.pad[i].pos === pos) this.vPad(plan.pad[i], t, sd);
      for (i = 0; i < plan.trem.length; i++) if (plan.trem[i].pos === pos) this.vTrem(plan.trem[i], t, sd);
      for (i = 0; i < plan.bass.length; i++) if (plan.bass[i].pos === pos) this.vBass(plan.bass[i], t, sd);
      for (i = 0; i < plan.arp.length; i++) if (plan.arp[i].pos === pos) this.vTone(this.w25, plan.arp[i], t, sd, 0.08 * (plan.arp[i].vel || 1), -0.2, true, false);
      for (i = 0; i < plan.lead.length; i++) {
        if (plan.lead[i].pos !== pos) continue;
        var ln = plan.lead[i];
        this.vTone(this[ln.wave], ln, t, sd, 0.105 * ln.gain * (ln.twin ? 0.62 : 1), ln.pan, true, true);
        /* Detuned unison: the same line a few cents apart, chip chorus.
         * Each voice ducks so the pair sums to one lead. Busy sections set
         * twin false, so the sprint never doubles. */
        if (ln.twin) {
          var twin = { pos: ln.pos, n: ln.n, steps: ln.steps, gain: ln.gain, wave: ln.wave, pan: -ln.pan, slideFrom: ln.slideFrom, vib: ln.vib, cents: 9 };
          this.vTone(this[ln.wave], twin, t, sd, 0.105 * ln.gain * 0.62, twin.pan, true, true);
        }
      }
      for (i = 0; i < plan.drums.length; i++) if (plan.drums[i].pos === pos) this.vDrum(plan.drums[i], t);
    },

    applySection: function () {
      if (!this.ctx || !this.sectionKind) return;
      var cfg = this.cfgOf(this.sectionKind), t = this.ctx.currentTime;
      /* Slow morphs: sections blend like a DJ crossfade instead of jumping. */
      this.lp.frequency.setTargetAtTime(cfg.cut, t, 0.6);
      this.wet.gain.setTargetAtTime(cfg.wet, t, 0.8);
    },

    /* --- voices ---------------------------------------------------------- */

    /* Voice envelope. Optional shape {at, dec, sus, rel} varies attack/pluck/pad. */
    envelope: function (g, t, dur, peak, shape) {
      var at = shape ? shape.at : 0.006;
      var dec = Math.min(shape ? shape.dec : 0.12, Math.max(0.02, dur * 0.6));
      var rel = shape ? shape.rel : 0.02;
      var sus = Math.max(peak * (shape ? shape.sus : 0.45), 0.0001);
      var hold = t + Math.max(at + dec, dur - rel);
      var p = g.gain;
      p.setValueAtTime(0.0001, t);
      p.linearRampToValueAtTime(peak, t + at);
      p.exponentialRampToValueAtTime(sus, t + at + dec);
      p.setValueAtTime(sus, hold);
      p.exponentialRampToValueAtTime(0.0001, hold + rel);
      return hold + rel + 0.01;
    },

    vTone: function (wave, n, t, sd, peak, pan, send, isLead) {
      var ac = this.ctx;
      var osc = ac.createOscillator();
      osc.setPeriodicWave(wave);
      /* Fixed cents offset marks the unison twin; otherwise per-note detune
       * gives the track its pitch character. */
      if (n.cents) {
        osc.detune.value = n.cents;
      } else if (this.song.detune) {
        osc.detune.value = (this.rng() - 0.5) * 2 * this.song.detune;
      }
      /* Portamento: glide from the previous note, like a tracker slide. */
      var dur = n.steps * sd;
      if (n.slideFrom && n.slideFrom !== n.n) {
        osc.frequency.setValueAtTime(freq(n.slideFrom), t);
        osc.frequency.exponentialRampToValueAtTime(freq(n.n), t + Math.min(0.08, dur * 0.5));
      } else {
        osc.frequency.setValueAtTime(freq(n.n), t);
      }
      /* Shallow vibrato on held notes, depth set by the lead patch. */
      if (n.vib && !n.cents) {
        var vDepth = typeof n.vib === "number" ? n.vib : 10;
        for (var k = 0; 0.09 * k < dur - 0.1; k++) {
          osc.detune.setValueAtTime((k % 2 ? -vDepth : vDepth), t + 0.06 + 0.09 * k);
        }
      }
      var lv = isLead ? (LEAD_VOICES[this.song.leadVoice] || LEAD_VOICES.square) : null;
      var g = ac.createGain();
      var end = this.envelope(g, t, n.steps * sd, peak * (isLead ? highLeadGain(n.n) : 1), lv);
      osc.connect(g);
      var tail = g;
      if (isLead) {
        /* Per-note filtering avoids one high note changing the cutoff of a
         * simultaneous low lead or echo. Patch scales brightness and resonance. */
        var tone = ac.createBiquadFilter();
        tone.type = "lowpass";
        tone.frequency.setValueAtTime(highLeadCutoff(n.n) * lv.cut, t);
        tone.Q.value = lv.q;
        g.connect(tone);
        tail = tone;
      }
      if (pan) {
        var p = ac.createStereoPanner();
        p.pan.value = pan;
        tail.connect(p);
        tail = p;
      }
      tail.connect(isLead ? this.leadBus : this.lp);
      if (send) tail.connect(this.wet);
      osc.start(t);
      osc.stop(end);
      this.remember(osc, end);
      this.notes++;
    },

    vBass: function (n, t, sd) {
      var ac = this.ctx;
      var osc = ac.createOscillator();
      osc.setPeriodicWave(this[this.song.bassWave]);
      osc.frequency.value = freq(n.n);
      if (this.song.detune) osc.detune.value = (this.rng() - 0.5) * 2 * this.song.detune;
      var g = ac.createGain();
      var end = this.envelope(g, t, n.steps * sd, 0.21);
      osc.connect(g);
      g.connect(this.bassLp);
      osc.start(t);
      osc.stop(end);
      this.remember(osc, end);
      this.notes++;
    },

    /* FT2 arpeggio effect: one oscillator whose frequency cycles the chord
     * tones at ~40 Hz for its whole length. The classic keygen shimmer. */
    vTrem: function (n, t, sd) {
      var ac = this.ctx;
      var osc = ac.createOscillator();
      osc.setPeriodicWave(this.w25);
      var dur = n.steps * sd;
      var rate = 0.025, k = 0;
      for (var tt = t; tt < t + dur; tt += rate, k++) {
        osc.frequency.setValueAtTime(freq(n.tones[k % 3]), tt);
      }
      var g = ac.createGain();
      var p = g.gain;
      p.setValueAtTime(0.0001, t);
      p.linearRampToValueAtTime(0.05, t + 0.01);
      p.setValueAtTime(0.05, t + dur - 0.03);
      p.exponentialRampToValueAtTime(0.0001, t + dur + 0.01);
      var end = t + dur + 0.02;
      var pan = ac.createStereoPanner();
      pan.pan.value = -0.3;
      osc.connect(g); g.connect(pan);
      pan.connect(this.lp); pan.connect(this.wet);
      osc.start(t); osc.stop(end);
      this.remember(osc, end);
      this.notes++;
    },

    /* Pad: a triangle chord, slow attack, sent to the echo. Quiet by design. */
    vPad: function (n, t, sd) {
      var ac = this.ctx;
      for (var i = 0; i < n.tones.length; i++) {
        var osc = ac.createOscillator();
        osc.type = "triangle";
        osc.frequency.value = freq(n.tones[i]);
        if (this.song.detune) osc.detune.value = (i - 1) * this.song.detune;
        var g = ac.createGain();
        var p = g.gain;
        var dur = n.steps * sd;
        p.setValueAtTime(0.0001, t);
        p.linearRampToValueAtTime(n.gain, t + dur * 0.4);
        p.setValueAtTime(n.gain, t + dur * 0.8);
        p.exponentialRampToValueAtTime(0.0001, t + dur + 0.05);
        var end = t + dur + 0.06;
        osc.connect(g);
        g.connect(this.lp);
        g.connect(this.wet);
        osc.start(t);
        osc.stop(end);
        this.remember(osc, end);
      }
      this.notes += n.tones.length;
    },

    vDrum: function (d, t) {
      var ac = this.ctx;
      if (d.type === "kick") {
        var o = ac.createOscillator();
        o.type = "square";
        o.frequency.setValueAtTime(190, t);
        o.frequency.exponentialRampToValueAtTime(45, t + 0.075);
        var g = ac.createGain();
        g.gain.setValueAtTime(0.26 * d.vel + 0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
        o.connect(g);
        g.connect(this.lp);
        o.start(t);
        o.stop(t + 0.14);
        this.remember(o, t + 0.14);
        /* Sidechain: dip the bus on this kick, release by the next. Anchored
         * at now so a value read mid-release cannot step the level. */
        if (this.duck) {
          var now = ac.currentTime;
          this.duck.gain.cancelScheduledValues(now);
          this.duck.gain.setValueAtTime(this.duck.gain.value, now);
          this.duck.gain.linearRampToValueAtTime(0.72, t + 0.015);
          this.duck.gain.setTargetAtTime(1, t + 0.03, 0.09);
        }
      } else if (d.type === "snare") {
        var s = ac.createBufferSource();
        s.buffer = noiseBuffer(ac);
        s.loop = true;
        var hp = ac.createBiquadFilter();
        hp.type = "highpass";
        hp.frequency.value = 1400;
        var ng = ac.createGain();
        ng.gain.setValueAtTime(0.13 * d.vel + 0.0001, t);
        ng.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
        s.connect(hp); hp.connect(ng); ng.connect(this.lp);
        s.start(t); s.stop(t + 0.15);
        var body = ac.createOscillator();
        body.type = "triangle";
        body.frequency.value = 210;
        var bg = ac.createGain();
        bg.gain.setValueAtTime(0.065 * d.vel + 0.0001, t);
        bg.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
        body.connect(bg); bg.connect(this.lp);
        body.start(t); body.stop(t + 0.07);
        this.remember(s, t + 0.15);
        this.remember(body, t + 0.07);
      } else {
        var n2 = ac.createBufferSource();
        n2.buffer = noiseBuffer(ac);
        n2.loop = true;
        var bp = ac.createBiquadFilter();
        bp.type = "bandpass";
        bp.frequency.value = d.type === "open" ? 6800 : 8600;
        bp.Q.value = d.type === "open" ? 0.7 : 1.1;
        var hg = ac.createGain();
        var dur = d.type === "open" ? 0.19 : 0.035;
        hg.gain.setValueAtTime((d.type === "open" ? 0.115 : 0.13) * d.vel + 0.0001, t);
        hg.gain.exponentialRampToValueAtTime(0.001, t + dur);
        n2.connect(bp); bp.connect(hg);
        var pan = ac.createStereoPanner();
        pan.pan.value = ((t * 7) % 1) - 0.5;
        hg.connect(pan); pan.connect(this.lp);
        n2.start(t); n2.stop(t + dur + 0.01);
        this.remember(n2, t + dur + 0.01);
      }
      this.notes++;
    },

    /* Remember a scheduled node so we can cut it on a stop or a track change. */
    remember: function (node, until) {
      this._voices.push({ node: node, until: until });
      if (this._voices.length > 2000) {
        var now = this.ctx ? this.ctx.currentTime : 0;
        this._voices = this._voices.filter(function (v) { return v.until > now; });
      }
    },

    /* Silence everything still scheduled, within `time` seconds. */
    killVoices: function (time) {
      if (!this.ctx) { this._voices = []; return; }
      var now = this.ctx.currentTime, until = now + time;
      for (var i = 0; i < this._voices.length; i++) {
        try { this._voices[i].node.stop(until); } catch (e) { }
      }
      this._voices = [];
    }
  };

  Chipwave.create = function (o) { return new Chipwave(o); };
  Chipwave.SCALES = SCALES;
  Chipwave.GENRES = GENRES;
  Chipwave.VERSION = VERSION;

  return Chipwave;
});
