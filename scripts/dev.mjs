#!/usr/bin/env node
// One command to run the whole app locally:   npm run dev
// Starts the API (:4000) and the web app (:5173) together, prefixes their
// output, and stops both on Ctrl+C or when either one exits.
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const isWindows = process.platform === "win32";

const processes = [
  { label: "api", args: ["run", "dev", "--workspace", "backend"] },
  { label: "web", args: ["run", "dev", "--workspace", "frontend"] }
].map(({ label, args }) => {
  const child = spawn("npm", args, { cwd: root, shell: isWindows, stdio: ["ignore", "pipe", "pipe"] });
  const prefix = (stream, target) => {
    let buffered = "";
    stream.on("data", (chunk) => {
      buffered += chunk.toString();
      const lines = buffered.split(/\r?\n/);
      buffered = lines.pop() ?? "";
      for (const line of lines) target.write(`[${label}] ${line}\n`);
    });
  };
  prefix(child.stdout, process.stdout);
  prefix(child.stderr, process.stderr);
  return { label, child };
});

let stopping = false;
function stopAll(code) {
  if (stopping) return;
  stopping = true;
  for (const { child } of processes) {
    // On Windows a shell wraps the process, so kill the whole tree.
    if (isWindows) spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else child.kill("SIGTERM");
  }
  setTimeout(() => process.exit(code), 500);
}

for (const { label, child } of processes) {
  child.on("exit", (code) => {
    if (!stopping) console.error(`[${label}] exited (${code}); stopping the other process`);
    stopAll(code ?? 1);
  });
}
process.on("SIGINT", () => stopAll(0));
process.on("SIGTERM", () => stopAll(0));

console.log("Starting API on http://localhost:4000 and web on http://localhost:5173 (Ctrl+C stops both)");
