// Serve only the compiled app and Socket.IO through one temporary HTTPS origin.
const path = require("node:path");
const express = require("express");
const fs = require("node:fs");
const { gzipSync } = require("node:zlib");
const createServer = require("./index");
const origin = process.argv[2];
const port = Number(process.argv[3]) || 5189;
if (!/^https:\/\/(?:[a-z0-9-]+\.trycloudflare\.com|[a-z0-9-]+\.app\.lhr\.life|[a-z0-9-]+\.loca\.lt)$/.test(origin)
  && !/^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/.test(origin)) {
  throw new Error("Expected an exact HTTPS temporary tunnel or loopback HTTP origin");
}
process.env.CLIENT_URL = origin;
const { app, server } = createServer();
const dist = path.resolve(__dirname, "../client/dist");
// Compress the built text assets once so temporary tunnels transfer less data.
const compressedAssets = new Map();
for (const name of fs.readdirSync(path.join(dist, "assets"))) {
  if (!/\.(js|css)$/.test(name)) continue;
  compressedAssets.set("/assets/" + name, {
    type: path.extname(name),
    body: gzipSync(fs.readFileSync(path.join(dist, "assets", name))),
  });
}
app.use((req, res, next) => {
  const asset = compressedAssets.get(req.path);
  if (!asset || !["GET", "HEAD"].includes(req.method)) return next();
  res.vary("Accept-Encoding");
  if (!req.acceptsEncodings("gzip")) return next();
  res.type(asset.type);
  res.set("Content-Encoding", "gzip");
  res.set("Cache-Control", "public, max-age=31536000, immutable");
  res.send(asset.body);
});
app.use(express.static(dist));
app.get("/room/:code", (_, res) => res.sendFile(path.join(dist, "index.html")));
server.on("error", (error) => {
  console.error(`Could not bind the preview server to 127.0.0.1:${port}: ${error.message}`);
  process.exit(1);
});
server.listen(port, "127.0.0.1", () => {
  console.log(`ConnectLive preview listening on 127.0.0.1:${port}`);
});
