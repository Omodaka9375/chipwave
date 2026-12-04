/* Density probe: writes per-bar event counts per section to stdout.
 * Run: node tools/density.js <seed> <bars>
 */
"use strict";

var Chipwave = require("../chipwave.js");

/* Minimal AudioContext mock (same shape as smoke.js). */
function param(v) {
  return { value: v, setValueAtTime: function () { return this; }, linearRampToValueAtTime: function () { return this; }, exponentialRampToValueAtTime: function () { return this; }, setTargetAtTime: function () { return this; } };
}
function node() { return { connect: function () { return this; } }; }
global.AudioContext = function () {
  return Object.assign(node(), {
    currentTime: 0, state: "running", sampleRate: 48000, destination: node(),
    createGain: function () { var n = node(); n.gain = param(1); return n; },
    createBiquadFilter: function () { var n = node(); n.frequency = param(1000); n.Q = param(1); n.type = ""; return n; },
    createStereoPanner: function () { var n = node(); n.pan = param(0); return n; },
    createDelay: function () { var n = node(); n.delayTime = param(0); return n; },
    createDynamicsCompressor: function () { var n = node(); n.threshold = param(0); n.knee = param(0); n.ratio = param(0); n.attack = param(0); n.release = param(0); return n; },
    createAnalyser: function () { var n = node(); n.fftSize = 0; n.getByteFrequencyData = function () { }; return n; },
    createOscillator: function () { var n = node(); n.frequency = param(440); n.detune = param(0); n.type = ""; n.setPeriodicWave = function () { }; n.start = function () { }; n.stop = function () { }; return n; },
    createBufferSource: function () { var n = node(); n.buffer = null; n.loop = false; n.start = function () { }; n.stop = function () { }; return n; },
    createBuffer: function (c, l) { return { getChannelData: function () { return new Float32Array(l); } }; },
    createPeriodicWave: function () { return {}; },
    resume: function () { return Promise.resolve(); }
  });
};

var seed = process.argv[2] || "density";
var BARS = parseInt(process.argv[3] || "32", 10);
/* Keep node from hanging on the scheduler timer. */
var realInterval = global.setInterval;
global.setInterval = function () { return -1; };
global.clearInterval = function () { };
var w = Chipwave.create({ seed: seed });
w.play();
global.setInterval = realInterval;
var counts = {};
for (var b = 0; b < BARS; b++) {
  /* Advance the audio clock one bar so the scheduler walks forward. */
  for (var s = 0; s < 16; s++) {
    w.ctx.currentTime += w.stepDur();
    w.tick();
  }
  var p = w.plan; if (!p) continue;
  var n = p.drums.length + p.bass.length + p.arp.length + p.lead.length + p.pad.length + p.trem.length;
  var k = w.sectionKind + "(b" + (b % 8) + ")";
  counts[k] = (counts[k] || 0) + "," + n;
}
console.log("seed", seed, " bars", BARS);
Object.keys(counts).forEach(function (k) { console.log(k.padEnd(14), counts[k].slice(1)); });
