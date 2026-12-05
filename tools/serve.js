/* Minimal loopback static server for the demo. No dependencies.
 * Run: node tools/serve.js   then open http://localhost:8123/docs/
 */
"use strict";
var http = require("http");
var fs = require("fs");
var path = require("path");

var ROOT = path.join(__dirname, "..");
var PORT = process.env.PORT || 8123;

var MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".md": "text/markdown; charset=utf-8"
};

http.createServer(function (req, res) {
  var url;
  try {
    url = decodeURIComponent(req.url.split("?")[0]);
  } catch (e) {
    res.writeHead(400); return res.end("bad request");
  }
  if (url === "/" || url === "/docs/" || url === "/docs" || url === "/demo/" || url === "/demo") url = "/docs/index.html";
  var file = path.normalize(path.join(ROOT, url));
  var rel = path.relative(ROOT, file);
  if (rel === "" ? false : (rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel))) {
    res.writeHead(403); return res.end("forbidden");
  }
  fs.stat(file, function (serr, st) {
    if (!serr && st.isDirectory()) file = path.join(file, "index.html");
    fs.readFile(file, function (err, buf) {
      if (err) { res.writeHead(404); return res.end("not found: " + url); }
      res.writeHead(200, {
        "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream",
        "Cache-Control": "no-store"
      });
      res.end(buf);
    });
  });
}).listen(PORT, "127.0.0.1", function () {
  console.log("demo at http://localhost:" + PORT + "/docs/");
});
