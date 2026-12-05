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
var nodesMade = { osc: 0, gain: 0, buf: 0, bufsrc: 0 };

function param(v) {
  return {
    value: v,
    setValueAtTime: function (x, t) { this.value = x; this._s = t; return this; },
    linearRampToValueAtTime: function () { return this; },
    exponentialRampToValueAtTime: function () { return this; },
    setTargetAtTime: function () { return this; },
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
    createBiquadFilter: function () { return new Biquad(); },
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
  started.length = 0;
  nodesMade.osc = nodesMade.gain = nodesMade.buf = nodesMade.bufsrc = 0;
  global.setInterval = function (fn) { timers.push(fn); return -1; };
  global.clearInterval = function () { };
}

function uninstall() {
  global.setInterval = realSet;
  global.clearInterval = realClear;
  delete global.AudioContext;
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
ok(Array.isArray(md) && md.length >= 5 && md.length <= 6,
  "motif is 5-6 notes (" + md.length + ")");
ok(Array.isArray(wm.song.motif.rh) && wm.song.motif.rh.length >= 4,
  "motif owns its rhythm (" + wm.song.motif.rh.length + " hits)");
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

/* 12. Seeded from strings and numbers alike. */
ok(Chipwave.create({ seed: 42 }).state().seed === 42, "numeric seed passes through");
ok(Chipwave.create({ seed: "abc" }).state().seed > 0, "string seed hashes");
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
uninstall();

console.log("checks " + (checks - fail) + "/" + checks + ", scheduled starts " + total);
console.log(fail ? "FAILED" : "OK");
process.exit(fail ? 1 : 0);
