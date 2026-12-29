// Interactive preview: Ctrl+C stops the temporary tunnel and local server.
const { spawn, execFileSync } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");
const dir = path.join(process.env.LOCALAPPDATA, "ConnectLive", "bin");
const exe = path.join(dir, "cloudflared.exe");
const verify = "$s=Get-AuthenticodeSignature -LiteralPath $env:CONNECT_EXE; if($s.Status -ne 'Valid' -or $s.SignerCertificate.Subject -notmatch 'Cloudflare, Inc'){exit 1}";
function check(file) {
  execFileSync("powershell.exe", ["-NoProfile", "-Command", verify], {
    env: { ...process.env, CONNECT_EXE: file },
  });
}
try {
  if (!fs.existsSync(exe)) {
    fs.mkdirSync(dir, { recursive: true });
    const temp = path.join(dir, "download-" + process.pid + ".exe");
    console.log("Downloading Cloudflare Tunnel...");
    try {
      execFileSync("curl.exe", ["-fL", "--retry", "2", "--proto", "=https",
        "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe",
        "-o", temp], { stdio: "inherit" });
      check(temp);
      fs.renameSync(temp, exe);
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }
  check(exe);
} catch {
  console.error("Cloudflare Tunnel download or signature verification failed. No tunnel started.");
  process.exit(1);
}
if (process.argv.includes("--check")) {
  console.log("Cloudflare signature verified:", exe);
  process.exit(0);
}
execFileSync(process.execPath, ["node_modules/vite/bin/vite.js", "build"], {
  cwd: path.join(__dirname, "client"),
  env: { ...process.env, VITE_SERVER_URL: "/" },
  stdio: "inherit",
});
const tunnel = spawn(exe, [
  "tunnel", "--no-autoupdate", "--protocol", "http2", "--url", "http://127.0.0.1:5189",
]);
let preview, log = "";
function stop() {
  preview?.kill();
  tunnel.kill();
}
process.on("SIGINT", stop);
tunnel.on("exit", stop);
tunnel.on("error", console.error);
function output(chunk) {
  process.stderr.write(chunk);
  log = (log + chunk).slice(-8192);
  const url = log.match(/https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com\b/)?.[0];
  if (!url || preview) return;
  preview = spawn(process.execPath, ["server/preview.js", url], {
    cwd: __dirname, stdio: "inherit",
  });
  preview.on("exit", stop);
  preview.on("error", stop);
  console.log("\nConnectLive public URL:", url, "\nKeep this terminal open. Ctrl+C to stop.\n");
}
tunnel.stdout.on("data", output);
tunnel.stderr.on("data", output);
