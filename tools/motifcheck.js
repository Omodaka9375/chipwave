/* Motif quality sweep: score every seed's hook and print the distribution.
 * Run: node tools/motifcheck.js [count]
 */
"use strict";

var Chipwave = require("../chipwave.js");

var N = parseInt(process.argv[2] || "300", 10);
var scores = [];
for (var k = 0; k < N; k++) {
  var w = Chipwave.create({ seed: k });
  scores.push(require("../chipwave.js") && w.take);
}
/* take is the winner index; also pull the raw scoring distribution */
var mods = Chipwave;
var dist = {};
var bad = { leap: 0, monotone: 0, wide: 0, drone: 0 };
for (k = 0; k < N; k++) {
  var w2 = Chipwave.create({ seed: k });
  var m = w2.song.motif, deg = m.deg, scale = w2.song.scale;
  var worst = 0;
  for (var i = 1; i < deg.length; i++) {
    var semis = Math.abs(
      scaleNote(scale, deg[i]) - scaleNote(scale, deg[i - 1]));
    if (semis > 7) worst = Math.max(worst, semis);
  }
  if (worst > 7) bad.leap++;
  var lo = 1 / 0, hi = -1 / 0, dirs = 0, lastDir = 0;
  for (i = 0; i < deg.length; i++) {
    var p = scaleNote(scale, deg[i]);
    lo = Math.min(lo, p); hi = Math.max(hi, p);
    if (i) {
      var d = deg[i] - deg[i - 1];
      var dir = d > 0 ? 1 : d < 0 ? -1 : 0;
      if (dir !== 0 && lastDir !== 0 && dir !== lastDir) dirs++;
      if (dir) lastDir = dir;
    }
  }
  if (dirs === 0) bad.monotone++;
  if (hi - lo > 12) bad.wide++;
  if (hi - lo < 2) bad.drone++;
  dist[w2.take] = (dist[w2.take] || 0) + 1;
}
console.log("seeds checked:", N);
console.log(" motifs with an >7 semitone leap:", bad.leap);
console.log(" monotone motifs:", bad.monotone);
console.log(" wider than an octave:", bad.wide);
console.log(" drone-flat motifs:", bad.drone);
console.log(" winning takes:", JSON.stringify(dist));

function scaleNote(scale, d) {
  var n = scale.length;
  return scale[((d % n) + n) % n] + 12 * Math.floor(d / n);
}
