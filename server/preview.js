// Serve only the compiled app and Socket.IO through one temporary HTTPS origin.
const path = require("node:path");
const express = require("express");
const createServer = require("./index");
const origin = process.argv[2];
const port = Number(process.argv[3]) || 5189;
if (!/^https:\/\/(?:[a-z0-9-]+\.trycloudflare\.com|[a-z0-9-]+\.app\.lhr\.life|[a-z0-9-]+\.loca\.lt)$/.test(origin)) {
  throw new Error("Expected the exact HTTPS temporary tunnel origin");
}
process.env.CLIENT_URL = origin;
const { app, server } = createServer();
const dist = path.resolve(__dirname, "../client/dist");
app.use(express.static(dist));
app.get("/room/:code", (_, res) => res.sendFile(path.join(dist, "index.html")));
server.on("error", (error) => {
  console.error(`Could not bind the preview server to 127.0.0.1:${port}: ${error.message}`);
  process.exit(1);
});
server.listen(port, "127.0.0.1", () => {
  console.log(`ConnectLive preview listening on 127.0.0.1:${port}`);
});
