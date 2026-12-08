#!/usr/bin/env node
// Creates .env from .env.example if it does not exist yet. Never overwrites.
import { copyFileSync, existsSync } from "node:fs";

const pairs = [
  [".env.example", ".env"],
  ["apps/api/.env.example", "apps/api/.env"],
  ["apps/web/.env.example", "apps/web/.env.local"],
];

for (const [from, to] of pairs) {
  if (existsSync(to)) {
    console.log(`skip   ${to} (already exists)`);
  } else {
    copyFileSync(from, to);
    console.log(`create ${to}`);
  }
}
