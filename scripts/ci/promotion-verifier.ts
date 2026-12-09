// Promotion verifier: checks the downloaded Worker artifact against its reviewed manifest digest and
// writes the only Wrangler configs the deploy jobs use. The dry-run and promote jobs check out this
// one file and run it with the pinned Bun (`--no-install --no-env-file`). It must import only `node:`
// built-ins: no npm packages, no repository modules and no relative imports.
//
// Every refusal prints the same generic message and exits 1, so no input detail reaches the log.
import { createHash } from "node:crypto";
import {
  appendFileSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

class Refused extends Error {}

function check(condition: unknown): asserts condition {
  if (!condition) throw new Refused("Invalid promotion inputs or artifact");
}

// ---------------------------------------------------------------------------------------------
// Strict JSON reader. Unlike JSON.parse it refuses duplicate object keys, and it keeps integers
// (exact, as bigint) apart from fractional or exponent numbers, so `2.0` is not accepted where an
// integer is required. Objects are Maps, so keys such as `__proto__` are plain data.
// ---------------------------------------------------------------------------------------------

class JsonInt {
  constructor(readonly value: bigint) {}
}
class JsonFloat {
  constructor(readonly value: number) {}
}
type Json = null | boolean | string | JsonInt | JsonFloat | Json[] | Map<string, Json>;

const MAX_DEPTH = 512;

function parseJson(text: string): Json {
  let at = 0;
  const space = () => {
    while (at < text.length && " \t\n\r".includes(text[at]!)) at++;
  };
  const literal = (word: string) => {
    check(text.startsWith(word, at));
    at += word.length;
  };
  const string = (): string => {
    check(text[at] === '"');
    at++;
    let out = "";
    for (;;) {
      check(at < text.length);
      const char = text[at++]!;
      if (char === '"') return out;
      check(char.charCodeAt(0) > 0x1f);
      if (char !== "\\") {
        out += char;
        continue;
      }
      const escape = text[at++];
      const simple: Record<string, string> = {
        '"': '"',
        "\\": "\\",
        "/": "/",
        b: "\b",
        f: "\f",
        n: "\n",
        r: "\r",
        t: "\t",
      };
      if (escape !== undefined && Object.hasOwn(simple, escape)) {
        out += simple[escape];
        continue;
      }
      check(escape === "u");
      const hex = text.slice(at, at + 4);
      check(/^[0-9a-fA-F]{4}$/.test(hex));
      out += String.fromCharCode(Number.parseInt(hex, 16));
      at += 4;
    }
  };
  const number = (): JsonInt | JsonFloat => {
    const match = /^(-?(?:0|[1-9][0-9]*))(\.[0-9]+)?([eE][-+]?[0-9]+)?/.exec(text.slice(at));
    check(match);
    at += match[0].length;
    if (match[2] === undefined && match[3] === undefined) {
      // Integers longer than 4300 digits are refused, like Python's default integer string limit.
      check(match[1]!.replace("-", "").length <= 4300);
      return new JsonInt(BigInt(match[1]!));
    }
    return new JsonFloat(Number(match[0]));
  };
  const value = (depth: number): Json => {
    space();
    const char = text[at];
    if (char === "{") {
      check(depth < MAX_DEPTH);
      at++;
      const object = new Map<string, Json>();
      space();
      if (text[at] === "}") {
        at++;
        return object;
      }
      for (;;) {
        space();
        const key = string();
        check(!object.has(key));
        space();
        literal(":");
        object.set(key, value(depth + 1));
        space();
        if (text[at] === "}") {
          at++;
          return object;
        }
        literal(",");
      }
    }
    if (char === "[") {
      check(depth < MAX_DEPTH);
      at++;
      const array: Json[] = [];
      space();
      if (text[at] === "]") {
        at++;
        return array;
      }
      for (;;) {
        array.push(value(depth + 1));
        space();
        if (text[at] === "]") {
          at++;
          return array;
        }
        literal(",");
      }
    }
    if (char === '"') return string();
    if (text.startsWith("null", at)) return (literal("null"), null);
    if (text.startsWith("true", at)) return (literal("true"), true);
    if (text.startsWith("false", at)) return (literal("false"), false);
    if (text.startsWith("NaN", at)) return (literal("NaN"), new JsonFloat(Number.NaN));
    if (text.startsWith("Infinity", at)) return (literal("Infinity"), new JsonFloat(Infinity));
    if (text.startsWith("-Infinity", at)) return (literal("-Infinity"), new JsonFloat(-Infinity));
    return number();
  };
  const result = value(0);
  space();
  check(at === text.length);
  return result;
}

/** Files are UTF-8 with at most one byte-order mark; anything that is not valid UTF-8 is refused. */
function parseJsonBytes(data: Uint8Array): Json {
  const bom = data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf;
  const looksWide =
    (data.length >= 2 && (data[0] === 0 || data[1] === 0)) ||
    (data[0] === 0xfe && data[1] === 0xff) ||
    (data[0] === 0xff && data[1] === 0xfe);
  check(!looksWide);
  return parseJson(
    new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bom ? data.subarray(3) : data,
    ),
  );
}

const isObject = (value: unknown): value is Map<string, Json> => value instanceof Map;
const isInt = (value: unknown): value is JsonInt => value instanceof JsonInt;
const keysAre = (object: Map<string, Json>, keys: string[]) =>
  object.size === keys.length && keys.every((key) => object.has(key));
const truthy = (value: Json | undefined): boolean => {
  if (value === undefined || value === null) return false;
  if (typeof value === "boolean") return value;
  if (typeof value === "string" || Array.isArray(value)) return value.length > 0;
  if (value instanceof Map) return value.size > 0;
  if (value instanceof JsonInt) return value.value !== 0n;
  return value.value !== 0;
};

// ---------------------------------------------------------------------------------------------
// JSON writer: sorted keys and pure-ASCII output (other characters as lowercase \u escapes), with
// configurable separators, so the generated configs are stable byte for byte.
// ---------------------------------------------------------------------------------------------

type Out = string | boolean | Out[] | Map<string, Json> | { [key: string]: Out } | Json;

function quote(text: string): string {
  const named: Record<string, string> = {
    '"': '\\"',
    "\\": "\\\\",
    "\n": "\\n",
    "\r": "\\r",
    "\t": "\\t",
    "\b": "\\b",
    "\f": "\\f",
  };
  let out = '"';
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    const code = text.charCodeAt(i);
    if (Object.hasOwn(named, char)) out += named[char];
    else if (code < 0x20 || code > 0x7e) out += `\\u${code.toString(16).padStart(4, "0")}`;
    else out += char;
  }
  return `${out}"`;
}

function dumps(value: Out, item = ", ", key = ": "): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "string") return quote(value);
  if (value instanceof JsonInt) return value.value.toString();
  check(!(value instanceof JsonFloat));
  if (Array.isArray(value)) return `[${value.map((entry) => dumps(entry, item, key)).join(item)}]`;
  const entries: Array<[string, Out]> =
    value instanceof Map ? [...value.entries()] : Object.entries(value);
  entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([name, entry]) => `${quote(name)}${key}${dumps(entry, item, key)}`).join(item)}}`;
}

// ---------------------------------------------------------------------------------------------
// File-system helpers. Symbolic links are never followed when deciding what a path is.
// ---------------------------------------------------------------------------------------------

const lstat = (path: string) => {
  try {
    return lstatSync(path);
  } catch {
    return undefined;
  }
};
const isSymlink = (path: string) => lstat(path)?.isSymbolicLink() ?? false;
const isDir = (path: string) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};
const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
const codePoints = (text: string) => [...text].length;

/** An HTTPS origin written exactly as `https://host` or `https://host:port`, in canonical form. */
function canonicalOrigin(audience: string): boolean {
  const match = /^https:\/\/([^/?#:@[\]]+)(?::([0-9]+))?$/.exec(audience);
  if (!match) return false;
  const hostname = match[1]!;
  const portText = match[2];
  if (hostname.length > 253) return false;
  if (!hostname.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))
    return false;
  if (portText === undefined) return true;
  const port = Number(portText);
  return 0 < port && port <= 65535 && port !== 443 && String(port) === portText;
}

function run(): void {
  const env = process.env;
  const need = (key: string): string => {
    const value = env[key];
    check(value !== undefined);
    return value;
  };

  const dryRun = need("DRY_RUN");
  check(dryRun === "true" || dryRun === "false");
  const dry = dryRun === "true";
  const target = need("TARGET_ENV");
  check(target === "staging" || target === "production");
  const source = need("SOURCE_SHA");
  const expected = need("EXPECTED_MANIFEST_SHA256");
  check(/^[0-9a-f]{40}$/.test(source));
  check(/^[0-9a-f]{64}$/.test(expected));
  if (!dry) {
    check(need("SOURCE_REF") === "refs/heads/main");
    check(env.CALLER_SHA === source && env.CALLER_MANIFEST_SHA256 === expected);
  }

  const artifact = need("ARTIFACT_DIR") || ".";
  const output = need("CONFIG_DIR") || ".";
  check(!isSymlink(artifact) && isDir(artifact));
  check(!isSymlink(output) && isDir(output));

  const bundles = new Set(["ap-relay.mjs", "mcp-plugin.mjs", "install-site.mjs"]);
  const expectedNames = new Set([...bundles, "manifest.json", "install-assets"]);
  const names = readdirSync(artifact);
  check(names.length === expectedNames.size && names.every((name) => expectedNames.has(name)));
  const artifactReal = realpathSync(artifact);
  for (const name of names) {
    const path = join(artifact, name);
    check(!isSymlink(path) && dirname(realpathSync(path)) === artifactReal);
    if (name === "install-assets") {
      check(lstatSync(path).isDirectory());
      continue;
    }
    check(lstatSync(path).isFile());
    const size = statSync(path).size;
    check(0 < size && size <= 10_000_000);
  }

  // Static site assets: walk with lstat only; every file and directory must be plain and listed.
  const site = join(artifact, "install-assets");
  const segment = "[A-Za-z0-9][A-Za-z0-9._+-]{0,127}";
  const diskFiles = new Set<string>();
  const diskDirs = new Set<string>();
  const walk = (directory: string, prefix: string, depth: number) => {
    check(depth <= 4);
    for (const name of readdirSync(directory)) {
      check(new RegExp(`^${segment}$`).test(name));
      const child = join(directory, name);
      const stat = lstatSync(child);
      if (stat.isDirectory()) {
        diskDirs.add(prefix + name);
        walk(child, `${prefix}${name}/`, depth + 1);
      } else {
        check(stat.isFile());
        diskFiles.add(prefix + name);
      }
    }
  };
  walk(site, "", 1);

  const data = readFileSync(join(artifact, "manifest.json"));
  check(data.length <= 65536 && sha256(data) === expected);
  const manifest = parseJsonBytes(data);
  check(
    isObject(manifest) &&
      keysAre(manifest, ["version", "sourceSha", "wranglerVersion", "files", "assets"]),
  );
  const version = manifest.get("version");
  check(isInt(version) && version.value === 2n);
  check(manifest.get("sourceSha") === source && manifest.get("wranglerVersion") === "4.170.0");
  const files = manifest.get("files");
  check(Array.isArray(files) && files.length === 3);
  const found = new Set<string>();
  for (const entry of files) {
    check(isObject(entry) && keysAre(entry, ["name", "size", "sha256"]));
    const name = entry.get("name");
    check(typeof name === "string" && bundles.has(name) && !found.has(name));
    found.add(name);
    const size = entry.get("size");
    check(isInt(size) && 0n < size.value && size.value <= 10_000_000n);
    const digest = entry.get("sha256");
    check(typeof digest === "string" && /^[0-9a-f]{64}$/.test(digest));
    const content = readFileSync(join(artifact, name));
    check(BigInt(content.length) === size.value && sha256(content) === digest);
  }

  const assets = manifest.get("assets");
  check(Array.isArray(assets) && 0 < assets.length && assets.length <= 256);
  const assetPath = new RegExp(`^${segment}(?:/${segment}){0,3}$`);
  const listed: string[] = [];
  let total = 0n;
  for (const entry of assets) {
    check(isObject(entry) && keysAre(entry, ["path", "size", "sha256"]));
    const path = entry.get("path");
    check(typeof path === "string" && assetPath.test(path));
    check(diskFiles.has(path));
    const size = entry.get("size");
    check(isInt(size) && 0n < size.value && size.value <= 10_000_000n);
    const digest = entry.get("sha256");
    check(typeof digest === "string" && /^[0-9a-f]{64}$/.test(digest));
    const content = readFileSync(join(site, path));
    check(BigInt(content.length) === size.value && sha256(content) === digest);
    listed.push(path);
    total += size.value;
  }
  // Listed paths are ASCII (checked above), so code-unit order equals code-point order.
  const sortedUnique = [...new Set(listed)].sort();
  check(
    listed.length === sortedUnique.length && listed.every((path, i) => path === sortedUnique[i]),
  );
  check(listed.length === diskFiles.size && total <= 50_000_000n);
  check(diskFiles.has("index.html") && diskFiles.has("404.html"));
  const parents = new Set<string>();
  for (const path of listed) {
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) parents.add(parts.slice(0, i).join("/"));
  }
  check(parents.size === diskDirs.size && [...parents].every((dir) => diskDirs.has(dir)));

  const identifier = (key: string, pattern: RegExp, fixture: string): string => {
    const value = env[key] ?? "";
    if (!value && dry) return fixture;
    check(pattern.test(value) && /[^0]/.test(value.replaceAll("-", "")));
    return value;
  };
  const account = identifier("CF_ACCOUNT_ID", /^[0-9a-f]{32}$/, "1".repeat(32));
  const database = identifier(
    "CF_D1_ID",
    /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/,
    "11111111-1111-1111-1111-111111111111",
  );
  const namespace = identifier("CF_KV_ID", /^[0-9a-f]{32}$/, "2".repeat(32));

  let audience = "";
  let controllers: Map<string, Json> = new Map();
  if (!dry) {
    audience = env.CF_PRESENCE_AUDIENCE ?? "";
    const parsed = parseJson(env.CF_PRESENCE_CONTROLLERS || "{}");
    check(isObject(parsed));
    controllers = parsed;
    check(Boolean(audience) === controllers.size > 0);
    if (audience) check(canonicalOrigin(audience));
    for (const [name, root] of controllers) {
      check(/^[A-Za-z0-9_-]{1,64}$/.test(name));
      check(isObject(root) && keysAre(root, ["public_key", "cert_sha256", "users"]));
      const publicKey = root.get("public_key");
      const certificate = root.get("cert_sha256");
      check(typeof publicKey === "string" && typeof certificate === "string");
      check(/^[0-9a-f]{64}$/.test(certificate));
      // Canonical standard base64 of exactly 32 bytes; the round trip refuses every other spelling.
      const key = Buffer.from(publicKey, "base64");
      check(key.length === 32 && key.toString("base64") === publicKey);
      const users = root.get("users");
      check(
        Array.isArray(users) &&
          users.every(
            (user) => typeof user === "string" && 0 < codePoints(user) && codePoints(user) <= 256,
          ),
      );
    }
  }

  if (!dry) {
    const protection = parseJsonBytes(readFileSync(join(output, "protection.json")));
    check(isObject(protection));
    const rules = protection.get("protection_rules");
    check(Array.isArray(rules));
    check(
      rules.some(
        (rule) =>
          isObject(rule) &&
          rule.get("type") === "required_reviewers" &&
          rule.get("prevent_self_review") === true &&
          truthy(rule.get("reviewers")),
      ),
    );
  }

  for (const worker of ["ap-relay", "mcp-plugin"]) {
    const config: { [key: string]: Out } = {
      name: `grokbot-bitwarden-${worker}-${target}`,
      main: realpathSync(join(artifact, `${worker}.mjs`)),
      account_id: account,
      compatibility_date: worker === "ap-relay" ? "2025-07-01" : "2026-12-01",
      compatibility_flags: ["nodejs_compat"],
      // Invocation logs record each request URL; access-page paths carry secret-bearing
      // tokens, so only explicit console logs (which never include them) are kept.
      observability: { enabled: true, logs: { enabled: true, invocation_logs: false } },
      // The relay stays fail-closed everywhere; the companion learns its own target so a
      // staging promotion keeps the staging-only hosted tools that staging publication enables.
      vars: { APP_ENV: worker === "mcp-plugin" ? target : "production" },
    };
    if (worker === "ap-relay") {
      config.vars = {
        APP_ENV: "production",
        PRESENCE_AUDIENCE: audience,
        PRESENCE_CONTROLLERS: dumps(controllers, ",", ":"),
      };
      Object.assign(config, {
        durable_objects: {
          bindings: [
            { name: "PEER_RELAY_DO", class_name: "PeerRelayDurableObject" },
            { name: "CONNECTION_GATEWAY_DO", class_name: "ConnectionGatewayDurableObject" },
            { name: "PRESENCE_BINDING_DO", class_name: "PresenceBindingDurableObject" },
          ],
        },
        migrations: [
          { tag: "v1", new_sqlite_classes: ["PeerRelayDurableObject"] },
          { tag: "v2-connection-gateway", new_sqlite_classes: ["ConnectionGatewayDurableObject"] },
          { tag: "v3-presence-binding", new_sqlite_classes: ["PresenceBindingDurableObject"] },
        ],
        triggers: { crons: ["0 4 * * *"] },
        d1_databases: [
          {
            binding: "DB",
            database_name: `grokbot-bitwarden-db-${target}`,
            database_id: database,
          },
        ],
        kv_namespaces: [{ binding: "STATUS_KV", id: namespace }],
      });
    } else {
      Object.assign(config, {
        durable_objects: {
          bindings: [{ name: "PAIRING_SESSIONS", class_name: "PairingSessionDurableObject" }],
        },
        migrations: [
          { tag: "v1-pairing-sessions", new_sqlite_classes: ["PairingSessionDurableObject"] },
        ],
      });
    }
    writeFileSync(join(output, `${worker}.json`), `${dumps(config)}\n`);
  }

  // The install site mirrors sites/gbb/wrangler.toml. Only staging has a reviewed domain
  // (gbb.salir.one), so production never receives a site config.
  let siteNote = "install site not published: staging only, production has no reviewed domain";
  if (target === "staging") {
    const config: { [key: string]: Out } = {
      name: `grokbot-bitwarden-install-${target}`,
      main: realpathSync(join(artifact, "install-site.mjs")),
      account_id: account,
      compatibility_date: "2026-12-01",
      workers_dev: false,
      assets: {
        directory: realpathSync(site),
        binding: "ASSETS",
        not_found_handling: "404-page",
        html_handling: "auto-trailing-slash",
        run_worker_first: true,
      },
      services: [{ binding: "MCP", service: `grokbot-bitwarden-mcp-plugin-${target}` }],
      routes: [{ pattern: "gbb.salir.one", custom_domain: true }],
    };
    writeFileSync(join(output, "install-site.json"), `${dumps(config)}\n`);
    siteNote = `install site grokbot-bitwarden-install-${target} at gbb.salir.one (${listed.length} assets)`;
  }

  const summary = `Verified source ${source}; manifest ${expected}; environment ${target}; Wrangler 4.170.0; dry_run=${dry}; ${siteNote}; native activation OFF.\n`;
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, summary);
  process.stdout.write(summary);
}

try {
  run();
} catch {
  // Setting the exit code (instead of exiting at once) lets the message flush to a piped stderr.
  process.stderr.write("Promotion validation failed\n");
  process.exitCode = 1;
}
