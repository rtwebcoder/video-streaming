const { spawn } = require("node:child_process");
const path = require("node:path");

async function start() {
  const backend = process.argv[2] === "server";
  if (backend) require("./server/node_modules/dotenv").config({ quiet: true });
  const url = backend
    ? "http://localhost:" + (process.env.PORT || 5000) + "/health"
    : "http://localhost:5173/";
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
    const body = await response.text();
    const matches = backend
      ? JSON.parse(body).ok === true &&
        response.headers.get("access-control-allow-origin") ===
          (process.env.CLIENT_URL || "http://localhost:5173")
      : body.includes("<title>ConnectLive");
    if (response.ok && matches) {
      console.log("ConnectLive is already running: " + url);
      return;
    }
  } catch {
    // No matching server. Let Node or Vite report any actual port conflict.
  }
  const args = backend
    ? ["--watch", "index.js"]
    : [path.resolve("node_modules/vite/bin/vite.js"), "--strictPort"];
  const child = spawn(process.execPath, [...args, ...process.argv.slice(3)], { stdio: "inherit" });
  child.on("exit", (code) => { process.exitCode = code ?? 0; });
}
start();
