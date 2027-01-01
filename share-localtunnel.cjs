// Temporary HTTPS preview. Keep this background process running to keep the link alive.
const { spawn, execFileSync } = require("node:child_process");
const net = require("node:net");
const path = require("node:path");

execFileSync(process.execPath, ["node_modules/vite/bin/vite.js", "build"], {
  cwd: path.join(__dirname, "client"),
  env: { ...process.env, VITE_SERVER_URL: "/" },
  stdio: "inherit",
});

function findFreePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

async function start() {
  const port = await findFreePort();
  // Reuse an installed CLI when supplied, avoiding a registry lookup on every restart.
  const installedCli = process.argv[2];
  const tunnel = spawn(installedCli ? process.execPath : "npx.cmd",
    installedCli ? [installedCli, "--port", String(port)] : ["--yes", "localtunnel", "--port", String(port)], {
    cwd: __dirname,
    shell: !installedCli,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let preview;
  let output = "";
  let stopped = false;
  function stop(code) {
    if (stopped) return;
    stopped = true;
    preview?.kill();
    tunnel.kill();
    if (typeof code === "number") process.exitCode = code;
  }
  function onOutput(chunk) {
    const text = chunk.toString();
    process.stdout.write(text);
    output = (output + text).slice(-4096);
    const url = output.match(/https:\/\/[a-z0-9-]+\.loca\.lt\b/)?.[0];
    if (!url || preview) return;
    preview = spawn(process.execPath, ["server/preview.js", url, String(port)], {
      cwd: __dirname,
      stdio: "inherit",
    });
    preview.on("exit", (code) => stop(code || 1));
    preview.on("error", (error) => { console.error(error); stop(1); });
    console.log("ConnectLive public URL:", url);
  }
  tunnel.stdout.on("data", onOutput);
  tunnel.stderr.on("data", onOutput);
  tunnel.on("exit", (code) => stop(code || 1));
  tunnel.on("error", (error) => { console.error(error); stop(1); });
  process.on("SIGINT", () => stop(0));
  process.on("SIGTERM", () => stop(0));
}

start().catch((error) => {
  console.error("Could not start the temporary tunnel:", error.message);
  process.exitCode = 1;
});
