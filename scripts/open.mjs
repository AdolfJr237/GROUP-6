#!/usr/bin/env node
// Opens a URL in the default browser on macOS, Linux and Windows.
// Usage: node scripts/open.mjs http://localhost:8080
import { spawn } from "node:child_process";

const url = process.argv[2];
if (!url) {
  console.error("Usage: node scripts/open.mjs <url>");
  process.exit(1);
}

const [cmd, args] =
  process.platform === "darwin"
    ? ["open", [url]]
    : process.platform === "win32"
      ? ["cmd", ["/c", "start", "", url]]
      : ["xdg-open", [url]];

console.log(`Opening ${url}`);
spawn(cmd, args, { stdio: "ignore", detached: true }).unref();
