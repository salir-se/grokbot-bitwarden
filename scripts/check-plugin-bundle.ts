import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

import { redactLeakedTokens } from "../packages/common/src/redaction.ts";

export const MAX_SKILL_LINES = 150 as const;
export const REQUIRED_PLUGIN_NAME = "grok-bitwarden" as const;
export const REQUIRED_TRACK = "track2_public_mcp_companion" as const;
export const REQUIRED_QUALIFICATION_STATUS = "unqualified" as const;
export const ALLOWED_MCP_CLIENTS = new Set<string>(["grokbot", "cursor", "local-dev"]);

const PNG_MAGIC_BYTES = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

const TEXT_EXTENSIONS = new Set([
  ".json",
  ".md",
  ".txt",
  ".yaml",
  ".yml",
  ".ts",
  ".js",
  ".mjs",
  ".svg",
]);

const FORBIDDEN_CREDENTIAL_KEYS = new Set([
  "headers",
  "authorization",
  "token",
  "access_token",
  "refresh_token",
  "secret",
  "clientsecret",
  "client_secret",
  "password",
  "apikey",
  "api_key",
  "bw_session",
  "psk",
  "psk_token",
  "rendezvous_code",
]);

const FORBIDDEN_QUERY_PARAM_KEYS = new Set([
  "token",
  "access_token",
  "refresh_token",
  "code",
  "secret",
  "key",
  "api_key",
  "auth",
  "authorization",
  "password",
  "bw_session",
  "psk",
]);

const DISALLOWED_R4_PATTERNS: ReadonlyArray<{
  readonly label: string;
  readonly regex: RegExp;
}> = [
  { label: "macOS Accessibility (AXUIElement)", regex: /\bAXUIElement\b/i },
  { label: "JXA / AppleScript (osascript)", regex: /\bosascript\b/i },
  { label: "OS clipboard write (pbcopy)", regex: /\bpbcopy\b/i },
  { label: "OS clipboard read (pbpaste)", regex: /\bpbpaste\b/i },
  { label: "OS clipboard API (clipboard.write)", regex: /\bclipboard\.write(?:Text)?\b/i },
  { label: "unpinned raw.githubusercontent.com target", regex: /\braw\.githubusercontent\.com\b/i },
  { label: "prompt-only confirm: true approval", regex: /["']?confirm["']?\s*:\s*true\b/i },
  {
    label: "inline Grok Bot approval button",
    regex: /\binline\s+(?:grok\s*bot\s+)?approval\s+buttons?\b|\bapprove_credential_button\b/i,
  },
  {
    label: "delayed replay of queued approvals",
    regex: /\bdelayed\s+replay\s+of\s+queued\s+approvals?\b|\breplayQueuedApproval\b/i,
  },
];

const EXTRA_SECRET_PATTERNS: ReadonlyArray<{
  readonly kind: string;
  readonly regex: RegExp;
}> = [
  { kind: "bearer_token", regex: /\bBearer\s+[A-Za-z0-9._~+/-]{16,}=*/i },
  { kind: "private_key_pem", regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
  { kind: "github_token", regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/ },
  { kind: "api_sk_token", regex: /\bsk-[A-Za-z0-9_-]{20,}\b/ },
  { kind: "url_userinfo", regex: /https?:\/\/[^/\s:@]+:[^/\s@]+@/i },
];

const UNSUPPORTED_NATIVE_CLAIM_PATTERNS: ReadonlyArray<RegExp> = [
  /\btrack\s*2\b[^.\n]*\b(?:performs?|enables?|supports?|provides?)\s+(?:native\s+)?(?:autofill|fillcredential|requestbitwardenlogins|save\s+login)/i,
  /\b(?:can|will)\s+(?:automatically\s+)?(?:autofill|fill\s+passwords?|approve\s+credentials?\s+in\s+chat|return\s+plaintext\s+passwords?)/i,
  /\bRequestBitwardenLogins\b[^.\n]*\b(?:available|enabled|supported)\b/i,
];

const FORBIDDEN_NATIVE_IDENTIFIERS: ReadonlyArray<string> = [
  "RequestBitwardenLogins",
  "FillCredential",
  "RequestBitwardenSaveLogin",
  "SearchBitwardenItems",
  "RequestBitwardenConnect",
  "SetBitwardenPreference",
];

export interface PluginBundleIssue {
  readonly code: string;
  readonly file: string;
  readonly message: string;
}

export interface PluginBundleValidationOptions {
  readonly expectedVersion?: string;
  readonly rootPackageJsonPath?: string;
}

export interface PluginBundleValidationResult {
  readonly ok: boolean;
  readonly pluginDir: string;
  readonly expectedVersion: string;
  readonly manifestVersion?: string;
  readonly skillLineCount?: number;
  readonly checkedFiles: ReadonlyArray<string>;
  readonly issues: ReadonlyArray<PluginBundleIssue>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function toPosixPath(relPath: string): string {
  return relPath.split(sep).join("/");
}

function countLines(content: string): number {
  if (content.length === 0) {
    return 0;
  }

  const normalized = content.replace(/\r\n/g, "\n");
  const trimmedTrailing = normalized.endsWith("\n") ? normalized.slice(0, -1) : normalized;

  if (trimmedTrailing.length === 0) {
    return 0;
  }

  return trimmedTrailing.split("\n").length;
}

function resolveInsidePluginDir(
  pluginDir: string,
  realPluginDir: string,
  relCandidate: string,
):
  | { readonly ok: true; readonly absPath: string }
  | { readonly ok: false; readonly reason: string } {
  if (
    relCandidate.length === 0 ||
    isAbsolute(relCandidate) ||
    /^[a-zA-Z]+:\/\//.test(relCandidate)
  ) {
    return { ok: false, reason: "must be a relative path inside the plugin directory" };
  }

  const absCandidate = resolve(pluginDir, relCandidate);
  const relFromRoot = relative(pluginDir, absCandidate);

  if (relFromRoot === "" || relFromRoot.startsWith("..") || isAbsolute(relFromRoot)) {
    return { ok: false, reason: "must not escape the plugin directory" };
  }

  if (!existsSync(absCandidate)) {
    return { ok: false, reason: `referenced file does not exist: ${relCandidate}` };
  }

  const realTarget = realpathSync(absCandidate);
  const realRel = relative(realPluginDir, realTarget);

  if (realRel.startsWith("..") || isAbsolute(realRel)) {
    return { ok: false, reason: "symlink resolves outside the plugin directory" };
  }

  return { ok: true, absPath: absCandidate };
}

function collectFiles(
  baseDir: string,
  realBaseDir: string,
  currentDir: string,
  issues: PluginBundleIssue[],
  collected: string[],
): void {
  const entries = readdirSync(currentDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  );

  for (const entry of entries) {
    const absPath = join(currentDir, entry.name);
    const relPath = toPosixPath(relative(baseDir, absPath));
    const stat = lstatSync(absPath);

    if (stat.isSymbolicLink()) {
      const realTarget = realpathSync(absPath);
      const relReal = relative(realBaseDir, realTarget);

      if (relReal.startsWith("..") || isAbsolute(relReal)) {
        issues.push({
          code: "SYMLINK_ESCAPE",
          file: relPath,
          message: "Symlink inside plugin bundle resolves outside the plugin directory.",
        });
        continue;
      }
    }

    if (entry.isDirectory()) {
      collectFiles(baseDir, realBaseDir, absPath, issues, collected);
    } else if (entry.isFile()) {
      collected.push(relPath);
    }
  }
}

function scanObjectForForbiddenKeys(
  value: unknown,
  file: string,
  issues: PluginBundleIssue[],
): void {
  if (Array.isArray(value)) {
    for (const item of value) {
      scanObjectForForbiddenKeys(item, file, issues);
    }
    return;
  }

  if (!isPlainObject(value)) {
    return;
  }

  for (const [key, entry] of Object.entries(value)) {
    if (FORBIDDEN_CREDENTIAL_KEYS.has(key.toLowerCase())) {
      issues.push({
        code: "FORBIDDEN_CREDENTIAL_KEY",
        file,
        message: `Manifest contains forbidden credential or header key: "${key}".`,
      });
    }
    scanObjectForForbiddenKeys(entry, file, issues);
  }
}

function scanTextSecurity(file: string, content: string, issues: PluginBundleIssue[]): void {
  const redaction = redactLeakedTokens(content, { connectCardActive: true });

  if (redaction.matched) {
    issues.push({
      code: "LEAKED_SECRET",
      file,
      message: `Detected leaked token pattern (${redaction.matchedKinds.join(", ")}); secrets must never appear in plugin files.`,
    });
  }

  for (const pattern of EXTRA_SECRET_PATTERNS) {
    if (pattern.regex.test(content)) {
      issues.push({
        code: "LEAKED_SECRET",
        file,
        message: `Detected potential secret (${pattern.kind}); secrets or URL userinfo must never appear in plugin files.`,
      });
    }
  }

  for (const r4Pattern of DISALLOWED_R4_PATTERNS) {
    if (r4Pattern.regex.test(content)) {
      issues.push({
        code: "DISALLOWED_R4_PATTERN",
        file,
        message: `Detected disallowed R4 pattern: ${r4Pattern.label}.`,
      });
    }
  }
}

function resolveExpectedVersion(
  options: PluginBundleValidationOptions,
  issues: PluginBundleIssue[],
): string {
  if (options.expectedVersion !== undefined) {
    return options.expectedVersion;
  }

  const rootPkgPath = options.rootPackageJsonPath ?? resolve(import.meta.dir, "../package.json");

  if (!existsSync(rootPkgPath)) {
    issues.push({
      code: "ROOT_VERSION_MISSING",
      file: rootPkgPath,
      message: "Root package.json not found for version lockstep check.",
    });
    return "";
  }

  try {
    const parsed = JSON.parse(readFileSync(rootPkgPath, "utf8")) as unknown;
    if (
      !isPlainObject(parsed) ||
      typeof parsed.version !== "string" ||
      parsed.version.length === 0
    ) {
      issues.push({
        code: "ROOT_VERSION_MISSING",
        file: rootPkgPath,
        message: "Root package.json does not declare a valid string version.",
      });
      return "";
    }
    return parsed.version;
  } catch {
    issues.push({
      code: "ROOT_VERSION_MISSING",
      file: rootPkgPath,
      message: "Root package.json could not be parsed as JSON.",
    });
    return "";
  }
}

function validateManifest(
  resolvedPluginDir: string,
  realPluginDir: string,
  expectedVersion: string,
  issues: PluginBundleIssue[],
): string | undefined {
  const manifestRel = ".cursor-plugin/plugin.json";
  const manifestPath = join(resolvedPluginDir, manifestRel);

  if (!existsSync(manifestPath)) {
    issues.push({
      code: "MISSING_MANIFEST",
      file: manifestRel,
      message: "Required plugin manifest .cursor-plugin/plugin.json is missing.",
    });
    return undefined;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as unknown;
  } catch {
    issues.push({
      code: "INVALID_JSON",
      file: manifestRel,
      message: "Plugin manifest .cursor-plugin/plugin.json is not valid JSON.",
    });
    return undefined;
  }

  if (!isPlainObject(parsed)) {
    issues.push({
      code: "INVALID_MANIFEST",
      file: manifestRel,
      message: "Plugin manifest must be a JSON object.",
    });
    return undefined;
  }

  scanObjectForForbiddenKeys(parsed, manifestRel, issues);

  if (parsed.name !== REQUIRED_PLUGIN_NAME) {
    issues.push({
      code: "INVALID_PLUGIN_NAME",
      file: manifestRel,
      message: `Manifest name must be "${REQUIRED_PLUGIN_NAME}".`,
    });
  }

  const manifestVersion = typeof parsed.version === "string" ? parsed.version : undefined;

  if (!manifestVersion) {
    issues.push({
      code: "INVALID_VERSION",
      file: manifestRel,
      message: "Manifest version must be a non-empty string.",
    });
  } else if (expectedVersion && manifestVersion !== expectedVersion) {
    issues.push({
      code: "VERSION_LOCKSTEP_MISMATCH",
      file: manifestRel,
      message: `Manifest version "${manifestVersion}" does not match repository version "${expectedVersion}".`,
    });
  }

  if (parsed.qualificationStatus !== REQUIRED_QUALIFICATION_STATUS) {
    issues.push({
      code: "INVALID_QUALIFICATION_STATUS",
      file: manifestRel,
      message: `Manifest qualificationStatus must be "${REQUIRED_QUALIFICATION_STATUS}".`,
    });
  }

  if (parsed.track !== REQUIRED_TRACK) {
    issues.push({
      code: "INVALID_TRACK",
      file: manifestRel,
      message: `Manifest track must be "${REQUIRED_TRACK}".`,
    });
  }

  if (parsed.mcp !== "mcp.json") {
    issues.push({
      code: "INVALID_MCP_REF",
      file: manifestRel,
      message: 'Manifest mcp field must be "mcp.json".',
    });
  } else {
    const check = resolveInsidePluginDir(resolvedPluginDir, realPluginDir, parsed.mcp);
    if (!check.ok) {
      issues.push({ code: "INVALID_MCP_REF", file: manifestRel, message: check.reason });
    }
  }

  if (parsed.logo !== "assets/logo.png") {
    issues.push({
      code: "INVALID_LOGO_REF",
      file: manifestRel,
      message: 'Manifest logo field must be "assets/logo.png".',
    });
  } else {
    const check = resolveInsidePluginDir(resolvedPluginDir, realPluginDir, parsed.logo);
    if (!check.ok) {
      issues.push({ code: "INVALID_LOGO_REF", file: manifestRel, message: check.reason });
    }
  }

  if (!Array.isArray(parsed.skills) || parsed.skills.length === 0) {
    issues.push({
      code: "INVALID_SKILLS_REF",
      file: manifestRel,
      message: "Manifest skills field must be a non-empty array of relative skill paths.",
    });
  } else {
    if (!parsed.skills.includes("skills/bitwarden-companion/SKILL.md")) {
      issues.push({
        code: "MISSING_COMPANION_SKILL_REF",
        file: manifestRel,
        message: 'Manifest skills array must include "skills/bitwarden-companion/SKILL.md".',
      });
    }

    for (const skillEntry of parsed.skills) {
      if (typeof skillEntry !== "string") {
        issues.push({
          code: "INVALID_SKILLS_REF",
          file: manifestRel,
          message: "Every entry in manifest skills must be a string path.",
        });
        continue;
      }

      const check = resolveInsidePluginDir(resolvedPluginDir, realPluginDir, skillEntry);
      if (!check.ok) {
        issues.push({
          code: "INVALID_SKILLS_REF",
          file: manifestRel,
          message: `Invalid skill entry "${skillEntry}": ${check.reason}`,
        });
      }
    }
  }

  const serializedManifest = JSON.stringify(parsed);
  for (const nativeId of FORBIDDEN_NATIVE_IDENTIFIERS) {
    if (serializedManifest.includes(nativeId)) {
      issues.push({
        code: "UNSUPPORTED_NATIVE_CLAIM",
        file: manifestRel,
        message: `Manifest must not declare native command "${nativeId}".`,
      });
    }
  }

  return manifestVersion;
}

function validateMcpJson(resolvedPluginDir: string, issues: PluginBundleIssue[]): void {
  const mcpRel = "mcp.json";
  const mcpPath = join(resolvedPluginDir, mcpRel);

  if (!existsSync(mcpPath)) {
    issues.push({
      code: "MISSING_MCP_JSON",
      file: mcpRel,
      message: "Required mcp.json file is missing.",
    });
    return;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(mcpPath, "utf8")) as unknown;
  } catch {
    issues.push({
      code: "INVALID_JSON",
      file: mcpRel,
      message: "mcp.json is not valid JSON.",
    });
    return;
  }

  if (!isPlainObject(parsed)) {
    issues.push({
      code: "MCP_CONFIG_INVALID_STRUCTURE",
      file: mcpRel,
      message: "mcp.json must be a JSON object.",
    });
    return;
  }

  const topKeys = Object.keys(parsed);
  if (topKeys.length !== 1 || topKeys[0] !== "mcpServers" || !isPlainObject(parsed.mcpServers)) {
    issues.push({
      code: "MCP_CONFIG_INVALID_STRUCTURE",
      file: mcpRel,
      message: 'mcp.json must contain only a top-level "mcpServers" object.',
    });
    return;
  }

  const servers = Object.entries(parsed.mcpServers);
  if (servers.length === 0) {
    issues.push({
      code: "MCP_CONFIG_INVALID_STRUCTURE",
      file: mcpRel,
      message: "mcp.json mcpServers must declare at least one MCP server entry.",
    });
    return;
  }

  for (const [serverName, entry] of servers) {
    if (!isPlainObject(entry)) {
      issues.push({
        code: "MCP_CONFIG_INVALID_STRUCTURE",
        file: mcpRel,
        message: `mcpServers["${serverName}"] must be an object.`,
      });
      continue;
    }

    const entryKeys = Object.keys(entry);
    if (entryKeys.length !== 1 || entryKeys[0] !== "url") {
      issues.push({
        code: "MCP_HEADERLESS_VIOLATION",
        file: mcpRel,
        message: `mcpServers["${serverName}"] must be strictly headerless URL-only (forbidden keys: ${entryKeys.filter((k) => k !== "url").join(", ") || "none"}).`,
      });
    }

    if (typeof entry.url !== "string" || entry.url.length === 0) {
      issues.push({
        code: "MCP_URL_INVALID",
        file: mcpRel,
        message: `mcpServers["${serverName}"].url must be a non-empty HTTPS URL string.`,
      });
      continue;
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(entry.url);
    } catch {
      issues.push({
        code: "MCP_URL_INVALID",
        file: mcpRel,
        message: `mcpServers["${serverName}"].url is not a valid URL.`,
      });
      continue;
    }

    if (parsedUrl.protocol !== "https:") {
      issues.push({
        code: "MCP_URL_NOT_HTTPS",
        file: mcpRel,
        message: `mcpServers["${serverName}"].url must use https:.`,
      });
    }

    if (parsedUrl.username !== "" || parsedUrl.password !== "") {
      issues.push({
        code: "MCP_URL_USERINFO",
        file: mcpRel,
        message: `mcpServers["${serverName}"].url must not contain embedded userinfo.`,
      });
    }

    const clientValues = parsedUrl.searchParams.getAll("client");
    if (clientValues.length > 1) {
      issues.push({
        code: "MCP_URL_DISALLOWED_QUERY",
        file: mcpRel,
        message: `mcpServers["${serverName}"].url must not duplicate the client query parameter.`,
      });
    }

    for (const [paramKey, paramValue] of parsedUrl.searchParams.entries()) {
      if (FORBIDDEN_QUERY_PARAM_KEYS.has(paramKey.toLowerCase())) {
        issues.push({
          code: "MCP_URL_DISALLOWED_QUERY",
          file: mcpRel,
          message: `mcpServers["${serverName}"].url must not embed credential query parameter "${paramKey}".`,
        });
      } else if (paramKey !== "client") {
        issues.push({
          code: "MCP_URL_DISALLOWED_QUERY",
          file: mcpRel,
          message: `mcpServers["${serverName}"].url contains unsupported query parameter "${paramKey}".`,
        });
      } else if (!ALLOWED_MCP_CLIENTS.has(paramValue)) {
        issues.push({
          code: "MCP_URL_DISALLOWED_QUERY",
          file: mcpRel,
          message: `mcpServers["${serverName}"].url uses unsupported client parameter "${paramValue}".`,
        });
      }
    }
  }
}

function validateLogoPng(resolvedPluginDir: string, issues: PluginBundleIssue[]): void {
  const logoRel = "assets/logo.png";
  const logoPath = join(resolvedPluginDir, logoRel);

  if (!existsSync(logoPath)) {
    issues.push({
      code: "MISSING_LOGO",
      file: logoRel,
      message: "Required assets/logo.png file is missing.",
    });
    return;
  }

  const bytes = readFileSync(logoPath);

  if (bytes.length < 24) {
    issues.push({
      code: "INVALID_PNG_MAGIC",
      file: logoRel,
      message: "assets/logo.png is truncated and cannot be a valid PNG.",
    });
    return;
  }

  for (let i = 0; i < PNG_MAGIC_BYTES.length; i++) {
    if (bytes[i] !== PNG_MAGIC_BYTES[i]) {
      issues.push({
        code: "INVALID_PNG_MAGIC",
        file: logoRel,
        message: "assets/logo.png does not begin with the PNG magic header.",
      });
      return;
    }
  }

  const ihdrTag = bytes.subarray(12, 16).toString("ascii");
  if (ihdrTag !== "IHDR") {
    issues.push({
      code: "INVALID_PNG_HEADER",
      file: logoRel,
      message: "assets/logo.png does not contain an IHDR chunk after the PNG signature.",
    });
  }
}

function validateSkillFile(
  resolvedPluginDir: string,
  issues: PluginBundleIssue[],
): number | undefined {
  const skillRel = "skills/bitwarden-companion/SKILL.md";
  const skillPath = join(resolvedPluginDir, skillRel);

  if (!existsSync(skillPath)) {
    issues.push({
      code: "MISSING_SKILL",
      file: skillRel,
      message: "Required companion skill file skills/bitwarden-companion/SKILL.md is missing.",
    });
    return undefined;
  }

  const content = readFileSync(skillPath, "utf8");
  const lineCount = countLines(content);

  if (lineCount === 0) {
    issues.push({
      code: "EMPTY_SKILL",
      file: skillRel,
      message: "SKILL.md must not be empty.",
    });
  }

  if (lineCount >= MAX_SKILL_LINES) {
    issues.push({
      code: "SKILL_TOO_LONG",
      file: skillRel,
      message: `SKILL.md has ${lineCount} lines, which violates the strictly < ${MAX_SKILL_LINES}-line limit.`,
    });
  }

  const requiredChecks: ReadonlyArray<{ readonly label: string; readonly regex: RegExp }> = [
    { label: "Track 2 non-secret boundary", regex: /\btrack\s*2\b/i },
    { label: "zero-secret / bitwarden_scrub_text guidance", regex: /\bbitwarden_scrub_text\b/ },
    { label: "cloud-vs-local boundary", regex: /\b127\.0\.0\.1\b|\bloopback\b/i },
    { label: '"Bitwarden check-in" trigger', regex: /Bitwarden check-in/ },
    { label: "explicit unavailable native actions notice", regex: /\bunavailable\b/i },
    { label: "canonical Bitwarden logins phrasing", regex: /Bitwarden logins/ },
    { label: "submitted != signed in distinction", regex: /submitted.*signed in/i },
  ];

  for (const check of requiredChecks) {
    if (!check.regex.test(content)) {
      issues.push({
        code: "SKILL_MISSING_REQUIRED_CONTENT",
        file: skillRel,
        message: `SKILL.md is missing required companion guidance: ${check.label}.`,
      });
    }
  }

  for (const pattern of UNSUPPORTED_NATIVE_CLAIM_PATTERNS) {
    if (pattern.test(content)) {
      issues.push({
        code: "UNSUPPORTED_NATIVE_CLAIM",
        file: skillRel,
        message: "SKILL.md contains an unsupported Track 2 native autofill or chat-approval claim.",
      });
    }
  }

  return lineCount;
}

function validateReadme(resolvedPluginDir: string, issues: PluginBundleIssue[]): void {
  const readmeRel = "README.md";
  const readmePath = join(resolvedPluginDir, readmeRel);

  if (!existsSync(readmePath)) {
    issues.push({
      code: "MISSING_README",
      file: readmeRel,
      message: "Required plugin README.md is missing.",
    });
    return;
  }

  const content = readFileSync(readmePath, "utf8");
  if (!/```mermaid\n[\s\S]*?```/.test(content)) {
    issues.push({
      code: "MISSING_MERMAID_DIAGRAM",
      file: readmeRel,
      message: "Plugin README.md must include a C4 Mermaid architecture diagram.",
    });
  }
}

export async function validatePluginBundle(
  pluginDir?: string,
  options: PluginBundleValidationOptions = {},
): Promise<PluginBundleValidationResult> {
  const resolvedPluginDir = resolve(
    pluginDir ?? resolve(import.meta.dir, "../plugins/grok-bitwarden"),
  );
  const issues: PluginBundleIssue[] = [];
  const expectedVersion = resolveExpectedVersion(options, issues);
  const checkedFiles: string[] = [];

  if (!existsSync(resolvedPluginDir) || !lstatSync(resolvedPluginDir).isDirectory()) {
    issues.push({
      code: "PLUGIN_DIR_MISSING",
      file: ".",
      message: `Plugin directory does not exist: ${resolvedPluginDir}`,
    });

    return {
      ok: false,
      pluginDir: resolvedPluginDir,
      expectedVersion,
      checkedFiles,
      issues,
    };
  }

  const realPluginDir = realpathSync(resolvedPluginDir);
  collectFiles(resolvedPluginDir, realPluginDir, resolvedPluginDir, issues, checkedFiles);

  const manifestVersion = validateManifest(
    resolvedPluginDir,
    realPluginDir,
    expectedVersion,
    issues,
  );
  validateMcpJson(resolvedPluginDir, issues);
  validateLogoPng(resolvedPluginDir, issues);
  const skillLineCount = validateSkillFile(resolvedPluginDir, issues);
  validateReadme(resolvedPluginDir, issues);

  for (const relFile of checkedFiles) {
    const ext = relFile.slice(relFile.lastIndexOf(".")).toLowerCase();
    if (!TEXT_EXTENSIONS.has(ext)) {
      continue;
    }

    const content = readFileSync(join(resolvedPluginDir, relFile), "utf8");
    scanTextSecurity(relFile, content, issues);
  }

  return {
    ok: issues.length === 0,
    pluginDir: resolvedPluginDir,
    expectedVersion,
    ...(manifestVersion !== undefined ? { manifestVersion } : {}),
    ...(skillLineCount !== undefined ? { skillLineCount } : {}),
    checkedFiles,
    issues,
  };
}

export interface CliStreams {
  readonly log?: (line: string) => void;
  readonly error?: (line: string) => void;
}

export async function runCheckPluginBundleCli(
  argv: ReadonlyArray<string>,
  streams: CliStreams = {},
  options: PluginBundleValidationOptions = {},
): Promise<number> {
  const log = streams.log ?? console.log;
  const error = streams.error ?? console.error;
  let pluginDirArg: string | undefined;
  let jsonMode = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--json") {
      jsonMode = true;
    } else if (arg === "--plugin-dir") {
      const next = argv[i + 1];
      if (!next) {
        error("--plugin-dir requires a path argument.");
        return 2;
      }
      pluginDirArg = next;
      i += 1;
    } else if (!arg.startsWith("-")) {
      pluginDirArg = arg;
    } else {
      error(`Unknown argument: ${arg}`);
      return 2;
    }
  }

  const result = await validatePluginBundle(pluginDirArg, options);

  if (jsonMode) {
    log(JSON.stringify(result, null, 2));
  } else if (result.ok) {
    log(
      `OK: Verified plugin bundle "${REQUIRED_PLUGIN_NAME}" v${result.manifestVersion} (${result.skillLineCount} SKILL.md lines, ${result.checkedFiles.length} files, 0 issues).`,
    );
  } else {
    error(`Plugin bundle validation failed (${result.issues.length} issue(s)):`);
    for (const issue of result.issues) {
      error(`  - [${issue.code}] ${issue.file}: ${issue.message}`);
    }
  }

  return result.ok ? 0 : 1;
}

if (import.meta.main) {
  process.exit(await runCheckPluginBundleCli(process.argv.slice(2)));
}
