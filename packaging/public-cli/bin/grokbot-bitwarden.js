#!/usr/bin/env node
import { readFileSync } from "node:fs";

const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
process.stdout.write(`grokbot-bitwarden-cli ${manifest.version}\n`);
