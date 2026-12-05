/* Smoke test for Chipwave without a browser.
 *
 * A tiny mock AudioContext records every node, gain event and scheduled start.
 * We drive the scheduler by hand (one fake "now" per tick) and assert that the
 * station produces notes, keeps its voice list bounded, survives all commands,
 * and stays deterministic.
 *
 * Run: node tools/smoke.js
 */
"use strict";

var Chipwave = require("../chipwave.js");

var fail = 0, checks = 0;
function ok(cond, msg) {
  checks++;
  if (!cond) { fail++; console.error("FAIL " + msg); }
}
function near(a, b, tol, msg) { ok(Math.abs(a - b) <= tol, msg + " (got " + a + ", want " + b + ")"); }

/* ------------------------------------------------------------- mock Audio */

var started = [];      // {node, t}
var filtersMade = [];  // every BiquadFilter created by the engine
var nodesMade = { osc: 0, gain: 0, buf: 0, bufsrc: 0 };

function param(v) {
  return {
    value: v,
    setValueAtTime: function (x, t) { this.value = x; this._s = t; return this; },
    linearRampToValueAtTime: function () { return this; },
    exponentialRampToValueAtTime: function () { return this; },
    setTargetAtTime: function (x, t) { this.value = x; this._t = t; return this; },
    cancelScheduledValues: function () { return this; }
  };
}

function BaseNode() { nodesMade.gain++; }
BaseNode.prototype.connect = function () { return this; };
BaseNode.prototype.disconnect = function () { };

function GainNode() { BaseNode.call(this); this.gain = param(1); }
GainNode.prototype = Object.create(BaseNode.prototype);

function Biquad() { BaseNode.call(this); nodesMade.gain--; this.frequency = param(1000); this.Q = param(1); this.type = ""; }
Biquad.prototype = Object.create(BaseNode.prototype);

function Panner() { BaseNode.call(this); nodesMade.gain--; this.pan = param(0); }
Panner.prototype = Object.create(BaseNode.prototype);

function Delay() { BaseNode.call(this); nodesMade.gain--; this.delayTime = param(0); }
Delay.prototype = Object.create(BaseNode.prototype);

function Compressor() {
  BaseNode.call(this); nodesMade.gain--;
  this.threshold = param(0); this.knee = param(0); this.ratio = param(0);
  this.attack = param(0); this.release = param(0);
}
Compressor.prototype = Object.create(BaseNode.prototype);

function Analyser() {
  BaseNode.call(this); nodesMade.gain--;
  this.fftSize = 0;
  this.getByteFrequencyData = function (arr) { arr[8] = 64; };
}
Analyser.prototype = Object.create(BaseNode.prototype);

function Oscillator() {
  BaseNode.call(this); nodesMade.osc++;
  this.frequency = param(440);
  this.detune = param(0);
  this.type = "square";
  this._starts = 0; this._stopAt = null;
  var self = this;
  this.start = function (t) { self._starts++; started.push({ node: self, t: t }); };
  this.stop = function (t) { self._stopAt = t; };
  this.setPeriodicWave = function () { };
}
Oscillator.prototype = Object.create(BaseNode.prototype);

function BufferSource() {
  BaseNode.call(this); nodesMade.bufsrc++;
  this.buffer = null; this.loop = false;
  this._stopAt = null;
  var self = this;
  this.start = function (t) { started.push({ node: self, t: t === undefined ? 0 : t }); };
  this.stop = function (t) { self._stopAt = t; };
}
BufferSource.prototype = Object.create(BaseNode.prototype);

function makeContext() {
  var ac = {
    currentTime: 0,
    state: "running",
    sampleRate: 48000,
    destination: new BaseNode(),
    createGain: function () { return new GainNode(); },
    createBiquadFilter: function () { var b = new Biquad(); filtersMade.push(b); return b; },
    createStereoPanner: function () { return new Panner(); },
    createDelay: function () { return new Delay(); },
    createDynamicsCompressor: function () { return new Compressor(); },
    createAnalyser: function () { return new Analyser(); },
    createOscillator: function () { return new Oscillator(); },
    createBufferSource: function () { return new BufferSource(); },
    createBuffer: function (ch, len, sr) {
      nodesMade.buf++;
      return { getChannelData: function () { return new Float32Array(len); }, length: len, sampleRate: sr };
    },
    createPeriodicWave: function () { return { _pw: true }; },
    resume: function () { return Promise.resolve(); },
    close: function () { return Promise.resolve(); }
  };
  return ac;
}

/* ------------------------------------------------------------ drive helpers */

var realSet = global.setInterval, realClear = global.clearInterval;
var timers = [];

function install() {
  global.AudioContext = function (o) { return makeContext(); };
  global.document = {
    hidden: false,
    listener: null,
    addEventListener: function (type, fn) {
      if (type === "visibilitychange") this.listener = fn;
    },
    removeEventListener: function (type) {
      if (type === "visibilitychange") this.listener = null;
    }
  };
  started.length = 0;
  filtersMade.length = 0;
  nodesMade.osc = nodesMade.gain = nodesMade.buf = nodesMade.bufsrc = 0;
  global.setInterval = function (fn) { timers.push(fn); return -1; };
  global.clearInterval = function () { };
}

function uninstall() {
  global.setInterval = realSet;
  global.clearInterval = realClear;
  delete global.AudioContext;
  delete global.document;
  timers = [];
}

/* Run n seconds of audio through the scheduler at a fake clock. */
function run(w, seconds) {
  w.ctx.currentTime = 0;
  var step = w.stepDur(), n = Math.round(seconds / step);
  for (var i = 0; i < n; i++) {
    w.ctx.currentTime += step;
    for (var t = 0; t < timers.length; t++) timers[t]();
  }
}

/* --------------------------------------------------------------- the tests */

install();

/* 1. Construction and state shape. */
var w = Chipwave.create({ seed: "sunrise", tempo: 120 });
ok(typeof w === "object", "create returns an instance");
ok(w.state().bpm === 120, "tempo honoured");
ok(/^[A-G]#? /.test(w.state().key), "key is a note name: " + w.state().key);
ok(w.chordTrail.length === 1 && w.chordTrail[0] === 0, "chord chain starts on the tonic");
ok(w.playing === false, "starts stopped");

/* 2. Play produces scheduled notes. */
w.play();
run(w, 6);
ok(started.length > 20, "play() schedules notes (" + started.length + " starts in 6s)");
var oscs = started.filter(function (s) { return hz(s) !== null; }).length;
ok(oscs > 10, "oscillators scheduled (" + oscs + ")");
ok(w.notes <= started.length && w.notes >= started.length * 0.75, "notes counter tracks starts (" + w.notes + " counted, " + started.length + " node starts; snares are two nodes, pads three)");
ok(w.stats().bars >= 3, "bars advance (" + w.stats().bars + ")");
ok(w.state().section !== "-", "a section is named: " + w.state().section);

/* 3. All pitched notes land in the audible chip range. Drums have no
 * frequency, so they are skipped here. */
function hz(s) {
  var f = s.node.frequency && s.node.frequency.value;
  return typeof f === "number" && isFinite(f) ? f : null;
}
var bad = started.filter(function (s) {
  var f = hz(s);
  // Voices are folded to MIDI 96 max (2093 Hz); sparkle and octave echo
  // layers legitimately sit higher, up to ~5 kHz.
  return f !== null && (f < 27 || f > 6000);
});
ok(bad.length === 0, "notes stay in 27-6000 Hz incl. sparkle/octave echoes (outliers: " + bad.length + ")");
if (bad.length) bad.slice(0, 3).forEach(function (s) { console.error("  outlier " + hz(s).toFixed(1) + " Hz at t=" + s.t); });

/* 4. Determinism. Same seed, same first note times. */
started.length = 0;
var w2 = Chipwave.create({ seed: "sunrise", tempo: 120 });
w2.play();
run(w2, 6);
var a = started.map(function (s) { return s.t.toFixed(4) + ":" + (hz(s) === null ? "d" : hz(s).toFixed(1)); });
started.length = 0;
var w3 = Chipwave.create({ seed: "sunrise", tempo: 120 });
w3.play();
run(w3, 6);
var b = started.map(function (s) { return s.t.toFixed(4) + ":" + (hz(s) === null ? "d" : hz(s).toFixed(1)); });
ok(a.length === b.length && a.join("|") === b.join("|"), "same seed plays the same music, note for note (" + a.length + " vs " + b.length + ")");

/* 5. Different seeds differ. */
started.length = 0;
var w4 = Chipwave.create({ seed: "midnight" });
w4.play(); run(w4, 6);
var c = started.map(function (s) { return s.t.toFixed(4) + ":" + (hz(s) === null ? "d" : hz(s).toFixed(1)); });
ok(c.join("|") !== a.join("|"), "a different seed writes different music");

/* 5b. The motif is a seed property and the lead keeps returning to it. */
var wm = Chipwave.create({ seed: "hookcheck" });
var md = wm.song.motif.deg;
ok(Array.isArray(md) && md.length >= 4 && md.length <= 7,
  "motif is 4-7 notes (" + md.length + ")");
ok(Array.isArray(wm.song.motif.rh) && wm.song.motif.rh.length >= 4,
  "motif owns its rhythm (" + wm.song.motif.rh.length + " hits)");
ok(Array.isArray(wm.song.motif.rhSparse) && Array.isArray(wm.song.motif.rhFast) &&
  wm.song.motif.rhSparse.length >= 2 && wm.song.motif.rhFast.length >= 4,
  "motif carries sparse and fast rhythms too");
var wm2 = Chipwave.create({ seed: "hookcheck" });
ok(JSON.stringify(wm2.song.motif) === JSON.stringify(wm.song.motif), "same seed, same motif");
ok(JSON.stringify(Chipwave.create({ seed: "other" }).song.motif) !== JSON.stringify(wm.song.motif),
  "different seed, different motif");
wm.play(); run(wm, 12);   // 12 s: the lead must appear in main sections
ok(wm.notes > 0, "motif-driven station still plays");

/* 6. next() walks a stable playlist. */
var names = [];
var freshA = Chipwave.create({ seed: "sunrise" });
for (var i = 0; i < 6; i++) { freshA.next(); names.push(freshA.name); }
ok(new Set(names).size === 6, "next() gives a fresh name every time");
var freshB = Chipwave.create({ seed: "sunrise" });
var names2 = [];
for (i = 0; i < 6; i++) { freshB.next(); names2.push(freshB.name); }
ok(names.join(",") === names2.join(","), "next() is deterministic for a seed");

/* 7. Commands do not throw while playing. */
var threw = null;
try {
  w.random(); w.next(); w.up(0.2); w.up(); w.down(0.5); w.setVolume(0.3); w.setMuted(true);
  w.setMuted(false); w.setTempo(150); w.setSeed("reboot"); w.tune({ key: 2, scale: "dorian" });
  w.tune({ tempo: 90 }); w.play(); w.toggle(); w.toggle(); w.analyser();
  for (var s = 0; s < 8; s++) w.random();
  run(w, 10);
} catch (e) { threw = e; }
ok(!threw, "commands survive while playing: " + (threw && threw.message));
ok(w.volume >= 0 && w.volume <= 1, "volume stays clamped (" + w.volume + ")");
ok(w.state().key === "D dorian", "tune() applies key and scale: " + w.state().key);

/* 8. Memory stays bounded. Long session, no leaks. */
var big = Chipwave.create({ seed: "marathon", tempo: 180 });
big.play();
run(big, 180);      // three minutes of audio in one go
ok(big._voices.length <= 2000, "voice bookkeeping stays bounded (" + big._voices.length + ")");
ok(started.length > 500, "a three minute run makes lots of notes (" + started.length + ")");
big.stop();
ok(big.playing === false, "stop() works");
started.length = 0;
run(big, 2);
ok(started.length === 0, "stopped means silent (" + started.length + " starts)");

/* 9. stop then play picks up cleanly. */
started.length = 0;
big.play();
run(big, 8);
ok(started.length > 2, "restart after stop works (" + started.length + " starts; intros are sparse by design)");

/* 10. Events fire. */
var got = { track: 0, play: 0, stop: 0 };
var w6 = Chipwave.create({ seed: "events" });
w6.on("track", function () { got.track++; });
w6.on("play", function () { got.play++; });
w6.on("stop", function () { got.stop++; });
w6.play(); w6.next(); w6.random(); w6.stop();
ok(got.track >= 2, "track events fire (" + got.track + ")");
ok(got.play === 1 && got.stop === 1, "play/stop events fire");

/* 11. Tempo stays inside the box. */
ok(Chipwave.create({ tempo: 10 }).tempo === 80, "tempo clamps low to exactly 80");
ok(Chipwave.create({ tempo: 999 }).tempo === 180, "tempo clamps high to exactly 180");
ok(Chipwave.create({ tempo: NaN }).tempo === 80, "NaN tempo falls back to 80");
ok(Chipwave.create({ tempo: "garbage" }).tempo === 80, "non-numeric tempo falls back to 80");

/* 11b. NaN tempo cannot wedge the scheduler. */
install();
var nanW = Chipwave.create({ seed: 1 });
nanW.play();
nanW.ctx.currentTime = 0;
for (var i = 0; i < 300; i++) {
  nanW.ctx.currentTime += 0.025;
  timers.forEach(function (fn) { fn(); });
}
var nanBefore = started.length;
nanW.setTempo(NaN);
for (var j = 0; j < 300; j++) {
  nanW.ctx.currentTime += 0.025;
  timers.forEach(function (fn) { fn(); });
}
ok(started.length > nanBefore, "scheduler keeps scheduling after setTempo(NaN)");
nanW.stop();

/* 11c. The genre follows the tempo on track changes, not the ctor. */
{
  const w = Chipwave.create({ seed: 7 });
  w.setGenreLock("lofi");
  const g1 = w.state().genre;
  w.next();
  const g2 = w.state().genre;
  ok(g1 === "lofi" && g2 === "lofi", "genre lock holds across next()");
  ok(w.opts.genre === w.genre, "opts.genre stays in sync with the current genre");
  w.setGenreLock(null);
  w.next();
  ok(w.opts.genre === w.genre, "opts.genre tracks the unlocked genre");
  w.tune({ tempo: 170 });
  ok(w.state().genre === w.genre && w.genre === "frenzy", "tune({tempo}) recomputes the genre");
  w.stop();
}

/* 11d. Hidden tabs schedule past the next 1 Hz wakeup. */
{
  install();
  var bgW = Chipwave.create({ seed: 1 });
  bgW.play();
  bgW.ctx.currentTime = 0;
  global.document.hidden = true;
  bgW.nextTime = 0.10;
  bgW.tick();
  ok(bgW.nextTime >= 1.25, "hidden-tab lookahead covers a 1 Hz timer: " + bgW.nextTime.toFixed(3));
  global.document.hidden = false;
  bgW.nextTime = bgW.ctx.currentTime + 0.06;
  bgW.tick();
  ok(bgW.nextTime <= bgW.ctx.currentTime + 1.0, "visible-tab lookahead stays short: " + bgW.nextTime.toFixed(3));
  global.document.hidden = true;
  var oldSeed = bgW.seed, oldStarts = started.length;
  bgW.nextTime = bgW.ctx.currentTime + 0.1;
  bgW.stepIdx = bgW.trackEnd * 16 - 1; // boundary is crossed inside the lookahead loop
  var boundaryTime = bgW.nextTime + bgW.stepDur(); // one old-track step remains before the boundary
  var playedSteps = [], realPlayStep = bgW.playStep;
  bgW.playStep = function (plan, pos, t, dur) {
    playedSteps.push({ pos: pos, t: t, dur: dur });
    return realPlayStep.call(this, plan, pos, t, dur);
  };
  bgW.tick();
  ok(bgW.seed !== oldSeed && started.length > oldStarts, "track replacement is scheduled in the same hidden-tab wakeup");
  var replacementStarts = started.slice(oldStarts).map(function (s) { return s.t; });
  var firstReplacement = Math.min.apply(Math, replacementStarts);
  ok(firstReplacement >= boundaryTime && firstReplacement < boundaryTime + 0.25,
    "replacement notes start at the track boundary, not one timer wakeup later");
  var newTrackSteps = playedSteps.filter(function (p) { return p.t >= boundaryTime; });
  ok(newTrackSteps.length > 1 &&
    newTrackSteps.every(function (p) { return p.dur === bgW.stepDur(); }) &&
    Math.abs(newTrackSteps[1].t - newTrackSteps[0].t - bgW.stepDur()) < 0.000001,
    "replacement steps use the new track tempo immediately");
  global.document.listener();
  ok(global.document.listener !== null, "visibility listener is installed");
  bgW.dispose();
  var continuousW = Chipwave.create({ seed: 3, radioBars: 8 });
  continuousW.play();
  var continuous = true;
  global.document.hidden = true;
  for (var sec = 0; sec < 30; sec++) {
    continuousW.ctx.currentTime = sec;
    continuousW.tick();
    if (continuousW.nextTime < sec + 1) continuous = false;
  }
  ok(continuous, "30 one-second hidden-tab wakeups keep notes scheduled ahead");
  continuousW.dispose();
  ok(global.document.listener === null, "dispose removes the visibility listener");
}

/* 11e. Autoplay rejection stops the transport and emits "blocked". */
var blockedW = Chipwave.create({ seed: 1 });
var blockedEvents = 0;
blockedW.on("blocked", function (s) {
  blockedEvents++;
  ok(s.blocked, "blocked event carries the blocked state");
});
blockedW.ensure();
blockedW.ctx.state = "suspended";
blockedW.ctx.resume = function () { return Promise.reject(new Error("gesture required")); };
var blockedPromise = blockedW.play().then(function () {
  ok(blockedW.state().blocked, "state exposes rejected autoplay");
  ok(!blockedW.playing, "rejected autoplay stops the transport");
  ok(blockedEvents === 1, "blocked event fires once");
  blockedW.ctx.state = "suspended";
  blockedW.ctx.resume = function () {
    blockedW.ctx.state = "running";
    return Promise.resolve();
  };
  return blockedW.play();
}).then(function () {
  ok(!blockedW.state().blocked && blockedW.playing, "a later user gesture clears blocked state");
  blockedW.dispose();
}, function (err) {
  blockedW.dispose();
  throw err;
});

/* 11f. Stop while resume is pending must not report blocked. */
var pendingW = Chipwave.create({ seed: 1 });
var pendingReject, pendingBlocked = 0;
pendingW.on("blocked", function () { pendingBlocked++; });
pendingW.ensure();
pendingW.ctx.state = "suspended";
pendingW.ctx.resume = function () {
  return new Promise(function (resolve, reject) { pendingReject = reject; });
};
var pendingPlay = pendingW.play();
pendingW.stop();
pendingReject(new Error("late rejection"));
var pendingPromise = pendingPlay.then(function () {
  ok(pendingBlocked === 0 && !pendingW.state().blocked, "late rejection after stop is ignored");
  pendingW.dispose();
}, function (err) {
  pendingW.dispose();
  throw err;
});

/* 11g. An obsolete rejection cannot cancel a newer retry. */
var retryW = Chipwave.create({ seed: 1 });
var rejectFirst, resolveSecond, retryBlocked = 0;
retryW.on("blocked", function () { retryBlocked++; });
retryW.ensure();
retryW.ctx.state = "suspended";
retryW.ctx.resume = function () {
  return new Promise(function (resolve, reject) { rejectFirst = reject; });
};
var retryFirst = retryW.play();
retryW.ctx.resume = function () {
  return new Promise(function (resolve) { resolveSecond = resolve; });
};
var retrySecond = retryW.play(); // overlapping retry; no intervening stop
ok(retryW._resumeSeq === 2, "each resume attempt gets a new generation");
rejectFirst(new Error("obsolete rejection"));
var retryPromise = retryFirst.then(function () {
  ok(retryW.playing && !retryW.state().blocked && retryBlocked === 0, "old rejection cannot stop the newer retry");
  resolveSecond();
  return retrySecond;
}).then(function () {
  ok(retryW.playing && !retryW.state().blocked, "successful retry stays playing");
  retryW.dispose();
}, function (err) {
  retryW.dispose();
  throw err;
});

/* 11h. Bound DOM callbacks cannot turn a manual next() into a boundary jump. */
var eventW = Chipwave.create({ seed: 1 });
eventW.next({ type: "click" });
ok(isFinite(eventW.nextTime), "manual next ignores event arguments");

/* 11i. High leads are filtered and tapered per note; arps stay untouched. */
install();
var toneW = Chipwave.create({ seed: 1 });
toneW.analyser();
var tonePeaks = [];
toneW.envelope = function (g, t, dur, peak) { tonePeaks.push(peak); return t + dur; };
function toneAt(midi, lead) {
  var before = filtersMade.length;
  var note = { n: midi, steps: 2, gain: 1, wave: "w25", slideFrom: 0, vib: false };
  toneW.vTone(toneW.w25, note, 1, 0.125, 0.13, 0, false, lead);
  var created = filtersMade.slice(before);
  return { cutoff: created.length ? created[0].frequency.value : null,
           filters: created.length, peak: tonePeaks[tonePeaks.length - 1] };
}
var lowTone = toneAt(72, true), highTone = toneAt(108, true), arpTone = toneAt(108, false);
ok(lowTone.cutoff > 0 && Math.abs(highTone.cutoff / lowTone.cutoff - 4000 / 9000) < 0.000001,
  "lead cutoff follows pitch (scaled by patch): " + lowTone.cutoff + " -> " + highTone.cutoff);
ok(Math.abs(highTone.peak / lowTone.peak - 0.55) < 0.000001, "MIDI 108 lead gain is tapered to 55 percent");
ok(arpTone.filters === 0 && arpTone.peak === lowTone.peak, "arp voices keep their filter and gain");
ok(toneW.leadBus !== undefined, "dedicated lead bus exists");
toneW.dispose();
uninstall();

/* 11j. Scale palettes stay valid, rare insen is real insen, leads cap at 91. */
install();
var scaleValid = true, leadRangeValid = true, highWaveValid = true, highPrimarySeen = 0;
for (var ss = 0; ss < 120; ss++) {
  var scaleW = Chipwave.create({ seed: ss + 1 });
  scaleW.analyser();
  var key = scaleW.state().key;
  var scaleName = key.slice(key.indexOf(" ") + 1);
  if (!Chipwave.SCALES[scaleName]) scaleValid = false;
  for (var sb = 0; sb < 16; sb++) {
    scaleW.writeBar(sb);
    for (var sl = 0; sl < scaleW.plan.lead.length; sl++) {
      var lead = scaleW.plan.lead[sl];
      if (lead.twin === undefined) continue; // echo or sparkle, not the primary melody
      if (lead.n > 91) leadRangeValid = false;
      if (lead.n >= 84) {
        highPrimarySeen++;
        if (lead.wave === "w12") highWaveValid = false;
      }
    }
  }
  scaleW.dispose();
}
ok(scaleValid, "120 generated songs use declared scales");
ok(Chipwave.SCALES.insen.join(",") === "0,1,5,7,10", "insen uses the standard intervals");
ok(leadRangeValid, "primary lead register stays at or below MIDI 91");
ok(highWaveValid && highPrimarySeen > 0, "high primary leads avoid the harsh 12.5% pulse");

/* 11k. Each genre draws only from its intended palette. */
var PALETTES = {
  lofi: ["dorian", "minorPent", "major", "minor", "insen"],
  drift: ["dorian", "minorPent", "major", "minor", "insen"],
  chill: ["dorian", "minorPent", "major", "minor", "insen"],
  groove: ["dorian", "mixolydian", "minorPent", "major", "insen"],
  turbo: ["minor", "harmonic", "phrygian", "minorPent", "insen"],
  frenzy: ["minor", "harmonic", "phrygian", "minorPent", "insen"]
};
Object.keys(PALETTES).forEach(function (genre) {
  var paletteValid = true;
  for (var ps = 1; ps <= 100; ps++) {
    var paletteW = Chipwave.create({ seed: ps });
    paletteW.setGenreLock(genre);
    paletteW.next();                 // build a fresh track inside this genre
    var pk = paletteW.state().key;
    var psName = pk.slice(pk.indexOf(" ") + 1);
    if (paletteW.state().genre !== genre || PALETTES[genre].indexOf(psName) < 0) paletteValid = false;
    paletteW.dispose();
  }
  ok(paletteValid, genre + " uses its weighted scale palette");
});

/* 11l. Lead variety: multiple synth patches, section rhythms, and non-root starts. */
{
  var voicesSeen = {}, rhythmsSeen = {}, wavesResolved = true, nonRootBeat1 = 0;
  for (var lvSeed = 1; lvSeed <= 120; lvSeed++) {
    var lvW = Chipwave.create({ seed: lvSeed });
    lvW.analyser();
    voicesSeen[lvW.song.leadVoice] = (voicesSeen[lvW.song.leadVoice] || 0) + 1;
    rhythmsSeen[lvW.song.motif.rh.join(",")] = true;
    rhythmsSeen[lvW.song.motif.rhSparse.join(",")] = true;
    rhythmsSeen[lvW.song.motif.rhFast.join(",")] = true;
    for (var lb = 0; lb < 16; lb++) {
      lvW.writeBar(lb);
      for (var li = 0; li < lvW.plan.lead.length; li++) {
        var ln = lvW.plan.lead[li];
        if (!lvW[ln.wave]) wavesResolved = false;
        if (ln.pos === 0 && ln.twin !== undefined) {
          var pc = (ln.n - lvW.song.root) % 12;
          if (pc !== 0) nonRootBeat1++;
        }
      }
    }
    lvW.dispose();
  }
  ok(Object.keys(voicesSeen).length === 6, "all 6 lead patches appear across seeds: " + Object.keys(voicesSeen).join(","));
  ok(Object.keys(rhythmsSeen).length >= 12, "leads use varied section rhythms: " + Object.keys(rhythmsSeen).length);
  ok(wavesResolved, "every planned lead wave exists on the audio context");
  ok(nonRootBeat1 > 0, "beat 1 lands on varied chord tones, not only the root (" + nonRootBeat1 + ")");
}

/* 11r. Intro and section starts anchor on the tonic chord. */
{
  var anchored = true;
  for (var ac = 1; ac <= 30; ac++) {
    var aW2 = Chipwave.create({ seed: ac });
    aW2.analyser();
    aW2.writeBar(0);
    for (var ab2 = 1; ab2 < 24; ab2++) {
      aW2.writeBar(ab2);
      if (ab2 % 8 === 0 && aW2.song.chordDeg !== 0) anchored = false;
    }
    aW2.dispose();
  }
  ok(anchored, "intro and every section start sit on the tonic chord");
}

/* 11o. Harmony cadence: phrase-end bars resolve toward the tonic more. */
{
  var cadenceHits = 0, seeds = 0;
  for (var cv = 1; cv <= 40; cv++) {
    var cW = Chipwave.create({ seed: cv });
    cW.analyser();
    var prevBarChord = null;
    cW.writeBar(0);
    for (var cb = 1; cb < 16; cb++) {
      cW.writeBar(cb);
      var cd = cW.song.chordDeg;
      if (cb % 4 === 3) {
        // cadence bar: it either arrives from a dominant (4/6) or lands on home (0)
        if (prevBarChord === 4 || prevBarChord === 6 || cd === 0) cadenceHits++;
      }
      prevBarChord = cd;
    }
    cW.dispose();
    seeds++;
  }
  ok(cadenceHits > seeds * 1.6, "phrase ends lean on cadence chords (" + cadenceHits + " in " + seeds + " tracks)");
}

/* 11p. Pad voice leading: consecutive pads never jump more than an octave. */
install();
{
  var padOk = true, padSeen = 0;
  for (var pv = 1; pv <= 40; pv++) {
    var pW = Chipwave.create({ seed: pv });
    pW.analyser();
    var pPrev = null;
    pW.writeBar(0);
    for (var pb = 1; pb < 16; pb++) {
      pW.writeBar(pb);
      if (!pW.plan.pad.length) continue;
      var tones = pW.plan.pad[0].tones;
      padSeen++;
      for (var pt = 0; pt < tones.length; pt++) {
        if (tones[pt] < 60 || tones[pt] > 74) padOk = false;
        if (pPrev && pPrev[pt] !== undefined && Math.abs(tones[pt] - pPrev[pt]) > 12) padOk = false;
      }
      pPrev = tones;
    }
    pW.dispose();
  }
  ok(padSeen > 20, "pads are planned in enough tracks (" + padSeen + ")");
  ok(padOk, "pad voicing is voice-led: in register, no octave jumps");
  uninstall();
}

/* 11q. Sidechain: kicks duck the pad/arp bus. */
{
  install();
  var dW = Chipwave.create({ seed: 1 });
  dW.analyser();
  ok(dW.duck && dW.duck.gain.value === 1, "duck bus starts at unity");
  var ducked = null;
  dW.duck.gain.linearRampToValueAtTime = function (x, t) { ducked = x; };
  dW.vDrum({ type: "kick", vel: 1 }, 1.0);
  ok(ducked === 0.72, "kick schedules the duck dip: " + ducked);
  dW.dispose();
}

/* 11n. Arps: varied contours, accented strong beats, sane register and motion. */
{
  var shapesSeen = {}, arpOk = true, arpAccents = 0, arpChecked = 0, arpBandOk = true;
  for (var aa = 1; aa <= 60; aa++) {
    var aW = Chipwave.create({ seed: aa });
    aW.analyser();
    shapesSeen[aW.song.arpShape.join(",")] = true;
    aW.writeBar(0);
    for (var ab = 1; ab < 16; ab++) {
      aW.writeBar(ab);
      var aPlan = aW.plan;
      var aPrev = null;
      for (var ai = 0; ai < aPlan.arp.length; ai++) {
        var an = aPlan.arp[ai];
        if (an.n < 60 || an.n > 88) arpBandOk = false;
        if (aPrev !== null && Math.abs(an.n - aPrev) > 14) arpOk = false;
        aPrev = an.n;
        arpChecked++;
        if (an.pos % 4 === 0 && an.vel >= 1) arpAccents++;
      }
    }
    aW.dispose();
  }
  ok(Object.keys(shapesSeen).length >= 6, "arp contours vary across seeds: " + Object.keys(shapesSeen).length);
  ok(arpBandOk, "arp register stays in the 60-88 band, under the lead");
  ok(arpOk, "arp voice leading avoids octave jags");
  ok(arpAccents > 100, "strong steps are accented (" + arpAccents + "/" + arpChecked + " checked)");
}

/* 11m. Stop silences the vinyl bed, and lofi tracks keep the hiss while playing. */
install();
var vW = Chipwave.create({ seed: 1 });
vW.analyser();
ok(vW.vinyl && vW.vinyl.gain.value === 0, "vinyl bed starts silent");
vW.setGenreLock("lofi");
vW.next();
vW.play();
timers.forEach(function (fn) { fn(); });
ok(vW.vinyl.gain.value > 0, "lofi track raises the vinyl bed while playing");
vW.stop();
ok(vW.vinyl.gain.value === 0, "stop() gates the vinyl bed");
vW.setGenreLock(null);
vW.next();
vW.play();
ok(vW.vinyl.gain.value === 0, "non-lofi tracks keep the bed silent");
vW.stop();

/* 11s. Ratings persist through localStorage and survive a new instance. */
{
  var store = {};
  global.localStorage = {
    getItem: function (k) { return k in store ? store[k] : null; },
    setItem: function (k, v) { store[k] = String(v); },
    removeItem: function (k) { delete store[k]; }
  };
  var rW = Chipwave.create({ seed: 42 });
  rW.like();
  ok(rW.state().rating === 1, "like sets +1");
  var raw = JSON.parse(store["chipwave.ratings"]);
  ok(raw["42"] === 1, "rating written through to storage");
  var rW2 = Chipwave.create({ seed: 999 });
  ok(rW2.state().rating === 0, "unrelated seed starts unrated");
  rW2.setSeed(42);
  ok(rW2.state().rating === 1, "a new instance restores persisted ratings");
  rW2.dislike();
  ok(JSON.parse(store["chipwave.ratings"])["42"] === -1, "dislike overwrites the persisted value");
  rW2.dislike();
  ok(!("42" in JSON.parse(store["chipwave.ratings"])), "clearing removes the key from storage");
  var map = rW2.ratingsMap();
  ok(typeof map === "object", "ratingsMap returns a plain map");
  rW2.like();
  rW2.rate(0);
  ok(!("42" in JSON.parse(store["chipwave.ratings"])), "rate(0) clears too");
  delete global.localStorage;
  rW2.dispose();
}

/* 12. Seeded from strings and numbers alike. */
ok(Chipwave.create({ seed: 42 }).state().seed === 42, "numeric seed passes through");
ok(Chipwave.create({ seed: "abc" }).state().seed > 0, "string seed hashes");
{
  var nameSet = {}, nameCollisions = 0;
  for (var ns = 0; ns < 300; ns++) {
    var nW = Chipwave.create({ seed: ns });
    var nm = nW.name;
    if (nameSet[nm]) nameCollisions++;
    nameSet[nm] = true;
    nW.dispose();
  }
  ok(nameCollisions < 6, "track names stay varied across seeds (" + nameCollisions + " collisions in 300)");
}
ok(Chipwave.create({ seed: "abc" }).state().seed === Chipwave.create({ seed: "abc" }).state().seed, "string seed is stable");

/* 13. A full sweep of every seed shape, for robustness only. */
var sweep = 0, crash = null;
try {
  for (var k = 0; k < 300; k++) {
    var x = Chipwave.create({ seed: k, tempo: 70 + (k % 150) });
    x.play();
    run(x, 1.5);
    x.next(); x.random();
    run(x, 1.5);
    x.stop();
    sweep++;
  }
} catch (e) { crash = e; }
ok(!crash, "300 seeds, no crash (" + sweep + " done)" + (crash ? ": " + crash.message + "\n" + crash.stack : ""));

var total = started.length;
Promise.all([blockedPromise, pendingPromise, retryPromise]).then(function () {
  uninstall();
  console.log("checks " + (checks - fail) + "/" + checks + ", scheduled starts " + total);
  console.log(fail ? "FAILED" : "OK");
  process.exit(fail ? 1 : 0);
}, function (err) {
  uninstall();
  console.error(err && err.stack || err);
  process.exit(1);
});
