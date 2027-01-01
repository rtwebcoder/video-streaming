// Temporary HTTPS preview through localhost.run. Stop this process to close the link.
const { spawn, execFileSync } = require("node:child_process");
const path = require("node:path");
const port = Number(process.argv[2]) || 5190;

execFileSync(process.execPath, ["node_modules/vite/bin/vite.js", "build"], {
  cwd: path.join(__dirname, "client"),
  env: { ...process.env, VITE_SERVER_URL: "/" },
  stdio: "inherit",
});

const tunnel = spawn("ssh", [
  "-T",
  "-o", "BatchMode=yes",
  "-o", "StrictHostKeyChecking=accept-new",
  "-o", "ConnectTimeout=10",
  "-o", "ServerAliveInterval=30",
  "-o", "ExitOnForwardFailure=yes",
  "-R", `80:127.0.0.1:${port}`,
  "nokey@localhost.run",
], { stdio: ["ignore", "pipe", "pipe"] });

let preview;
let output = "";
function stop() {
  preview?.kill();
  tunnel.kill();
}
function onOutput(chunk) {
  process.stdout.write(chunk);
  output = (output + chunk.toString()).slice(-16384);
  const url = output.match(/https:\/\/[a-z0-9-]+\.app\.lhr\.life\b/)?.[0];
  if (!url || preview) return;
  preview = spawn(process.execPath, ["server/preview.js", url, String(port)], {
    cwd: __dirname,
    stdio: "inherit",
  });
  preview.on("exit", stop);
  preview.on("error", (error) => { console.error(error); stop(); });
  console.log("ConnectLive public URL:", url);
}
tunnel.stdout.on("data", onOutput);
tunnel.stderr.on("data", onOutput);
tunnel.on("exit", (code) => { stop(); process.exitCode = code || 1; });
tunnel.on("error", (error) => { console.error(error); stop(); });
process.on("SIGINT", stop);
