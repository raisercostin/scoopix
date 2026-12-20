#!/usr/bin/env -S deno run --allow-net --allow-read --allow-write --allow-env --allow-run
import { ensureDir } from "https://deno.land/std@0.224.0/fs/ensure_dir.ts";
import { exists } from "https://deno.land/std@0.224.0/fs/exists.ts";
import { basename, dirname, extname, isAbsolute, join, relative, toFileUrl } from "https://deno.land/std@0.224.0/path/mod.ts";
import { Command } from "https://deno.land/x/cliffy@v1.0.0-rc.4/command/mod.ts";
import { UntarStream } from "jsr:@std/tar@0.1.4/untar-stream";
import { TarStream } from "jsr:@std/tar@0.1.4/tar-stream";
import zlib from "node:zlib";

function passwdHome(user: string): string | null {
  if (Deno.build.os === "windows") return null;
  try {
    const passwd = Deno.readTextFileSync("/etc/passwd");
    for (const line of passwd.split("\n")) {
      const parts = line.split(":");
      if (parts[0] === user && parts[5]) return parts[5];
    }
  } catch {
    return null;
  }
  return null;
}

function scoopixUserHome(): string {
  const home = Deno.env.get("HOME") ?? ".";
  const sudoUser = Deno.env.get("SUDO_USER");
  if (sudoUser && home === "/root") {
    return passwdHome(sudoUser) ?? home;
  }
  return home;
}

let USER_HOME = scoopixUserHome();
let SCOOPIX_HOME = join(USER_HOME, ".scoopix");
let APPS_DIR = join(SCOOPIX_HOME, "apps");
let BIN_DIR = join(SCOOPIX_HOME, "bin");
let DEFAULT_BIN_DIR = join(USER_HOME, "bin");
let CACHE_DIR = join(SCOOPIX_HOME, "cache");
let TEMP_DIR = join(SCOOPIX_HOME, "temp");
let ARTIFACTS_DIR = join(SCOOPIX_HOME, "artifacts");
let STATE_DIR = join(SCOOPIX_HOME, "state");
let SAVED_VERSIONS_FILE = join(SCOOPIX_HOME, "saved-versions.json");
let APPS_STATE_DIR = join(STATE_DIR, "apps");
let SHIMS_STATE_DIR = join(STATE_DIR, "shims");
let LOCKS_DIR = join(SCOOPIX_HOME, "locks");
const SCOOPIX_SYSTEM_COMMAND = "sudo scoopix";

function configureScoopixHome(home: string) {
  USER_HOME = home;
  SCOOPIX_HOME = join(USER_HOME, ".scoopix");
  APPS_DIR = join(SCOOPIX_HOME, "apps");
  BIN_DIR = join(SCOOPIX_HOME, "bin");
  DEFAULT_BIN_DIR = join(USER_HOME, "bin");
  CACHE_DIR = join(SCOOPIX_HOME, "cache");
  TEMP_DIR = join(SCOOPIX_HOME, "temp");
  ARTIFACTS_DIR = join(SCOOPIX_HOME, "artifacts");
  STATE_DIR = join(SCOOPIX_HOME, "state");
  SAVED_VERSIONS_FILE = join(SCOOPIX_HOME, "saved-versions.json");
  APPS_STATE_DIR = join(STATE_DIR, "apps");
  SHIMS_STATE_DIR = join(STATE_DIR, "shims");
  LOCKS_DIR = join(SCOOPIX_HOME, "locks");
}
const SCOOPIX_EXPORT_LINE =
  `export PATH="$HOME/.scoopix/bin:$PATH"\nexport MANPATH="$HOME/.scoopix/share/man:$MANPATH"`;
const DEFAULT_MAIN_BUCKET_URL = "https://github.com/raisercostin/scoopix/raw/refs/heads/main/scoopix-main.json";
const LEGACY_MAIN_BUCKET_URLS = [
  "https://raw.githubusercontent.com/raisercostin/scoopix/main/scoopix-main.json",
];

let VERBOSITY = 1;
let QUIET = 0;
let firstTime = true;
function error(msg: string) {
  logAt(0, "ERROR", msg);
}
function warn(msg: string) {
  logAt(1, "WARN", msg);
}
function status(msg: string) {
  logAt(1, "STATUS", msg);
}
function info(msg: string) {
  logAt(2, "INFO", msg);
}
function debug(msg: string) {
  logAt(3, "DEBUG", msg);
}
function trace(msg: string) {
  logAt(4, "TRACE", msg);
}
function log(level: number, msg: string) {
  const prefix = ["ERROR", "WARN", "INFO", "DEBUG", "TRACE", "TRACE5"][level] ?? "LOG";
  logAt(level, prefix, msg);
}
function logAt(level: number, prefix: string, msg: string) {
  if (firstTime) {
    firstTime = false;
    info(`Scoopix home directory: ${SCOOPIX_HOME}`);
    info(`Scoopix default bin directory: ${DEFAULT_BIN_DIR}`);
    debug(`Scoopix verbosity level: ${VERBOSITY - QUIET}`);
  }
  if (level <= VERBOSITY - QUIET) {
    console.error(`[${prefix}] ${msg}`);
  }
}

function safeStateName(value: string): string {
  return value.replace(/[^A-Za-z0-9_.-]+/g, "_");
}

type BucketAppBinary = {
  version?: string;
  url: string;
  type?: "bin";
  bin?: string;
};

type BucketAppSource = {
  version: string;
  url: string;
  type: "src";
  vars?: Record<string, string | number | boolean>;
  docker: {
    image: string;
    commands: string[];
    output: string;
  };
};

type BucketApp = BucketAppBinary | BucketAppSource;

type BucketManifest = {
  [app: string]: BucketApp;
};

export type ScoopixBinary = string | string[];

/** One pinned archive of a multi-archive package; the hash is verified on every install. */
export interface ScoopixArchive {
  url: string;
  sha256: string;
}

/**
 * Fields for packages assembled from several archives (for example an MSYS2 runtime bundle).
 * Files under `extractRoot` matching `keep` are copied to `<version>/<extractRoot>`, keeping the archive layout.
 * Each `bin` gets launchers in `<version>/bin` named by `shims` (default: the file name without .exe), which run
 * the real binary by full path so its DLLs load from the bundle. `env` sets defaults only when a variable is unset;
 * `{archiveBin}` in a value is `<version>/<extractRoot>`. `envArgs` also passes a variable as a leading option
 * (`RSYNC_RSH` -> `--rsh=<value>`): an MSYS2 binary started from Git Bash runs on a different msys-2.0.dll build
 * and sees only the environment Git Bash started with, not variables set in the shell, but it does receive
 * arguments; options the user passes later still win.
 * `files` writes small text files relative to `<version>`. `aliases` copies an extracted binary under another name
 * (`ssh-msys.exe` from `ssh.exe`). `pathPrepend` puts directories first on PATH for one command's launcher only,
 * so a program it starts by name (rsync running `ssh` or `ssh-msys` from `-e`) finds the bundled copy.
 */
export interface ScoopixArchiveFields {
  archives?: ScoopixArchive[];
  keep?: string[];
  shims?: Record<string, string>;
  env?: Record<string, Record<string, string>>;
  envArgs?: Record<string, Record<string, string>>;
  files?: Record<string, string | string[]>;
  aliases?: Record<string, string>;
  pathPrepend?: Record<string, string[]>;
}

/**
 * How a `url` download is unpacked. `msi` (Windows) unpacks like Scoop: `msiexec /a` copies the files out of the
 * package without installing it, so nothing is registered in Windows and uninstall only removes the folder.
 */
export type ScoopixExtract = "zip" | "tar.gz" | "tgz" | "tar.zst" | "msi";

export interface ScoopixArchEntry extends ScoopixArchiveFields {
  url?: string;
  /** Pinned sha256 of the `url` download, verified on every install (cached or fresh). */
  sha256?: string;
  extract?: ScoopixExtract;
  extractRoot?: string;
  bin: ScoopixBinary;
  shim?: string;
  man?: string; // optional path to a man page inside archive
}
export interface ScoopixDocker {
  image: string;
  commands: string[];
  output: string;
}

export interface ScoopixVersionsFinder {
  url?: string;
  type?: "github-releases" | "web-regex" | "text" | "git-log";
  pattern?: string;
  versionRegex?: string;
  includePrerelease?: boolean;
  path?: string;
  ref?: string;
}

export type ScoopixVersionsFinders = ScoopixVersionsFinder | ScoopixVersionsFinder[];

export interface ScoopixHealthcheck {
  command?: string;
  args?: string[];
  match?: string;
  stream?: "stdout" | "stderr" | "combined";
}

export interface ScoopixSourceReplacement {
  pattern: string;
  replacement: string;
}

export interface ScoopixSrcVersionDetector {
  type?: "regex";
  pattern?: string;
  regex?: string;
  replacement?: string;
}

export interface ScoopixApp extends ScoopixArchiveFields {
  version: string;
  description?: string;
  /** Shown after install, like Scoop notes: usage hints and caveats for the package. */
  notes?: string | string[];
  provides?: string[];
  homepage?: string;
  license?: string;
  vars?: Record<string, string | number | boolean>;
  scripts?: Record<string, string | string[]>;
  depends?: string[];
  type?: "bin" | "src" | "meta";
  url?: string;
  /** Pinned sha256 of the `url` download, verified on every install (cached or fresh). */
  sha256?: string;
  git?: string;
  ref?: string;
  path?: string;
  urls?: string[];
  extract?: ScoopixExtract;
  extractRoot?: string;
  bin?: ScoopixBinary;
  shim?: string;
  versionsFinder?: ScoopixVersionsFinders;
  healthcheck?: ScoopixHealthcheck;
  arch?: Record<string, ScoopixArchEntry>;
  docker?: ScoopixDocker;
  rustc?: { args?: string[]; fallbackArgs?: string[] };
  srcVersionDetector?: ScoopixSrcVersionDetector;
  sourceReplacements?: ScoopixSourceReplacement[];
}

export type ScoopixManifest = Record<string, ScoopixApp>;

type ScoopixConfig = { buckets: Record<string, string> };

type ShimState = {
  name: string;
  owner: string;
  version: string;
  target: string;
  updatedAt: string;
};

type AppState = {
  name: string;
  owner: string;
  version: string;
  updatedAt: string;
  provenance?: Record<string, unknown>;
};

type SavedVersion = {
  version: string;
  reason?: string;
  pinned?: boolean;
  savedAt: string;
};

type SavedVersionsFile = {
  version: 1;
  apps: Record<string, SavedVersion[]>;
};

type IgnoredVersionsFile = {
  version: 1;
  apps: Record<string, { version: string; reason?: string; ignoredAt: string }[]>;
};

const IGNORED_VERSIONS_FILE = () => join(STATE_DIR, "ignored-versions.json");

async function readConfig(): Promise<ScoopixConfig> {
  const cfgPath = join(SCOOPIX_HOME, "config.json");
  if (!(await exists(cfgPath))) return { buckets: {} };
  const cfg = JSON.parse(await Deno.readTextFile(cfgPath));
  cfg.buckets ??= {};
  return cfg;
}

async function writeConfig(cfg: ScoopixConfig) {
  await ensureDir(SCOOPIX_HOME);
  await chownToSudoUser(SCOOPIX_HOME);
  const cfgPath = join(SCOOPIX_HOME, "config.json");
  await Deno.writeTextFile(cfgPath, JSON.stringify(cfg, null, 2));
  await chownToSudoUser(cfgPath);
}

async function listBuckets(): Promise<{ name: string; path: string }[]> {
  info(`Listing buckets from ${SCOOPIX_HOME}`);
  const cfg = await readConfig();
  return Object.entries(cfg.buckets ?? {}).map(([name, path]) => ({ name, path }));
}

async function ensureDefaultMainBucket(): Promise<void> {
  const cfg = await readConfig();
  if (cfg.buckets.main && !LEGACY_MAIN_BUCKET_URLS.includes(cfg.buckets.main)) return;
  const action = cfg.buckets.main ? "Updated" : "Configured";
  cfg.buckets.main = DEFAULT_MAIN_BUCKET_URL;
  await writeConfig(cfg);
  status(`${action} default bucket 'main' -> ${DEFAULT_MAIN_BUCKET_URL}`);
}

async function addBucket(url: string, name?: string) {
  const cfg = await readConfig();

  const bucketName = name || url.split("/").pop()?.replace(/\.json$/, "") || "bucket";
  if (RESERVED_BUCKET_NAMES.includes(bucketName)) {
    console.error(`Bucket name '${bucketName}' is reserved for direct (bucketless) installs; pass a different name: scoopix bucket add ${url} <name>`);
    Deno.exit(1);
  }
  const absPath = url.startsWith("http://") || url.startsWith("https://")
    ? url
    : isAbsolute(nativeLocalPath(url))
    ? nativeLocalPath(url)
    : join(Deno.cwd(), url);

  cfg.buckets[bucketName] = absPath;
  await writeConfig(cfg);
  console.log(`Added bucket '${bucketName}' -> ${absPath}`);
}

async function removeBucket(name: string) {
  const cfg = await readConfig();
  const existing = cfg.buckets[name];
  if (!existing) {
    console.error(`Bucket '${name}' is not configured.`);
    Deno.exit(1);
  }
  delete cfg.buckets[name];
  await writeConfig(cfg);
  console.log(`Removed bucket '${name}' -> ${existing}`);
}

async function readSavedVersions(): Promise<SavedVersionsFile> {
  if (!(await exists(SAVED_VERSIONS_FILE))) return { version: 1, apps: {} };
  const parsed = JSON.parse(await Deno.readTextFile(SAVED_VERSIONS_FILE));
  parsed.version ??= 1;
  parsed.apps ??= {};
  let migrated = false;
  for (const key of Object.keys(parsed.apps)) {
    const owner = normalizeOwner(key);
    if (owner === key) continue;
    parsed.apps[owner] = [...(parsed.apps[owner] ?? []), ...parsed.apps[key]];
    delete parsed.apps[key];
    migrated = true;
  }
  if (migrated) await writeSavedVersions(parsed);
  return parsed;
}

async function writeSavedVersions(saved: SavedVersionsFile) {
  await ensureDir(SCOOPIX_HOME);
  await Deno.writeTextFile(SAVED_VERSIONS_FILE, JSON.stringify(saved, null, 2) + "\n");
  await chownToSudoUser(SAVED_VERSIONS_FILE);
}

async function readIgnoredVersions(): Promise<IgnoredVersionsFile> {
  const path = IGNORED_VERSIONS_FILE();
  if (!(await exists(path))) return { version: 1, apps: {} };
  const parsed = JSON.parse(await Deno.readTextFile(path));
  parsed.version ??= 1;
  parsed.apps ??= {};
  return parsed;
}

async function writeIgnoredVersions(ignored: IgnoredVersionsFile) {
  await ensureDir(STATE_DIR);
  await Deno.writeTextFile(IGNORED_VERSIONS_FILE(), JSON.stringify(ignored, null, 2) + "\n");
  await chownToSudoUser(IGNORED_VERSIONS_FILE());
}

async function saveVersion(app: string, version?: string, reason?: string) {
  const parsed = parseVersionedAppSpec(app);
  const requestedVersion = version || parsed.version;
  if (!requestedVersion) throw new Error("save requires a version, for example: save micro@2.0.15");
  const { appName, bucket } = await resolveAppMetadata(parsed.app);
  const appId = `${bucket}/${appName}`;
  const saved = await readSavedVersions();
  const entries = saved.apps[appId] ?? [];
  const existing = entries.find((entry) => entry.version === requestedVersion);
  if (existing) {
    existing.reason = reason ?? existing.reason;
    existing.savedAt = new Date().toISOString();
  } else {
    entries.push({ version: requestedVersion, reason, savedAt: new Date().toISOString() });
  }
  saved.apps[appId] = uniqueSortedVersions(entries.map((entry) => entry.version))
    .map((entryVersion) => entries.find((entry) => entry.version === entryVersion)!);
  await writeSavedVersions(saved);
  console.log(`Saved ${appId}@${requestedVersion}${reason ? ` - ${reason}` : ""}`);
}

async function unsaveVersion(app: string, version?: string) {
  const parsed = parseVersionedAppSpec(app);
  const requestedVersion = version || parsed.version;
  if (!requestedVersion) throw new Error("unsave requires a version, for example: unsave micro@2.0.15");
  const { appName, bucket } = await resolveAppMetadata(parsed.app);
  const appId = `${bucket}/${appName}`;
  const saved = await readSavedVersions();
  const before = saved.apps[appId] ?? [];
  const after = before.filter((entry) => entry.version !== requestedVersion);
  if (after.length === before.length) {
    console.error(`${appId}@${requestedVersion} is not saved.`);
    Deno.exit(1);
  }
  if (after.length) saved.apps[appId] = after;
  else delete saved.apps[appId];
  await writeSavedVersions(saved);
  console.log(`Removed saved version ${appId}@${requestedVersion}`);
}

function formatSavedEntry(appId: string, entry: SavedVersion): string {
  const pin = entry.pinned ? " [pinned]" : "";
  return `${appId}@${entry.version}${pin}${entry.reason ? ` - ${entry.reason}` : ""}`;
}

async function savedVersionEntries(appId?: string): Promise<string[]> {
  const saved = await readSavedVersions();
  const lines: string[] = [];
  const entries = appId ? [[appId, saved.apps[appId] ?? []] as const] : Object.entries(saved.apps);
  for (const [savedApp, versions] of entries) {
    for (const entry of versions) lines.push(formatSavedEntry(savedApp, entry));
  }
  return lines;
}

async function printSavedVersions(app?: string) {
  let appId: string | undefined;
  if (app) {
    const parsed = parseVersionedAppSpec(app);
    const { appName, bucket } = await resolveAppMetadata(parsed.app);
    appId = `${bucket}/${appName}`;
  }
  const lines = await savedVersionEntries(appId);
  if (lines.length === 0) {
    console.log("No saved versions.");
    return;
  }
  for (const line of lines) console.log(line);
}

async function appIdForSavedState(app: string): Promise<{ appName: string; appId: string }> {
  const parsed = parseVersionedAppSpec(app);
  const appName = parsed.app.includes("/") ? parsed.app.split("/").pop()! : parsed.app;
  const state = await readAppState(appName);
  if (state?.owner) {
    if (parsed.app.includes("/") && state.owner !== parsed.app) {
      throw new Error(`'${appName}' is installed as ${state.owner}, not ${parsed.app}. Use '${state.owner}' or '${appName}'.`);
    }
    return { appName, appId: state.owner };
  }
  const resolved = await resolveAppMetadata(parsed.app);
  return { appName: resolved.appName, appId: `${resolved.bucket}/${resolved.appName}` };
}

async function pinVersion(app: string, version?: string, reason?: string) {
  const parsed = parseVersionedAppSpec(app);
  const { appName, appId } = await appIdForSavedState(parsed.app);
  const requestedVersion = version || parsed.version || await installedVersion(appName);
  if (!requestedVersion) throw new Error(`pin requires an installed app or explicit version, for example: pin ${appName}@1.2.3`);
  const saved = await readSavedVersions();
  const entries = saved.apps[appId] ?? [];
  const existing = entries.find((entry) => entry.version === requestedVersion);
  if (existing) {
    existing.pinned = true;
    existing.reason = reason ?? existing.reason;
    existing.savedAt = new Date().toISOString();
  } else {
    entries.push({ version: requestedVersion, reason, pinned: true, savedAt: new Date().toISOString() });
  }
  saved.apps[appId] = uniqueSortedVersions(entries.map((entry) => entry.version))
    .map((entryVersion) => entries.find((entry) => entry.version === entryVersion)!);
  await writeSavedVersions(saved);
  console.log(`Pinned ${appId}@${requestedVersion}${reason ? ` - ${reason}` : ""}`);
}

async function unpinVersion(app: string, version?: string) {
  const parsed = parseVersionedAppSpec(app);
  const { appId } = await appIdForSavedState(parsed.app);
  const requestedVersion = version || parsed.version;
  const saved = await readSavedVersions();
  const entries = saved.apps[appId] ?? [];
  let changed = false;
  const after = entries.map((entry) => {
    if (requestedVersion && entry.version !== requestedVersion) return entry;
    if (!entry.pinned) return entry;
    changed = true;
    const { pinned: _pinned, ...rest } = entry;
    return rest;
  });
  if (!changed) throw new Error(requestedVersion ? `${appId}@${requestedVersion} is not pinned.` : `${appId} has no pinned versions.`);
  const kept = after.filter((entry) => entry.reason || entry.pinned);
  if (kept.length) saved.apps[appId] = kept;
  else delete saved.apps[appId];
  await writeSavedVersions(saved);
  console.log(`Unpinned ${requestedVersion ? `${appId}@${requestedVersion}` : appId}`);
}

async function pinnedInstalledVersion(appName: string): Promise<SavedVersion | null> {
  const state = await readAppState(appName);
  const current = await installedVersion(appName);
  if (!state?.owner || !current) return null;
  const saved = await readSavedVersions();
  return saved.apps[state.owner]?.find((entry) => entry.version === current && entry.pinned) ?? null;
}

interface AppListRow {
  id: string;
  /** Command (shim) names exposed on PATH; may differ from the app name via --as or --shim-prefix. */
  commands?: string[];
  description?: string;
  provides?: string[];
  installed?: string;
  /** Bucket manifest version, shown for apps that are not installed. */
  available?: string;
  live?: boolean;
  source?: string;
  sourceFromManifest?: boolean;
}

function displayCommandName(shimName: string): string {
  return shimName.replace(/\.(exe|cmd|bat|ps1)$/i, "");
}

/**
 * Aligned columns: command names, `<bucket>/<name>:<version>`, then `@ [live:]<source>` for installed
 * apps or the description for catalog apps that are not installed (command column `-`). `--full` adds indented description and provides.
 */
function renderAppRows(rows: AppListRow[], full: boolean): string[] {
  if (rows.length === 0) return [];
  const commands = (row: AppListRow) => row.commands?.length ? row.commands.join(", ") : "-";
  const pkg = (row: AppListRow) => `${row.id}:${row.installed ?? row.available ?? "?"}`;
  const commandWidth = Math.max(...rows.map((row) => commands(row).length));
  const pkgWidth = Math.max(...rows.map((row) => pkg(row).length));
  const indent = " ".repeat(commandWidth + 2);
  const lines: string[] = [];
  for (const row of rows) {
    let tail: string;
    if (row.installed) {
      const live = row.live ? "live:" : "";
      tail = row.source
        ? `@ ${live}${row.source}${row.sourceFromManifest ? " (bucket manifest)" : ""}`
        : row.live ? "@ live" : "";
    } else {
      tail = row.description ?? "";
    }
    lines.push(`${commands(row).padEnd(commandWidth)}  ${pkg(row).padEnd(pkgWidth)}  ${tail}`.trimEnd());
    if (full && row.installed && row.description) lines.push(`${indent}${row.description}`);
    if (full && row.provides?.length) lines.push(`${indent}provides: ${row.provides.join(", ")}`);
  }
  return lines;
}

/** Command names per owner, read once from shim state. */
async function shimNamesByOwner(): Promise<Map<string, string[]>> {
  const byOwner = new Map<string, string[]>();
  try {
    for await (const entry of Deno.readDir(SHIMS_STATE_DIR)) {
      if (!entry.isFile || !entry.name.endsWith(".json")) continue;
      try {
        const state = await readShimStateFile(join(SHIMS_STATE_DIR, entry.name));
        byOwner.set(state.owner, [...(byOwner.get(state.owner) ?? []), displayCommandName(state.name)]);
      } catch {
        // unreadable shim state is reported by the commands that manage shims
      }
    }
  } catch {
    // no shims yet
  }
  // agspace and agspace.cmd are one command for the reader.
  for (const [owner, names] of byOwner) byOwner.set(owner, [...new Set(names)].sort());
  return byOwner;
}

/** Where an installed app came from: local source file, source URL, or git repo path. */
function installedSourceText(provenance?: Record<string, unknown>): string | undefined {
  if (!provenance) return undefined;
  const text = (value: unknown) => typeof value === "string" && value ? value : undefined;
  const git = text(provenance.git);
  const path = text(provenance.path);
  return text(provenance.sourceFile) ?? text(provenance.directSourceUrl) ??
    (git ? (path ? `${git} ${path}` : git) : undefined) ?? text(provenance.url);
}

/** Source declared by a bucket manifest; used when an older install recorded no provenance. */
function manifestSourceText(meta?: unknown): string | undefined {
  const m = meta as { url?: unknown; git?: unknown; path?: unknown } | undefined;
  const text = (value: unknown) => typeof value === "string" && value ? value : undefined;
  const git = text(m?.git);
  return git ? (text(m?.path) ? `${git} ${text(m?.path)}` : git) : text(m?.url);
}

type InstalledAppState = Awaited<ReturnType<typeof readAppState>>;

async function installedRow(
  id: string,
  app: string,
  meta: ScoopixApp | undefined,
  state: InstalledAppState,
  shims: Map<string, string[]>,
): Promise<AppListRow | null> {
  const installed = await installedVersion(app);
  if (!installed) return null;
  const recorded = installedSourceText(state?.provenance);
  const declared = recorded ? undefined : manifestSourceText(meta);
  return {
    id,
    commands: shims.get(state?.owner ?? id) ?? [app],
    description: meta?.description,
    provides: meta?.provides,
    installed,
    live: state?.provenance?.sourceMode === "live",
    source: recorded ?? declared,
    sourceFromManifest: Boolean(declared),
  };
}

function appMatchesQuery(bucket: string, app: string, meta: ScoopixApp, query?: string): boolean {
  if (!query) return true;
  const normalized = query.toLowerCase();
  return [
    bucket,
    app,
    `${bucket}/${app}`,
    meta.description ?? "",
    meta.homepage ?? "",
    ...(meta.provides ?? []),
  ].some((value) => value.toLowerCase().includes(normalized));
}

async function catalogAppLines(full: boolean, query?: string): Promise<string[]> {
  const buckets = await loadAllBuckets();
  const rows: AppListRow[] = [];
  const listed = new Set<string>();
  const shims = await shimNamesByOwner();
  for (const [bucket, manifest] of buckets) {
    for (const [app, meta] of Object.entries(manifest)) {
      if (!appMatchesQuery(bucket, app, meta, query)) continue;
      const id = `${bucket}/${app}`;
      listed.add(id);
      const state = await readAppState(app);
      // Only the installed owner is marked; dev/rtee being installed does not make main/rtee installed.
      const owned = !state?.owner || state.owner === id;
      const row = owned ? await installedRow(id, app, meta as ScoopixApp, state, shims) : null;
      const appMeta = meta as ScoopixApp;
      rows.push(row ?? { id, description: appMeta.description, provides: appMeta.provides, available: appMeta.version });
    }
  }
  // Installed apps whose owner is not a configured bucket (direct installs) are part of "all" too.
  if (await pathExistsNoFollow(APPS_DIR)) {
    for await (const entry of Deno.readDir(APPS_DIR)) {
      if (!entry.isDirectory) continue;
      const state = await readAppState(entry.name);
      if (!state?.owner || listed.has(state.owner)) continue;
      const [bucket, app] = state.owner.includes("/") ? state.owner.split("/") : ["<unknown>", entry.name];
      if (!appMatchesQuery(bucket, app, { version: state.version } as ScoopixApp, query)) continue;
      const row = await installedRow(`${bucket}/${app}`, entry.name, undefined, state, shims);
      if (row) rows.push(row);
    }
  }
  return renderAppRows(rows, full);
}

async function listApps(full: boolean, installedOnly = true, query?: string) {
  info(`listApps called with full=${full}`);

  if (installedOnly) {
    await listInstalledApps(full);
    return;
  }

  const lines = await catalogAppLines(full, query);
  if (lines.length === 0) {
    console.log(query ? `No apps matched '${query}'.` : "No apps available.");
    return;
  }
  for (const line of lines) console.log(line);

  info("listApps completed");
}

async function installedAppLines(full: boolean): Promise<string[]> {
  if (!(await pathExistsNoFollow(APPS_DIR))) {
    return [];
  }

  const rows: AppListRow[] = [];
  const shims = await shimNamesByOwner();
  for await (const entry of Deno.readDir(APPS_DIR)) {
    if (!entry.isDirectory) continue;
    const app = entry.name;
    if (!(await installedVersion(app))) continue;
    const found = await findApp(app, { allowInstalledOwnerStub: true });
    const state = await readAppState(app);
    const row = await installedRow(`${found?.bucket ?? "<unknown>"}/${app}`, app, found?.info, state, shims);
    if (row) rows.push(row);
  }
  rows.sort((a, b) => (a.commands?.[0] ?? a.id).localeCompare(b.commands?.[0] ?? b.id));
  return renderAppRows(rows, full);
}

async function listInstalledApps(full: boolean) {
  const lines = await installedAppLines(full);
  if (lines.length === 0) {
    console.log("No installed apps found.");
    return;
  }
  for (const line of lines) console.log(line);
}
async function loadBucket(name: string, path: string): Promise<BucketManifest | null> {
  const manifest: BucketManifest = {};

  try {
    if (path.startsWith("http://") || path.startsWith("https://")) {
      // Remote single-file bucket
      const res = await fetch(path);
      if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
      const text = await res.text();
      const parsed: BucketManifest = JSON.parse(text);
      Object.assign(manifest, parsed);
      info(`Loaded remote bucket '${name}' with ${Object.keys(parsed).length} apps`);
    } else {
      const stat = await Deno.stat(path);
      if (stat.isFile && path.endsWith(".json")) {
        // Local single-file bucket
        const text = await Deno.readTextFile(path);
        const parsed: BucketManifest = JSON.parse(text);
        Object.assign(manifest, parsed);
        info(`Loaded single-file bucket '${name}' with ${Object.keys(parsed).length} apps`);
      } else if (stat.isDirectory) {
        // Local directory bucket
        for await (const file of Deno.readDir(path)) {
          if (file.isFile && file.name.endsWith(".json")) {
            const appName = file.name.replace(/\.json$/, "");
            const text = await Deno.readTextFile(join(path, file.name));
            try {
              manifest[appName] = JSON.parse(text);
              info(`Loaded app '${appName}' from bucket '${name}'`);
            } catch (err) {
              warn(`Failed to parse ${file.name} in bucket '${name}': ${err}`);
            }
          }
        }
        info(`Loaded directory bucket '${name}' with ${Object.keys(manifest).length} apps`);
      }
    }

    return manifest;
  } catch (err) {
    error(`Failed to load bucket '${name}' from ${path}: ${err}`);
    return null;
  }
}

async function loadAllBuckets(): Promise<Map<string, BucketManifest>> {
  info(`Loading buckets from config in ${SCOOPIX_HOME}`);
  const buckets = new Map<string, BucketManifest>();
  await ensureDefaultMainBucket();
  const entries = await listBuckets();

  if (entries.length === 0) {
    info("No buckets registered");
  }

  for (const { name, path } of entries) {
    info(`Reading bucket '${name}' at ${path}`);
    const manifest = await loadBucket(name, path);
    if (manifest) {
      buckets.set(name, manifest);
    }
  }

  return buckets;
}

async function loadConfiguredBucket(name: string): Promise<BucketManifest | null> {
  await ensureDefaultMainBucket();
  const entries = await listBuckets();
  const entry = entries.find((candidate) => candidate.name === name);
  return entry ? await loadBucket(entry.name, entry.path) : null;
}

async function findApp(
  app: string,
  opts: { allowInstalledOwnerStub?: boolean } = {},
): Promise<{ bucket: string; appName: string; info: ScoopixApp } | null> {
  const parsed = parseVersionedAppSpec(app);
  app = parsed.app;

  // case: user specified bucket/app
  if (app.includes("/")) {
    const buckets = await loadAllBuckets();
    const [bucketName, appName] = app.split("/", 2);
    const manifest = buckets.get(bucketName);
    if (manifest && manifest[appName]) {
      return { bucket: bucketName, appName, info: manifest[appName] };
    }
    return null;
  }

  // case: already installed app; keep following the bucket that owns it
  const appState = await readAppState(app);
  const owner = appState?.owner;
  if (owner?.includes("/")) {
    const [bucketName, appName] = owner.split("/", 2);
    const manifest = await loadConfiguredBucket(bucketName);
    if (appName === app && manifest?.[appName]) {
      return { bucket: bucketName, appName, info: manifest[appName] };
    }
    if (appName === app) {
      if (opts.allowInstalledOwnerStub) {
        return { bucket: bucketName, appName, info: { version: appState.version } };
      }
      throw new Error(
        `installed app '${app}' is owned by ${owner}, but bucket '${bucketName}' is not loaded or no longer contains '${appName}'`,
      );
    }
  }

  // case: search across all buckets for a fresh install
  const buckets = await loadAllBuckets();
  const matches: { bucket: string; appName: string; info: ScoopixApp }[] = [];
  for (const [bucket, manifest] of buckets) {
    if (manifest[app]) matches.push({ bucket, appName: app, info: manifest[app] });
  }
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw new Error(
      `There are multiple '${app}' packages: ${
        matches.map((match) => `${match.bucket}/${match.appName}`).join(", ")
      }. Specify which one.`,
    );
  }

  return null;
}

async function findAppMatches(app: string): Promise<{ bucket: string; appName: string; info: ScoopixApp }[]> {
  const parsed = parseVersionedAppSpec(app);
  const baseApp = parsed.app;
  if (baseApp.includes("/")) {
    const found = await findApp(baseApp);
    return found ? [found] : [];
  }

  const appState = await readAppState(baseApp);
  if (appState?.owner) {
    const found = await findApp(baseApp);
    return found ? [found] : [];
  }

  const buckets = await loadAllBuckets();
  const matches: { bucket: string; appName: string; info: ScoopixApp }[] = [];
  for (const [bucket, manifest] of buckets) {
    if (manifest[baseApp]) matches.push({ bucket, appName: baseApp, info: manifest[baseApp] });
  }
  return matches;
}

/** Owner prefix for bucketless installs, whether from a local file or a URL. */
const DIRECT_OWNER = "direct";
/** Owner prefixes used before `direct`; still accepted and rewritten to `direct/<name>`. */
const LEGACY_DIRECT_OWNERS = ["local", "source"];
const RESERVED_BUCKET_NAMES = [DIRECT_OWNER, ...LEGACY_DIRECT_OWNERS];

function normalizeOwner(owner: string): string {
  const slash = owner.indexOf("/");
  if (slash < 0 || owner.includes("://")) return owner;
  return LEGACY_DIRECT_OWNERS.includes(owner.slice(0, slash)) ? `${DIRECT_OWNER}/${owner.slice(slash + 1)}` : owner;
}

function parseVersionedAppSpec(app: string): { app: string; version?: string } {
  const slash = app.lastIndexOf("/");
  const at = app.lastIndexOf("@");
  if (at > slash) {
    return { app: normalizeOwner(app.slice(0, at)), version: app.slice(at + 1) };
  }
  return { app: normalizeOwner(app) };
}

async function resolveAppMetadata(
  app: string,
): Promise<{ appName: string; version: string; info: ScoopixApp; bucket: string }> {
  const found = await findApp(app);
  if (!found) {
    error(`app '${app}' not found`);
    console.error(`App '${app}' not found in any bucket.`);
    Deno.exit(1);
  }
  return {
    appName: found.appName,
    version: found.info.version ?? "unknown",
    info: found.info,
    bucket: found.bucket,
  };
}

function compareVersionStrings(a: string, b: string): number {
  const left = a.split(/[.-]/).map((part) => Number.parseInt(part, 10));
  const right = b.split(/[.-]/).map((part) => Number.parseInt(part, 10));
  const len = Math.max(left.length, right.length);
  for (let i = 0; i < len; i++) {
    const av = Number.isFinite(left[i]) ? left[i] : 0;
    const bv = Number.isFinite(right[i]) ? right[i] : 0;
    if (av !== bv) return av - bv;
  }
  return a.localeCompare(b);
}

function collectVersionsFromText(text: string, regexText: string): string[] {
  const regex = new RegExp(regexText, "gm");
  const versions = new Set<string>();
  for (const match of text.matchAll(regex)) {
    versions.add(match[1] ?? match[0]);
  }
  return [...versions].sort((a, b) => compareVersionStrings(b, a));
}

function uniqueSortedVersions(versions: string[]): string[] {
  return [...new Set(versions.filter(Boolean))].sort((a, b) => compareVersionStrings(b, a));
}

async function discoverVersionsFromFinder(source: ScoopixVersionsFinder): Promise<string[]> {
  const pattern = source.pattern ?? source.versionRegex;
  if (!source.url || !pattern) throw new Error("web/github versionsFinder requires url and pattern");
  const response = await fetch(source.url);
  if (!response.ok) throw new Error(`versionsFinder fetch failed: HTTP ${response.status} ${response.statusText}`);
  const text = await response.text();

  if ((source.type ?? "web-regex") === "github-releases") {
    const releases = JSON.parse(text);
    const tags = Array.isArray(releases)
      ? releases
        .filter((release) => source.includePrerelease || (!release.draft && !release.prerelease))
        .map((release) => String(release.tag_name ?? ""))
      : [String(releases.tag_name ?? "")];
    return collectVersionsFromText(tags.filter(Boolean).join("\n"), pattern);
  }

  return collectVersionsFromText(text, pattern);
}

async function discoverVersions(appId: string, infoObj: ScoopixApp): Promise<string[]> {
  const versionsFinder = infoObj.versionsFinder;
  if (!versionsFinder && sourceGitInfo(infoObj)) {
    return uniqueSortedVersions(await discoverGitFileVersions(appId.split("/").pop() ?? appId, infoObj));
  }
  if (!versionsFinder) {
    error(`versions: '${appId}' has no versionsFinder in the loaded manifest`);
    console.error("Add versionsFinder to the bucket manifest, or refresh/use a bucket that contains it.");
    Deno.exit(1);
  }

  const sources = Array.isArray(versionsFinder) ? versionsFinder : [versionsFinder];
  const versions: string[] = [];
  for (const source of sources) {
    if ((source.type ?? "web-regex") === "git-log") {
      versions.push(...await discoverGitFileVersions(appId.split("/").pop() ?? appId, infoObj, source));
    } else {
      versions.push(...await discoverVersionsFromFinder(source));
    }
  }
  return uniqueSortedVersions(versions);
}

/** `dropPins`: leave out `sha256`, for installing a version the bucket has no pinned hash for. */
function replaceVersionInValue(value: unknown, oldVersion: string, newVersion: string, dropPins = false): unknown {
  if (typeof value === "string") return value.split(oldVersion).join(newVersion);
  if (Array.isArray(value)) return value.map((item) => replaceVersionInValue(item, oldVersion, newVersion, dropPins));
  if (value && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      if (key === "versionsFinder") {
        result[key] = child;
        continue;
      }
      // A pinned hash belongs to the bucket's version: another version has no pin (bucket autoupdate adds one).
      if (dropPins && key === "sha256" && oldVersion !== newVersion) continue;
      result[key] = replaceVersionInValue(child, oldVersion, newVersion, dropPins);
    }
    return result;
  }
  return value;
}

async function updateManifestAppVersion(app: string, requestedVersion: string) {
  if (!requestedVersion) throw new Error("update requires a version, for example: update micro 2.0.15");
  await ensureDefaultMainBucket();
  const entries = await listBuckets();
  const requestedBucket = app.includes("/") ? app.split("/", 2)[0] : null;
  const appName = app.includes("/") ? app.split("/", 2)[1] : app;

  for (const { name: bucket, path } of entries) {
    if (requestedBucket && bucket !== requestedBucket) continue;
    const manifest = await loadBucket(bucket, path);
    if (!manifest?.[appName]) continue;

    const infoObj = manifest[appName] as ScoopixApp;
    const appId = `${bucket}/${appName}`;
    const oldVersion = infoObj.version ?? "unknown";
    const versions = await discoverVersions(appId, infoObj);
    if (!versions.includes(requestedVersion)) {
      throw new Error(
        `${appId}: version ${requestedVersion} was not found in versionsFinder. Available: ${versions.join(", ")}`,
      );
    }
    if (oldVersion === requestedVersion) {
      console.log(`${appId}: already at manifest version ${requestedVersion}`);
      return;
    }
    if (path.startsWith("http://") || path.startsWith("https://")) {
      throw new Error(`${appId}: bucket '${bucket}' is remote and cannot be updated in place: ${path}`);
    }

    const updatedApp = replaceVersionInValue(infoObj, oldVersion, requestedVersion) as ScoopixApp;
    updatedApp.version = requestedVersion;
    const stat = await Deno.stat(path);
    if (stat.isFile && path.endsWith(".json")) {
      const parsed: BucketManifest = JSON.parse(await Deno.readTextFile(path));
      parsed[appName] = updatedApp;
      await Deno.writeTextFile(path, JSON.stringify(parsed, null, 2) + "\n");
      console.log(`${appId}: updated manifest ${oldVersion} -> ${requestedVersion} in ${path}`);
      return;
    }
    if (stat.isDirectory) {
      const appPath = join(path, `${appName}.json`);
      await Deno.writeTextFile(appPath, JSON.stringify(updatedApp, null, 2) + "\n");
      console.log(`${appId}: updated manifest ${oldVersion} -> ${requestedVersion} in ${appPath}`);
      return;
    }
    throw new Error(`${appId}: bucket path is not a writable JSON file or directory: ${path}`);
  }

  throw new Error(`App '${app}' not found in configured buckets.`);
}

async function bucketPath(bucket: string): Promise<string | null> {
  const entries = await listBuckets();
  return entries.find((entry) => entry.name === bucket)?.path ?? null;
}

async function installedVersions(appName: string): Promise<string[]> {
  const appDir = join(APPS_DIR, appName);
  if (!(await pathExistsNoFollow(appDir))) return [];
  const versions: string[] = [];
  for await (const entry of Deno.readDir(appDir)) {
    if (entry.name === "current") continue;
    if (entry.isDirectory || entry.isSymlink) versions.push(entry.name);
  }
  return uniqueSortedVersions(versions);
}

async function bucketVersionHistory(bucket: string, appName: string, currentVersion: string): Promise<string[]> {
  const path = await bucketPath(bucket);
  if (!path || path.startsWith("http://") || path.startsWith("https://")) {
    return uniqueSortedVersions([currentVersion]);
  }

  const root = await gitRootForBucketPath(path);
  if (!root) {
    return uniqueSortedVersions([currentVersion]);
  }

  let stat: Deno.FileInfo;
  try {
    stat = await Deno.stat(path);
  } catch {
    return uniqueSortedVersions([currentVersion]);
  }
  const historyFile = stat.isDirectory ? join(path, `${appName}.json`) : path;
  const relPath = relative(root, historyFile).replaceAll("\\", "/");
  const commits = await captureCommand("git", ["-C", root, "log", "--format=%H", "--", relPath]);
  if (commits.code !== 0 || !commits.stdout) {
    return uniqueSortedVersions([currentVersion]);
  }

  const versions = [currentVersion];
  for (const hash of commits.stdout.split(/\r?\n/).filter(Boolean).slice(0, 100)) {
    const fileAtCommit = await captureCommand("git", ["-C", root, "show", `${hash}:${relPath}`]);
    if (fileAtCommit.code !== 0 || !fileAtCommit.stdout) continue;
    try {
      const parsed = JSON.parse(fileAtCommit.stdout);
      const version = stat.isDirectory ? parsed.version : parsed[appName]?.version;
      if (version) versions.push(String(version));
    } catch {
      // Ignore historical manifest revisions that are not parseable as JSON.
    }
  }

  return uniqueSortedVersions(versions);
}

async function gitRootForBucketPath(path: string): Promise<string | null> {
  if (path.startsWith("http://") || path.startsWith("https://")) return null;
  let dir = path;
  try {
    const stat = await Deno.stat(path);
    if (stat.isFile) dir = dirname(path);
  } catch {
    return null;
  }
  const result = await captureCommand("git", ["-C", dir, "rev-parse", "--show-toplevel"]);
  return result.code === 0 ? result.stdout.trim() : null;
}

async function forceBucketUpdate(target?: string) {
  await ensureDefaultMainBucket();
  const entries = await listBuckets();
  const parsed = target ? parseVersionedAppSpec(target) : undefined;
  const requestedBucket = parsed?.app.includes("/") ? parsed.app.split("/", 2)[0] : null;
  const targetBucket = requestedBucket ?? entries.find((entry) => entry.name === target)?.name ?? null;
  const touched = new Set<string>();

  for (const { name, path } of entries) {
    if (targetBucket && name !== targetBucket) continue;
    const root = await gitRootForBucketPath(path);
    if (!root || touched.has(root)) continue;
    touched.add(root);
    status(`Updating bucket '${name}' via git pull in ${root}`);
    await runCommandWithLogs("git", ["-C", root, "pull", "--ff-only"], `bucket update ${name}`, root, {
      briefFailure: true,
    });
  }
  if (touched.size === 0) {
    status("No git-backed local buckets to update.");
  }
}

async function bucketGitRoot(bucketName: string): Promise<string> {
  const path = await bucketPath(bucketName);
  if (!path) throw new Error(`Bucket '${bucketName}' is not configured.`);
  if (path.startsWith("http://") || path.startsWith("https://")) {
    throw new Error(`Bucket '${bucketName}' is remote-only; clone it locally before maintaining it.`);
  }
  const root = await gitRootForBucketPath(path);
  if (!root) throw new Error(`Bucket '${bucketName}' is not git-backed: ${path}`);
  return root;
}

async function bucketNameFromApp(app: string): Promise<string> {
  const parsed = parseVersionedAppSpec(app);
  if (parsed.app.includes("/")) return parsed.app.split("/", 2)[0];
  const { bucket } = await resolveAppMetadata(parsed.app);
  return bucket;
}

async function bucketDiscover(app: string) {
  await printVersions(app);
}

async function bucketImport(app: string, requestedVersion?: string) {
  const parsed = parseVersionedAppSpec(app);
  const targetVersion = requestedVersion ?? parsed.version;
  const { appName, bucket, info: infoObj } = await resolveAppMetadata(parsed.app);
  const appId = `${bucket}/${appName}`;
  const versions = targetVersion ? [targetVersion] : await discoverVersions(appId, infoObj);
  const saved = await readSavedVersions();
  const entries = saved.apps[appId] ?? [];
  for (const version of versions) {
    if (!entries.some((entry) => entry.version === version)) {
      entries.push({ version, reason: "imported", savedAt: new Date().toISOString() });
    }
  }
  saved.apps[appId] = uniqueSortedVersions(entries.map((entry) => entry.version))
    .map((version) => entries.find((entry) => entry.version === version)!);
  await writeSavedVersions(saved);
  console.log(`Imported ${versions.length} version${versions.length === 1 ? "" : "s"} for ${appId}.`);
}

async function bucketIgnore(app: string, version: string, reason?: string) {
  const { appName, bucket } = await resolveAppMetadata(parseVersionedAppSpec(app).app);
  const appId = `${bucket}/${appName}`;
  const ignored = await readIgnoredVersions();
  const entries = ignored.apps[appId] ?? [];
  const existing = entries.find((entry) => entry.version === version);
  if (existing) {
    existing.reason = reason ?? existing.reason;
    existing.ignoredAt = new Date().toISOString();
  } else {
    entries.push({ version, reason, ignoredAt: new Date().toISOString() });
  }
  ignored.apps[appId] = entries;
  await writeIgnoredVersions(ignored);
  console.log(`Ignored ${appId}@${version}${reason ? ` - ${reason}` : ""}`);
}

async function bucketTest(app: string, opts: any = {}) {
  await installApp(app, { ...opts, ignoreBuildCache: true, ignoreDownloadCache: true, forceArtifactBuild: true });
}

async function bucketCommit(target: string | undefined, message: string | undefined) {
  const bucketName = target ? await bucketNameFromApp(target) : "main";
  const root = await bucketGitRoot(bucketName);
  const path = await bucketPath(bucketName);
  if (!path) throw new Error(`Bucket '${bucketName}' is not configured.`);
  const appName = target?.includes("/") ? target.split("/", 2)[1] : undefined;
  const stat = await Deno.stat(path);
  const targetPath = appName && stat.isDirectory ? join(path, `${appName}.json`) : path;
  const relPath = relative(root, targetPath).replaceAll("\\", "/");
  const commitMessage = message ?? `Update ${target ?? bucketName} bucket metadata`;
  await runCommandWithLogs("git", ["-C", root, "add", relPath], `bucket commit stage ${bucketName}`, root, { briefFailure: true });
  await runCommandWithLogs("git", ["-C", root, "commit", "-m", commitMessage], `bucket commit ${bucketName}`, root, { briefFailure: true });
}

async function bucketPush(bucketName = "main") {
  const root = await bucketGitRoot(bucketName);
  await runCommandWithLogs("git", ["-C", root, "push"], `bucket push ${bucketName}`, root, { briefFailure: true });
}

async function bucketReset(target: string) {
  const bucketName = await bucketNameFromApp(target);
  const root = await bucketGitRoot(bucketName);
  const path = await bucketPath(bucketName);
  if (!path) throw new Error(`Bucket '${bucketName}' is not configured.`);
  const appName = target.includes("/") ? target.split("/", 2)[1] : undefined;
  const stat = await Deno.stat(path);
  const targetPath = appName && stat.isDirectory ? join(path, `${appName}.json`) : path;
  const relPath = relative(root, targetPath).replaceAll("\\", "/");
  await runCommandWithLogs("git", ["-C", root, "checkout", "--", relPath], `bucket reset ${target}`, root, { briefFailure: true });
}

// --- bucket autoupdate: bump manifest versions from versionsFinder, keep formatting, commit and push ---

function skipJsonWs(text: string, i: number): number {
  while (i < text.length && /\s/.test(text[i])) i++;
  return i;
}

function skipJsonString(text: string, i: number): number {
  for (i++; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === '"') return i + 1;
  }
  throw new Error("unterminated JSON string");
}

function skipJsonValue(text: string, i: number): number {
  i = skipJsonWs(text, i);
  if (text[i] === '"') return skipJsonString(text, i);
  if (text[i] === "{" || text[i] === "[") {
    let depth = 0;
    while (i < text.length) {
      const ch = text[i];
      if (ch === '"') {
        i = skipJsonString(text, i);
        continue;
      }
      if (ch === "{" || ch === "[") depth++;
      else if (ch === "}" || ch === "]") {
        depth--;
        if (depth === 0) return i + 1;
      }
      i++;
    }
    throw new Error("unterminated JSON value");
  }
  while (i < text.length && !/[,}\]\s]/.test(text[i])) i++;
  return i;
}

/** Offsets of each member value of the JSON object starting at `start`, so a value can be edited in place. */
function jsonMemberSpans(text: string, start: number): Map<string, [number, number]> {
  let i = skipJsonWs(text, start);
  if (text[i] !== "{") throw new Error("expected a JSON object");
  i++;
  const spans = new Map<string, [number, number]>();
  for (;;) {
    i = skipJsonWs(text, i);
    if (text[i] === "}") return spans;
    if (text[i] === ",") {
      i++;
      continue;
    }
    const keyStart = i;
    i = skipJsonString(text, i);
    const key = JSON.parse(text.slice(keyStart, i));
    i = skipJsonWs(text, i);
    if (text[i] !== ":") throw new Error(`expected ':' after ${key}`);
    const valueStart = skipJsonWs(text, i + 1);
    i = skipJsonValue(text, valueStart);
    spans.set(key, [valueStart, i]);
  }
}

/** Pinned `{url, sha256}` pairs whose url changed between the old and the updated manifest value. */
function changedPinnedDownloads(before: unknown, after: unknown, found: { oldHash: string; url: string; target: Record<string, unknown> }[] = []) {
  if (Array.isArray(before) && Array.isArray(after)) {
    before.forEach((item, index) => changedPinnedDownloads(item, after[index], found));
  } else if (before && after && typeof before === "object" && typeof after === "object") {
    const b = before as Record<string, unknown>;
    const a = after as Record<string, unknown>;
    if (typeof b.sha256 === "string" && typeof a.url === "string" && a.url !== b.url) {
      found.push({ oldHash: b.sha256, url: a.url, target: a });
    }
    for (const key of Object.keys(b)) {
      if (key !== "versionsFinder") changedPinnedDownloads(b[key], a[key], found);
    }
  }
  return found;
}

/** Download urls (`url`, `urls`, archive urls) that differ between the old and the updated manifest value. */
function changedUrls(before: unknown, after: unknown, found: string[] = []): string[] {
  if (Array.isArray(before) && Array.isArray(after)) {
    before.forEach((item, index) => changedUrls(item, after[index], found));
  } else if (before && after && typeof before === "object" && typeof after === "object") {
    const b = before as Record<string, unknown>;
    const a = after as Record<string, unknown>;
    for (const key of Object.keys(b)) {
      if (key === "versionsFinder") continue;
      if (key === "url" && typeof a.url === "string" && a.url !== b.url) found.push(a.url);
      else if (key === "urls" && Array.isArray(a.urls)) {
        (a.urls as unknown[]).forEach((url, index) => {
          if (typeof url === "string" && url !== (b.urls as unknown[])?.[index]) found.push(url);
        });
      } else changedUrls(b[key], a[key], found);
    }
  }
  return found;
}

async function assertUrlExists(url: string) {
  if (!/^https?:\/\//.test(url)) return;
  let response = await fetch(url, { method: "HEAD" });
  if (!response.ok) {
    response = await fetch(url);
    await response.body?.cancel();
  }
  if (!response.ok) throw new Error(`download for the new version not found: ${url} (HTTP ${response.status})`);
}

async function sha256OfUrl(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`download failed for ${url}: HTTP ${response.status} ${response.statusText}`);
  return hex(await crypto.subtle.digest("SHA-256", await response.arrayBuffer()));
}

/**
 * Rewrites one app's manifest text from `oldVersion` to `newVersion` like `bucket apply`, but edits the text in
 * place so the file keeps its formatting, and replaces pinned sha256 values for every url that changed.
 */
async function bumpAppManifestText(
  appText: string,
  appId: string,
  oldVersion: string,
  newVersion: string,
  opts: { hash?: boolean } = {},
): Promise<string> {
  const before = JSON.parse(appText);
  const expected = replaceVersionInValue(before, oldVersion, newVersion) as Record<string, unknown>;
  expected.version = newVersion;
  const finder = jsonMemberSpans(appText, 0).get("versionsFinder");
  const bump = (part: string) => part.split(oldVersion).join(newVersion);
  let text = finder
    ? bump(appText.slice(0, finder[0])) + appText.slice(finder[0], finder[1]) + bump(appText.slice(finder[1]))
    : bump(appText);
  for (const url of changedUrls(before, expected)) await assertUrlExists(url);
  if (JSON.stringify(JSON.parse(text)) !== JSON.stringify(expected)) {
    throw new Error(`${appId}: the version text also appears in keys or other values; update it with 'bucket apply' instead`);
  }
  if (opts.hash === false) return text;
  for (const pinned of changedPinnedDownloads(before, expected)) {
    status(`[autoupdate] ${appId}: hashing ${pinned.url}`);
    const hash = await sha256OfUrl(pinned.url);
    pinned.target.sha256 = hash;
    text = text.split(pinned.oldHash).join(hash);
  }
  if (JSON.stringify(JSON.parse(text)) !== JSON.stringify(expected)) {
    throw new Error(`${appId}: the version text also appears in keys or other values; update it with 'bucket apply' instead`);
  }
  return text;
}

async function gitResult(root: string, args: string[]): Promise<{ ok: boolean; text: string }> {
  const result = await new Deno.Command("git", { args: ["-C", root, ...args], stdout: "piped", stderr: "piped" }).output();
  const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes).trim();
  return { ok: result.success, text: [decode(result.stdout), decode(result.stderr)].filter(Boolean).join("\n") };
}

/**
 * Administrative bucket maintenance, meant to run daily: for every app with a versionsFinder in local buckets,
 * applies the newest discovered version (skipping ignored ones), refreshes pinned hashes, commits one commit per app
 * when the bucket is in git, and pushes. Users then get the new versions with their next `scoopix fetch`.
 */
async function bucketAutoupdate(target: string | undefined, opts: { dryRun?: boolean; commit?: boolean; push?: boolean }) {
  const requestedBucket = target?.split("/", 2)[0];
  const requestedApp = target?.includes("/") ? target.split("/", 2)[1] : undefined;
  const ignored = await readIgnoredVersions();
  let updated = 0;
  let failed = 0;
  let maintained = 0;

  for (const { name: bucket, path } of await listBuckets()) {
    if (requestedBucket && bucket !== requestedBucket) continue;
    if (path.startsWith("http://") || path.startsWith("https://")) {
      if (requestedBucket) throw new Error(`Bucket '${bucket}' is remote (${path}); add a local clone to maintain it.`);
      info(`bucket autoupdate: skipping remote bucket '${bucket}'`);
      continue;
    }
    maintained++;
    const singleFile = (await Deno.stat(path)).isFile;
    const gitRoot = opts.commit === false ? null : await gitRootForBucketPath(path);
    if (opts.commit !== false && !gitRoot) status(`[autoupdate] ${bucket}: not in git, changes are written but not committed`);
    const manifest = await loadBucket(bucket, path);
    if (!manifest) throw new Error(`Bucket '${bucket}' could not be loaded.`);
    let commits = 0;

    for (const [appName, meta] of Object.entries(manifest)) {
      const app = meta as ScoopixApp;
      if (requestedApp && appName !== requestedApp) continue;
      if (!app.versionsFinder) continue;
      const appId = `${bucket}/${appName}`;
      const finders = Array.isArray(app.versionsFinder) ? app.versionsFinder : [app.versionsFinder];
      if (finders.some((finder) => finder.type === "git-log")) {
        info(`bucket autoupdate: ${appId} follows its git source; nothing to bump`);
        continue;
      }
      const file = singleFile ? path : join(path, `${appName}.json`);
      try {
        const skip = new Set((ignored.apps[appId] ?? []).map((entry) => entry.version));
        const latest = (await discoverVersions(appId, app)).find((version) => !skip.has(version));
        if (!latest || compareVersionStrings(latest, app.version) <= 0) {
          console.log(`${appId}: up to date (${app.version})`);
          continue;
        }
        if (!opts.dryRun && gitRoot && (await gitResult(gitRoot, ["status", "--porcelain", "--", file])).text) {
          throw new Error(`${file} has uncommitted changes; commit or reset them first`);
        }
        const text = await Deno.readTextFile(file);
        const [start, end] = singleFile
          ? jsonMemberSpans(text, 0).get(appName) ?? [0, 0]
          : [skipJsonWs(text, 0), skipJsonValue(text, 0)];
        // A dry run still checks that the new downloads exist, but does not download them to hash.
        const appText = await bumpAppManifestText(text.slice(start, end), appId, app.version, latest, { hash: !opts.dryRun });
        if (opts.dryRun) {
          console.log(`${appId}: ${app.version} -> ${latest} (dry run)`);
          updated++;
          continue;
        }
        await Deno.writeTextFile(file, text.slice(0, start) + appText + text.slice(end));
        console.log(`${appId}: ${app.version} -> ${latest}`);
        updated++;
        if (gitRoot) {
          const add = await gitResult(gitRoot, ["add", "--", file]);
          const commit = add.ok ? await gitResult(gitRoot, ["commit", "-m", `chore(${appName}): update to ${latest}`, "--", file]) : add;
          if (!commit.ok) throw new Error(`git commit failed, the change is left uncommitted:\n${commit.text}`);
          commits++;
        }
      } catch (err) {
        failed++;
        error(`${appId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (gitRoot && commits > 0 && opts.push !== false) {
      const push = await gitResult(gitRoot, ["push"]);
      if (push.ok) status(`[autoupdate] ${bucket}: pushed ${commits} commit${commits === 1 ? "" : "s"}`);
      else {
        failed++;
        warn(`${bucket}: push failed (no remote or no rights?); the ${commits} commit${commits === 1 ? " is" : "s are"} kept locally:\n${push.text}`);
      }
    }
  }

  if (requestedBucket && maintained === 0) throw new Error(`Bucket '${requestedBucket}' is not configured.`);
  console.log(`bucket autoupdate: ${updated} updated${opts.dryRun ? " (dry run)" : ""}, ${failed} failed`);
  return failed;
}

async function bucketLint(target?: string) {
  await ensureDefaultMainBucket();
  const entries = await listBuckets();
  const requestedBucket = target?.includes("/") ? target.split("/", 2)[0] : target;
  let checked = 0;
  for (const { name, path } of entries) {
    if (requestedBucket && requestedBucket !== name) continue;
    const manifest = await loadBucket(name, path);
    if (!manifest) throw new Error(`Bucket '${name}' could not be loaded.`);
    for (const [app, meta] of Object.entries(manifest)) {
      if (target?.includes("/") && app !== target.split("/", 2)[1]) continue;
      if (!meta.version) throw new Error(`${name}/${app}: missing version`);
      if (meta.type !== "meta" && !meta.url && !meta.commands && !meta.arch && !meta.docker) throw new Error(`${name}/${app}: missing url, arch, docker, or commands`);
      checked++;
    }
  }
  console.log(`Bucket lint passed: ${checked} app${checked === 1 ? "" : "s"} checked.`);
}

async function resolveUpgradeTarget(app: string, opts: any = {}): Promise<{
  app: string;
  appName: string;
  bucket: string;
  bucketVersion: string;
  targetVersion: string;
  info: ScoopixApp;
  source: "bucket" | "source";
}> {
  const parsed = parseVersionedAppSpec(app);
  const requestedVersion = opts.version ?? parsed.version;
  const baseApp = parsed.app;
  const { appName, version: bucketVersion, info: infoObj, bucket } = await resolveAppInfo(baseApp);

  if (opts.fromBucket && requestedVersion) {
    throw new Error("--from-bucket cannot be combined with an explicit version");
  }

  if (opts.fromBucket || (!requestedVersion && !infoObj.versionsFinder)) {
    return {
      app: baseApp,
      appName,
      bucket,
      bucketVersion,
      targetVersion: bucketVersion,
      info: infoObj,
      source: "bucket",
    };
  }

  const appId = `${bucket}/${appName}`;
  const versions = await discoverVersions(appId, infoObj);
  const targetVersion = requestedVersion ?? versions[0] ?? bucketVersion;
  if (requestedVersion && !versions.includes(requestedVersion)) {
    throw new Error(
      `${appId}: version ${requestedVersion} was not found in versionsFinder. Available: ${versions.join(", ")}`,
    );
  }
  if (targetVersion === bucketVersion) {
    return { app: baseApp, appName, bucket, bucketVersion, targetVersion, info: infoObj, source: "bucket" };
  }

  const resolvedInfo = replaceVersionInValue(infoObj, bucketVersion, targetVersion, true) as ScoopixApp;
  resolvedInfo.version = targetVersion;
  return { app: baseApp, appName, bucket, bucketVersion, targetVersion, info: resolvedInfo, source: "source" };
}

async function printVersions(app: string) {
  const matches = await findAppMatches(app);
  if (matches.length === 0) {
    error(`app '${app}' not found`);
    console.error(`App '${app}' not found in any bucket.`);
    Deno.exit(1);
  }
  const saved = await readSavedVersions();
  for (const [index, { appName, info: infoObj, bucket }] of matches.entries()) {
    const version = infoObj.version ?? "unknown";
    const appId = `${bucket}/${appName}`;
    const sourceVersions = infoObj.versionsFinder || sourceGitInfo(infoObj) ? await discoverVersions(appId, infoObj) : [];
    const bucketHistory = await bucketVersionHistory(bucket, appName, version);
    const current = await installedVersion(appName);
    const installed = await installedVersions(appName);
    const savedEntries = saved.apps[appId] ?? [];
    if (index > 0) console.log("");
    console.log(appId);
    console.log(`current: ${current ?? "<none>"}`);
    console.log(`installed versions: ${installed.length ? installed.join(", ") : "<none>"}`);
    console.log(
      `saved: ${
        savedEntries.length
          ? savedEntries.map((entry) => `${entry.version}${entry.reason ? ` (${entry.reason})` : ""}`).join(", ")
          : "<none>"
      }`,
    );
    console.log(`bucket: ${bucketHistory.join(", ") || "<none>"}`);
    console.log(`source: ${sourceVersions.join(", ") || "<none>"}`);
  }
}

async function checkVersion(app: string) {
  const { appName, version, info: infoObj, bucket } = await resolveAppMetadata(app);
  const appId = `${bucket}/${appName}`;
  const versions = await discoverVersions(appId, infoObj);
  const latest = versions[0];
  if (!latest) {
    console.log(`${appId}: no upstream versions found`);
    return;
  }
  const cmp = compareVersionStrings(latest, version);
  const status = cmp > 0 ? "outdated" : cmp === 0 ? "current" : "ahead";
  console.log(`${appId}: ${status}`);
  console.log(`manifest: ${version}`);
  console.log(`latest:   ${latest}`);
}

async function printAppInfo(app: string) {
  const parsed = parseVersionedAppSpec(app);
  const appName = parsed.app.includes("/") ? parsed.app.split("/").pop()! : parsed.app;
  const state = await readAppState(appName);
  if (!state) {
    console.error(`'${app}' is not installed.`);
    Deno.exit(1);
  }
  console.log(`${state.owner}:${state.version}`);
  console.log(`installed at: ${state.updatedAt}`);
  const provenance = state.provenance ?? {};
  if (Object.keys(provenance).length === 0) {
    console.log("provenance: <none>");
    return;
  }
  const print = (label: string, value: unknown) => {
    if (value !== undefined && value !== null && value !== "") console.log(`${label}: ${value}`);
  };
  print("source type", provenance.sourceType);
  print("source mode", provenance.sourceMode);
  print("source", provenance.git ?? provenance.url);
  print("source file", provenance.sourceFile);
  print("cached source", provenance.cachedSource);
  print("source sha256", provenance.sourceSha256);
  print("download sha256", provenance.downloadSha256 ? `${provenance.downloadSha256} (verified)` : undefined);
  print("ref", provenance.ref);
  print("path", provenance.path);
  print("commit", provenance.commit);
  print("commit date", provenance.commitDate);
  print("commit count", provenance.commitCount);
  print("author", provenance.authorName && provenance.authorEmail ? `${provenance.authorName} <${provenance.authorEmail}>` : undefined);
  print("committer", provenance.committerName && provenance.committerEmail ? `${provenance.committerName} <${provenance.committerEmail}>` : undefined);
  print("subject", provenance.subject);
  print("signature", provenance.signatureStatus);
  print("signature key", provenance.signatureKey);
  print("builder", provenance.builder);
  print("rustc", provenance.rustc);
  print("artifact sha256", provenance.artifactSha256);
  print("built at", provenance.buildTime);
  print("built by", provenance.buildUser && provenance.buildHost ? `${provenance.buildUser}@${provenance.buildHost}` : undefined);
}

async function installedVersion(appName: string): Promise<string | null> {
  const current = join(APPS_DIR, appName, "current");
  if (!(await pathExistsNoFollow(current))) return null;
  try {
    return basename(await Deno.readLink(current));
  } catch {
    // current may be a normal directory or a symlink type unsupported by the platform.
  }
  try {
    const version = basename(await Deno.realPath(current));
    return version === "current" ? null : version;
  } catch {
    return null;
  }
}

async function upgradeDirectLocalSource(app: string, opts: any = {}): Promise<boolean | null> {
  const parsed = parseVersionedAppSpec(app);
  const appName = parsed.app.includes("/") ? parsed.app.split("/").pop()! : parsed.app;
  const state = await readAppState(appName);
  const provenance = state?.provenance ?? {};
  if (state?.owner !== `${DIRECT_OWNER}/${appName}` || provenance.sourceType !== "direct") return null;
  if (parsed.version || opts.version) {
    throw new Error(`direct local source install '${appName}' cannot be upgraded with an explicit version`);
  }
  if (opts.fromBucket) {
    throw new Error(`direct local source install '${appName}' has no bucket version; remove --from-bucket`);
  }
  const sourceFile = typeof provenance.sourceFile === "string" ? provenance.sourceFile : "";
  if (!sourceFile) {
    throw new Error(`direct local source install '${appName}' has no recorded source file; reinstall it with --name ${appName}`);
  }
  if (!(await exists(sourceFile))) {
    throw new Error(`recorded source file for '${appName}' no longer exists: ${sourceFile}`);
  }

  const installed = await installedVersion(appName);
  console.log(`${state.owner}: refreshing ${installed ?? state.version} from ${sourceFile}`);
  await installApp(sourceFile, {
    ...opts,
    name: appName,
    requestedApp: app,
    // Keep the recorded source mode: install alone would turn a live install back into a snapshot.
    live: opts.live ?? provenance.sourceMode === "live",
  });
  const current = await installedVersion(appName);
  return current !== installed || Boolean(opts.ignoreBuildCache || opts.ignoreDownloadCache || opts.forceArtifactBuild);
}

/**
 * Upgrades without a bucket: for a GitHub release download url (`github.com/<owner>/<repo>/releases/download/<tag>/
 * <file>`), the same asset in the latest release (or in the release of `version`), with the old version in the file
 * name replaced by the new one. Null when the url is not such a download; an error when the release has no
 * matching asset.
 */
async function githubReleaseAssetUrl(url: string, version?: string): Promise<{ url: string; tag: string; repo: string } | null> {
  const match = url.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/releases\/download\/([^/]+)\/([^/?#]+)$/);
  if (!match) return null;
  const [, owner, repo, tag, file] = match;
  const prefix = tag.match(/^[^\d]*/)?.[0] ?? "";
  const oldVersion = tag.slice(prefix.length);
  const api = `https://api.github.com/repos/${owner}/${repo}/releases/${version ? `tags/${prefix}${version}` : "latest"}`;
  const response = await fetch(api, { headers: { accept: "application/vnd.github+json" } });
  if (!response.ok) throw new Error(`GitHub release lookup failed for ${owner}/${repo}: HTTP ${response.status} from ${api}`);
  const release = await response.json();
  const newTag = String(release.tag_name ?? "");
  const newVersion = newTag.startsWith(prefix) ? newTag.slice(prefix.length) : newTag;
  const wanted = oldVersion ? file.replaceAll(oldVersion, newVersion) : file;
  const asset = (release.assets ?? []).find((item: { name?: string }) => item.name === wanted);
  if (!asset) throw new Error(`${owner}/${repo} release ${newTag} has no asset named ${wanted} (installed from ${url})`);
  return { url: String(asset.browser_download_url), tag: newTag, repo: `${owner}/${repo}` };
}

async function upgradeApp(app: string, opts: any = {}): Promise<boolean> {
  const parsed = parseVersionedAppSpec(app);
  const name = parsed.app.split("/").pop()!;
  const state = await readAppState(name);
  const sourceUrl = state?.provenance?.directSourceUrl;
  if (typeof sourceUrl === "string") {
    if (parsed.app.includes("/") && parsed.app !== state!.owner) {
      throw new Error(`'${name}' is installed as ${state!.owner}, not ${parsed.app}`);
    }
    if (opts.fromBucket || opts.updateBucketManifest) throw new Error("A bucketless source has no bucket manifest");
    const requested = opts.version ?? parsed.version;
    const release = await githubReleaseAssetUrl(sourceUrl, requested);
    if (release && release.url !== sourceUrl) {
      console.log(`${state!.owner}: ${release.tag} is ${requested ? "the requested" : "the latest"} release of ${release.repo}; installing ${release.url}`);
    } else if (!release) {
      info(`upgrade: ${sourceUrl} is not a GitHub release download; reinstalling it as is`);
    }
    await installApp(release?.url ?? sourceUrl, { ...opts, name, version: requested });
    return (await installedVersion(name)) !== state!.version || Boolean(opts.ignoreBuildCache || opts.ignoreDownloadCache);
  }
  const directSourceChanged = await upgradeDirectLocalSource(app, opts);
  if (directSourceChanged !== null) return directSourceChanged;

  const target = await resolveUpgradeTarget(app, opts);
  const { appName, bucket, targetVersion: version } = target;
  const installed = await installedVersion(appName);
  const appId = `${bucket}/${appName}`;
  const installOpts = {
    ...opts,
    resolvedInfo: target.info,
    resolvedVersion: target.targetVersion,
  };

  if (!installed) {
    console.log(`${appId}: not installed; installing ${version} (${target.source})`);
    await installApp(target.app, installOpts);
    if (opts.updateBucketManifest && target.source === "source") {
      await updateManifestAppVersion(target.app, target.targetVersion);
    }
    return true;
  }

  const cmp = compareVersionStrings(version, installed);
  const exactRequested = Boolean(opts.version ?? parseVersionedAppSpec(app).version);
  const forceInstall = Boolean(opts.ignoreBuildCache || opts.ignoreDownloadCache || opts.forceArtifactBuild);
  if ((cmp === 0 && !forceInstall) || (!exactRequested && cmp < 0)) {
    console.log(`${appId}: already current (${installed})`);
    return false;
  }

  const verb = cmp < 0 ? "downgrading" : cmp === 0 ? "reinstalling" : "upgrading";
  console.log(`${appId}: ${verb} ${installed} -> ${version} (${target.source})`);
  await installApp(target.app, installOpts);
  if (opts.updateBucketManifest && target.source === "source") {
    await updateManifestAppVersion(target.app, target.targetVersion);
  }
  return true;
}

async function reinstallApp(app: string, opts: any = {}) {
  const parsed = parseVersionedAppSpec(app);
  const appName = parsed.app.includes("/") ? parsed.app.split("/").pop()! : parsed.app;
  const state = await readAppState(appName);
  if (!state) throw new Error(`'${app}' is not installed.`);
  if (parsed.app.includes("/") && parsed.app !== state.owner) {
    throw new Error(`'${appName}' is installed as ${state.owner}, not ${parsed.app}. Use '${state.owner}' or '${appName}'.`);
  }
  const provenance = state.provenance ?? {};
  const sourceFile = typeof provenance.sourceFile === "string" ? provenance.sourceFile : "";
  if (provenance.sourceType === "direct" && sourceFile) {
    await installApp(sourceFile, {
      ...opts,
      name: appName,
      requestedApp: app,
      // Keep the recorded source mode unless --live / --no-live asks to switch.
      live: opts.live ?? provenance.sourceMode === "live",
      ignoreBuildCache: true,
      ignoreDownloadCache: true,
      forceArtifactBuild: true,
    });
    return;
  }
  const target = `${state.owner}@${state.version}`;
  await installApp(target, {
    ...opts,
    ignoreBuildCache: true,
    ignoreDownloadCache: true,
    forceArtifactBuild: true,
    requestedApp: app,
  });
}

async function downgradeApp(app: string, opts: any = {}) {
  const parsed = parseVersionedAppSpec(app);
  const requestedVersion = opts.version ?? parsed.version;
  if (!requestedVersion) throw new Error("downgrade requires a version, for example: downgrade rtee@1.2.3");
  await upgradeApp(parsed.app, { ...opts, version: requestedVersion });
}

async function upgradeApps(app?: string, opts: any = {}) {
  if (opts.fromBucket && opts.fromSource) {
    throw new Error("--from-bucket and --from-source cannot be combined");
  }
  if (opts.forceBucketUpdate) {
    await forceBucketUpdate(app);
  }
  if (app) {
    const changed = await upgradeApp(app, opts);
    if (changed) {
      await writeInstallState(app, "installed", { upgraded: true });
    }
    return;
  }

  if (!(await pathExistsNoFollow(APPS_DIR))) {
    console.log("No installed apps found.");
    return;
  }

  let changed = false;
  for await (const entry of Deno.readDir(APPS_DIR)) {
    if (!entry.isDirectory) continue;
    const pinned = await pinnedInstalledVersion(entry.name);
    if (pinned) {
      const state = await readAppState(entry.name);
      console.log(`${state?.owner ?? entry.name}: pinned at ${pinned.version}; skipping`);
      continue;
    }
    changed = await upgradeApp(entry.name, opts) || changed;
  }
}
async function downloadAndInstall(
  url: string,
  dest: string,
  extract?: ScoopixExtract,
  bin?: ScoopixBinary,
  opts: {
    keepTemp?: boolean;
    man?: string;
    appName?: string;
    version?: string;
    installRoot?: string;
    extractRoot?: string;
    ignoreDownloadCache?: boolean;
    aria2?: boolean;
    sha256?: string;
  } = {},
) {
  const appName = opts.appName ?? basename(dest);
  const versionPart = opts.version ?? basename(dirname(dirname(dest)));
  const ext = extract === "zip" || extract === "msi" || extract === "tar.zst" ? extract : "tar.gz";
  const cacheFile = join(CACHE_DIR, `${appName}#${versionPart}.${ext}`);
  const tempDir = join(TEMP_DIR, appName);

  info(`downloadAndInstall: preparing cache at ${cacheFile}`);
  await ensureDir(CACHE_DIR);
  await ensureDir(TEMP_DIR);

  if (opts.ignoreDownloadCache) {
    await downloadFile(url, cacheFile, { force: true, label: `${appName} ${versionPart}`, aria2: opts.aria2 });
  } else {
    try {
      await Deno.stat(cacheFile);
      status(`[cache] using ${cacheFile}`);
    } catch {
      await downloadFile(url, cacheFile, { label: `${appName} ${versionPart}`, aria2: opts.aria2 });
    }
  }
  if (opts.sha256) await verifyDownloadSha256(appName, url, cacheFile, opts.sha256);

  if (extract) {
    status(`[extract] ${extract} ${cacheFile} -> ${tempDir}`);
    await Deno.remove(tempDir, { recursive: true }).catch(() => {});
    await ensureDir(tempDir);

    if (extract === "tar.zst") {
      await untarEntries(decompressArchive(await Deno.readFile(cacheFile), url, extract), async (path, data) => {
        if (path.split("/").includes("..")) return;
        await ensureDir(dirname(join(tempDir, path)));
        await Deno.writeFile(join(tempDir, path), data);
      });
    } else if (extract === "tar.gz" || extract === "tgz") {
      const cmd = new Deno.Command("tar", {
        args: ["-xzf", normalizeToolPath(cacheFile), "-C", normalizeToolPath(tempDir)],
      });
      const { code, stderr } = await cmd.output();
      if (code !== 0) {
        throw new Error(`tar extraction failed for ${url}: ${new TextDecoder().decode(stderr).trim()}`);
      }
    } else if (extract === "zip") {
      const cmd = new Deno.Command("unzip", {
        args: ["-o", normalizeToolPath(cacheFile), "-d", normalizeToolPath(tempDir)],
      });
      const { code, stderr } = await cmd.output();
      if (code !== 0) {
        throw new Error(`unzip extraction failed for ${url}: ${new TextDecoder().decode(stderr).trim()}`);
      }
    } else if (extract === "msi") {
      await extractMsi(cacheFile, tempDir);
    }
    status(`[extract] completed ${tempDir}`);

    if (opts.extractRoot) {
      status(`[install] copying ${opts.extractRoot} -> ${opts.installRoot ?? dirname(dest)}`);
      await copyTree(join(tempDir, opts.extractRoot), opts.installRoot ?? dirname(dest));
    }

    if (!bin) throw new Error(`Archive from ${url} requires a 'bin' field`);
    const bins = Array.isArray(bin) ? bin : [bin];
    status(`[install] installing ${bins.length} binary entr${bins.length === 1 ? "y" : "ies"}`);
    for (const [index, binEntry] of bins.entries()) {
      const src = opts.extractRoot ? join(opts.installRoot ?? dirname(dest), binEntry) : join(tempDir, binEntry);
      const target = index === 0 ? dest : join(opts.installRoot ?? dirname(dest), binEntry);
      if (src !== target) {
        await ensureDir(dirname(target));
        info(`downloadAndInstall: copying ${src} -> ${target}`);
        await Deno.copyFile(src, target);
      }
    }

    if (opts.man) {
      const manTargetDir = join(SCOOPIX_HOME, "share", "man", "man1");
      await ensureDir(manTargetDir);
      const manDest = join(manTargetDir, `${appName}.1`);
      await Deno.copyFile(join(tempDir, opts.man), manDest);
      info(`downloadAndInstall: installed man page -> ${manDest}`);
    }

    if (!opts.keepTemp) {
      await Deno.remove(tempDir, { recursive: true }).catch(() => {});
      info(`downloadAndInstall: cleaned temp dir ${tempDir}`);
    } else {
      warn(`downloadAndInstall: kept temp dir for debugging: ${tempDir}`);
    }
  } else {
    status(`[install] copying ${cacheFile} -> ${dest}`);
    await ensureDir(dirname(dest));
    await Deno.copyFile(cacheFile, dest);
  }

  for (
    const target of extract && bin
      ? appBinNames(bin, appName).map((entry, index) =>
        index === 0 ? dest : join(opts.installRoot ?? dirname(dest), entry)
      )
      : [dest]
  ) {
    await Deno.chmod(target, 0o755).catch(() => {});
  }
  status(`[install] saved ${dest}`);
  return cacheFile;
}
async function resolveAppInfo(
  app: string,
  opts: any = {},
): Promise<{ appName: string; version: string; info: ScoopixApp; bucket: string }> {
  const remoteSource = directRemoteRustSourceApp(app, opts);
  if (remoteSource) return remoteSource;
  const directSource = await directLocalRustSourceApp(app, opts);
  if (directSource) return directSource;

  const found = await findApp(app);
  if (!found) {
    error(`installApp: app '${app}' not found`);
    console.error(`App '${app}' not found in any bucket.`);
    Deno.exit(1);
  }

  const appInfo = found.info;
  const appName = found.appName;
  const version = appInfo.version ?? "unknown";
  const archKeys = await detectHostArchKeys();
  const archLabel = archKeys.join(", ");

  info(`installApp: detected host keys '${archLabel}'`);
  const archObj = archKeys.map((key) => appInfo.arch?.[key]).find(Boolean);
  if (appInfo.arch && !archObj) {
    error(`installApp: '${appName}' is not available for this host (host keys=${archLabel})`);
    console.error(`Available arch keys: ${Object.keys(appInfo.arch).join(", ")}`);
    Deno.exit(1);
  }

  // --- base fallback logic ---
  const merged = {
    ...appInfo,
    ...(appInfo.base ?? {}),
    ...(archObj ?? {}),
    vars: {
      ...(appInfo.vars ?? {}),
      ...(appInfo.base?.vars ?? {}),
      ...(archObj?.vars ?? {}),
    },
  };

  if (merged.type !== "src" && merged.type !== "meta" && !merged.url && !merged.archives && !merged.commands) {
    error(`installApp: no URL or commands found for '${appName}' (host keys=${archLabel})`);
    Deno.exit(1);
  }

  return { appName, version, info: merged, bucket: found.bucket };
}

function appNameFromSourcePath(path: string): string {
  const name = basename(path, extname(path));
  return safeStateName(name).replace(/^[.-]+|[.-]+$/g, "") || "app";
}

/** The app name an install spec ends up as: `--name`, the source file name, or the bucket app name. */
function installedAppName(spec: string, opts: { name?: string } = {}): string {
  if (opts.name) return opts.name;
  const source = nativeLocalPath(spec).replace(/[?#].*$/, "");
  const gitPath = spec.match(/^git\+.*#[^:]*:(.+)$/)?.[1];
  if (gitPath || /\.(?:rs|ts|tsx|js|jsx|mts|mjs)$/i.test(source)) return appNameFromSourcePath(gitPath ?? source);
  return parseVersionedAppSpec(spec).app.split("/").pop()!;
}

function directRemoteRustSourceApp(app: string, opts: any = {}) {
  const git = gitUrlSource(app) ?? githubBlobSource(app);
  const path = git?.path ?? (/^https?:\/\//i.test(app) ? new URL(app).pathname : "");
  if (!path.toLowerCase().endsWith(".rs")) return null;
  const appName = opts.name ?? appNameFromSourcePath(path);
  assertSafeShimName(appName, "--name");
  return {
    appName, version: "0.0.0", bucket: DIRECT_OWNER, directRemote: true,
    info: {
      version: "0.0.0", type: "src" as const, url: app,
      ...(git ?? {}),
      bin: Deno.build.os === "windows" ? `${appName}.exe` : appName,
      rustc: { args: ["--edition", "2024"] },
      srcVersionDetector: { pattern: 'const VERSION: &str = "([^"\\n]+)";' },
    },
  };
}

async function prepareRemoteRustSnapshot(appName: string, infoObj: ScoopixApp) {
  const response = await fetch(infoObj.url!);
  if (!response.ok) throw new Error(`Failed to download Rust source: HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const sha256 = hex(await crypto.subtle.digest("SHA-256", bytes));
  const sourcePath = join(CACHE_DIR, "direct-sources", `${safeStateName(appName)}#h${sha256}.rs`);
  await ensureDir(dirname(sourcePath));
  await Deno.writeFile(sourcePath, bytes);
  const formalVersion = await formalSourceVersion(sourcePath, infoObj);
  return { sourcePath, sha256, version: `${formalVersion}.h${sha256.slice(0, 12)}` };
}

async function directLocalRustSourceApp(
  app: string,
  opts: any = {},
): Promise<{ appName: string; version: string; info: ScoopixApp; bucket: string } | null> {
  if (/^https?:\/\//i.test(app) || !app.toLowerCase().endsWith(".rs")) return null;
  const local = nativeLocalPath(app);
  const path = isAbsolute(local) ? local : join(Deno.cwd(), local);
  if (!(await exists(path))) {
    if (/^git\+/i.test(app)) return null;
    throw new Error(`Local Rust source not found: ${path}`);
  }
  const appName = opts.name ?? appNameFromSourcePath(path);
  const bin = Deno.build.os === "windows" ? `${appName}.exe` : appName;
  return {
    appName,
    version: "0.0.0",
    bucket: DIRECT_OWNER,
    info: {
      version: "0.0.0",
      type: "src",
      url: `file://${path}`,
      bin,
      // Prefer the current edition, but keep existing local sources installable.
      rustc: { args: ["--edition", "2024"], fallbackArgs: [] },
      srcVersionDetector: { pattern: "const VERSION: &str = \\\"([^\\\"]+)\\\";" },
      description: `Local Rust source ${path}`,
    },
  };
}

async function prepareAppDirectories(appName: string, version: string, binName: string) {
  const appDir = join(APPS_DIR, appName, version, "bin");
  await ensureDir(appDir);
  const dest = join(appDir, binName);
  return { appDir, dest };
}

/** Command name for an archive package binary: its `shims` entry, else the file name without .exe. */
function archiveCommandName(infoObj: ScoopixApp, binName: string): string {
  const name = infoObj.shims?.[binName] ?? basename(binName).replace(/\.exe$/i, "");
  assertSafeShimName(name, "manifest shims");
  return name;
}

/** Launcher files for one command: an sh script, plus a .cmd on Windows. */
function launcherNames(command: string): string[] {
  return Deno.build.os === "windows" ? [command, `${command}.cmd`] : [command];
}

/** Names linked into ~/.scoopix/bin for an archive package: the launchers of every binary. */
function linkedBinNames(infoObj: ScoopixApp, appName: string): string[] {
  return appBinNames(infoObj.bin, appName).flatMap((bin) => launcherNames(archiveCommandName(infoObj, bin)));
}

function keepPattern(patterns: string[] | undefined): (name: string) => boolean {
  if (!patterns?.length) return () => true;
  const regexes = patterns.map((pattern) =>
    new RegExp(`^${pattern.split("*").map(escapeRegExp).join("[^/]*")}$`, "i")
  );
  return (name) => regexes.some((regex) => regex.test(name));
}

async function untarEntries(bytes: Uint8Array, onFile: (path: string, data: Uint8Array) => Promise<void>) {
  for await (const entry of ReadableStream.from([bytes]).pipeThrough(new UntarStream())) {
    if (!entry.readable) continue;
    const type = entry.header.typeflag;
    if (type !== "0" && type !== "\0" && type !== "") {
      await entry.readable.cancel();
      continue;
    }
    await onFile(entry.path, new Uint8Array(await new Response(entry.readable).arrayBuffer()));
  }
}

function decompressArchive(bytes: Uint8Array, url: string, extract?: string): Uint8Array {
  const kind = extract ?? (/\.tar\.zst$/i.test(url) ? "tar.zst" : /\.(tar\.gz|tgz)$/i.test(url) ? "tar.gz" : "");
  if (kind === "tar.zst") return new Uint8Array(zlib.zstdDecompressSync(bytes));
  if (kind === "tar.gz" || kind === "tgz") return new Uint8Array(zlib.gunzipSync(bytes));
  throw new Error(`archives support tar.zst and tar.gz; cannot extract ${url}`);
}

/**
 * Unpacks an .msi into `dir` the way Scoop does: an administrative install (`msiexec /a`) copies the files out of
 * the package without running it, so nothing is registered in Windows (no Programs entry, no registry keys).
 */
async function extractMsi(file: string, dir: string) {
  if (Deno.build.os !== "windows") throw new Error(`MSI packages unpack only on Windows (msiexec): ${file}`);
  await ensureDir(dir);
  const result = await new Deno.Command("msiexec", {
    args: ["/a", file, "/qn", "/norestart", `TARGETDIR=${dir}`],
    stdout: "null",
    stderr: "null",
  }).output();
  // 3010: done, a reboot is suggested (not needed for an administrative install).
  if (result.code !== 0 && result.code !== 3010) {
    const hint = result.code === 112 ? " (disk full: Windows Installer also needs free space on the system drive)"
      : result.code === 1620 ? " (not a valid MSI package: a cut download?)" : "";
    throw new Error(`msiexec /a failed for ${file} with exit code ${result.code}${hint}`);
  }
  // The administrative install also leaves a copy of the package in the target folder.
  await Deno.remove(join(dir, basename(file))).catch(() => {});
}

/** ProductName, ProductVersion and Manufacturer from the MSI Property table (Windows Installer COM). */
async function msiProperties(file: string): Promise<Record<string, string>> {
  const script = "$i = New-Object -ComObject WindowsInstaller.Installer; " +
    "$db = $i.GetType().InvokeMember('OpenDatabase', 'InvokeMethod', $null, $i, @($env:SX_MSI, 0)); " +
    "$v = $db.GetType().InvokeMember('OpenView', 'InvokeMethod', $null, $db, @(\"SELECT Property, Value FROM Property\")); " +
    "$v.GetType().InvokeMember('Execute', 'InvokeMethod', $null, $v, $null) | Out-Null; $p = @{}; " +
    "while ($r = $v.GetType().InvokeMember('Fetch', 'InvokeMethod', $null, $v, $null)) { " +
    "$k = $r.GetType().InvokeMember('StringData', 'GetProperty', $null, $r, @(1)); " +
    "if ($k -in 'ProductName', 'ProductVersion', 'Manufacturer') { $p[$k] = $r.GetType().InvokeMember('StringData', 'GetProperty', $null, $r, @(2)) } }; " +
    "$p | ConvertTo-Json -Compress";
  const result = await new Deno.Command("powershell", {
    args: ["-NoProfile", "-NonInteractive", "-Command", script],
    env: { SX_MSI: file },
    stdout: "piped",
    stderr: "piped",
  }).output();
  if (!result.success) {
    throw new Error(`reading MSI properties of ${file} failed: ${new TextDecoder().decode(result.stderr).trim()}`);
  }
  return JSON.parse(new TextDecoder().decode(result.stdout).trim() || "{}");
}

/**
 * Name and version for a bare .msi url or file: `--name`, else the MSI ProductName (`SimpleX` -> `simplex`), else
 * the file name without os/arch words; the version is ProductVersion, else a version in the url, else 0.0.0.
 */
function msiAppIdentity(source: string, props: Record<string, string>, name?: string): { appName: string; version: string } {
  const slug = (value: string) => value.toLowerCase().replace(/[^a-z0-9.]+/g, "-").replace(/^[.-]+|[.-]+$/g, "");
  const fileName = basename(source.replace(/[?#].*$/, "")).replace(/\.msi$/i, "");
  const fromFile = slug(fileName.replace(/[-_.](?:windows|win(?:32|64)?|x86_64|x64|amd64|x86|arm64|setup|installer|v?\d+(?:\.\d+)+)(?=[-_.]|$)/gi, ""));
  const appName = name ?? (slug(props.ProductName ?? "") || fromFile || "app");
  const version = /^\d+(?:\.\d+)*$/.test(props.ProductVersion ?? "") ? props.ProductVersion
    : source.match(/(?:^|[\/_-])v?(\d+(?:\.\d+)+)(?=[\/_-]|\.msi|$)/i)?.[1] ?? "0.0.0";
  return { appName, version };
}

/** Relative paths of the .exe files under `dir`, at most `depth` folders deep. */
async function listExes(dir: string, depth = 3, prefix = ""): Promise<string[]> {
  const found: string[] = [];
  for await (const entry of Deno.readDir(join(dir, prefix))) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isFile && /\.exe$/i.test(entry.name)) found.push(rel);
    else if (entry.isDirectory && depth > 0) found.push(...await listExes(dir, depth - 1, rel));
  }
  return found;
}

/**
 * The program a desktop package starts: the shallowest .exe that is not an uninstaller, updater or helper,
 * preferring one named like the app. Null when the package has no such exe.
 */
function pickMainExe(exes: string[], appName: string): string | null {
  const helper = /^(?:unins.*|uninstall.*|update.*|squirrel|crashpad.*|crash_?handler.*|elevate|notification_helper)\.exe$/i;
  const named = (path: string) => basename(path).replace(/\.exe$/i, "").toLowerCase() === appName.toLowerCase() ? 0 : 1;
  const candidates = exes.filter((path) => !helper.test(basename(path)))
    .sort((a, b) => a.split("/").length - b.split("/").length || named(a) - named(b) || a.localeCompare(b));
  return candidates[0] ?? null;
}

/**
 * `scoopix install <url or file>.msi`: what Scoop does for a manifest with an .msi url, with the manifest guessed.
 * Unpacks with `msiexec /a`, keeps the main program's folder as `<version>/bin`, links the shim, records the
 * download hash. Returns the app name (for the Start menu entry).
 */
async function installDirectMsi(source: string, opts: any): Promise<string> {
  const remote = /^https?:\/\//i.test(source);
  const local = remote ? null : await Deno.realPath(source).catch(() => null);
  if (!remote && !local) throw new Error(`MSI package not found: ${source}`);
  let file = local!;
  if (remote) {
    // The url, not only the file name, keys the cache: many projects use the same name for every release.
    const key = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source))).slice(0, 12);
    file = join(CACHE_DIR, "msi", `${key}-${basename(new URL(source).pathname)}`);
    await downloadFile(source, file, { force: opts.ignoreDownloadCache, label: basename(file), aria2: opts.aria2 });
  }
  const sha256 = await sha256File(file);
  if (opts.sha256 && opts.sha256.toLowerCase() !== sha256) {
    throw new Error(`sha256 mismatch for ${source}: expected ${opts.sha256}, got ${sha256}`);
  }
  const props = await msiProperties(file);
  const { appName, version } = msiAppIdentity(source, props, opts.name);
  assertSafeShimName(appName, "--name");
  const packageId = `${DIRECT_OWNER}/${appName}`;
  const command = opts.as ?? appName;
  assertSafeShimName(command, "--as");
  const launchers = launcherNames(command);
  const shimNames = launchers.map((name) => `${opts.shimPrefix ?? ""}${name}`);
  const aliases = await requestedAliases(appName, packageId, opts);
  await checkPathCollisions(shimNames, { ...opts, alias: opts.alias ?? aliases[0] });
  await assertAppAvailable(appName, packageId, version, opts);
  const versionDir = join(APPS_DIR, appName, version);
  const appDir = join(versionDir, "bin");
  const previous = await readAppState(appName);
  const provenance = {
    sourceType: remote ? "url" : "direct",
    // directSourceUrl / sourceFile let upgrade and reinstall fetch the same package again.
    ...(remote ? { url: source, directSourceUrl: source } : { sourceFile: local }),
    downloadSha256: sha256,
    extract: "msi",
    msi: props,
  };

  let binName = typeof previous?.provenance?.bin === "string" && previous.owner === packageId && previous.version === version
    ? previous.provenance.bin as string
    : "";
  if (!binName || opts.ignoreDownloadCache || !(await exists(join(appDir, binName)))) {
    const tempDir = join(TEMP_DIR, appName);
    await Deno.remove(tempDir, { recursive: true }).catch(() => {});
    status(`[extract] msi ${file} -> ${tempDir}`);
    await extractMsi(file, tempDir);
    const main = pickMainExe(await listExes(tempDir), appName);
    if (!main) throw new Error(`${source}: no program (.exe) found in the MSI; use a bucket manifest with 'bin'`);
    const root = dirname(main);
    status(`[install] ${props.ProductName ?? appName} ${version}: ${main}; copying ${root === "." ? "the package" : root} -> ${appDir}`);
    await Deno.remove(versionDir, { recursive: true }).catch(() => {});
    await copyTree(join(tempDir, ...root.split("/")), appDir);
    binName = basename(main);
    if (!opts.keepTemp) await Deno.remove(tempDir, { recursive: true }).catch(() => {});
  }
  const fullProvenance = {
    ...provenance,
    bin: binName,
    artifactSha256: await sha256File(join(appDir, binName)),
    ...(aliases.length ? { aliases } : {}),
  };
  // Launchers, not a symlink to the exe: see msiCommand in installApp.
  await writeLaunchers(appDir, command, join(appDir, binName), {}, {}, [], appDir, appName);
  if (await isAppLinked(appName, version, launchers[0], shimNames[0])) {
    await writeAppState(appName, packageId, version, fullProvenance);
    if (opts.alias) await linkAliases(packageId, appName, version, launchers, aliases, fullProvenance);
    console.log(`Already installed: ${packageId}:${version}.`);
  } else {
    for (const [index, launcher] of launchers.entries()) {
      await linkAppBinaries(packageId, appName, version, launcher, shimNames[index], fullProvenance);
    }
    const linkedAliases = await linkAliases(packageId, appName, version, launchers, aliases, fullProvenance);
    await removeObsoleteOwnedShims(packageId, new Set([...shimNames, ...linkedAliases]));
  }
  if (!opts.suppressOutput) await printShadowedCommandHints(shimNames);
  return appName;
}

function assertSafeEnvDefault(name: string, value: string, appName: string) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`${appName}: invalid env name '${name}' in manifest`);
  if (/["'%`$\r\n]/.test(value)) throw new Error(`${appName}: env value for ${name} must not contain quotes, %, $, or backticks`);
}

/**
 * Writes sh and .cmd launchers that run `target` by full path. A symlink would not do on Windows: the loader
 * searches DLLs next to the link, not next to the binary. Env defaults apply only when the variable is unset.
 */
/** `C:/Users/x` -> `/c/Users/x` for MSYS shells; other paths are returned unchanged. */
function msysPath(path: string): string {
  const forward = path.replaceAll("\\", "/");
  const drive = forward.match(/^([A-Za-z]):\/(.*)$/);
  return drive ? `/${drive[1].toLowerCase()}/${drive[2]}` : forward;
}

/**
 * On Windows, `/d/x` and `/cygdrive/d/x` -> `D:/x`. Git Bash passes MSYS paths unchanged to native programs when
 * path conversion is off (`MSYS_NO_PATHCONV=1`), and Deno would read `/d/x` as `<current drive>:\d\x`.
 */
function nativeLocalPath(path: string): string {
  if (Deno.build.os !== "windows") return path;
  const drive = path.match(/^\/(?:cygdrive\/)?([A-Za-z])(\/.*)?$/);
  return drive ? `${drive[1].toUpperCase()}:${drive[2] ?? "/"}` : path;
}

async function writeLaunchers(
  binDir: string,
  command: string,
  target: string,
  env: Record<string, string>,
  envArgs: Record<string, string>,
  pathPrepend: string[],
  archiveBin: string,
  appName: string,
) {
  const posixTarget = target.replaceAll("\\", "/");
  const values = Object.entries(env).map(([name, raw]) => {
    const value = raw.replaceAll("{archiveBin}", archiveBin.replaceAll("\\", "/"));
    assertSafeEnvDefault(name, value, appName);
    return [name, value] as const;
  });
  const passed = Object.entries(envArgs).map(([name, option]) => {
    assertSafeEnvDefault(name, "", appName);
    if (!/^--?[A-Za-z0-9][A-Za-z0-9-]*$/.test(option)) throw new Error(`${appName}: invalid envArgs option '${option}' for ${name}`);
    return [name, option] as const;
  });
  const prepend = pathPrepend.map((dir) => {
    const value = dir.replaceAll("{archiveBin}", archiveBin);
    assertSafeEnvDefault("PATH", value, appName);
    return value;
  });
  const shArgs = passed.map(([name, option]) => ` "${option}=\${${name}}"`).join("");
  const cmdArgs = passed.map(([name, option]) => ` "${option}=%${name}%"`).join("");
  const [shName, cmdName] = launcherNames(command);
  const sh = [
    "#!/bin/sh",
    `# Generated by scoopix for ${appName}: env defaults apply only when the variable is unset.`,
    ...values.map(([name, value]) => `if [ -z "\${${name}+x}" ]; then ${name}='${value}'; export ${name}; fi`),
    ...(prepend.length
      ? [`PATH='${prepend.map((dir) => Deno.build.os === "windows" ? msysPath(dir) : dir).join(":")}':"$PATH"; export PATH`]
      : []),
    `exec '${posixTarget}'${shArgs} "$@"`,
    "",
  ].join("\n");
  await Deno.writeTextFile(join(binDir, shName), sh);
  await Deno.chmod(join(binDir, shName), 0o755).catch(() => {});
  if (cmdName) {
    const cmd = [
      "@echo off",
      "setlocal",
      ...values.map(([name, value]) => `if not defined ${name} set "${name}=${value}"`),
      ...(prepend.length ? [`set "PATH=${prepend.map((dir) => dir.replaceAll("/", "\\")).join(";")};%PATH%"`] : []),
      `"${target}"${cmdArgs} %*`,
      "exit /b %ERRORLEVEL%",
      "",
    ].join("\r\n");
    await Deno.writeTextFile(join(binDir, cmdName), cmd);
  }
}

/**
 * Checks a downloaded file against its pinned sha256. On a mismatch the file is removed, so a corrupt or
 * tampered cache entry is downloaded again next time, and the install stops.
 */
async function verifyDownloadSha256(appName: string, url: string, file: string, expected: string): Promise<Uint8Array> {
  if (!/^[0-9a-f]{64}$/i.test(expected)) throw new Error(`${appName}: sha256 for ${url} must be 64 hex characters`);
  const bytes = await Deno.readFile(file);
  const actual = hex(await crypto.subtle.digest("SHA-256", bytes));
  if (actual !== expected.toLowerCase()) {
    await Deno.remove(file).catch(() => {});
    throw new Error(`${appName}: sha256 mismatch for ${url}\nexpected ${expected}\nactual   ${actual}\nThe cached file was removed.`);
  }
  info(`verifyDownloadSha256: ${basename(file)} matches ${actual}`);
  return bytes;
}

/** Downloads, verifies, and extracts every pinned archive, then writes config files and launchers. */
async function installFromArchives(appName: string, version: string, infoObj: ScoopixApp, binDir: string, opts: any) {
  const archives = infoObj.archives ?? [];
  const versionDir = dirname(binDir);
  const root = (infoObj.extractRoot ?? "").replace(/^\/+|\/+$/g, "");
  if (root.split("/").includes("..")) throw new Error(`${appName}: extractRoot must stay inside the package`);
  const archiveBin = root ? join(versionDir, ...root.split("/")) : versionDir;
  await ensureDir(archiveBin);
  const keep = keepPattern(infoObj.keep);
  const copied = new Set<string>();
  for (const archive of archives) {
    if (!/^[0-9a-f]{64}$/i.test(archive.sha256 ?? "")) throw new Error(`${appName}: archive ${archive.url} needs a sha256`);
    const cacheFile = join(CACHE_DIR, "archives", basename(new URL(archive.url).pathname));
    await downloadFile(archive.url, cacheFile, { force: opts.ignoreDownloadCache, label: `${appName} ${version} ${basename(cacheFile)}`, aria2: opts.aria2 });
    const bytes = await verifyDownloadSha256(appName, archive.url, cacheFile, archive.sha256);
    status(`[extract] ${basename(cacheFile)}`);
    await untarEntries(decompressArchive(bytes, archive.url, infoObj.extract), async (path, data) => {
      const rel = root ? (path.startsWith(`${root}/`) ? path.slice(root.length + 1) : null) : path;
      if (!rel || rel.includes("/") || rel.includes("..") || !keep(rel)) return;
      await Deno.writeFile(join(archiveBin, rel), data);
      copied.add(rel);
    });
  }
  for (const [alias, source] of Object.entries(infoObj.aliases ?? {})) {
    assertSafeShimName(alias, "manifest aliases");
    if (!copied.has(source)) throw new Error(`${appName}: alias ${alias} refers to missing ${source}`);
    await Deno.copyFile(join(archiveBin, source), join(archiveBin, alias));
    copied.add(alias);
  }
  for (const [path, content] of Object.entries(infoObj.files ?? {})) {
    const parts = path.split("/");
    if (!path || isAbsolute(path) || parts.includes("..") || path.includes("\\")) throw new Error(`${appName}: files path must be relative: ${path}`);
    await ensureDir(join(versionDir, ...parts.slice(0, -1)));
    await Deno.writeTextFile(join(versionDir, ...parts), (Array.isArray(content) ? content.join("\n") : content) + "\n");
  }
  for (const bin of appBinNames(infoObj.bin, appName)) {
    if (!copied.has(bin)) throw new Error(`${appName}: archives did not provide ${root ? `${root}/` : ""}${bin}`);
    await writeLaunchers(
      binDir,
      archiveCommandName(infoObj, bin),
      join(archiveBin, bin),
      infoObj.env?.[bin] ?? {},
      infoObj.envArgs?.[bin] ?? {},
      infoObj.pathPrepend?.[bin] ?? [],
      archiveBin,
      appName,
    );
  }
  status(`[install] ${copied.size} files from ${archives.length} archives -> ${archiveBin}`);
  return {
    sourceType: "archives",
    url: archives[0]?.url,
    archives: archives.map(({ url, sha256 }) => ({ url, sha256 })),
    files: [...copied].sort(),
    buildTime: new Date().toISOString(),
  };
}

async function installFromBinary(infoObj: ScoopixApp, dest: string, opts: any): Promise<Record<string, unknown>> {
  info(`installApp: downloading binary from ${infoObj.url} -> ${dest}`);
  const cacheFile = await downloadAndInstall(
    infoObj.url!,
    dest,
    infoObj.extract,
    infoObj.bin,
    {
      keepTemp: opts.keepTemp,
      man: infoObj.man,
      appName: opts.appName,
      version: opts.version,
      installRoot: opts.installRoot,
      extractRoot: infoObj.extractRoot,
      ignoreDownloadCache: opts.ignoreDownloadCache,
      aria2: opts.aria2,
      sha256: infoObj.sha256,
    },
  );
  return {
    sourceType: "url",
    url: infoObj.url,
    // Pinned or not, the hash of what was installed is recorded (unpinned: a newer upstream version, or no pin yet).
    downloadSha256: infoObj.sha256?.toLowerCase() ?? await sha256File(cacheFile),
    ...(infoObj.sha256 ? {} : { downloadPinned: false }),
  };
}

function appBinNames(bin: ScoopixBinary | undefined, appName: string): string[] {
  return Array.isArray(bin) ? bin : [bin ?? appName];
}

function shimNameFromBin(binName: string): string {
  const name = basename(binName);
  return Deno.build.os === "windows" ? name : name.replace(/\.exe$/i, "");
}

function assertSafeShimName(value: string, option: string) {
  if (!value || value !== basename(value) || /[\\/:]/.test(value)) {
    throw new Error(`${option} must be a command name, not a path: ${value}`);
  }
}

function requestedShimName(value: string, binName: string): string {
  assertSafeShimName(value, "--as");
  return Deno.build.os === "windows" && /\.exe$/i.test(basename(binName)) && !/\.exe$/i.test(value) ? `${value}.exe` : value;
}

function resolveShimNames(
  binNames: string[],
  infoObj: ScoopixApp,
  installOpts: { as?: string; shimPrefix?: string },
  existingShims: ShimState[] = [],
) {
  const prefix = installOpts.shimPrefix ?? "";
  if (prefix) assertSafeShimName(`${prefix}shim`, "--shim-prefix");
  const keepExisting = !installOpts.as && !installOpts.shimPrefix;
  return binNames.map((binName, index) => {
    const existing = keepExisting
      ? existingShims.find((state) => basename(state.target) === basename(binName))?.name
      : undefined;
    // A manifest `shim` is named like `--as`: on Windows an .exe target keeps .exe, or native programs can't start it.
    const requested = installOpts.as ?? infoObj.shim;
    const baseName = index === 0
      ? existing ?? (requested ? requestedShimName(requested, binName) : shimNameFromBin(binName))
      : shimNameFromBin(binName);
    const shimName = `${prefix}${baseName}`;
    assertSafeShimName(shimName, index === 0 && installOpts.as ? "--as" : "--shim-prefix");
    return shimName;
  });
}

function rustcBuildApprovalError(appName: string, infoObj: ScoopixApp, requestedApp?: string): Error {
  const packageLabel = requestedApp ?? appName;
  const sourceInfo = sourceGitInfo(infoObj);
  const source = sourceInfo ? `${sourceInfo.git}#${sourceInfo.ref}:${sourceInfo.path}` : infoObj.url ?? "<missing source URL>";
  const sourceKind = source.startsWith("file://") ? "local Rust source" : "downloaded Rust source";
  return new Error([
    `refusing to compile ${sourceKind} for '${packageLabel}' without --approve-rustc-build.`,
    `Source: ${source}`,
    "Risk: rustc will turn this source into a native executable that runs with your user permissions.",
    "Inspect: review the source URL and the bucket manifest entry before approving.",
    `Approve: rerun the same command with --approve-rustc-build, for example: scoopix install ${packageLabel} --approve-rustc-build`,
  ].join("\n"));
}

function safeVersionPart(value: string): string {
  return value.replace(/[^A-Za-z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "") || "unknown";
}

function githubBlobSource(url: string | undefined): { git: string; ref: string; path: string } | null {
  if (!url) return null;
  const match = url.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)$/);
  if (!match) return null;
  const [, owner, repo, ref, path] = match;
  return { git: `https://github.com/${owner}/${repo}.git`, ref, path };
}

function gitUrlSource(url: string | undefined): { git: string; ref: string; path: string } | null {
  if (!url?.startsWith("git+")) return null;
  const spec = url.slice("git+".length);
  const match = spec.match(/^(.+)#([^:]+):(.+)$/);
  if (!match) return null;
  const [, git, ref, path] = match;
  return { git, ref, path };
}

function sourceGitInfo(infoObj: ScoopixApp): { git: string; ref: string; path: string } | null {
  const explicitUrl = gitUrlSource(infoObj.url);
  const blob = githubBlobSource(infoObj.url);
  const git = infoObj.git ?? explicitUrl?.git ?? blob?.git;
  const ref = infoObj.ref ?? explicitUrl?.ref ?? blob?.ref;
  const path = infoObj.path ?? explicitUrl?.path ?? blob?.path;
  return git && ref && path ? { git, ref, path } : null;
}

async function gitOutput(args: string[], cwd?: string): Promise<string> {
  const gitPath = await commandPath("git");
  if (!gitPath) throw new Error("git not found on PATH; git-backed source installs require git");
  const result = await new Deno.Command(gitPath, { args, cwd, stdout: "piped", stderr: "piped" }).output();
  if (!result.success) {
    const stderr = new TextDecoder().decode(result.stderr).trim();
    throw new Error(`git ${args.join(" ")} failed: ${stderr}`);
  }
  return new TextDecoder().decode(result.stdout).trim();
}

async function prepareGitSource(appName: string, declaredVersion: string, infoObj: ScoopixApp, opts: any) {
  const sourceInfo = sourceGitInfo(infoObj);
  if (!sourceInfo) return null;
  const { git, ref, path } = sourceInfo;
  const repoDir = await ensureGitRepo(git, ref, opts);
  const requestedSha = gitShaFromDerivedVersion(opts.version ?? opts.requestedVersion ?? "");
  await gitOutput(["checkout", "--detach", requestedSha ?? "FETCH_HEAD"], repoDir);
  const fullSha = await gitOutput(["rev-parse", "HEAD"], repoDir);
  const shortSha = await gitOutput(["rev-parse", "--short=7", "HEAD"], repoDir);
  const count = await gitOutput(["rev-list", "--count", "HEAD"], repoDir);
  const date = await gitCommitUtc("HEAD", repoDir);
  const isoDate = await gitOutput(["show", "-s", "--format=%cI", "HEAD"], repoDir);
  const subject = await gitOutput(["show", "-s", "--format=%s", "HEAD"], repoDir);
  const body = await gitOutput(["show", "-s", "--format=%b", "HEAD"], repoDir).catch(() => "");
  const authorName = await gitOutput(["show", "-s", "--format=%an", "HEAD"], repoDir);
  const authorEmail = await gitOutput(["show", "-s", "--format=%ae", "HEAD"], repoDir);
  const committerName = await gitOutput(["show", "-s", "--format=%cn", "HEAD"], repoDir);
  const committerEmail = await gitOutput(["show", "-s", "--format=%ce", "HEAD"], repoDir);
  const signatureStatus = await gitOutput(["show", "-s", "--format=%G?", "HEAD"], repoDir).catch(() => "unknown");
  const signatureKey = await gitOutput(["show", "-s", "--format=%GK", "HEAD"], repoDir).catch(() => "");
  const safeRef = safeVersionPart(ref.replace(/^refs\/heads\//, "").replace(/^origin\//, ""));
  const sourcePath = join(repoDir, path);
  const formalVersion = await formalSourceVersion(sourcePath, infoObj);
  const version = `${formalVersion}-${date}.${count}.${safeRef}.g${shortSha}`;
  return {
    sourcePath,
    version,
    git: { ref, fullSha, shortSha, count, date, isoDate, subject, body, authorName, authorEmail, committerName, committerEmail, signatureStatus, signatureKey, formalVersion, manifestVersion: declaredVersion },
  };
}

async function ensureGitRepo(gitUrl: string, ref: string, opts: any = {}) {
  const repoDir = join(CACHE_DIR, "git", safeStateName(gitUrl));
  await ensureDir(dirname(repoDir));
  if (opts.ignoreDownloadCache || !(await exists(join(repoDir, ".git")))) {
    await Deno.remove(repoDir, { recursive: true }).catch(() => {});
    await gitOutput(["clone", gitUrl, repoDir]);
  }
  await gitOutput(["fetch", "origin", ref], repoDir);
  await gitOutput(["checkout", "--detach", "FETCH_HEAD"], repoDir);
  return repoDir;
}

function gitShaFromDerivedVersion(version: string): string | null {
  return version.match(/\.g([0-9a-f]{7,40})$/i)?.[1] ?? null;
}

function gitDerivedVersion(declaredVersion: string, date: string, count: string, ref: string, shortSha: string): string {
  return `${declaredVersion}-${date}.${count}.${safeVersionPart(ref)}.g${shortSha}`;
}

/** `https://user:token@host/x.git` -> `https://host/x.git`, so a token never ends up inside a binary. */
function stripUrlCredentials(url: string): string {
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, "$1");
}

/** Commit time of `rev` as UTC `YYYYMMDDTHHmmss`, the same form as file mtimes in versions. */
async function gitCommitUtc(rev: string, cwd: string): Promise<string> {
  return compactUtcDateTime(new Date(Number(await gitOutput(["show", "-s", "--format=%ct", rev], cwd)) * 1000));
}

function compactUtcDateTime(date: Date): string {
  const iso = date.toISOString();
  return `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}T${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}`;
}

async function localGitSourceInfo(sourcePath: string) {
  const sourceDir = dirname(sourcePath);
  const root = await gitOutput(["rev-parse", "--show-toplevel"], sourceDir).catch(() => "");
  if (!root) return null;
  // A freshly initialized repo has an unborn HEAD (no commits yet); treat it as a plain file.
  const fullSha = await gitOutput(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], root).catch(() => "");
  if (!fullSha) return null;
  const shortSha = await gitOutput(["rev-parse", "--short=7", "HEAD"], root);
  const count = await gitOutput(["rev-list", "--count", "HEAD"], root);
  const date = await gitCommitUtc("HEAD", root);
  const isoDate = await gitOutput(["show", "-s", "--format=%cI", "HEAD"], root);
  const branch = await gitOutput(["rev-parse", "--abbrev-ref", "HEAD"], root).catch(() => "HEAD");
  const ref = branch && branch !== "HEAD" ? branch : "HEAD";
  const path = relative(root, sourcePath).replaceAll("\\", "/");
  const authorName = await gitOutput(["show", "-s", "--format=%an", "HEAD"], root);
  const authorEmail = await gitOutput(["show", "-s", "--format=%ae", "HEAD"], root);
  const committerName = await gitOutput(["show", "-s", "--format=%cn", "HEAD"], root);
  const committerEmail = await gitOutput(["show", "-s", "--format=%ce", "HEAD"], root);
  const subject = await gitOutput(["show", "-s", "--format=%s", "HEAD"], root);
  const body = await gitOutput(["show", "-s", "--format=%b", "HEAD"], root).catch(() => "");
  const remote = await gitOutput(["config", "--get", "remote.origin.url"], root).catch(() => "");
  const signatureStatus = await gitOutput(["show", "-s", "--format=%G?", "HEAD"], root).catch(() => "unknown");
  const signatureKey = await gitOutput(["show", "-s", "--format=%GK", "HEAD"], root).catch(() => "");
  return { gitRoot: root, ref, path, fullSha, shortSha, count, date, isoDate, authorName, authorEmail, committerName, committerEmail, subject, body, remote, signatureStatus, signatureKey };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function formalSourceVersion(sourcePath: string, infoObj: ScoopixApp): Promise<string> {
  const detector = infoObj.srcVersionDetector;
  if (!detector) return infoObj.version;
  const text = await Deno.readTextFile(sourcePath);
  const pattern = detector.pattern ?? detector.regex;
  if (!pattern) throw new Error(`srcVersionDetector for ${sourcePath} requires pattern`);
  const match = text.match(new RegExp(pattern, "m"));
  const version = match?.[1] ?? match?.[0];
  if (!version) {
    throw new Error(`srcVersionDetector pattern did not match ${sourcePath}: ${pattern}`);
  }
  return version;
}

function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function sha256File(path: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", await Deno.readFile(path)));
}

async function prepareLocalSource(appName: string, declaredVersion: string, infoObj: ScoopixApp, opts: any) {
  if (!opts.sourceFile) return null;
  const livePath = await Deno.realPath(opts.sourceFile);
  const formalVersion = await formalSourceVersion(livePath, infoObj);
  const sha256 = await sha256File(livePath);
  const shortSha = sha256.slice(0, 12);
  const git = await localGitSourceInfo(livePath);
  const fileTime = (await Deno.stat(livePath)).mtime ?? new Date();
  // Uncommitted or untracked: the commit time would hide the edit, so use the file's mtime instead.
  const dirty = git ? Boolean(await gitOutput(["status", "--porcelain", "--", git.path], git.gitRoot).catch(() => "")) : false;
  const stamp = git && !dirty ? git.date : compactUtcDateTime(fileTime);
  const version = git
    ? `${formalVersion}-${stamp}.${git.count}.${safeVersionPart(git.ref)}.g${git.shortSha}.h${shortSha}`
    : `${formalVersion}-${compactUtcDateTime(fileTime)}.h${shortSha}`;
  const extension = extname(livePath) || ".src";
  const snapshotPath = join(CACHE_DIR, "direct-sources", `${safeStateName(appName)}#${safeStateName(version)}${extension}`);
  await ensureDir(dirname(snapshotPath));
  if (opts.ignoreDownloadCache || !(await exists(snapshotPath))) {
    await Deno.copyFile(livePath, snapshotPath);
  }

  return {
    sourcePath: snapshotPath,
    version,
    git: git ? { ...git, formalVersion, manifestVersion: declaredVersion } : undefined,
    local: {
      livePath,
      snapshotPath,
      sha256,
      shortSha,
      formalVersion,
      manifestVersion: declaredVersion,
      live: Boolean(opts.live),
    },
  };
}

async function discoverGitFileVersions(appName: string, infoObj: ScoopixApp, source?: ScoopixVersionsFinder): Promise<string[]> {
  const sourceInfo = sourceGitInfo(infoObj);
  if (!sourceInfo) return [];
  const ref = source?.ref ?? sourceInfo.ref;
  const filePath = source?.path ?? sourceInfo.path ?? `${appName}.rs`;
  const repoDir = await ensureGitRepo(sourceInfo.git, ref);
  const safeRef = safeVersionPart(ref.replace(/^refs\/heads\//, "").replace(/^origin\//, ""));
  const log = await gitOutput([
    "log",
    "--follow",
    "--max-count=20",
    "--format=%H%x09%h%x09%ct",
    "--",
    filePath,
  ], repoDir);
  const versions: string[] = [];
  for (const line of log.split(/\r?\n/).filter(Boolean)) {
    const [fullSha, shortSha, epoch] = line.split("\t");
    if (!fullSha || !shortSha || !epoch) continue;
    const date = compactUtcDateTime(new Date(Number(epoch) * 1000));
    const count = await gitOutput(["rev-list", "--count", fullSha], repoDir);
    const formalVersion = infoObj.srcVersionDetector
      ? await gitOutput(["show", `${fullSha}:${filePath}`], repoDir).then(async (text) => {
        const tempPath = join(TEMP_DIR, appName, `${safeStateName(fullSha)}.version-source`);
        await ensureDir(dirname(tempPath));
        await Deno.writeTextFile(tempPath, text);
        return await formalSourceVersion(tempPath, infoObj);
      })
      : infoObj.version;
    versions.push(gitDerivedVersion(formalVersion, date, count, safeRef, shortSha));
  }
  return versions;
}

async function buildSourcePlaceholders(appName: string, version: string, infoObj: ScoopixApp, gitMeta: any = {}) {
  const user = Deno.env.get("USER") ?? Deno.env.get("USERNAME") ?? "unknown";
  const hostname = await captureCommand(Deno.build.os === "windows" ? "hostname" : "hostname");
  return {
    ...infoObj,
    ...(infoObj.vars ?? {}),
    app: appName,
    version,
    declaredVersion: infoObj.version,
    buildUser: user,
    buildHost: hostname.code === 0 ? hostname.stdout.trim() : "unknown",
    buildTime: new Date().toISOString(),
    git: gitMeta,
  };
}

async function applySourceReplacements(sourcePath: string, appName: string, version: string, infoObj: ScoopixApp, gitMeta: any) {
  const detector = infoObj.srcVersionDetector;
  if (!detector && !infoObj.sourceReplacements?.length) return sourcePath;
  let text = await Deno.readTextFile(sourcePath);
  const placeholders = await buildSourcePlaceholders(appName, version, infoObj, gitMeta);
  if (detector) {
    const pattern = detector.pattern ?? detector.regex;
    if (!pattern) throw new Error(`srcVersionDetector for ${sourcePath} requires pattern`);
    const replacement = expandPlaceholders(detector.replacement ?? "{version}", placeholders);
    let replaced = false;
    text = text.replace(new RegExp(pattern, "m"), (match, firstCapture: string) => {
      if (typeof firstCapture !== "string") {
        throw new Error(`srcVersionDetector pattern must capture the formal version: ${pattern}`);
      }
      replaced = true;
      return match.replace(new RegExp(`(${escapeRegExp(firstCapture)})`), replacement);
    });
    if (!replaced) throw new Error(`srcVersionDetector pattern did not match ${sourcePath}: ${pattern}`);
  }
  for (const entry of infoObj.sourceReplacements ?? []) {
    text = text.replace(new RegExp(entry.pattern, "g"), expandPlaceholders(entry.replacement, placeholders));
  }
  const buildSource = join(TEMP_DIR, appName, `${safeStateName(appName)}.rs`);
  await ensureDir(dirname(buildSource));
  await Deno.writeTextFile(buildSource, text);
  return buildSource;
}

/**
 * rbang scripts declare crates (`//DEPS`) or extra inputs (`//SOURCES`, `//FILES`, `//COMPILE_OPTIONS`) in
 * jbang-style headers, column 0 in the leading comment block, or start with `#!/usr/bin/env rbang`. Plain rustc
 * can't build them, so they are built through rbang (cargo).
 */
function isRbangScript(text: string): boolean {
  const lines = text.split(/\r?\n/);
  if (/^#!.*\brbang\b/.test(lines[0] ?? "")) return true;
  for (const line of lines) {
    if (line.trim() === "") continue;
    if (!line.startsWith("//") && !line.startsWith("#!")) break;
    if (/^\/\/(DEPS|SOURCES|FILES|COMPILE_OPTIONS)\b/.test(line)) return true;
  }
  return false;
}

/** Finds rbang and asks it for the script's version and inputs (`rbang info tools`). */
async function rbangInfo(source: string): Promise<{ rbangPath: string; version: string; inputs: string[] }> {
  const rbangPath = await commandPath("rbang");
  if (!rbangPath) {
    throw new Error(
      `${basename(source)} is an rbang script: it declares crates or other inputs (//DEPS, //SOURCES, //FILES), ` +
        `so it is built with rbang, which is not installed.\n` +
        `Install rbang, then rerun this install:\n  scoopix install main/rbang --approve-rustc-build`,
    );
  }
  const result = await captureCommand(rbangPath, ["info", "tools", source]);
  if (result.code !== 0) throw new Error(`rbang info tools failed for ${source}:\n${result.stderr.trim() || result.stdout.trim()}`);
  const parsed = JSON.parse(result.stdout);
  if (typeof parsed.version !== "string" || !parsed.version) {
    throw new Error(`rbang at ${rbangPath} is too old to report script versions; upgrade it: scoopix upgrade rbang --approve-rustc-build`);
  }
  return { rbangPath, version: parsed.version, inputs: Array.isArray(parsed.inputs) ? parsed.inputs : [] };
}

/**
 * Builds an rbang script: `RBANG_BUILDER=scoopix rbang export exe -O <dest> <source>`. rbang resolves the crates
 * through cargo and stamps SCRIPT_VERSION as `<version>+scoopix`; `export exe` copies the binary once, so a later
 * `rbang` run never rewrites this version folder. Local sources build from the real file (so //SOURCES, //FILES and
 * git details resolve); remote and git sources from the downloaded snapshot.
 */
async function buildRustWithRbang(appName: string, version: string, infoObj: ScoopixApp, dest: string, opts: any, snapshot: string) {
  const source = opts.localSource?.livePath ?? snapshot;
  const rbang = opts.rbang ?? await rbangInfo(source);
  if (!opts.localSource && rbang.inputs.length > 1) {
    throw new Error(`${appName}: remote rbang scripts with //SOURCES or //FILES aren't supported yet (only the main file is downloaded)`);
  }
  status(`[build] ${appName}: rbang script, building with rbang (cargo). The first build compiles its crates and can take minutes.`);
  status(`[build] building with --approve-rustc-build also downloads crates from crates.io and runs their build scripts.`);
  await ensureDir(dirname(dest));
  const args = ["export", "exe", "-O", dest, source];
  const previous = Deno.env.get("RBANG_BUILDER");
  Deno.env.set("RBANG_BUILDER", "scoopix");
  try {
    await runCommandWithLogs(rbang.rbangPath, args, `rbang build for '${appName}'`, Deno.cwd(), { briefFailure: true });
  } finally {
    if (previous === undefined) Deno.env.delete("RBANG_BUILDER");
    else Deno.env.set("RBANG_BUILDER", previous);
  }
  await Deno.chmod(dest, 0o755).catch(() => {});
  const rbangVersion = await captureCommand(rbang.rbangPath, ["--version"]);
  const buildInfo = await buildSourcePlaceholders(appName, version, infoObj, opts.git ?? {});
  const sourceInfo = sourceGitInfo(infoObj);
  return {
    sourceType: opts.localSource ? "direct" : opts.git ? "git" : "url",
    sourceMode: opts.localSource?.live ? "live" : undefined,
    url: infoObj.url,
    sourceFile: opts.localSource?.livePath,
    cachedSource: opts.localSource?.snapshotPath,
    sourceSha256: opts.localSource?.sha256 ?? opts.remoteSource?.sha256,
    directSourceUrl: opts.directSourceUrl,
    git: sourceInfo?.git ?? opts.git?.gitRoot,
    ref: sourceInfo?.ref ?? opts.git?.ref,
    path: sourceInfo?.path ?? opts.git?.path,
    commit: opts.git?.fullSha,
    shortCommit: opts.git?.shortSha,
    commitCount: opts.git?.count,
    commitDate: opts.git?.isoDate,
    formalVersion: opts.localSource?.formalVersion ?? opts.git?.formalVersion,
    derivedVersion: version,
    buildTime: buildInfo.buildTime,
    buildUser: buildInfo.buildUser,
    buildHost: buildInfo.buildHost,
    builder: "rbang",
    rbang: rbangVersion.code === 0 ? rbangVersion.stdout.trim() : rbang.rbangPath,
    rbangArgs: args,
    inputs: rbang.inputs,
  };
}

async function buildRustWithLocalRustc(appName: string, version: string, infoObj: ScoopixApp, dest: string, opts: any) {
  if (!opts.approveRustcBuild) {
    throw rustcBuildApprovalError(appName, infoObj, opts.requestedApp);
  }
  if (!infoObj.url && !opts.sourcePath) throw new Error(`Rust package '${appName}' requires a source URL or git source`);

  await ensureDir(CACHE_DIR);
  let sourcePath = opts.sourcePath as string | undefined;
  if (!sourcePath) {
    sourcePath = join(CACHE_DIR, `${appName}#${version}.rs`);
    if (opts.ignoreDownloadCache || !(await exists(sourcePath))) {
      const resp = await fetch(infoObj.url!);
      if (!resp.ok) throw new Error(`Failed to download Rust source: ${resp.status} ${resp.statusText}`);
      const file = await Deno.open(sourcePath, { write: true, create: true, truncate: true });
      await resp.body?.pipeTo(file.writable);
    } else {
      info(`buildRustWithLocalRustc: using cached source ${sourcePath}`);
    }
  }
  if (opts.rbang || isRbangScript(await Deno.readTextFile(sourcePath))) {
    return await buildRustWithRbang(appName, version, infoObj, dest, opts, sourcePath);
  }
  const rustcPath = await commandPath("rustc");
  if (!rustcPath) {
    throw new Error(
      `rustc not found on PATH. Install Rust locally and rerun with --approve-rustc-build; Docker fallback will be a separate --approve-docker-build path.`,
    );
  }
  sourcePath = await applySourceReplacements(sourcePath, appName, version, infoObj, opts.git ?? {});

  await ensureDir(dirname(dest));
  const crateName = safeStateName(appName).replace(/^[^A-Za-z_]/, "_").replace(/[^A-Za-z0-9_]/g, "_");
  const rustcArgsFor = (extra: string[]) => [sourcePath, "--crate-name", crateName, "-O", "-C", "strip=debuginfo", ...extra, "-o", dest];
  let args = rustcArgsFor(infoObj.rustc?.args ?? []);
  // Read by programs with option_env!(...), the same variables rbang passes: the version with the builder as
  // SemVer build metadata, the commit it was built from, and who built it where. Unknown values are empty.
  const git = opts.git ?? {};
  const buildVars: Record<string, string> = {
    SCRIPT_VERSION: `${version}+scoopix`,
    SCRIPT_REPO: stripUrlCredentials(git.remote || git.gitRoot || sourceGitInfo(infoObj)?.git || "").replaceAll("\\", "/"),
    SCRIPT_SOURCE: (opts.localSource?.livePath ?? opts.directSourceUrl ?? infoObj.url ?? "").replaceAll("\\", "/"),
    SCRIPT_COMMIT_TIME: git.isoDate ?? "",
    SCRIPT_COMMIT_AUTHOR: git.authorName ? `${git.authorName} <${git.authorEmail ?? ""}>` : "",
    SCRIPT_COMMIT_SUBJECT: git.subject ?? "",
    SCRIPT_COMMIT_BODY: git.body ?? "",
    SCRIPT_BUILD_USER: [Deno.env.get("USER") ?? Deno.env.get("USERNAME") ?? "", Deno.hostname()].filter(Boolean).join("@"),
    SCRIPT_BUILD_OS: `${Deno.build.os} ${Deno.build.arch}`,
    SCRIPT_BUILD_TIME: compactUtcDateTime(new Date()),
  };
  const previousBuildVars = Object.fromEntries(Object.keys(buildVars).map((name) => [name, Deno.env.get(name)]));
  for (const [name, value] of Object.entries(buildVars)) Deno.env.set(name, value);
  try {
    await runCommandWithLogs(rustcPath, args, `rustc build for '${appName}'`, Deno.cwd(), { briefFailure: true });
  } catch (preferredError) {
    const fallbackArgs = infoObj.rustc?.fallbackArgs;
    if (!fallbackArgs) throw preferredError;
    warn(`rustc build for '${appName}' failed with ${(infoObj.rustc?.args ?? []).join(" ")}; retrying with rustc's default edition.`);
    args = rustcArgsFor(fallbackArgs);
    try {
      await runCommandWithLogs(rustcPath, args, `rustc fallback build for '${appName}'`, Deno.cwd(), { briefFailure: true });
    } catch {
      throw preferredError;
    }
  } finally {
    for (const [name, value] of Object.entries(previousBuildVars)) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
  await Deno.chmod(dest, 0o755).catch(() => {});
  const rustcVersion = await captureCommand(rustcPath, ["--version"]);
  const buildInfo = await buildSourcePlaceholders(appName, version, infoObj, opts.git ?? {});
  const sourceInfo = sourceGitInfo(infoObj);
  return {
    sourceType: opts.localSource ? "direct" : opts.git ? "git" : "url",
    sourceMode: opts.localSource?.live ? "live" : undefined,
    url: infoObj.url,
    sourceFile: opts.localSource?.livePath,
    cachedSource: opts.localSource?.snapshotPath,
    sourceSha256: opts.localSource?.sha256 ?? opts.remoteSource?.sha256,
    directSourceUrl: opts.directSourceUrl,
    git: sourceInfo?.git ?? opts.git?.gitRoot,
    ref: sourceInfo?.ref ?? opts.git?.ref,
    path: sourceInfo?.path ?? opts.git?.path,
    commit: opts.git?.fullSha,
    shortCommit: opts.git?.shortSha,
    commitCount: opts.git?.count,
    commitDate: opts.git?.isoDate,
    formalVersion: opts.localSource?.formalVersion ?? opts.git?.formalVersion,
    manifestVersion: opts.localSource?.manifestVersion ?? opts.git?.manifestVersion ?? infoObj.version,
    authorName: opts.git?.authorName,
    authorEmail: opts.git?.authorEmail,
    committerName: opts.git?.committerName,
    committerEmail: opts.git?.committerEmail,
    subject: opts.git?.subject,
    signatureStatus: opts.git?.signatureStatus,
    signatureKey: opts.git?.signatureKey,
    derivedVersion: version,
    buildTime: buildInfo.buildTime,
    buildUser: buildInfo.buildUser,
    buildHost: buildInfo.buildHost,
    builder: "rustc",
    rustc: rustcVersion.code === 0 ? rustcVersion.stdout.trim() : rustcPath,
    rustcArgs: args,
  };
}

async function installFromDelegated(infoObj: ScoopixApp, appName: string) {
  info(`installApp: delegated install (commands) for '${appName}'`);
  const workDir = join(TEMP_DIR, appName);
  await Deno.remove(workDir, { recursive: true }).catch(() => {});
  await ensureDir(workDir);

  for (const cmd of infoObj.commands ?? []) {
    const expanded = expandPlaceholders(cmd, { ...infoObj, ...(infoObj.vars ?? {}), app: appName });
    await runCommandWithLogs("bash", ["-c", expanded], `delegated ${appName}`, workDir);
  }
}

async function runHealthcheck(
  packageId: string,
  version: string,
  healthcheck: ScoopixHealthcheck | undefined,
  placeholders: Record<string, unknown>,
) {
  if (!healthcheck) return;
  const command = expandPlaceholders(healthcheck.command ?? "{target}", placeholders);
  const args = (healthcheck.args ?? []).map((arg) => expandPlaceholders(arg, placeholders));
  const result = await new Deno.Command(command, {
    args,
    stdout: "piped",
    stderr: "piped",
  }).output();
  const stdout = new TextDecoder().decode(result.stdout).trim();
  const stderr = new TextDecoder().decode(result.stderr).trim();
  const stream = healthcheck.stream ?? "stdout";
  const text = stream === "stderr" ? stderr : stream === "combined" ? `${stdout}\n${stderr}`.trim() : stdout;

  if (!result.success) {
    throw new Error(
      `healthcheck failed for ${packageId}:${version}; exit code ${result.code}; output: ${formatStream(text)}`,
    );
  }
  if (healthcheck.match && !new RegExp(expandPlaceholders(healthcheck.match, placeholders)).test(text)) {
    throw new Error(
      `healthcheck failed for ${packageId}:${version}; expected ${healthcheck.match}; output: ${formatStream(text)}`,
    );
  }
  console.log(`Healthcheck passed: ${packageId}:${version}${text ? ` - ${text.split(/\r?\n/)[0]}` : ""}`);
}

async function linkAppBinaries(
  packageId: string,
  appName: string,
  version: string,
  binName: string,
  shimName = appName,
  provenance?: Record<string, unknown>,
) {
  const currentLink = join(APPS_DIR, appName, "current");
  const versionDir = join(APPS_DIR, appName, version);
  await ensureDir(BIN_DIR);
  const binPath = join(BIN_DIR, shimName);
  const shimTarget = join(currentLink, "bin", binName);
  await assertShimAvailable(shimName, binPath, packageId, version, appName, join(versionDir, "bin", binName));

  try {
    await Deno.remove(currentLink, { recursive: true });
  } catch {}
  await Deno.symlink(versionDir, currentLink, { type: "dir" });
  try {
    await Deno.remove(binPath);
  } catch {}
  await Deno.symlink(shimTarget, binPath, { type: "file" });
  await writeAppState(appName, packageId, version, provenance);
  await writeShimState(shimName, packageId, version, shimTarget);
  await linkWindowlessTwin(packageId, appName, version, binName, shimName);

  console.log(`Installed '${packageId}:${version}' -> ${binPath}${liveSourceSuffix(provenance)}`);
}

function liveSourceSuffix(provenance?: Record<string, unknown>): string {
  if (provenance?.sourceMode !== "live") return "";
  return provenance.sourceFile ? ` (live: ${provenance.sourceFile})` : " (live)";
}

async function isAppLinked(appName: string, version: string, binName: string, shimName = appName): Promise<boolean> {
  const binPath = join(BIN_DIR, shimName);
  const shimTarget = join(APPS_DIR, appName, version, "bin", binName);
  try {
    return await Deno.realPath(binPath) === await Deno.realPath(shimTarget);
  } catch {
    return false;
  }
}

async function postInstallVerify(
  packageId: string,
  appName: string,
  version: string,
  infoObj: ScoopixApp,
  binName: string,
  shimName: string,
) {
  const target = join(APPS_DIR, appName, "current", "bin", binName);
  await runHealthcheck(packageId, version, infoObj.healthcheck, {
    ...infoObj,
    ...(infoObj.vars ?? {}),
    app: appName,
    packageId,
    version,
    target,
    shim: shimName,
    shimPath: join(BIN_DIR, shimName),
    binDir: BIN_DIR,
    scoopixHome: SCOOPIX_HOME,
  });
}

async function installDenoSource(source: string, opts: any) {
  const remote = /^https?:\/\//i.test(source);
  if (remote && opts.live) throw new Error("--live currently requires a local Deno source path");
  const sourceFile = remote ? source : await Deno.realPath(source);
  const appName = opts.name ?? appNameFromSourcePath(remote ? new URL(source).pathname : sourceFile);
  assertSafeShimName(appName, "--name");
  const owner = `${DIRECT_OWNER}/${appName}`;
  const bytes = remote ? await (async () => {
    const response = await fetch(source);
    if (!response.ok) throw new Error(`Failed to fetch ${source}: HTTP ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  })() : await Deno.readFile(sourceFile);
  const hash = hex(await crypto.subtle.digest("SHA-256", bytes));
  const version = `${opts.live ? "live" : "source"}.h${hash.slice(0, 12)}`;
  const command = `${opts.shimPrefix ?? ""}${opts.as ?? appName}`;
  assertSafeShimName(command, "--as/--shim-prefix");
  const names = Deno.build.os === "windows" ? [command, `${command}.cmd`] : [command];
  const versionDir = join(APPS_DIR, appName, version);
  const aliases = await requestedAliases(appName, owner, opts);
  await checkPathCollisions(names, { ...opts, alias: opts.alias ?? aliases[0] });
  await assertAppAvailable(appName, owner, version, opts);
  for (const name of names) {
    await assertShimAvailable(name, join(BIN_DIR, name), owner, version, appName, join(versionDir, "bin", name));
  }
  await ensureDir(versionDir);
  let entrypoint = remote ? source : toFileUrl(sourceFile).href;
  let cachedSource: string | undefined;
  if (!remote && !opts.live) {
    cachedSource = join(versionDir, "source", basename(sourceFile));
    await ensureDir(dirname(cachedSource));
    await Deno.writeFile(cachedSource, bytes);
    entrypoint = toFileUrl(cachedSource).href;
  }
  await runCommandWithLogs(Deno.execPath(), [
    "install", "--global", "--allow-all", "--force", "--root", versionDir,
    ...(remote ? ["--reload"] : []),
    "--name", command, entrypoint,
  ], `install Deno source '${appName}'`, remote ? Deno.cwd() : dirname(sourceFile), { briefFailure: true });
  const provenance = {
    sourceType: remote ? "url" : "direct", sourceMode: remote ? "remote" : opts.live ? "live" : "snapshot",
    cachedSource,
    sourceFile: remote ? undefined : sourceFile, url: remote ? source : undefined,
    sourceSha256: hash, builder: "deno", deno: Deno.version.deno,
    commandName: command, buildTime: new Date().toISOString(),
    ...(aliases.length ? { aliases } : {}),
  };
  for (const name of names) {
    if (!(await exists(join(versionDir, "bin", name)))) {
      throw new Error(`Deno did not generate expected launcher: ${name}`);
    }
  }
  for (const name of names) await linkAppBinaries(owner, appName, version, name, name, provenance);
  const linkedAliases = await linkAliases(owner, appName, version, names, aliases, provenance);
  await removeObsoleteOwnedShims(owner, new Set([...names, ...linkedAliases]));
  if (!opts.suppressOutput) await printShadowedCommandHints(names);
}

/** Installs `app`; returns the installed app name when it comes from the package itself (an .msi ProductName). */
async function installApp(app: string, opts: any = {}): Promise<string | void> {
  app = nativeLocalPath(app);
  if (/\.(?:ts|tsx|js|jsx|mts|mjs)(?:[?#].*)?$/i.test(app)) {
    await installDenoSource(app, opts);
    return;
  }
  if (/\.msi(?:[?#].*)?$/i.test(app)) return await installDirectMsi(app, opts);
  info(`installApp called with app='${app}'`);
  const installOpts = { ...opts, requestedApp: opts.requestedApp ?? app };
  const parsed = directRemoteRustSourceApp(app, opts) ? { app, version: undefined } : parseVersionedAppSpec(app);
  const requestedVersion = installOpts.version ?? parsed.version;

  if (!installOpts.sourceFile && !/^(?:https?:\/\/|git\+)/i.test(parsed.app) && parsed.app.toLowerCase().endsWith(".rs")) {
    installOpts.sourceFile = parsed.app;
  }
  if (installOpts.live && !installOpts.sourceFile) {
    throw new Error("--live is currently supported only for direct local source installs");
  }
  const resolved = await resolveAppInfo(parsed.app, installOpts);
  const appName = resolved.appName;
  const bucket = resolved.bucket;
  let version = installOpts.resolvedVersion ?? resolved.version;
  let infoObj = installOpts.resolvedInfo ?? resolved.info;
  const directRemote = Boolean((resolved as { directRemote?: boolean }).directRemote);
  if (directRemote) installOpts.directSourceUrl = app;

  // The manifest's own version needs no versionsFinder lookup (reinstall asks for exactly that version).
  if (requestedVersion && requestedVersion !== resolved.version && !installOpts.resolvedVersion && !installOpts.resolvedInfo && !(resolved.info.type === "src" && resolved.info.rustc && resolved.info.git)) {
    const appId = `${bucket}/${appName}`;
    const versions = await discoverVersions(appId, resolved.info);
    if (!versions.includes(requestedVersion)) {
      throw new Error(
        `${appId}: version ${requestedVersion} was not found in versionsFinder. Available: ${versions.join(", ")}`,
      );
    }
    infoObj = replaceVersionInValue(resolved.info, resolved.version, requestedVersion, true) as ScoopixApp;
    infoObj.version = requestedVersion;
    version = requestedVersion;
  }

  const stack = installOpts.stack ?? [];
  if (stack.includes(appName)) {
    throw new Error(`Dependency cycle detected: ${[...stack, appName].join(" -> ")}`);
  }

  for (const dependency of infoObj.depends ?? []) {
    const dependencyApp = dependency.includes("/") ? dependency : `${bucket}/${dependency}`;
    await installApp(dependencyApp, { ...installOpts, stack: [...stack, appName], suppressOutput: true });
  }

  if ((infoObj as any).type === "meta") {
    if (!installOpts.suppressOutput) {
      const description = infoObj.description ? ` - ${infoObj.description}` : "";
      console.log(`Already installed: ${bucket}/${appName}:${version}${description}`);
    }
    info(`installApp: completed meta package '${appName}'`);
    return;
  }

  if ((infoObj as any).type === "artifact") {
    await installArtifact(appName, version, infoObj as any, installOpts);
    info(`installApp: completed artifact build of '${appName}'`);
    return;
  }

  if (installOpts.sourceFile && !(infoObj.type === "src" && infoObj.rustc)) {
    throw new Error("direct local source installs are currently supported only for rustc source packages");
  }

  if (infoObj.type === "src" && infoObj.rustc && !installOpts.approveRustcBuild) {
    throw rustcBuildApprovalError(appName, infoObj, installOpts.requestedApp);
  }

  const localSource = infoObj.type === "src" && infoObj.rustc ? await prepareLocalSource(appName, version, infoObj, installOpts) : null;
  if (localSource && isRbangScript(await Deno.readTextFile(localSource.local.livePath))) {
    installOpts.rbang = await rbangInfo(localSource.local.livePath);
    localSource.version = installOpts.rbang.version;
  }
  if (directRemote && !sourceGitInfo(infoObj)) {
    const remoteSource = await prepareRemoteRustSnapshot(appName, infoObj);
    version = remoteSource.version;
    infoObj = { ...infoObj, version };
    installOpts.sourcePath = remoteSource.sourcePath;
    installOpts.remoteSource = remoteSource;
  }
  const gitSource = !localSource && infoObj.type === "src" && infoObj.rustc ? await prepareGitSource(appName, version, infoObj, installOpts) : null;
  if (localSource || gitSource) {
    version = (localSource ?? gitSource)!.version;
    infoObj = { ...infoObj, version };
    installOpts.sourcePath = (localSource ?? gitSource)!.sourcePath;
    if (localSource) installOpts.localSource = localSource.local;
    if (localSource?.git) installOpts.git = localSource.git;
    if (gitSource) installOpts.git = gitSource.git;
  }

  const packageId = `${bucket}/${appName}`;
  // An .msi app runs through launchers: a program like a jpackage launcher looks for its files next to the path it
  // was started from, which for a symlink shim is ~/.scoopix/bin.
  const msiCommand = infoObj.extract === "msi" && !infoObj.archives ? (infoObj.shim ?? appName) : null;
  const binNames = infoObj.archives
    ? linkedBinNames(infoObj, appName)
    : msiCommand ? launcherNames(msiCommand) : appBinNames(infoObj.bin, appName);
  const shimNames = resolveShimNames(binNames, infoObj, installOpts, await ownedShimStates(packageId));
  const binName = binNames[0];
  const shimName = shimNames[0];
  const aliases = await requestedAliases(appName, packageId, installOpts);
  await checkPathCollisions(shimNames, { ...installOpts, alias: installOpts.alias ?? aliases[0] });
  const withAliases = (value?: Record<string, unknown>) => aliases.length ? { ...(value ?? {}), aliases } : value;
  await assertAppAvailable(appName, packageId, version, installOpts);
  const { appDir, dest } = await prepareAppDirectories(appName, version, binName);
  const canUseInstalled = !installOpts.ignoreBuildCache && !installOpts.ignoreDownloadCache;
  const allDestinationsExist = async () => {
    for (const candidate of binNames) {
      if (!(await exists(join(appDir, candidate)))) return false;
    }
    return true;
  };

  if (canUseInstalled && await allDestinationsExist()) {
    const previous = await readAppState(appName);
    let cachedProvenance = previous?.owner === packageId && previous.version === version
      ? previous.provenance
      : installOpts.directSourceUrl ? {
        directSourceUrl: installOpts.directSourceUrl,
        sourceType: sourceGitInfo(infoObj) ? "git" : "url",
        url: infoObj.url,
        sourceSha256: installOpts.remoteSource?.sha256,
        artifactSha256: await sha256File(dest),
      } : undefined;
    if (cachedProvenance && installOpts.localSource) {
      // Re-running install with or without --live switches the recorded source mode.
      cachedProvenance = { ...cachedProvenance, sourceMode: installOpts.localSource.live ? "live" : undefined };
    }
    cachedProvenance = withAliases(cachedProvenance);
    if (await isAppLinked(appName, version, binName, shimName)) {
      const shimTarget = join(APPS_DIR, appName, "current", "bin", binName);
      await assertShimAvailable(shimName, join(BIN_DIR, shimName), packageId, version, appName, shimTarget);
      await writeAppState(appName, packageId, version, cachedProvenance);
      await writeShimState(shimName, packageId, version, shimTarget);
      if (installOpts.alias) await linkAliases(packageId, appName, version, binNames, aliases, cachedProvenance);
      if (!installOpts.suppressOutput) {
        console.log(`Already installed: ${packageId}:${version}.${liveSourceSuffix(cachedProvenance)}`);
        await postInstallVerify(packageId, appName, version, infoObj, binName, shimName);
        await printShadowedCommandHints(shimNames);
      }
      return;
    }
    for (const [index, candidate] of binNames.entries()) {
      await linkAppBinaries(
        packageId,
        appName,
        version,
        candidate,
        shimNames[index],
        cachedProvenance,
      );
    }
    const relinkedAliases = await linkAliases(packageId, appName, version, binNames, aliases, cachedProvenance);
    await removeObsoleteOwnedShims(packageId, new Set([...shimNames, ...relinkedAliases]));
    if (!installOpts.suppressOutput) {
      console.log(`Relinked existing: ${packageId}:${version}.`);
      await postInstallVerify(packageId, appName, version, infoObj, binName, shimName);
      await printShadowedCommandHints(shimNames);
    }
    return;
  }

  let provenance: Record<string, unknown> | undefined;
  if (infoObj.commands) {
    await installFromDelegated(infoObj, appName);
  } else if (infoObj.type === "src") {
    info(`installApp: source build requested for '${appName}'`);
    if (infoObj.rustc) {
      provenance = await buildRustWithLocalRustc(appName, version, infoObj, dest, installOpts);
    } else {
      await buildFromSource(appName, infoObj as any, dest, opts);
    }
  } else if (infoObj.archives) {
    provenance = await installFromArchives(appName, version, infoObj, appDir, opts);
  } else if (msiCommand) {
    const exe = join(appDir, appBinNames(infoObj.bin, appName)[0]);
    provenance = await installFromBinary(infoObj, exe, { ...opts, appName, version, installRoot: appDir });
    await writeLaunchers(appDir, msiCommand, exe, {}, {}, [], appDir, appName);
    provenance = { ...provenance, bin: basename(exe) };
  } else {
    provenance = await installFromBinary(infoObj, dest, { ...opts, appName, version, installRoot: appDir });
  }

  const artifactSha256 = await sha256File(dest).catch(() => null);
  if (artifactSha256) {
    provenance = { ...(provenance ?? {}), artifactSha256 };
  }
  provenance = withAliases(provenance);

  for (const [index, candidate] of binNames.entries()) {
    await linkAppBinaries(packageId, appName, version, candidate, shimNames[index], provenance);
  }
  const linkedAliases = await linkAliases(packageId, appName, version, binNames, aliases, provenance);
  await removeObsoleteOwnedShims(packageId, new Set([...shimNames, ...linkedAliases]));
  if (!installOpts.suppressOutput) {
    await postInstallVerify(packageId, appName, version, infoObj, binName, shimName);
    printPackageNotes(infoObj);
    await printShadowedCommandHints(shimNames);
  }

  info(`installApp: completed installation of '${appName}'`);
}

async function detectArch(): Promise<string> {
  const sysArch = Deno.build.arch; // coarse value
  try {
    const p = Deno.run({ cmd: ["uname", "-m"], stdout: "piped" });
    const raw = new TextDecoder().decode(await p.output()).trim();
    await p.status();
    switch (raw) {
      case "x86_64":
      case "amd64":
        return "x86_64";
      case "aarch64":
      case "arm64":
        return "aarch64";
      case "armv7l":
      case "armhf":
      case "arm":
        return "armv7";
      default:
        return sysArch; // fallback to Deno's
    }
  } catch {
    return sysArch;
  }
}

async function detectHostArchKeys(): Promise<string[]> {
  const keys: string[] = [];
  const arch = await detectArch();
  keys.push(`${Deno.build.os}-${arch}`);
  const uname = await captureCommand("uname", ["-a"]);
  const synologyPlatform = uname.code === 0 ? uname.stdout.match(/synology_([^\s]+)/)?.[1] : undefined;
  if (synologyPlatform) {
    const packageArch = synologyPlatform.split("_")[0];
    keys.push(`synology-${synologyPlatform}`);
    keys.push(`synology-${packageArch}`);
    keys.push("synology");
  }
  if (Deno.build.os !== "windows") keys.push(arch);
  return [...new Set(keys)];
}

async function pathExistsNoFollow(path: string): Promise<boolean> {
  try {
    await Deno.lstat(path);
    return true;
  } catch (err) {
    if (err instanceof Deno.errors.NotFound) return false;
    throw err;
  }
}

async function removeIfPresent(path: string, opts: { recursive?: boolean } = {}): Promise<boolean> {
  if (!(await pathExistsNoFollow(path))) return false;
  await Deno.remove(path, { recursive: opts.recursive ?? false });
  return true;
}

function shimStatePath(shimName: string): string {
  return join(SHIMS_STATE_DIR, `${safeStateName(shimName)}.json`);
}

function appStatePath(appName: string): string {
  return join(APPS_STATE_DIR, `${safeStateName(appName)}.json`);
}

async function readAppState(appName: string): Promise<AppState | null> {
  try {
    const state = JSON.parse(await Deno.readTextFile(appStatePath(appName)));
    if (typeof state?.owner === "string" && normalizeOwner(state.owner) !== state.owner) {
      state.owner = normalizeOwner(state.owner);
      await Deno.writeTextFile(appStatePath(appName), JSON.stringify(state, null, 2) + "\n").catch(() => {});
    }
    return state;
  } catch {
    return null;
  }
}

async function writeAppState(appName: string, owner: string, version: string, provenance?: Record<string, unknown>) {
  await ensureDir(APPS_STATE_DIR);
  await Deno.writeTextFile(
    appStatePath(appName),
    JSON.stringify(
      {
        name: appName,
        owner,
        version,
        ...(provenance ? { provenance } : {}),
        updatedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
}

async function removeAppState(appName: string) {
  await Deno.remove(appStatePath(appName)).catch(() => {});
}

async function assertAppAvailable(appName: string, requestedOwner: string, version: string, opts: any = {}) {
  const state = await readAppState(appName);
  if (state && state.owner !== requestedOwner) {
    const source = opts.requestedApp ?? requestedOwner;
    const args = ["install", source];
    if (opts.name) args.push("--name", opts.name);
    if (opts.as) args.push("--as", opts.as);
    if (opts.shimPrefix) args.push("--shim-prefix", opts.shimPrefix);
    if (opts.approveRustcBuild) args.push("--approve-rustc-build");
    if (opts.live) args.push("--live");
    throw new Error([
      `package collision: app directory '${appName}' is already owned by ${state.owner}:${state.version}; requested by ${requestedOwner}:${version}.`,
      `The installed package and this request have different source identities. Scoopix will not replace one with the other automatically.`,
      "--force rebuilds/reinstalls a package; it does not change package ownership or bypass this collision.",
      `To replace the installed package with the requested source:`,
      `  ${formatCommand("scoopix", ["uninstall", state.owner])}`,
      `  ${formatCommand("scoopix", args)}`,
      "Uninstall removes all installed versions and owned shims for that package. It leaves the original local source file untouched.",
      ...(requestedOwner.startsWith(`${DIRECT_OWNER}/`) ? [
        `To keep both, choose a separate package identity with --name ${appName}-dev and a distinct command with --as ${appName}-dev. --as alone does not change package ownership.`,
      ] : []),
    ].join("\n"));
  }

  const appDir = join(APPS_DIR, appName);
  if (await pathExistsNoFollow(appDir) && !state) {
    warn(`App directory '${appName}' exists without ownership metadata; adopting it for ${requestedOwner}.`);
  }
}

async function readShimStateFile(path: string): Promise<ShimState> {
  const state = JSON.parse(await Deno.readTextFile(path)) as ShimState;
  if (typeof state?.owner === "string" && normalizeOwner(state.owner) !== state.owner) {
    state.owner = normalizeOwner(state.owner);
    await Deno.writeTextFile(path, JSON.stringify(state, null, 2) + "\n").catch(() => {});
  }
  return state;
}

async function readShimState(shimName: string): Promise<ShimState | null> {
  try {
    return await readShimStateFile(shimStatePath(shimName));
  } catch {
    return null;
  }
}

async function ownedShimStates(owner: string): Promise<ShimState[]> {
  const states: ShimState[] = [];
  try {
    for await (const entry of Deno.readDir(SHIMS_STATE_DIR)) {
      if (!entry.isFile || !entry.name.endsWith(".json")) continue;
      try {
        const state = await readShimStateFile(join(SHIMS_STATE_DIR, entry.name));
        if (state.owner === owner) states.push(state);
      } catch {
        warn(`Ignoring unreadable shim state '${entry.name}'.`);
      }
    }
  } catch {
    return [];
  }
  return states;
}

async function shimStatesForAppName(appName: string): Promise<ShimState[]> {
  const states: ShimState[] = [];
  try {
    for await (const entry of Deno.readDir(SHIMS_STATE_DIR)) {
      if (!entry.isFile || !entry.name.endsWith(".json")) continue;
      try {
        const state = await readShimStateFile(join(SHIMS_STATE_DIR, entry.name));
        if (state.owner.split("/").pop() === appName) states.push(state);
      } catch {
        warn(`Ignoring unreadable shim state '${entry.name}'.`);
      }
    }
  } catch {
    return [];
  }
  return states;
}

async function writeShimState(shimName: string, owner: string, version: string, target: string) {
  await ensureDir(SHIMS_STATE_DIR);
  await Deno.writeTextFile(
    shimStatePath(shimName),
    JSON.stringify(
      {
        name: shimName,
        owner,
        version,
        target,
        updatedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
}

async function removeShimState(shimName: string) {
  await Deno.remove(shimStatePath(shimName)).catch(() => {});
}

async function realPathOrNull(path: string): Promise<string | null> {
  try {
    return await Deno.realPath(path);
  } catch {
    return null;
  }
}

async function assertShimAvailable(
  shimName: string,
  binPath: string,
  requestedOwner: string,
  version: string,
  appName: string,
  requestedTarget: string,
) {
  const state = await readShimState(shimName);
  if (state && state.owner !== requestedOwner) {
    throw new Error(
      `executable collision: '${shimName}' is already owned by ${state.owner}:${state.version}; requested by ${requestedOwner}:${version}`,
    );
  }

  if (!(await pathExistsNoFollow(binPath))) return;
  if (state?.owner === requestedOwner) return;

  const existingRealPath = await realPathOrNull(binPath);
  const appRoot = await realPathOrNull(join(APPS_DIR, appName));
  if (existingRealPath && appRoot && existingRealPath.startsWith(appRoot)) {
    warn(`Adopting existing untracked shim '${shimName}' for ${requestedOwner}.`);
    return;
  }

  throw new Error(
    `executable collision: '${shimName}' already exists at ${binPath} and is not owned by Scoopix; requested by ${requestedOwner}:${version}`,
  );
}

async function removeOwnedShim(candidate: string, requestedOwner: string | null): Promise<boolean> {
  const shimName = basename(candidate);
  const state = await readShimState(shimName);
  if (state && requestedOwner && state.owner !== requestedOwner) {
    warn(`Skipping '${candidate}'; owned by ${state.owner}.`);
    return false;
  }
  if (!(await removeIfPresent(candidate))) {
    if (state && (!requestedOwner || state.owner === requestedOwner)) {
      await removeShimState(shimName);
      return true;
    }
    return false;
  }
  if (!state || !requestedOwner || state.owner === requestedOwner) {
    await removeShimState(shimName);
  }
  return true;
}

/**
 * After linking shims, warn about other commands with the same name on PATH: Bash may still run a location it
 * remembered (fix: hash -r), and a directory earlier on PATH than the scoopix bin wins outright.
 */
function printPackageNotes(infoObj: ScoopixApp) {
  const notes = Array.isArray(infoObj.notes) ? infoObj.notes : infoObj.notes ? [infoObj.notes] : [];
  if (notes.length === 0) return;
  console.log("Notes:");
  for (const note of notes) console.log(`  ${note}`);
}

/** Other commands on PATH (outside ~/.scoopix/bin) with the name of a shim; `first` when it runs instead of ours. */
async function findPathCollisions(shimNames: string[]): Promise<{ command: string; found: string; first: boolean }[]> {
  const windows = Deno.build.os === "windows";
  const norm = (path: string) => (windows ? path.toLowerCase() : path).replace(/[\\/]+$/, "");
  const dirs = (Deno.env.get("PATH") ?? "").split(windows ? ";" : ":").filter(Boolean);
  const ownIndex = dirs.findIndex((dir) => norm(dir) === norm(BIN_DIR));
  const extensions = windows ? ["", ".exe", ".cmd", ".bat", ".ps1"] : [""];
  const commands = [...new Set(shimNames.map((name) => name.replace(/\.(exe|cmd|bat|ps1)$/i, "")))];
  const hits: { command: string; found: string; first: boolean }[] = [];
  for (const command of commands) {
    for (const [index, dir] of dirs.entries()) {
      if (norm(dir) === norm(BIN_DIR)) continue;
      let found: string | undefined;
      for (const ext of extensions) {
        const candidate = join(dir, `${command}${ext}`);
        if (await Deno.stat(candidate).then((info) => info.isFile).catch(() => false)) {
          found = candidate;
          break;
        }
      }
      if (!found) continue;
      hits.push({ command, found, first: ownIndex < 0 || index < ownIndex });
      break;
    }
  }
  return hits;
}

async function printShadowedCommandHints(shimNames: string[]) {
  let suggestHash = false;
  for (const { command, found, first } of await findPathCollisions(shimNames)) {
    if (first) {
      console.log(`Note: '${command}' at ${found} comes before ${BIN_DIR} on PATH, so it still runs instead of the scoopix one.`);
    } else {
      console.log(`Note: another '${command}' is on PATH at ${found}; the scoopix one comes first.`);
      suggestHash = true;
    }
  }
  if (suggestHash) console.log("If Bash still runs the other one, clear its command cache with: hash -r");
}

/**
 * What install does when a command name is already on PATH outside ~/.scoopix/bin (`--on-collision`, default from
 * SCOOPIX_ON_COLLISION): `warn` installs and notes it (default), `fail` refuses the install, `alias` installs only
 * with `--alias <name>`, a second, unambiguous name for the command.
 */
type CollisionPolicy = "warn" | "fail" | "alias";
const COLLISION_POLICIES: CollisionPolicy[] = ["warn", "fail", "alias"];

function collisionPolicy(opts: { onCollision?: string }): CollisionPolicy {
  const value = opts.onCollision ?? Deno.env.get("SCOOPIX_ON_COLLISION") ?? "warn";
  if (!COLLISION_POLICIES.includes(value as CollisionPolicy)) {
    throw new Error(`--on-collision must be one of ${COLLISION_POLICIES.join(", ")}, not '${value}'`);
  }
  return value as CollisionPolicy;
}

/** Applies the collision policy before anything is installed; an alias itself must never collide. */
async function checkPathCollisions(shimNames: string[], opts: { onCollision?: string; alias?: string }) {
  const policy = collisionPolicy(opts);
  if (opts.alias) {
    assertSafeShimName(opts.alias, "--alias");
    const taken = await findPathCollisions([opts.alias]);
    if (taken.length) throw new Error(`--alias ${opts.alias}: that name is already on PATH at ${taken[0].found}; pick another`);
  }
  if (policy === "warn") return;
  const hits = await findPathCollisions(shimNames);
  if (hits.length === 0) return;
  const list = hits.map(({ command, found }) => `'${command}' (${found})`).join(", ");
  if (policy === "fail") {
    throw new Error([
      `command collision: ${list} is already on PATH; --on-collision fail refuses the install.`,
      "Rename the command with --as <name> (or --shim-prefix <prefix>), or allow it with --on-collision warn.",
    ].join("\n"));
  }
  if (!opts.alias) {
    throw new Error([
      `command collision: ${list} is already on PATH; --on-collision alias needs a second name for it.`,
      "Add --alias <name> (both names are installed), or rename the command with --as <name>.",
    ].join("\n"));
  }
  warn(`${list} is already on PATH; also installing it as '${opts.alias}'`);
}

/**
 * The alias names for the primary command, and the binaries they point to: `--alias`, else the aliases recorded
 * by an earlier install of the same package (so upgrades and reinstalls keep them). Launcher pairs (`tool` and
 * `tool.cmd`) get both alias forms; an .exe keeps its extension on Windows, like `--as`.
 */
function aliasShims(binNames: string[], aliases: string[]): [bin: string, shim: string][] {
  const primary = binNames[0];
  const targets = binNames.filter((bin) => bin === primary || bin === `${primary}.cmd`);
  return aliases.flatMap((alias) =>
    targets.map((bin): [string, string] => [bin, /\.cmd$/i.test(bin) ? `${alias}.cmd` : requestedShimName(alias, bin)])
  );
}

async function requestedAliases(appName: string, packageId: string, opts: { alias?: string }): Promise<string[]> {
  if (opts.alias) return [opts.alias];
  const previous = await readAppState(appName);
  const recorded = previous?.owner === packageId ? previous.provenance?.aliases : undefined;
  return Array.isArray(recorded) ? recorded.filter((value): value is string => typeof value === "string") : [];
}

/** Links the alias shims; returns their names (to keep them from removeObsoleteOwnedShims). */
async function linkAliases(
  packageId: string,
  appName: string,
  version: string,
  binNames: string[],
  aliases: string[],
  provenance?: Record<string, unknown>,
): Promise<string[]> {
  const shims = aliasShims(binNames, aliases);
  for (const [bin, shim] of shims) await linkAppBinaries(packageId, appName, version, bin, shim, provenance);
  return shims.map(([, shim]) => shim);
}

/** Writes `<bin>w.exe` (see ensureWindowlessTwin) and puts it on PATH as `<shim>w.exe`, like javaw next to java. */
async function linkWindowlessTwin(packageId: string, appName: string, version: string, binName: string, shimName: string) {
  const twin = await ensureWindowlessTwin(join(APPS_DIR, appName, version, "bin", binName));
  if (!twin || !/\.exe$/i.test(shimName)) return;
  const twinShim = shimName.replace(/\.exe$/i, "w.exe");
  const twinPath = join(BIN_DIR, twinShim);
  const twinTarget = join(APPS_DIR, appName, "current", "bin", basename(twin));
  try {
    await assertShimAvailable(twinShim, twinPath, packageId, version, appName, twin);
    await Deno.remove(twinPath).catch(() => {});
    await Deno.symlink(twinTarget, twinPath, { type: "file" });
    await writeShimState(twinShim, packageId, version, twinTarget);
  } catch (err) {
    warn(`no ${twinShim} command: ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function removeObsoleteOwnedShims(owner: string, keepNames: Set<string>) {
  // A kept `tool.exe` keeps its windowless `toolw.exe` too.
  const keep = new Set([...keepNames, ...[...keepNames].map((name) => name.replace(/\.exe$/i, "w.exe"))]);
  for (const state of await ownedShimStates(owner)) {
    if (keep.has(state.name)) continue;
    await removeOwnedShim(join(BIN_DIR, state.name), owner);
  }
}

async function uninstallApp(app: string, opts: { all?: boolean } = {}) {
  const parsed = parseVersionedAppSpec(app);
  const appSpec = parsed.app;
  const appName = appSpec.includes("/") ? appSpec.split("/").pop()! : appSpec;
  const requestedOwner = appSpec.includes("/") ? appSpec : null;
  const appState = await readAppState(appName);
  if (requestedOwner && appState?.owner && appState.owner !== requestedOwner) {
    throw new Error(`'${appName}' is installed as ${appState.owner}, not ${requestedOwner}. Use '${appState.owner}' or '${appName}'.`);
  }
  const staleShimStates = await shimStatesForAppName(appName);
  const owner = requestedOwner ?? appState?.owner ?? (staleShimStates.length === 1 ? staleShimStates[0].owner : null);
  const found = owner ? await findApp(owner, { allowInstalledOwnerStub: true }).catch(() => null) : null;
  const shimName = found?.info?.shim ?? appName;
  const versions = await installedVersions(appName);
  const current = await installedVersion(appName);
  if (parsed.version && parsed.version === current && !opts.all) {
    throw new Error(`cannot remove current version '${appName}@${parsed.version}' alone. Use 'scoopix uninstall ${appName}' to remove the app, or switch to another version first.`);
  }

  const ownedShimCandidates = owner
    ? (await ownedShimStates(owner)).map((state) => join(BIN_DIR, state.name))
    : staleShimStates.map((state) => join(BIN_DIR, state.name));
  const candidates = [
    ...new Set([
      ...ownedShimCandidates,
      join(BIN_DIR, shimName),
      join(BIN_DIR, appName),
      join(DEFAULT_BIN_DIR, shimName),
      join(DEFAULT_BIN_DIR, appName),
    ]),
  ];
  const removed: string[] = [];

  const removeWholeApp = opts.all || !parsed.version;
  const removeActiveLinks = removeWholeApp || parsed.version === current;
  if (removeActiveLinks) {
    for (const candidate of candidates) {
      if (await removeOwnedShim(candidate, owner)) removed.push(candidate);
    }
  }

  const appDir = join(APPS_DIR, appName);
  const targetDir = removeWholeApp ? appDir : join(appDir, parsed.version!);
  if (appState && owner && appState.owner !== owner) {
    warn(`Skipping '${appDir}'; owned by ${appState.owner}.`);
  } else if (await removeIfPresent(targetDir, { recursive: true })) {
    removed.push(targetDir);
    if (removeWholeApp && (!appState || !owner || appState.owner === owner)) {
      await removeAppState(appName);
    }
  }

  const keptEntries: DesktopEntryKind[] = [];
  if (removeWholeApp && removed.length > 0) {
    const prefs = await readDesktopEntryPrefs();
    for (const kind of ["shortcut", "autostart"] as const) {
      const entry = desktopEntryPath(kind, appName);
      const gone = Boolean(entry && await removeIfPresent(entry));
      if (gone) removed.push(entry!);
      if (prefs[appName]?.[kind] || (kind === "shortcut" && gone && prefs[appName]?.shortcut !== false)) keptEntries.push(kind);
    }
  }

  if (removed.length === 0) {
    console.error(`'${app}' is not installed.`);
    return;
  }

  console.log(`Uninstalled '${app}':`);
  for (const path of removed) console.log(`  removed ${path}`);
  if (keptEntries.length > 0) {
    console.log(`Installing '${appName}' again recreates its ${keptEntries.map((k) => desktopEntryNoun(k)).join(" and ")}; to forget: ${keptEntries.map((k) => `scoopix ${k} ${appName} --remove`).join(", ")}`);
  }
  if (removed.some((path) => path.startsWith(BIN_DIR) || path.startsWith(DEFAULT_BIN_DIR))) {
    console.log("If Bash still tries a removed command path, clear its command cache with: hash -r");
  }
}

// --- desktop integration: Start menu entry and login autostart, per user and opt-in ---

type DesktopEntryKind = "shortcut" | "autostart";

/**
 * Where an entry lives. Windows: a .lnk in the user's Start menu ("Scoopix Apps" folder, like Scoop's "Scoop Apps")
 * or in the user's Startup folder (visible and switchable in Task Manager > Startup apps; no registry). Elsewhere:
 * XDG .desktop files in applications/ and autostart/.
 */
function desktopEntryPath(kind: DesktopEntryKind, appName: string): string | null {
  if (Deno.build.os === "windows") {
    const appData = Deno.env.get("APPDATA");
    if (!appData) return null;
    const programs = join(appData, "Microsoft", "Windows", "Start Menu", "Programs");
    return kind === "shortcut" ? join(programs, "Scoopix Apps", `${appName}.lnk`) : join(programs, "Startup", `${appName} (scoopix).lnk`);
  }
  const dataHome = Deno.env.get("XDG_DATA_HOME") || join(USER_HOME, ".local", "share");
  const configHome = Deno.env.get("XDG_CONFIG_HOME") || join(USER_HOME, ".config");
  return kind === "shortcut"
    ? join(dataHome, "applications", `scoopix-${appName}.desktop`)
    : join(configHome, "autostart", `scoopix-${appName}.desktop`);
}

/** The command an entry starts, through `current` so upgrades and switches never break it. */
async function desktopEntryTarget(appName: string, command?: string): Promise<string> {
  const bin = join(APPS_DIR, appName, "current", "bin");
  if (!(await exists(bin))) throw new Error(`'${appName}' is not installed (no ${bin})`);
  // An .msi app records its program; its command is a .cmd launcher, which would open a console window.
  const recorded = (await readAppState(appName))?.provenance?.bin;
  if (!command && typeof recorded === "string" && await exists(join(bin, recorded))) return join(bin, recorded);
  const name = command ?? appName;
  const candidates = Deno.build.os === "windows" ? (/\.(exe|cmd)$/i.test(name) ? [name] : [`${name}.exe`, `${name}.cmd`]) : [name];
  for (const candidate of candidates) {
    if (await exists(join(bin, candidate))) return join(bin, candidate);
  }
  throw new Error(`${appName}: no ${candidates.join(" or ")} in ${bin}; pass --command <name>`);
}

async function writeWindowsShortcut(path: string, target: string, args: string, description: string, minimized: boolean) {
  await ensureDir(dirname(path));
  // Values travel in the environment, so paths and arguments need no PowerShell quoting.
  const script = "$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:SX_LNK); $s.TargetPath = $env:SX_TARGET; " +
    "$s.Arguments = $env:SX_ARGS; $s.WorkingDirectory = $env:SX_DIR; $s.Description = $env:SX_DESC; " +
    "$s.IconLocation = $env:SX_TARGET + ',0'; $s.WindowStyle = [int]$env:SX_STYLE; $s.Save()";
  const result = await new Deno.Command("powershell", {
    args: ["-NoProfile", "-NonInteractive", "-Command", script],
    env: { SX_LNK: path, SX_TARGET: target, SX_ARGS: args, SX_DIR: USER_HOME, SX_DESC: description, SX_STYLE: minimized ? "7" : "1" },
    stdout: "piped",
    stderr: "piped",
  }).output();
  if (!result.success) throw new Error(`creating ${path} failed: ${new TextDecoder().decode(result.stderr).trim()}`);
}

async function listDesktopEntries(kind: DesktopEntryKind) {
  const sample = desktopEntryPath(kind, "x");
  if (!sample) return;
  const dir = dirname(sample);
  const names: string[] = [];
  const entries: Deno.DirEntry[] = [];
  try {
    for await (const entry of Deno.readDir(dir)) entries.push(entry);
  } catch {
    // no folder yet: nothing listed
  }
  for (const entry of entries) {
    const match = Deno.build.os === "windows"
      ? entry.name.match(kind === "shortcut" ? /^(.+)\.lnk$/i : /^(.+) \(scoopix\)\.lnk$/i)
      : entry.name.match(/^scoopix-(.+)\.desktop$/);
    if (entry.isFile && match) names.push(match[1]);
  }
  if (names.length === 0) {
    console.log(`No scoopix ${kind === "shortcut" ? "Start menu entries" : "autostart entries"} in ${dir}`);
    return;
  }
  for (const name of names.sort()) console.log(`${name.padEnd(16)} ${join(dir, Deno.build.os === "windows" ? (kind === "shortcut" ? `${name}.lnk` : `${name} (scoopix).lnk`) : `scoopix-${name}.desktop`)}`);
}

/** Per app and kind: the entry to keep (with options), or false when the user turned the default shortcut off. */
type DesktopEntryPrefs = Record<string, Partial<Record<DesktopEntryKind, { command?: string; args?: string } | false>>>;

const DESKTOP_ENTRIES_FILE = () => join(STATE_DIR, "desktop-entries.json");

/** The entries the user asked for, per app. Kept across uninstall, so a reinstall recreates them. */
async function readDesktopEntryPrefs(): Promise<DesktopEntryPrefs> {
  try {
    return JSON.parse(await Deno.readTextFile(DESKTOP_ENTRIES_FILE())).apps ?? {};
  } catch {
    return {};
  }
}

async function writeDesktopEntryPrefs(apps: DesktopEntryPrefs) {
  await ensureDir(STATE_DIR);
  await Deno.writeTextFile(DESKTOP_ENTRIES_FILE(), JSON.stringify({ version: 1, apps }, null, 2) + "\n");
}

function desktopEntryLabel(kind: DesktopEntryKind): string {
  return kind === "shortcut" ? "Start menu entry" : "Autostart at login";
}

function desktopEntryNoun(kind: DesktopEntryKind): string {
  return kind === "shortcut" ? "Start menu entry" : "autostart entry";
}

/** `scoopix shortcut` / `scoopix autostart`: add, remove (and forget), or list (no app) the user's entries. */
async function desktopEntry(kind: DesktopEntryKind, app: string | undefined, opts: { remove?: boolean; command?: string; args?: string } = {}) {
  if (!app) return await listDesktopEntries(kind);
  const appName = app.includes("/") ? app.split("/").pop()! : app;
  const path = desktopEntryPath(kind, appName);
  if (!path) throw new Error("no per-user Start menu folder: APPDATA is not set");
  const label = desktopEntryLabel(kind);
  const prefs = await readDesktopEntryPrefs();
  if (opts.remove) {
    const removed = await removeIfPresent(path);
    const remembered = Boolean(prefs[appName]?.[kind]);
    if (kind === "shortcut") {
      // Desktop apps get a shortcut by default: remember that this one should not.
      prefs[appName] = { ...prefs[appName], shortcut: false };
    } else if (prefs[appName]) {
      delete prefs[appName][kind];
      if (Object.keys(prefs[appName]).length === 0) delete prefs[appName];
    }
    await writeDesktopEntryPrefs(prefs);
    console.log(removed || remembered ? `Removed ${label.toLowerCase()} for '${appName}'${removed ? `: ${path}` : ""}` : `No ${label.toLowerCase()} for '${appName}'.`);
    return;
  }
  const target = await createDesktopEntry(kind, appName, opts);
  prefs[appName] = { ...prefs[appName], [kind]: { ...(opts.command ? { command: opts.command } : {}), ...(opts.args ? { args: opts.args } : {}) } };
  await writeDesktopEntryPrefs(prefs);
  console.log(`${label} for '${appName}': ${path}`);
  console.log(`  runs ${target}${opts.args ? ` ${opts.args}` : ""}`);
  if (kind === "autostart" && Deno.build.os === "windows") {
    console.log(`  Turn it off with 'scoopix autostart ${appName} --remove', or in Task Manager > Startup apps.`);
  }
}

/**
 * True when a Windows exe carries an icon resource (RT_GROUP_ICON), which marks a desktop app such as an rbang
 * script with //ICON or a GUI app from a bucket; command line tools usually have none.
 */
async function exeHasIcon(path: string): Promise<boolean> {
  try {
    return peHasIcon(await Deno.readFile(path));
  } catch {
    return false;
  }
}

/** Offset of the optional header's Subsystem field (2 = GUI, 3 = console), or null when not a PE file. */
function peSubsystemOffset(bytes: Uint8Array): number | null {
  try {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (v.getUint16(0, true) !== 0x5a4d) return null;
    const pe = v.getUint32(0x3c, true);
    return v.getUint32(pe, true) === 0x4550 ? pe + 24 + 68 : null;
  } catch {
    return null;
  }
}

/**
 * For a console desktop app `tool.exe`, writes `toolw.exe` next to it: the same bytes with the PE subsystem set to
 * GUI, so Windows starts it without a console window (like javaw/pythonw). Shortcuts and autostart run the twin; the
 * shim keeps the console exe, so the command line still shows output. Returns the twin, or null when not needed.
 * A `toolw.exe` shipped by the package (same name, different size) is left alone.
 */
async function ensureWindowlessTwin(exe: string): Promise<string | null> {
  if (Deno.build.os !== "windows" || !/\.exe$/i.test(exe)) return null;
  const twin = exe.replace(/\.exe$/i, "w.exe");
  try {
    const bytes = await Deno.readFile(exe);
    const at = peSubsystemOffset(bytes);
    if (at === null || !peHasIcon(bytes)) return null;
    const subsystem = new DataView(bytes.buffer, bytes.byteOffset).getUint16(at, true);
    if (subsystem !== 3) return null; // already a GUI program: no console to hide
    const existing = await Deno.stat(twin).catch(() => null);
    const source = await Deno.stat(exe);
    if (existing && existing.size !== bytes.length) return twin; // the package's own
    if (!existing || (existing.mtime?.getTime() ?? 0) < (source.mtime?.getTime() ?? 0)) {
      const copy = bytes.slice();
      new DataView(copy.buffer).setUint16(at, 2, true);
      await Deno.writeFile(twin, copy);
    }
    return twin;
  } catch (err) {
    warn(`no windowless ${basename(twin)}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

function peHasIcon(bytes: Uint8Array): boolean {
  try {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (v.getUint16(0, true) !== 0x5a4d) return false;
    const pe = v.getUint32(0x3c, true);
    if (v.getUint32(pe, true) !== 0x4550) return false;
    const sections = v.getUint16(pe + 6, true);
    const optional = pe + 24;
    const directories = optional + (v.getUint16(optional, true) === 0x20b ? 112 : 96);
    const resourceRva = v.getUint32(directories + 2 * 8, true);
    if (!resourceRva) return false;
    const table = optional + v.getUint16(pe + 20, true);
    for (let i = 0; i < sections; i++) {
      const section = table + i * 40;
      const size = Math.max(v.getUint32(section + 8, true), v.getUint32(section + 16, true));
      const va = v.getUint32(section + 12, true);
      if (resourceRva < va || resourceRva >= va + size) continue;
      const root = v.getUint32(section + 20, true) + (resourceRva - va);
      const named = v.getUint16(root + 12, true);
      const ids = v.getUint16(root + 14, true);
      for (let k = 0; k < ids; k++) {
        const name = v.getUint32(root + 16 + (named + k) * 8, true);
        if (name === 14) return true; // RT_GROUP_ICON
      }
      return false;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * After install: create the Start menu entry by default for desktop apps (an exe with an icon), unless turned off
 * with --no-shortcut or `shortcut --remove`; recreate remembered entries; add --autostart; list them like
 * uninstall lists what it removed; suggest autostart for desktop apps that do not have it.
 */
async function restoreDesktopEntries(appName: string, request: { shortcut?: boolean; autostart?: boolean } = {}) {
  const prefs = await readDesktopEntryPrefs();
  const saved = prefs[appName] ?? {};
  const wanted = { ...saved };
  if (request.shortcut === false) wanted.shortcut = false;
  if (request.shortcut === true && !wanted.shortcut) wanted.shortcut = {};
  if (request.autostart) wanted.autostart = wanted.autostart || {};
  if (JSON.stringify(wanted) !== JSON.stringify(saved)) {
    prefs[appName] = wanted;
    await writeDesktopEntryPrefs(prefs);
  }
  let desktopApp = false;
  if (Deno.build.os === "windows") {
    const target = await desktopEntryTarget(appName).catch(() => null);
    desktopApp = Boolean(target && /\.exe$/i.test(target) && await exeHasIcon(target));
  }
  const entries = {
    shortcut: wanted.shortcut === undefined ? (desktopApp ? {} : undefined) : wanted.shortcut,
    autostart: wanted.autostart,
  };
  for (const kind of ["shortcut", "autostart"] as const) {
    const entry = entries[kind];
    const path = desktopEntryPath(kind, appName);
    if (!entry || !path) continue;
    try {
      const existed = await exists(path);
      await createDesktopEntry(kind, appName, entry);
      console.log(`  ${existed ? "updated" : "created"} ${desktopEntryNoun(kind)} ${path}`);
    } catch (err) {
      warn(`${desktopEntryLabel(kind)} for '${appName}' not created: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (desktopApp && !entries.autostart) console.log(`To start '${appName}' at login: scoopix autostart ${appName}`);
}

/** Writes the .lnk or .desktop file; returns the command it starts. */
async function createDesktopEntry(kind: DesktopEntryKind, appName: string, opts: { command?: string; args?: string }): Promise<string> {
  const path = desktopEntryPath(kind, appName);
  if (!path) throw new Error("no per-user Start menu folder: APPDATA is not set");
  let target = await desktopEntryTarget(appName, opts.command);
  const twin = await ensureWindowlessTwin(await Deno.realPath(target).catch(() => target));
  if (twin) target = join(dirname(target), basename(twin));
  const args = opts.args ?? "";
  if (Deno.build.os === "windows") {
    await writeWindowsShortcut(path, target, args, `${appName} (installed by scoopix)`, kind === "autostart");
  } else {
    await ensureDir(dirname(path));
    await Deno.writeTextFile(path, [
      "[Desktop Entry]",
      "Type=Application",
      `Name=${appName}`,
      `Comment=${appName} (installed by scoopix)`,
      `Exec="${target}"${args ? ` ${args}` : ""}`,
      "Terminal=false",
      ...(kind === "autostart" ? ["X-GNOME-Autostart-enabled=true"] : []),
      "",
    ].join("\n"));
  }
  return target;
}

async function cleanupApp(app: string) {
  const parsed = parseVersionedAppSpec(app);
  const appSpec = parsed.app;
  const appName = appSpec.includes("/") ? appSpec.split("/").pop()! : appSpec;
  const requestedOwner = appSpec.includes("/") ? appSpec : null;
  const state = await readAppState(appName);
  if (!state) throw new Error(`'${app}' is not installed.`);
  if (requestedOwner && state.owner !== requestedOwner) {
    throw new Error(`'${appName}' is installed as ${state.owner}, not ${requestedOwner}. Use '${state.owner}' or '${appName}'.`);
  }
  const current = await installedVersion(appName);
  if (!current) throw new Error(`'${app}' has no current installed version.`);
  const removed: string[] = [];
  for (const version of await installedVersions(appName)) {
    if (version === current) continue;
    const versionDir = join(APPS_DIR, appName, version);
    if (await removeIfPresent(versionDir, { recursive: true })) removed.push(versionDir);
  }
  if (removed.length === 0) {
    console.log(`${state.owner}:${current} has no old versions to clean up.`);
    return;
  }
  console.log(`Cleaned up old versions for '${state.owner}'; current is ${current}:`);
  for (const path of removed) console.log(`  removed ${path}`);
}

async function switchApp(app: string, version?: string) {
  const parsed = parseVersionedAppSpec(app);
  const appSpec = parsed.app;
  const appName = appSpec.includes("/") ? appSpec.split("/").pop()! : appSpec;
  const requestedOwner = appSpec.includes("/") ? appSpec : null;
  const targetVersion = version ?? parsed.version;
  if (!targetVersion) throw new Error("switch requires a version, for example: switch rtee@1.2.3");
  const state = await readAppState(appName);
  if (!state) throw new Error(`'${app}' is not installed.`);
  if (requestedOwner && state.owner !== requestedOwner) {
    throw new Error(`'${appName}' is installed as ${state.owner}, not ${requestedOwner}. Use '${state.owner}' or '${appName}'.`);
  }
  const versionDir = join(APPS_DIR, appName, targetVersion);
  if (!(await pathExistsNoFollow(versionDir))) {
    const versions = await installedVersions(appName);
    throw new Error(`'${appName}@${targetVersion}' is not installed. Installed versions: ${versions.join(", ") || "<none>"}`);
  }

  const currentLink = join(APPS_DIR, appName, "current");
  await removeIfPresent(currentLink, { recursive: true });
  await Deno.symlink(versionDir, currentLink, { type: "dir" });

  for (const shim of await ownedShimStates(state.owner)) {
    const binName = basename(shim.target);
    await writeShimState(shim.name, state.owner, targetVersion, join(currentLink, "bin", binName));
  }
  await writeAppState(appName, state.owner, targetVersion, state.version === targetVersion ? state.provenance : undefined);
  console.log(`Switched '${state.owner}' to ${targetVersion}.`);
}
async function buildFromSource(
  app: string,
  infoObj: BucketAppSource,
  dest: string,
  opts: { ignoreBuildCache?: boolean; ignoreDownloadCache?: boolean } = {},
) {
  info(`=== buildFromSource: START for '${app}' ===`);
  const version = infoObj.version ?? "unknown";
  const imageTag = `scoopix/${app}:${version}`;
  const cacheDir = join(SCOOPIX_HOME, "cache");
  const dockerPath = await dockerCommandPath();
  if (!dockerPath) {
    throw new Error("Docker not found. Install Docker/Container Manager or add docker to PATH.");
  }
  await ensureDir(cacheDir);

  // -------------------------------
  // PHASE 1: download source
  // -------------------------------
  let tarName: string | undefined;
  let tarPath: string | undefined;
  if (infoObj.url) {
    tarName = `${app}#${version}.tar.gz`;
    tarPath = join(cacheDir, tarName);
    if (opts.ignoreDownloadCache || !(await exists(tarPath))) {
      info(`[download] curl -L ${infoObj.url} -o ${tarPath}`);
      const resp = await fetch(infoObj.url);
      if (!resp.ok) throw new Error(`Failed to download source: ${resp.status} ${resp.statusText}`);
      const file = await Deno.open(tarPath, { write: true, create: true, truncate: true });
      await resp.body?.pipeTo(file.writable);
      info(`[download] done`);
    } else {
      info(`[download] using cached source tarball: ${tarPath}`);
    }
  } else {
    info(`[download] no source URL specified`);
  }

  // -------------------------------
  // PHASE 2: build docker image
  // -------------------------------
  let reuseImage = !opts.ignoreBuildCache;
  if (reuseImage) {
    const check = new Deno.Command(dockerPath, {
      args: ["images", "-q", imageTag],
      stdout: "piped",
      stderr: "null",
    });
    const out = await check.output();
    reuseImage = out.stdout.length > 0;
  }

  if (reuseImage) {
    info(`[build] reusing existing docker image ${imageTag}`);
  } else {
    const runSteps = infoObj.docker.commands
      .map((c) => expandPlaceholders(c, { ...infoObj, ...(infoObj.vars ?? {}), app, version }))
      .join(" && ");

    const dockerfile = [
      `FROM ${infoObj.docker.image}`,
      `WORKDIR /build`,
      tarName ? `COPY ${tarName} /build/` : "",
      `RUN echo '[docker] Running build commands:' && echo '${runSteps}' && ${runSteps}`,
      `CMD ["cp", "-rv", "/out/.", "/out-final/"]`,
    ].filter(Boolean).join("\n");

    const tmpDir = await Deno.makeTempDir();
    const dockerfilePath = join(tmpDir, "Dockerfile");
    await Deno.writeTextFile(dockerfilePath, dockerfile);
    if (tarPath) await Deno.copyFile(tarPath, join(tmpDir, tarName!));

    info(`[build] context dir: ${tmpDir}`);
    info(`[build] dockerfile:\n${dockerfile}`);
    const dockerBuildCmd = `${dockerPath} build -t ${imageTag} ${tmpDir}`;
    info(`[build] running: ${dockerBuildCmd}`);
    await runCommandWithLogs(dockerPath, ["build", "-t", imageTag, tmpDir], `docker build for '${app}'`);
  }

  // -------------------------------
  // PHASE 3: docker run
  // -------------------------------
  const tmpOut = await Deno.makeTempDir();
  const volumeSpec = `${normalizeDockerPath(tmpOut)}:/out-final`;
  const dockerRunCmd = `${dockerPath} run --rm -v ${volumeSpec} ${imageTag}`;
  status(`[run] will execute: ${dockerRunCmd}`);
  status(`[run] container will copy /out -> host ${tmpOut}`);
  await runCommandWithLogs(dockerPath, ["run", "--rm", "-v", volumeSpec, imageTag], `docker run for '${app}'`);

  // -------------------------------
  // PHASE 4: extract binary
  // -------------------------------
  const builtBin = join(tmpOut, infoObj.docker.output.replace("/out/", ""));
  info(`[extract] expecting: ${builtBin}`);
  info(`[extract] verifying existence...`);

  if (!(await exists(builtBin))) {
    error(`[extract] expected binary not found: ${builtBin}`);
    console.error("--- DEBUG INFO ---");
    console.error(`Docker image tag: ${imageTag}`);
    console.error(`Expected docker output: ${infoObj.docker.output}`);
    console.error(`Temp output dir: ${tmpOut}`);
    console.error(`Try manually:\n  docker run -it ${imageTag} sh\n  ls -l /out\n`);
    console.error(`Or rerun manually the extraction command:\n  ${dockerRunCmd}`);
    for await (const f of Deno.readDir(tmpOut)) console.error(" ", f.name);
    Deno.exit(1);
  }

  await ensureDir(dirname(dest));
  const copyCmd = `cp ${builtBin} ${dest}`;
  info(`[extract] running: ${copyCmd}`);
  await Deno.copyFile(builtBin, dest);
  await Deno.chmod(dest, 0o755);

  info(`=== buildFromSource: DONE for '${app}' ===`);
}

function normalizeDockerPath(p: string): string {
  if (Deno.build.os !== "windows") return p;
  return p.replace(/^([A-Za-z]):\\/, (_, d) => `/${d.toLowerCase()}/`).replaceAll("\\", "/");
}

function normalizeToolPath(p: string): string {
  if (Deno.build.os !== "windows") return p;
  return p.replace(/^([A-Za-z]):\\/, (_, d) => `/${d.toLowerCase()}/`).replaceAll("\\", "/");
}

function shellQuote(value: string): string {
  if (/^[A-Za-z0-9_/:=.,@%+-]+$/.test(value)) return value;
  return `'${value.replaceAll("'", "'\"'\"'")}'`;
}

function formatCommand(cmd: string, args: string[]): string {
  return [cmd, ...args].map(shellQuote).join(" ");
}

function displayPath(path: string): string {
  return path.replaceAll("\\", "/");
}

async function availableBytesForPath(path: string): Promise<number | null> {
  if (Deno.build.os === "windows") {
    const drive = path.match(/^([A-Za-z]:)/)?.[1];
    if (!drive) return null;
    const result = await new Deno.Command("cmd", {
      args: ["/c", "fsutil", "volume", "diskfree", drive],
      stdout: "piped",
      stderr: "null",
    }).output().catch(() => null);
    if (!result || result.code !== 0) return null;
    const text = new TextDecoder().decode(result.stdout);
    const match = text.match(/(?:Total # of free bytes|Total free bytes)\s*:\s*([0-9,]+)/i);
    return match ? Number(match[1].replaceAll(",", "")) : null;
  }

  const result = await new Deno.Command("df", {
    args: ["-Pk", dirname(path)],
    stdout: "piped",
    stderr: "null",
  }).output().catch(() => null);
  if (!result || result.code !== 0) return null;
  const lines = new TextDecoder().decode(result.stdout).trim().split(/\r?\n/);
  const fields = lines.at(-1)?.trim().split(/\s+/);
  const availableKb = fields?.[3] ? Number(fields[3]) : NaN;
  return Number.isFinite(availableKb) ? availableKb * 1024 : null;
}

async function remoteContentLength(url: string): Promise<number | null> {
  const response = await fetch(url, { method: "HEAD" }).catch(() => null);
  if (!response?.ok) return null;
  const length = Number(response.headers.get("content-length") ?? "0");
  return Number.isFinite(length) && length > 0 ? length : null;
}

async function assertEnoughSpace(dest: string, requiredBytes: number | null) {
  if (!requiredBytes) return;
  const available = await availableBytesForPath(dest);
  if (available === null) return;
  const reserve = Math.max(50 * 1024 * 1024, Math.ceil(requiredBytes * 0.05));
  if (available < requiredBytes + reserve) {
    throw new Error(
      `not enough disk space for download: need at least ${
        requiredBytes + reserve
      } bytes (${requiredBytes} bytes file + ${reserve} bytes reserve), available ${available} bytes at ${
        dirname(dest)
      }`,
    );
  }
}

function normalizePathForCompare(path: string): string {
  let normalized = path.replaceAll("\\", "/");
  if (Deno.build.os === "windows") {
    normalized = normalized.replace(/^([A-Za-z]):\//, (_, drive) => `/${drive.toLowerCase()}/`);
  }
  return normalized.replace(/\/+$/, "").toLowerCase();
}

function pathEntries(value: string): string[] {
  if (!value) return [];
  if (Deno.build.os !== "windows") return value.split(":");
  return value.includes(";") ? value.split(";") : value.split(":");
}

function pathListContains(value: string, expected: string): boolean {
  const normalizedExpected = normalizePathForCompare(expected);
  return pathEntries(value).some((entry) => normalizePathForCompare(entry) === normalizedExpected);
}

function autotestReadFileHealthcheck(): ScoopixHealthcheck {
  return Deno.build.os === "windows"
    ? { command: "cmd", args: ["/c", "type", "{target}"], match: "alpha-1.0" }
    : { command: "cat", args: ["{target}"], match: "alpha-1.0" };
}

function formatStream(value: string): string {
  const trimmed = value.trimEnd();
  return trimmed.length > 0 ? trimmed : "<empty>";
}

async function runCommandWithLogs(
  cmd: string,
  args: string[],
  context: string,
  cwd?: string,
  opts: { briefFailure?: boolean } = {},
): Promise<void> {
  const showChildOutput = VERBOSITY - QUIET > 0;
  const showCommandTranscript = !opts.briefFailure || VERBOSITY - QUIET >= 2;
  const prefix = `[${context}] `;
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const startedAt = Date.now();

  const dockerEnv = (Deno.build.os === "windows" && cmd === "docker")
    ? { ...Deno.env.toObject(), MSYS_NO_PATHCONV: "1" }
    : undefined;

  const formattedCommand = formatCommand(cmd, args);
  if (showCommandTranscript) {
    status(`# ${context}`);
    status(`# cwd: ${displayPath(cwd ?? Deno.cwd())}`);
    status(formattedCommand);
    if (cmd === "bash" && args[0] === "-c" && args[1]) {
      status("# bash script:");
      status(args[1]);
    }
  }

  const process = new Deno.Command(cmd, {
    args,
    cwd,
    stdin: "null",
    stdout: "piped",
    stderr: "piped",
    env: dockerEnv,
  }).spawn();

  let stdoutText = "";
  let stderrText = "";

  const pump = async (stream: ReadableStream<Uint8Array> | null, isErr: boolean) => {
    if (!stream) return;
    const reader = stream.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value);
      if (isErr) {
        stderrText += chunk;
        if (showChildOutput) Deno.stderr.writeSync(encoder.encode(prefix + chunk));
      } else {
        stdoutText += chunk;
        if (showChildOutput) Deno.stdout.writeSync(encoder.encode(prefix + chunk));
      }
    }
  };

  const [commandStatus] = await Promise.all([
    process.status,
    pump(process.stdout, false),
    pump(process.stderr, true),
  ]);

  const durationMs = Date.now() - startedAt;
  if (!commandStatus.success) {
    if (opts.briefFailure) {
      throw new Error(`${context} failed with exit code ${commandStatus.code}`);
    }
    error(`${context} failed`);
    console.error(`Command: ${formattedCommand}`);
    console.error(`Workdir: ${displayPath(cwd ?? Deno.cwd())}`);
    console.error(`Exit code: ${commandStatus.code}`);
    console.error(`Duration: ${durationMs} ms`);
    console.error(`stdout/stderr policy: captured separately; streamed while running when not quiet`);
    if (dockerEnv) console.error(`Environment overrides:`, dockerEnv);
    console.error("---- STDOUT ----\n" + formatStream(stdoutText));
    console.error("---- STDERR ----\n" + formatStream(stderrText));
    throw new Error(`${context} failed with exit code ${commandStatus.code}`);
  }

  debug(`# ${context} completed; exit code 0; duration ${durationMs} ms`);
}

function placeholderValue(obj: Record<string, any>, path: string): unknown {
  return path.split(".").reduce((value, key) => {
    if (value && typeof value === "object" && key in value) {
      return (value as Record<string, unknown>)[key];
    }
    return undefined;
  }, obj as unknown);
}

function expandPlaceholders(cmd: string, obj: Record<string, any>): string {
  return cmd.replace(/\{([\w.]+)\}/g, (_, key) => {
    const value = placeholderValue(obj, key);
    return value === undefined || value === null ? "" : String(value);
  });
}

async function downloadFile(
  url: string,
  dest: string,
  opts: { force?: boolean; label?: string; aria2?: boolean } = {},
) {
  if (!opts.force && await exists(dest)) {
    status(`[download] using cached file ${dest}`);
    return;
  }

  await ensureDir(dirname(dest));
  const tempDest = `${dest}.part`;
  await Deno.remove(tempDest, { recursive: true }).catch(() => {});

  status(`[download] ${url} -> ${dest}`);
  const expectedBytes = await remoteContentLength(url);
  await assertEnoughSpace(dest, expectedBytes);

  const aria2c = opts.aria2 && (url.startsWith("http://") || url.startsWith("https://"))
    ? await commandPath("aria2c")
    : null;
  if (aria2c) {
    const result = await new Deno.Command(aria2c, {
      args: [
        "--allow-overwrite=true",
        "--auto-file-renaming=false",
        "--continue=true",
        "--dir",
        dirname(dest),
        "--file-allocation=none",
        "--max-connection-per-server=8",
        "--min-split-size=1M",
        "--out",
        basename(tempDest),
        "--split=8",
        url,
      ],
      stdout: "piped",
      stderr: "piped",
    }).output();
    if (result.code !== 0) {
      const stdout = new TextDecoder().decode(result.stdout).trim();
      const stderr = new TextDecoder().decode(result.stderr).trim();
      throw new Error(
        `aria2c download failed for ${url}\n${formatStream([stdout, stderr].filter(Boolean).join("\n"))}`,
      );
    }
    const stat = await Deno.stat(tempDest).catch(() => null);
    if (!stat?.isFile || stat.size === 0) {
      throw new Error(`aria2c did not create a valid download file: ${tempDest}`);
    }
    if (expectedBytes && stat.size !== expectedBytes) {
      throw new Error(`aria2c download size mismatch for ${url}: file has ${stat.size}/${expectedBytes} bytes`);
    }
    await Deno.remove(dest).catch(() => {});
    await Deno.rename(tempDest, dest);
    await Deno.remove(`${tempDest}.aria2`).catch(() => {});
    status(`[download] completed ${dest} (${stat.size} bytes)`);
    return;
  }

  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`Failed to download ${url}: ${resp.status} ${resp.statusText}`);

  const total = Number(resp.headers.get("content-length") ?? "0");
  const file = await Deno.open(tempDest, { write: true, create: true, truncate: true });
  const reader = resp.body?.getReader();
  if (!reader) {
    file.close();
    throw new Error(`Download response has no body: ${url}`);
  }

  let downloaded = 0;
  let lastPrinted = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      await file.write(value);
      downloaded += value.length;
      const now = Date.now();
      if (now - lastPrinted > 1000) {
        lastPrinted = now;
        if (total > 0) {
          const pct = ((downloaded / total) * 100).toFixed(1);
          status(`[download] ${opts.label ?? basename(dest)} ${pct}% (${downloaded}/${total} bytes)`);
        } else {
          status(`[download] ${opts.label ?? basename(dest)} ${downloaded} bytes`);
        }
      }
    }
  } finally {
    file.close();
  }

  await Deno.remove(dest).catch(() => {});
  if (total > 0 && downloaded !== total) {
    throw new Error(`download incomplete for ${url}: got ${downloaded}/${total} bytes`);
  }
  const stat = await Deno.stat(tempDest).catch(() => null);
  if (!stat?.isFile || stat.size === 0) {
    throw new Error(`download did not create a valid file: ${tempDest}`);
  }
  if (total > 0 && stat.size !== total) {
    throw new Error(`download size mismatch for ${url}: file has ${stat.size}/${total} bytes`);
  }
  await Deno.rename(tempDest, dest);
  status(`[download] completed ${dest} (${stat.size} bytes)`);
}

async function copyTree(src: string, dest: string) {
  const stat = await Deno.stat(src);
  if (stat.isDirectory) {
    await ensureDir(dest);
    for await (const entry of Deno.readDir(src)) {
      await copyTree(join(src, entry.name), join(dest, entry.name));
    }
  } else {
    await ensureDir(dirname(dest));
    await Deno.copyFile(src, dest);
  }
}

async function copyMatchingFiles(src: string, dest: string, pattern: RegExp) {
  const stat = await Deno.stat(src);
  if (stat.isDirectory) {
    for await (const entry of Deno.readDir(src)) {
      await copyMatchingFiles(join(src, entry.name), dest, pattern);
    }
  } else if (pattern.test(basename(src))) {
    await ensureDir(dest);
    await Deno.copyFile(src, join(dest, basename(src)));
  }
}

async function removeTree(path: string, label: string) {
  try {
    await Deno.remove(path, { recursive: true });
  } catch (err) {
    warn(`${label}: could not remove ${path}: ${err}`);
  }
}

async function hasDirectoryEntries(path: string): Promise<boolean> {
  try {
    for await (const _entry of Deno.readDir(path)) return true;
  } catch {
    return false;
  }
  return false;
}

async function isRootUser(): Promise<boolean> {
  if (Deno.build.os === "windows") return false;
  const id = await captureCommand("id", ["-u"]);
  return id.code === 0 && id.stdout.trim() === "0";
}

async function writeInstallState(
  app: string,
  statusValue: "installed" | "failed",
  detail: Record<string, unknown> = {},
) {
  await ensureDir(STATE_DIR);
  const statePath = join(STATE_DIR, `${safeStateName(app)}.json`);
  await Deno.writeTextFile(
    statePath,
    JSON.stringify(
      {
        app,
        status: statusValue,
        updatedAt: new Date().toISOString(),
        ...detail,
      },
      null,
      2,
    ),
  );
}

async function readInstallState(app: string): Promise<any | null> {
  try {
    return JSON.parse(await Deno.readTextFile(join(STATE_DIR, `${safeStateName(app)}.json`)));
  } catch {
    return null;
  }
}

async function isProcessAlive(pid: number): Promise<boolean> {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (pid === Deno.pid) return true;
  if (Deno.build.os === "windows") {
    const result = await new Deno.Command("cmd", {
      args: ["/c", "tasklist", "/FI", `PID eq ${pid}`, "/NH"],
      stdout: "piped",
      stderr: "null",
    }).output();
    return result.code === 0 && new TextDecoder().decode(result.stdout).includes(String(pid));
  }
  const result = await new Deno.Command("kill", {
    args: ["-0", String(pid)],
    stdout: "null",
    stderr: "null",
  }).output();
  return result.code === 0;
}

async function withInstallLock<T>(app: string, fn: () => Promise<T>): Promise<T> {
  await ensureDir(LOCKS_DIR);
  const lockDir = join(LOCKS_DIR, `${safeStateName(app)}.lock`);
  try {
    await Deno.mkdir(lockDir);
    await Deno.writeTextFile(
      join(lockDir, "owner.json"),
      JSON.stringify(
        {
          app,
          pid: Deno.pid,
          startedAt: new Date().toISOString(),
        },
        null,
        2,
      ),
    );
  } catch (err) {
    if (!(err instanceof Deno.errors.AlreadyExists)) {
      throw new Error(
        `could not create install lock '${lockDir}': ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const ownerPath = join(lockDir, "owner.json");
    let ownerText = "<missing owner.json>";
    try {
      ownerText = await Deno.readTextFile(ownerPath);
      const owner = JSON.parse(ownerText);
      if (typeof owner.pid === "number" && !(await isProcessAlive(owner.pid))) {
        await Deno.remove(lockDir, { recursive: true }).catch(() => {});
        return await withInstallLock(app, fn);
      }
    } catch {
      // Keep the lock path as the main diagnostic.
    }
    throw new Error(
      `another install is already running or a previous install left a lock\nLock: ${lockDir}\nOwner: ${ownerText}\n` +
      "--force controls reinstall/build caches; it does not bypass an install lock.\n" +
      "If the recorded installer is still running, wait for it to finish. Otherwise, verify that no install for this package is running before removing the lock directory shown above and retrying.\n" +
      "The current lock check uses PID existence, not process start time: an old lock can refer to a PID that has since been reused. An old timestamp alone does not prove the lock is stale.",
    );
  }

  try {
    return await fn();
  } finally {
    await Deno.remove(lockDir, { recursive: true }).catch(() => {});
  }
}

async function runManifestCommands(
  commands: string[] | undefined,
  placeholders: Record<string, any>,
  context: string,
  cwd: string,
  opts: { briefFailure?: boolean } = {},
) {
  for (const cmd of commands ?? []) {
    const expanded = expandPlaceholders(cmd, placeholders);
    await runCommandWithLogs("bash", ["-c", expanded], context, cwd, opts);
  }
}

function commandList(commandOrCommands: string | string[] | undefined): string[] {
  if (!commandOrCommands) return [];
  return Array.isArray(commandOrCommands) ? commandOrCommands : [commandOrCommands];
}

/** The command name within edit distance 2 of `word` (closest first), or null; exact names are not typos. */
function closestCommandName(word: string, names: string[]): string | null {
  const distance = (a: string, b: string) => {
    const row = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      let prev = row[0];
      row[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const next = row[j];
        row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = next;
      }
    }
    return row[b.length];
  };
  const lower = word.toLowerCase();
  if (names.includes(lower)) return null;
  const ranked = names
    .map((name) => ({ name, d: distance(lower, name) }))
    .filter(({ name, d }) => d <= (name.length <= 4 ? 1 : 2))
    .sort((a, b) => a.d - b.d);
  return ranked[0]?.name ?? null;
}

async function runPackageScriptAction(app: string, scriptName: string) {
  try {
    await runPackageScript(app, scriptName);
  } catch (err) {
    error(`Script failed: ${app} ${scriptName}`);
    console.error(`Reason: ${err instanceof Error ? err.message : String(err)}`);
    if (VERBOSITY - QUIET >= 2 && err instanceof Error && err.stack) {
      console.error(err.stack);
    }
    Deno.exit(1);
  }
}

async function runPackageScript(app: string, scriptName: string) {
  const { appName, version, info: infoObj, bucket } = await resolveAppInfo(app);
  const script = infoObj.scripts?.[scriptName];
  if (!script) {
    error(`script '${scriptName}' not found for '${bucket}/${appName}'`);
    const names = Object.keys(infoObj.scripts ?? {});
    console.error(names.length ? `Available scripts: ${names.join(", ")}` : "This package defines no scripts.");
    Deno.exit(1);
  }

  const vars = await resolveVars(infoObj.vars ?? {});
  const workDir = join(TEMP_DIR, appName, "scripts", scriptName);
  await ensureDir(workDir);
  const placeholders = {
    ...infoObj,
    ...vars,
    vars,
    app: appName,
    bucket,
    version,
    scoopixHome: SCOOPIX_HOME,
    binDir: BIN_DIR,
    tempDir: TEMP_DIR,
    workDir,
  };

  console.log(`Running: ${bucket}/${appName}:${version} ${scriptName}`);
  await runManifestCommands(commandList(script), placeholders, `script ${bucket}/${appName}:${scriptName}`, workDir, {
    briefFailure: true,
  });
  console.log(`Script complete: ${bucket}/${appName}:${version} ${scriptName}`);
}

async function manifestCommandsPass(
  commands: string[] | undefined,
  placeholders: Record<string, any>,
  cwd: string,
): Promise<boolean> {
  if (!commands?.length) return false;
  await ensureDir(cwd);
  for (const cmd of commands) {
    const expanded = expandPlaceholders(cmd, placeholders);
    const result = await new Deno.Command("bash", {
      args: ["-c", expanded],
      cwd,
      stdout: "null",
      stderr: "null",
    }).output();
    if (result.code !== 0) return false;
  }
  return true;
}

async function installArtifact(appName: string, version: string, infoObj: any, opts: any = {}) {
  const workDir = join(TEMP_DIR, appName);
  const outputRel = infoObj.output ?? "artifacts";
  const outputDir = join(workDir, outputRel);
  const artifactDir = join(ARTIFACTS_DIR, appName, version);
  const artifactCacheDir = join(CACHE_DIR, appName);
  const vars = await resolveVars(infoObj.vars ?? {});
  const placeholders = {
    ...infoObj,
    ...vars,
    vars,
    app: appName,
    version,
    workDir,
    outputDir,
    artifactDir,
    cacheDir: CACHE_DIR,
    artifactCacheDir,
  };

  const runSystemPhase = async () => {
    const requestedApp = opts.requestedApp ?? appName;
    info(`installArtifact: ${appName} has ${(infoObj.systemInstalledTests ?? []).length} system-installed tests`);
    if (opts.system) {
      if (!(await isRootUser())) {
        error(`installArtifact: --system requires root for '${appName}'`);
        console.error("To install system-wide, start the command with sudo:");
        console.error(`  ${SCOOPIX_SYSTEM_COMMAND} install ${requestedApp} --system`);
        Deno.exit(1);
      }
      await runManifestCommands(infoObj.systemCommands, placeholders, `system ${appName}`, workDir);
      await runManifestCommands(infoObj.postInstallTests, placeholders, `post-install-test ${appName}`, workDir);
      if (!opts.suppressOutput) {
        console.log(`Installed and verified: ${placeholders.systemName ?? appName}.`);
      }
    } else if (infoObj.systemCommands?.length) {
      if (await manifestCommandsPass(infoObj.systemPresentTests, placeholders, workDir)) {
        if (!opts.suppressOutput) {
          console.log(`Already installed: ${placeholders.systemName ?? appName}.`);
        }
        return;
      }
      if (!opts.suppressOutput) {
        warn(`installArtifact: '${appName}' was built only; system install commands were not run.`);
        console.log("To install system-wide, run:");
        console.log(`  ${SCOOPIX_SYSTEM_COMMAND} install ${requestedApp} --system`);
      }
    } else {
      if (!opts.suppressOutput) {
        console.log(
          "Install manually or with a future --system command. For Synology SPKs, use DSM Package Center or synopkg.",
        );
      }
    }
  };

  if (!opts.forceArtifactBuild && await hasDirectoryEntries(artifactDir)) {
    info(`installArtifact: using cached artifact '${appName}' ${version} -> ${artifactDir}`);
    if (opts.system) {
      await ensureDir(workDir);
    }
    await runSystemPhase();
    if (opts.system && !opts.keepTemp) {
      await removeTree(workDir, "installArtifact cleanup after cached artifact");
    }
    return;
  }

  if (opts.system && await isRootUser()) {
    warn(
      "installArtifact: building as root because --system was requested; cache/temp/artifact files under HOME may become root-owned.",
    );
    warn(
      "installArtifact: to avoid that, build once without --system as the normal user, then rerun --system to reuse the cached artifact.",
    );
  }

  status(`installArtifact: building artifact '${appName}' ${version}`);
  await removeTree(workDir, "installArtifact cleanup before build");
  await ensureDir(workDir);
  await ensureDir(artifactCacheDir);

  const urls = [infoObj.url, ...(infoObj.urls ?? [])].filter((url): url is string =>
    typeof url === "string" && url.length > 0
  );
  for (const entry of urls) {
    const url = expandPlaceholders(entry, placeholders);
    const dest = join(artifactCacheDir, basename(new URL(url).pathname));
    await downloadFile(url, dest, {
      force: opts.ignoreDownloadCache,
      label: `${appName}/${basename(dest)}`,
      aria2: opts.aria2,
    });
  }

  await runManifestCommands(infoObj.commands, placeholders, `artifact ${appName}`, workDir);

  if (!(await exists(outputDir))) {
    error(`installArtifact: expected output directory not found: ${outputDir}`);
    Deno.exit(1);
  }

  await removeTree(artifactDir, "installArtifact cleanup before copy");
  if (infoObj.flattenOutput) {
    await copyMatchingFiles(outputDir, artifactDir, new RegExp(infoObj.flattenOutput));
  } else {
    await copyTree(outputDir, artifactDir);
  }
  if (!opts.suppressOutput) {
    console.log(`Compiled: ${placeholders.systemName ?? appName} artifact ${version}.`);
  } else {
    info(`Compiled artifact '${appName}' ${version} -> ${artifactDir}`);
  }

  await runSystemPhase();

  if (!opts.keepTemp) {
    await removeTree(workDir, "installArtifact cleanup after build");
  } else {
    warn(`installArtifact: kept temp dir for debugging: ${workDir}`);
  }
}

const SHELL_RC_MAP: Record<string, string[]> = {
  bash: [".bashrc", ".bash_profile", ".profile"],
  zsh: [".zshrc", ".zprofile"],
  ksh: [".kshrc", ".profile"],
  sh: [".profile"],
  ash: [".profile"],
  dash: [".profile"],
  csh: [".cshrc"],
  tcsh: [".tcshrc"],
  fish: [".config/fish/config.fish"],
};
type ShellInitSuggestion = {
  shell: string;
  recommended: string;
  alternates: string[];
};

async function detectShellInits(): Promise<ShellInitSuggestion[]> {
  const home = USER_HOME;
  const results: ShellInitSuggestion[] = [];

  for (const [shell, files] of Object.entries(SHELL_RC_MAP)) {
    const existing: string[] = [];
    for (const rel of files) {
      if (await exists(join(home, rel))) {
        existing.push(rel);
      }
    }
    if (existing.length > 0) {
      const recommended = existing.find((f) => f.includes("rc")) ?? existing[0];
      const alternates = existing.filter((f) => f !== recommended);
      results.push({ shell, recommended, alternates });
    }
  }

  if (results.length === 0) {
    results.push({ shell: "sh", recommended: ".profile", alternates: [] });
  }

  return results;
}
function formatShellInits(suggestions: ShellInitSuggestion[]): string[] {
  return suggestions.map((s) => {
    const note = s.alternates.length > 0
      ? `recommended (${s.recommended}), other candidates: ${s.alternates.join(", ")}`
      : `recommended (${s.recommended})`;
    return `  scoopix config path ${s.shell}   # ${note}`;
  });
}

function shellNameFromPath(shellPath: string): string {
  // SHELL may be a POSIX path (/usr/bin/bash) or a Windows path (C:\...\bash.exe).
  const base = shellPath.split(/[\\/]/).pop() ?? "";
  return base.replace(/\.exe$/i, "") || "sh";
}

function currentShellName(shellArg?: string): string {
  if (shellArg) return shellArg;
  const envShell = Deno.env.get("SHELL");
  if (envShell) return shellNameFromPath(envShell);
  if (Deno.build.os === "windows" && Deno.env.get("MSYSTEM")) return "bash";
  const comspec = Deno.env.get("ComSpec") ?? "";
  if (Deno.build.os === "windows" && comspec.toLowerCase().includes("cmd.exe")) return "cmd";
  return "sh";
}

function printCurrentShellActivationHint(shellArg?: string) {
  const shell = currentShellName(shellArg).toLowerCase();
  if (shell === "bash") {
    console.log("Now run: source ~/.bashrc && hash -r");
    return;
  }
  if (shell === "zsh") {
    console.log("Now run: source ~/.zshrc && hash -r");
    return;
  }
  if (["sh", "ksh", "ash", "dash"].includes(shell)) {
    console.log("Now run: . ~/.profile");
    return;
  }
  if (["pwsh", "powershell"].includes(shell)) {
    console.log(`Now run: $env:Path = "$env:USERPROFILE\\.scoopix\\bin;$env:Path"`);
    return;
  }
  if (shell === "cmd") {
    console.log(`Now run: set PATH=%USERPROFILE%\\.scoopix\\bin;%PATH%`);
    return;
  }
  console.log("Open a new terminal, or add ~/.scoopix/bin to PATH in this shell.");
}

async function chownToSudoUser(path: string) {
  const uid = Deno.env.get("SUDO_UID");
  const gid = Deno.env.get("SUDO_GID");
  if (!uid || !gid || !(await isRootUser())) return;
  try {
    await Deno.chown(path, Number(uid), Number(gid));
  } catch (err) {
    warn(`Could not restore ownership of ${path}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function initShell(
  shellArg?: string,
  opts: { quietAlready?: boolean; quietChanged?: boolean; auto?: boolean } = {},
): Promise<boolean> {
  let shell = shellArg;
  if (!shell) {
    // fallback to current shell from $SHELL
    const envShell = Deno.env.get("SHELL");
    if (envShell) {
      shell = shellNameFromPath(envShell);
      info(`initShell: auto-detected current shell as '${shell}' from SHELL=${envShell}`);
    } else if (Deno.build.os === "windows" && Deno.env.get("MSYSTEM")) {
      shell = "bash";
      info(`initShell: auto-detected Git Bash/MSYS shell from MSYSTEM=${Deno.env.get("MSYSTEM")}`);
    } else {
      shell = "sh"; // final fallback
      warn("initShell: could not detect current shell, defaulting to 'sh'");
    }
  } else {
    info(`initShell: shell argument provided: '${shell}'`);
  }

  const home = USER_HOME;
  const suggestions = await detectShellInits();
  const found = suggestions.find((s) => s.shell === shell);

  if (!found) {
    if (opts.auto && suggestions.length > 0) {
      shell = suggestions[0].shell;
      info(`initShell: using detected shell '${shell}' for automatic initialization`);
    } else {
      error(`Unsupported or undetected shell: ${shell}`);
      console.error(`Supported shells: ${Object.keys(SHELL_RC_MAP).join(", ")}`);
      Deno.exit(1);
    }
  }

  const selected = suggestions.find((s) => s.shell === shell)!;
  const rcFile = join(home, selected.recommended);

  await ensureDir(dirname(rcFile));

  let already = false;
  try {
    const contents = await Deno.readTextFile(rcFile);
    if (contents.includes(SCOOPIX_EXPORT_LINE)) already = true;
  } catch {
    // file may not exist yet
  }

  if (already) {
    info(`PATH already configured in ${rcFile}`);
    if (!opts.quietAlready) {
      console.log(`Already configured: ${shell} PATH`);
    }
    return false;
  } else {
    await Deno.writeTextFile(rcFile, `\n# Added by Scoopix\n${SCOOPIX_EXPORT_LINE}\n`, { append: true });
    await chownToSudoUser(rcFile);
    info(`Appended PATH export to ${rcFile}`);
    if (!opts.quietChanged) console.log(`Configured ${shell} PATH: ${rcFile}`);
    if (selected.alternates.length > 0) {
      info(`Other candidate files also exist: ${selected.alternates.join(", ")}`);
    }
    return true;
  }
}

async function removeShellPath(
  shellArg?: string,
  opts: { quietAlready?: boolean; quietChanged?: boolean; auto?: boolean } = {},
): Promise<boolean> {
  let shell = shellArg;
  if (!shell) {
    const envShell = Deno.env.get("SHELL");
    if (envShell) shell = shellNameFromPath(envShell);
    else if (Deno.build.os === "windows" && Deno.env.get("MSYSTEM")) shell = "bash";
    else shell = "sh";
  }

  const suggestions = await detectShellInits();
  const found = suggestions.find((s) => s.shell === shell);
  if (!found) {
    if (opts.auto && suggestions.length > 0) shell = suggestions[0].shell;
    else throw new Error(`Unsupported or undetected shell: ${shell}`);
  }

  const selected = suggestions.find((s) => s.shell === shell)!;
  const rcFile = join(USER_HOME, selected.recommended);
  let contents: string;
  try {
    contents = await Deno.readTextFile(rcFile);
  } catch {
    if (!opts.quietAlready) console.log(`Scoopix PATH block not found for ${shell} (${rcFile})`);
    return false;
  }

  const block = `\n# Added by Scoopix\n${SCOOPIX_EXPORT_LINE}\n`;
  if (!contents.includes(block) && !contents.includes(SCOOPIX_EXPORT_LINE)) {
    if (!opts.quietAlready) console.log(`Scoopix PATH block not found for ${shell} (${rcFile})`);
    return false;
  }
  const updated = contents.replace(block, "\n").replace(SCOOPIX_EXPORT_LINE, "").replace(/\n{3,}/g, "\n\n");
  await Deno.writeTextFile(rcFile, updated);
  await chownToSudoUser(rcFile);
  if (!opts.quietChanged) console.log(`Removed Scoopix PATH block from ${rcFile}`);
  return true;
}

async function windowsUserPath(): Promise<string> {
  if (Deno.build.os !== "windows") return "";
  const result = await captureCommand("reg", ["query", "HKCU\\Environment", "/v", "Path"]);
  if (result.code !== 0 || !result.stdout) return "";
  const line = result.stdout.split(/\r?\n/).find((entry) => /\sPath\s+REG_/.test(entry));
  return line?.replace(/^\s*Path\s+REG_(?:EXPAND_)?SZ\s+/, "").trim() ?? "";
}

async function writeWindowsUserPath(value: string) {
  const result = await captureCommand(
    "reg",
    ["add", "HKCU\\Environment", "/v", "Path", "/t", "REG_EXPAND_SZ", "/d", value, "/f"],
  );
  if (result.code !== 0) {
    throw new Error(`reg add HKCU\\Environment Path failed: ${result.stderr || result.stdout}`);
  }
  info(`reg add HKCU\\Environment Path: ${result.stdout || result.stderr}`);
}

async function configureWindowsUserPath(
  opts: { quietAlready?: boolean; quietChanged?: boolean } = {},
): Promise<boolean> {
  if (Deno.build.os !== "windows") return false;
  const current = await windowsUserPath();
  if (current.endsWith("\\") || /[A-Za-z]:\\[A-Za-z]{1,2}$/.test(current)) {
    throw new Error(`Windows user PATH looks truncated; refusing to modify it: ${current}`);
  }
  if (pathListContains(current, BIN_DIR)) {
    if (!opts.quietAlready) console.log("Already configured: Windows user PATH");
    return false;
  }
  const updated = current ? `${BIN_DIR};${current}` : BIN_DIR;
  await writeWindowsUserPath(updated);
  if (!opts.quietChanged) console.log("Configured Windows user PATH.");
  return true;
}

async function removeWindowsUserPath(opts: { quietAlready?: boolean; quietChanged?: boolean } = {}): Promise<boolean> {
  if (Deno.build.os !== "windows") return false;
  const current = await windowsUserPath();
  const entries = pathEntries(current);
  const filtered = entries.filter((entry) => normalizePathForCompare(entry) !== normalizePathForCompare(BIN_DIR));
  if (filtered.length === entries.length) {
    if (!opts.quietAlready) console.log(`Windows user PATH does not contain ${BIN_DIR}`);
    return false;
  }
  await writeWindowsUserPath(filtered.join(";"));
  if (!opts.quietChanged) console.log(`Removed ${BIN_DIR} from Windows user PATH.`);
  return true;
}

async function configurePath(
  shell?: string,
  opts: { shellOnly?: boolean; quietAlready?: boolean; remove?: boolean } = {},
): Promise<boolean> {
  const shellChanged = opts.remove
    ? await removeShellPath(shell, { quietAlready: true, quietChanged: true })
    : await initShell(shell, { quietAlready: true, quietChanged: true });
  const windowsChanged = opts.shellOnly
    ? false
    : opts.remove
    ? await removeWindowsUserPath({ quietAlready: true, quietChanged: true })
    : await configureWindowsUserPath({ quietAlready: true, quietChanged: true });
  if (!opts.quietAlready) {
    const changed = [
      shellChanged ? `${currentShellName(shell)} shell` : undefined,
      windowsChanged ? "Windows user" : undefined,
    ].filter(Boolean);
    const verb = opts.remove ? "Removed from" : "Configured";
    const already = opts.remove ? "Already removed from" : "Already configured";
    console.log(changed.length ? `${verb} PATH: ${changed.join(", ")}` : `${already}: PATH`);
  }
  return shellChanged || windowsChanged;
}

type DoctorCheck = {
  name: string;
  status: "ok" | "warn" | "fail" | "info";
  detail: string;
};

function printDoctorCheck(check: DoctorCheck) {
  const marker = {
    ok: "OK",
    warn: "WARN",
    fail: "FAIL",
    info: "INFO",
  }[check.status];
  console.log(`[${marker}] ${check.name}: ${check.detail}`);
}

async function captureCommand(
  cmd: string,
  args: string[] = [],
): Promise<{ code: number; stdout: string; stderr: string; missing: boolean }> {
  try {
    const result = await new Deno.Command(cmd, {
      args,
      stdout: "piped",
      stderr: "piped",
    }).output();
    return {
      code: result.code,
      stdout: new TextDecoder().decode(result.stdout).trim(),
      stderr: new TextDecoder().decode(result.stderr).trim(),
      missing: false,
    };
  } catch (err) {
    return { code: 127, stdout: "", stderr: String(err), missing: true };
  }
}

async function commandPath(cmd: string): Promise<string | null> {
  const found = Deno.build.os === "windows"
    ? await captureCommand("where", [cmd])
    : await captureCommand("sh", ["-c", `command -v ${cmd}`]);
  if (found.code !== 0 || !found.stdout) return null;
  return found.stdout.split(/\r?\n/)[0];
}

async function firstExisting(paths: string[]): Promise<string | null> {
  for (const path of paths) {
    if (await exists(path)) return path;
  }
  return null;
}

async function dockerCommandPath(): Promise<string | null> {
  return await commandPath("docker") ?? await firstExisting([
    "/usr/local/bin/docker",
    "/usr/bin/docker",
    "/var/packages/ContainerManager/target/usr/bin/docker",
    "/var/packages/Docker/target/usr/bin/docker",
  ]);
}

async function readIfExists(path: string): Promise<string | null> {
  try {
    return await Deno.readTextFile(path);
  } catch {
    return null;
  }
}

function parseSynologyVersion(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^([a-zA-Z0-9_]+)="?([^"]*)"?$/);
    if (match) values[match[1]] = match[2];
  }
  return values;
}

async function detectSynologyPackageArch(): Promise<string | null> {
  const uname = await captureCommand("uname", ["-a"]);
  if (uname.code !== 0) return null;
  const platform = uname.stdout.match(/synology_([^\s]+)/)?.[1];
  return platform?.split("_")[0] ?? null;
}

async function detectSynologyDsmVersion(): Promise<string | null> {
  const versionText = await readIfExists("/etc.defaults/VERSION");
  if (!versionText) return null;
  return parseSynologyVersion(versionText).productversion ?? null;
}

function synologyToolkitDsmVersion(productVersion: string): string {
  const majorMinor = productVersion.match(/^(\d+)\.(\d+)/);
  if (!majorMinor) return productVersion;
  const major = Number(majorMinor[1]);
  const minor = Number(majorMinor[2]);
  if (major === 7 && minor >= 2) return "7.2";
  return `${major}.${minor}`;
}

async function detectSynologyToolkitDsmVersion(): Promise<string | null> {
  const productVersion = await detectSynologyDsmVersion();
  return productVersion ? synologyToolkitDsmVersion(productVersion) : null;
}

async function resolveVars(rawVars: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const resolved: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(rawVars)) {
    if (value === "auto:synology-package-arch") {
      const detected = await detectSynologyPackageArch();
      if (!detected) throw new Error(`Could not auto-detect vars.${name}: Synology package arch not found in uname`);
      resolved[name] = detected;
    } else if (value === "auto:synology-dsm-version") {
      const detected = await detectSynologyDsmVersion();
      if (!detected) throw new Error(`Could not auto-detect vars.${name}: /etc.defaults/VERSION is unavailable`);
      resolved[name] = detected;
    } else if (value === "auto:synology-dsm-major-minor") {
      const detected = await detectSynologyDsmVersion();
      const majorMinor = detected?.match(/^\d+\.\d+/)?.[0];
      if (!majorMinor) throw new Error(`Could not auto-detect vars.${name}: DSM major.minor version is unavailable`);
      resolved[name] = majorMinor;
    } else if (value === "auto:synology-toolkit-dsm-version") {
      const detected = await detectSynologyToolkitDsmVersion();
      if (!detected) throw new Error(`Could not auto-detect vars.${name}: Synology toolkit DSM version is unavailable`);
      resolved[name] = detected;
    } else {
      resolved[name] = value;
    }
  }
  return resolved;
}

async function doctorHost() {
  console.log("Scoopix doctor: host");

  const installerPackageArch = await detectSynologyPackageArch();
  const installedDsmVersion = await detectSynologyDsmVersion();
  const installerDsmVer = await detectSynologyToolkitDsmVersion();
  if (installerPackageArch || installerDsmVer || installedDsmVersion) {
    console.log("Installer variables:");
    printDoctorCheck({
      name: "vars.packageArch",
      status: installerPackageArch ? "ok" : "warn",
      detail: installerPackageArch ?? "not detected",
    });
    printDoctorCheck({
      name: "vars.dsmVer",
      status: installerDsmVer ? "ok" : "warn",
      detail: installerDsmVer
        ? `${installerDsmVer}${
          installedDsmVersion && installedDsmVersion !== installerDsmVer ? ` (from DSM ${installedDsmVersion})` : ""
        }`
        : "not detected",
    });
  }

  const versionText = await readIfExists("/etc.defaults/VERSION");
  if (versionText) {
    const version = parseSynologyVersion(versionText);
    const label = [
      version.os_name ?? "DSM",
      version.productversion,
      version.buildnumber ? `build ${version.buildnumber}` : undefined,
      version.smallfixnumber ? `update ${version.smallfixnumber}` : undefined,
    ].filter(Boolean).join(" ");
    printDoctorCheck({ name: "DSM version", status: "ok", detail: label });
  } else {
    printDoctorCheck({
      name: "DSM version",
      status: "info",
      detail: "not Synology DSM or /etc.defaults/VERSION is unreadable",
    });
  }

  const uname = await captureCommand("uname", ["-a"]);
  if (uname.code === 0) {
    printDoctorCheck({ name: "Kernel", status: "ok", detail: uname.stdout });
    const platform = uname.stdout.match(/synology_([^\s]+)/)?.[1];
    printDoctorCheck({
      name: "Synology platform",
      status: platform ? "ok" : "warn",
      detail: platform ?? "could not detect synology_<platform> from uname",
    });
  } else {
    printDoctorCheck({ name: "Kernel", status: "fail", detail: uname.stderr || "uname failed" });
  }

  const lsmod = await captureCommand("lsmod");
  if (lsmod.code === 0) {
    const moduleCount = lsmod.stdout.split(/\r?\n/).filter(Boolean).length;
    printDoctorCheck({ name: "Kernel modules", status: "ok", detail: `${moduleCount} modules listed` });
  } else {
    printDoctorCheck({ name: "Kernel modules", status: "warn", detail: lsmod.stderr || "lsmod unavailable" });
  }

  const ipPath = await commandPath("ip");
  printDoctorCheck({
    name: "iproute2",
    status: ipPath ? "ok" : "warn",
    detail: ipPath ?? "ip command not found",
  });

  const dockerPath = await dockerCommandPath();
  if (dockerPath) {
    const docker = await captureCommand(dockerPath, ["version"]);
    printDoctorCheck({
      name: "Docker",
      status: docker.code === 0 ? "ok" : "warn",
      detail: docker.code === 0
        ? dockerPath
        : `${dockerPath} exists but daemon check failed: ${docker.stderr || docker.stdout}`,
    });
  } else {
    printDoctorCheck({
      name: "Docker",
      status: "warn",
      detail: "docker not found on PATH; SPK artifact builds require Docker or Container Manager",
    });
  }

  const gitPath = await commandPath("git") ?? await firstExisting([
    "/opt/bin/git",
    "/usr/local/bin/git",
    "/usr/bin/git",
    "/bin/git",
  ]);
  printDoctorCheck({
    name: "git",
    status: gitPath ? "ok" : "warn",
    detail: gitPath ?? "git not found on PATH; source-based SPK builds need git or a source archive",
  });
}

async function doctor(topic?: string) {
  const selected = topic ?? "host";
  if (selected === "host" || selected === "all") {
    await doctorHost();
    return;
  }
  console.error(`Unknown doctor topic '${selected}'. Available topics: host`);
  Deno.exit(1);
}

function assertIncludes(haystack: string, needle: string, message: string) {
  if (!haystack.includes(needle)) {
    throw new Error(`${message}\nExpected to include: ${needle}\nActual:\n${haystack}`);
  }
}

function assertNotIncludes(haystack: string, needle: string, message: string) {
  if (haystack.includes(needle)) {
    throw new Error(`${message}\nExpected not to include: ${needle}\nActual:\n${haystack}`);
  }
}

const AUTOTESTS = [
  "remote-rust",
  "archives",
  "bucket-autoupdate",
  "desktop-entries",
  "rbang-detect",
  "path-collisions",
  "locks",
  "install-force",
  "install-alias",
  "install-version",
  "list-semantics",
  "app-lifecycle",
  "version-sources",
];

function printAutotests() {
  console.log("Available autotests:");
  console.log("  all");
  for (const test of AUTOTESTS) console.log(`  ${test}`);
}

async function runAutotest(test = "all") {
  if (test === "remote-rust") {
    await testRemoteRustInstall();
    return;
  }
  if (test === "archives") {
    await testArchivePackage();
    return;
  }
  if (test === "rbang-detect") {
    testRbangDetect();
    return;
  }
  if (test === "bucket-autoupdate") {
    await testBucketAutoupdate();
    return;
  }
  if (test === "desktop-entries") {
    await testDesktopEntries();
    return;
  }
  if (test === "path-collisions") {
    await testPathCollisions();
    return;
  }
  if (test === "list") {
    printAutotests();
    return;
  }
  if (test !== "all" && !AUTOTESTS.includes(test)) {
    throw new Error(`Unknown autotest '${test}'. Run 'scoopix autotest list' to see available tests.`);
  }
  status("Starting autotest");
  const root = join(Deno.cwd(), `.scoopix-autotest-${Date.now()}-${Deno.pid}`);
  const home = join(root, "home");
  const originalHome = USER_HOME;
  try {
    await ensureDir(root);
    configureScoopixHome(home);
    const emptyBucket = join(root, "empty.json");
    const alphaBucket = join(root, "alpha.json");
    const duplicateBucket = join(root, "duplicate.json");
    const betaBucket = join(root, "beta.json");

    await Deno.writeTextFile(emptyBucket, "{}");
    await Deno.writeTextFile(
      alphaBucket,
      JSON.stringify({
        same: {
          version: "1.0",
          url: "data:text/plain,alpha-1.0",
          bin: "same",
          description: "alpha source",
          versionsFinder: {
            url: "data:text/plain,2.0%0A1.0",
            pattern: "^(\\d+\\.\\d+)$",
          },
        },
        spaced: {
          version: "1.0",
          url: "data:text/plain,spaced-1.0",
          bin: "spaced",
          description: "multi-space version source candidate",
          versionsFinder: [
            {
              url: "data:text/plain,1.0%0A1.1",
              pattern: "^(\\d+\\.\\d+)$",
            },
            {
              url: "data:text/plain,2.0%0A2.1",
              pattern: "^(\\d+\\.\\d+)$",
            },
          ],
        },
        multi: {
          version: "1.0",
          url: "data:text/plain,alpha-multi",
          bin: "multi",
          description: "alpha duplicate-name candidate",
        },
      }),
    );
    await Deno.writeTextFile(
      duplicateBucket,
      JSON.stringify({
        same: {
          version: "1.0",
          url: "data:text/plain,alpha",
          bin: "same",
          description: "duplicate source",
        },
        multi: {
          version: "1.0",
          url: "data:text/plain,duplicate-multi",
          bin: "multi",
          description: "duplicate duplicate-name candidate",
        },
      }),
    );
    await Deno.writeTextFile(
      betaBucket,
      JSON.stringify({
        same: {
          version: "2.0",
          url: "data:text/plain,beta",
          bin: "same",
          description: "beta source",
        },
      }),
    );

    status("autotest: configure isolated local buckets");
    await addBucket(emptyBucket, "main");
    await addBucket(alphaBucket, "alpha");
    await addBucket(duplicateBucket, "duplicate");
    await addBucket(betaBucket, "beta");

    const testLocks = async () => {
      status("autotest: stale install locks are cleaned up and active locks show paths");
      const staleLockApp = "alpha/stale-lock";
      const staleLockDir = join(LOCKS_DIR, `${safeStateName(staleLockApp)}.lock`);
      await ensureDir(staleLockDir);
      await Deno.writeTextFile(
        join(staleLockDir, "owner.json"),
        JSON.stringify({ app: staleLockApp, pid: 999999999, startedAt: new Date().toISOString() }, null, 2),
      );
      let staleLockRan = false;
      await withInstallLock(staleLockApp, async () => {
        staleLockRan = true;
      });
      if (!staleLockRan) throw new Error("stale install lock should be removed and retried");

      const activeLockApp = "alpha/active-lock";
      const activeLockDir = join(LOCKS_DIR, `${safeStateName(activeLockApp)}.lock`);
      await ensureDir(activeLockDir);
      await Deno.writeTextFile(
        join(activeLockDir, "owner.json"),
        JSON.stringify({ app: activeLockApp, pid: Deno.pid, startedAt: new Date().toISOString() }, null, 2),
      );
      let activeLockMessage = "";
      try {
        await withInstallLock(activeLockApp, async () => {});
      } catch (err) {
        activeLockMessage = err instanceof Error ? err.message : String(err);
      } finally {
        await Deno.remove(activeLockDir, { recursive: true }).catch(() => {});
      }
      assertIncludes(activeLockMessage, `Lock: ${activeLockDir}`, "active lock error should include lock path");
      assertIncludes(activeLockMessage, "does not bypass an install lock", "lock error should explain force semantics");
      assertIncludes(activeLockMessage, "PID that has since been reused", "lock error should explain PID uncertainty");
    };

    const testInstallForce = async () => {
      status("autotest: install first provider");
      await installApp("alpha/same");
      status("autotest: install --force reinstalls existing files");
      const sameBinary = join(APPS_DIR, "same", "1.0", "bin", "same");
      const sameCache = join(CACHE_DIR, "same#1.0.tar.gz");
      await Deno.writeTextFile(sameBinary, "corrupted");
      await Deno.writeTextFile(sameCache, "stale-cache");
      await installApp("alpha/same", { ignoreBuildCache: true, ignoreDownloadCache: true, forceArtifactBuild: true });
      const forcedBinary = await Deno.readTextFile(sameBinary);
      if (forcedBinary !== "alpha-1.0") {
        throw new Error(`force install should restore binary content, got ${JSON.stringify(forcedBinary)}`);
      }
    };

    const testInstallAlias = async () => {
      status("autotest: install --as creates an alternate primary shim");
      await installApp("alpha/same", { as: "same2", ignoreDownloadCache: true });
      const aliasState = await readShimState("same2");
      if (aliasState?.owner !== "alpha/same") {
        throw new Error(`--as should record same2 shim owner alpha/same, got ${JSON.stringify(aliasState)}`);
      }
      if (await readShimState("same")) {
        throw new Error("--as should remove obsolete default shim state for same");
      }

      status("autotest: install --shim-prefix prefixes installed shims");
      await installApp("alpha/same", { shimPrefix: "x-", ignoreDownloadCache: true });
      const prefixedState = await readShimState("x-same");
      if (prefixedState?.owner !== "alpha/same") {
        throw new Error(`--shim-prefix should record x-same shim owner alpha/same, got ${JSON.stringify(prefixedState)}`);
      }
      if (await readShimState("same2")) {
        throw new Error("--shim-prefix should remove obsolete alias shim state for same2");
      }

      status("autotest: uninstall removes recorded alternate shim state");
      await uninstallApp("same", { all: true });
      if (await readShimState("x-same")) {
        throw new Error("uninstall should remove recorded prefixed shim state for x-same");
      }

      status("autotest: uninstall removes stale shim state after app directory is gone");
      await writeShimState("orphaned-same", "direct/orphaned-same", "1.0", join(APPS_DIR, "orphaned-same", "current", "bin", "orphaned-same"));
      await uninstallApp("orphaned-same");
      if (await readShimState("orphaned-same")) {
        throw new Error("uninstall should remove stale shim state when the target path is already gone");
      }
    };

    const testInstallVersion = async () => {
      status("autotest: install app@version resolves versionsFinder");
      await installApp("alpha/same@2.0", { ignoreDownloadCache: true });
      const installedExactVersion = await installedVersion("same");
      const exactBinary = await Deno.readTextFile(join(APPS_DIR, "same", "2.0", "bin", "same"));
      if (installedExactVersion !== "2.0" || exactBinary !== "alpha-2.0") {
        throw new Error(
          `install app@version should install 2.0, got version=${installedExactVersion} binary=${exactBinary}`,
        );
      }
      await installApp("alpha/same@1.0", { ignoreDownloadCache: true });
      const restoredVersion = await installedVersion("same");
      if (restoredVersion !== "1.0") {
        throw new Error(`install app@version should restore current version 1.0, got ${restoredVersion}`);
      }
    };

    const testVersionSources = async () => {
      status("autotest: versionsFinder can merge multiple version spaces");
      const versions = await discoverVersions("alpha/spaced", (await resolveAppInfo("alpha/spaced")).info);
      const joined = versions.join(", ");
      if (joined !== "2.1, 2.0, 1.1, 1.0") {
        throw new Error(`multi-source versions should be merged and sorted, got ${joined}`);
      }
    };

    const testListSemantics = async () => {
      status("autotest: list defaults to installed apps and --all/search use bucket catalog");
      await installApp("alpha/same", { ignoreDownloadCache: true });
      const installed = (await installedAppLines(false)).join("\n");
      assertIncludes(installed, "alpha/same:1.0", "installed listing should include installed app");
      assertNotIncludes(installed, "alpha/multi", "installed listing should not include uninstalled catalog apps");

      const catalog = (await catalogAppLines(false)).join("\n");
      assertIncludes(catalog, "alpha/multi:", "catalog listing should include available app");
      assertIncludes(catalog, "alpha duplicate-name candidate", "catalog listing should describe available app");
      assertIncludes(catalog, "duplicate/multi:", "catalog listing should include duplicate bucket app");

      const filtered = (await catalogAppLines(false, "spaced")).join("\n");
      assertIncludes(filtered, "alpha/spaced:", "search should match app names");
      assertNotIncludes(filtered, "alpha/multi", "search should filter non-matching apps");
    };

    const testAppLifecycle = async () => {
      status("autotest: switch cleanup pin unpin reinstall and owner-scoped uninstall");
      await installApp("alpha/same@1.0", { ignoreDownloadCache: true });
      await installApp("alpha/same@2.0", { ignoreDownloadCache: true });
      await switchApp("same@1.0");
      if (await installedVersion("same") !== "1.0") {
        throw new Error("switch should select installed version 1.0");
      }

      let ownerMismatch = "";
      try {
        await uninstallApp("beta/same");
      } catch (err) {
        ownerMismatch = err instanceof Error ? err.message : String(err);
      }
      assertIncludes(ownerMismatch, "installed as alpha/same, not beta/same", "qualified uninstall should enforce owner");

      await cleanupApp("same");
      const afterCleanup = await installedVersions("same");
      if (afterCleanup.join(", ") !== "1.0") {
        throw new Error(`cleanup should keep only current 1.0, got ${afterCleanup.join(", ")}`);
      }

      await installApp("alpha/same@2.0", { ignoreDownloadCache: true });
      await switchApp("same@1.0");
      await uninstallApp("same@2.0");
      const afterOldUninstall = await installedVersions("same");
      if (afterOldUninstall.join(", ") !== "1.0") {
        throw new Error(`uninstall old app@version should keep current 1.0, got ${afterOldUninstall.join(", ")}`);
      }

      await pinVersion("same");
      await upgradeApps();
      if (await installedVersion("same") !== "1.0") {
        throw new Error("bulk upgrade should skip pinned current version");
      }
      await unpinVersion("same");
      await reinstallApp("same");
      if (await Deno.readTextFile(join(APPS_DIR, "same", "1.0", "bin", "same")) !== "alpha-1.0") {
        throw new Error("reinstall should preserve current selected version content");
      }
      await uninstallApp("same");
      if ((await installedVersions("same")).length !== 0) {
        throw new Error("unqualified uninstall should remove all versions");
      }
    };

    if (test === "locks") {
      await testLocks();
      console.log("autotest passed: locks");
      return;
    }
    if (test === "install-force") {
      await testInstallForce();
      console.log("autotest passed: install-force");
      return;
    }
    if (test === "install-alias") {
      await testInstallAlias();
      console.log("autotest passed: install-alias");
      return;
    }
    if (test === "install-version") {
      await testInstallVersion();
      console.log("autotest passed: install-version");
      return;
    }
    if (test === "list-semantics") {
      await testListSemantics();
      console.log("autotest passed: list-semantics");
      return;
    }
    if (test === "app-lifecycle") {
      await testAppLifecycle();
      console.log("autotest passed: app-lifecycle");
      return;
    }
    if (test === "version-sources") {
      await testVersionSources();
      console.log("autotest passed: version-sources");
      return;
    }

    await testLocks();
    await testInstallForce();
    await testInstallAlias();
    await testInstallVersion();
    await testListSemantics();
    await testVersionSources();

    status("autotest: installed listing is deduped and source-qualified");
    const installed = (await installedAppLines(false)).join("\n");
    assertIncludes(installed, "alpha/same:1.0", "installed listing should show the owner");
    assertNotIncludes(installed, "duplicate/same", "installed listing should not repeat duplicate bucket entries");
    const installedLines = installed.split(/\r?\n/).filter((line) => line.includes("/same"));
    if (installedLines.length !== 1) {
      throw new Error(`installed listing should contain one /same line, got ${installedLines.length}\n${installed}`);
    }

    status("autotest: list --installed uses the same deduped owner view");
    const listInstalled = (await installedAppLines(false)).join("\n");
    assertIncludes(
      listInstalled,
      "alpha/same:1.0",
      "list --installed should show the owner",
    );
    assertNotIncludes(listInstalled, "duplicate/same", "list --installed should not repeat duplicate bucket entries");

    status("autotest: upgrade --from-bucket does not use versionsFinder");
    await upgradeApps("alpha/same", { fromBucket: true });
    const strictBucketVersion = await installedVersion("same");
    if (strictBucketVersion !== "1.0") {
      throw new Error(`upgrade --from-bucket should keep bucket version 1.0, got ${strictBucketVersion}`);
    }

    status("autotest: unqualified installed app follows the installed owner bucket");
    await upgradeApps("same", { fromBucket: true });
    const unqualifiedInstalledVersion = await installedVersion("same");
    if (unqualifiedInstalledVersion !== "1.0") {
      throw new Error(
        `unqualified installed upgrade should keep alpha/same at 1.0, got ${unqualifiedInstalledVersion}`,
      );
    }

    status("autotest: unqualified fresh app is rejected when multiple buckets provide it");
    let ambiguousMessage = "";
    try {
      await resolveAppInfo("multi");
    } catch (err) {
      ambiguousMessage = err instanceof Error ? err.message : String(err);
    }
    assertIncludes(
      ambiguousMessage,
      "There are multiple 'multi' packages: alpha/multi, duplicate/multi. Specify which one.",
      "ambiguous app should require bucket/app",
    );

    status("autotest: versions reports installed, bucket, and source lanes");
    const sourceVersions = await discoverVersions("alpha/same", (await resolveAppInfo("alpha/same")).info);
    const bucketHistory = await bucketVersionHistory("alpha", "same", "1.0");
    const installedLane = await installedVersions("same");
    assertIncludes(installedLane.join(", "), "1.0", "installed lane should include installed version");
    assertIncludes(bucketHistory.join(", "), "1.0", "bucket lane should include current manifest version");
    assertIncludes(sourceVersions.join(", "), "2.0", "source lane should include realtime source version");

    status("autotest: saved versions are portable and allow multiple pins");
    await saveVersion("alpha/same@1.0", "", "stable baseline");
    await saveVersion("alpha/same@2.0", "", "new toolchain");
    const savedLines = (await savedVersionEntries("alpha/same")).join("\n");
    assertIncludes(savedLines, "alpha/same@1.0 - stable baseline", "saved list should include first saved version");
    assertIncludes(savedLines, "alpha/same@2.0 - new toolchain", "saved list should include second saved version");
    const savedFile = JSON.parse(await Deno.readTextFile(SAVED_VERSIONS_FILE));
    if (!savedFile.apps["alpha/same"] || savedFile.apps["alpha/same"].length !== 2) {
      throw new Error(`saved versions file should contain two pins\n${JSON.stringify(savedFile, null, 2)}`);
    }
    await unsaveVersion("alpha/same@1.0", "");
    const savedAfterRemove = (await savedVersionEntries("alpha/same")).join("\n");
    assertNotIncludes(savedAfterRemove, "alpha/same@1.0", "unsave should remove one saved version");

    const alphaManifestBeforeUpgrade = JSON.parse(await Deno.readTextFile(alphaBucket));
    delete alphaManifestBeforeUpgrade.same.healthcheck;
    await Deno.writeTextFile(alphaBucket, JSON.stringify(alphaManifestBeforeUpgrade));

    const otherVersion = replaceVersionInValue({ url: "https://x/1.0/a.zip", sha256: "ab".repeat(32) }, "1.0", "2.0", true) as ScoopixApp;
    if (otherVersion.sha256 || otherVersion.url !== "https://x/2.0/a.zip") {
      throw new Error(`another version must not keep the bucket version's sha256 pin: ${JSON.stringify(otherVersion)}`);
    }

    status("autotest: upgrade supports app@version for exact source-resolved versions");
    await upgradeApps("alpha/same@2.0", {});
    const exactVersion = await installedVersion("same");
    if (exactVersion !== "2.0") {
      throw new Error(`upgrade app@version should install 2.0, got ${exactVersion}`);
    }

    status("autotest: conflicting provider fails without replacing owner");
    let collisionMessage = "";
    try {
      await installApp("beta/same");
    } catch (err) {
      collisionMessage = err instanceof Error ? err.message : String(err);
    }
    if (!collisionMessage) {
      throw new Error("collision install unexpectedly succeeded");
    }
    assertIncludes(
      collisionMessage,
      "package collision: app directory 'same' is already owned by alpha/same:2.0",
      "collision should identify the current owner",
    );
    const afterCollision = (await installedAppLines(false)).join("\n");
    assertIncludes(collisionMessage, "--force rebuilds/reinstalls", "collision should explain force semantics");
    assertIncludes(collisionMessage, "scoopix uninstall alpha/same", "collision should identify exact owner to uninstall");
    assertIncludes(collisionMessage, "scoopix install beta/same", "collision should show the requested replacement");
    assertIncludes(collisionMessage, "all installed versions", "collision should explain removal scope");
    assertIncludes(
      afterCollision,
      "alpha/same:2.0",
      "owner should remain installed after collision",
    );
    assertNotIncludes(afterCollision, "beta/same", "failed collision should not appear installed");

    status("autotest: update rewrites a local bucket manifest to a requested version");
    await updateManifestAppVersion("alpha/same", "2.0");
    const updatedManifest = JSON.parse(await Deno.readTextFile(alphaBucket));
    if (updatedManifest.same.version !== "2.0") {
      throw new Error(`update should rewrite manifest version to 2.0\n${JSON.stringify(updatedManifest, null, 2)}`);
    }
    assertIncludes(updatedManifest.same.url, "2.0", "update should rewrite versioned strings");

    status("autotest: upgrade --version can downgrade to an exact discovered version");
    await upgradeApps("alpha/same", { version: "1.0" });
    const downgradedVersion = await installedVersion("same");
    if (downgradedVersion !== "1.0") {
      throw new Error(`upgrade --version should downgrade to 1.0, got ${downgradedVersion}`);
    }

    status("autotest: uninstall removes all installed app versions by default");
    let uninstallMessage = "";
    try {
      await uninstallApp("same@1.0");
    } catch (err) {
      uninstallMessage = err instanceof Error ? err.message : String(err);
    }
    assertIncludes(
      uninstallMessage,
      "cannot remove current version 'same@1.0' alone",
      "uninstall current app@version should require switching or whole-app uninstall",
    );
    await uninstallApp("same@2.0");
    const afterSpecificUninstall = await installedVersions("same");
    if (afterSpecificUninstall.join(", ") !== "1.0") {
      throw new Error(`uninstall app@version should leave only 1.0, got ${afterSpecificUninstall.join(", ")}`);
    }
    await installApp("alpha/same@2.0", { ignoreDownloadCache: true });
    await uninstallApp("same");
    const afterUninstallAll = await installedVersions("same");
    if (afterUninstallAll.length !== 0) {
      throw new Error(`uninstall without version should remove every version, got ${afterUninstallAll.join(", ")}`);
    }

    await testAppLifecycle();

    await testRemoteRustInstall();
    await testArchivePackage();
    await testBucketAutoupdate();
    testRbangDetect();
    await testDesktopEntries();
    await testPathCollisions();
    console.log("autotest passed");
  } finally {
    configureScoopixHome(originalHome);
    await Deno.remove(root, { recursive: true }).catch(() => {});
  }
}

/** rbang scripts (crates or extra inputs in the header) take the rbang route; plain Rust keeps rustc. */
function testRbangDetect() {
  const cases: [string[], boolean][] = [
    [["//DEPS anyhow:1", "fn main() {}"], true],
    [["//DESCRIPTION x", "//DEPS serde:1:derive", "", "//! doc", "fn main() {}"], true],
    [["#!/usr/bin/env rbang", "fn main() {}"], true],
    [["//SOURCES helper.rs", "mod helper;", "fn main() {}"], true],
    [["//! plain doc", 'const VERSION: &str = "1.0";', "fn main() {}"], false],
    [["fn main() {}", "//DEPS after-code:1"], false],
    [["// DEPS with a space is a comment", "fn main() {}"], false],
  ];
  for (const [lines, expected] of cases) {
    const text = lines.join("\n") + "\n";
    if (isRbangScript(text) !== expected) throw new Error(`isRbangScript should be ${expected} for ${JSON.stringify(text)}`);
  }
  console.log("autotest passed: rbang-detect");
}

/** bucket autoupdate: newest version applied in place (formatting kept), pinned hash refreshed, one git commit. */
/** shortcut/autostart: entries point at current/bin, carry the arguments, and go away on uninstall. */
/** --on-collision warn|fail|alias and --alias, against a command of the same name elsewhere on PATH. */
async function testPathCollisions() {
  status("autotest: command name collisions on PATH (--on-collision, --alias)");
  const root = await Deno.makeTempDir({ prefix: "scoopix-collisions-" });
  const originalHome = USER_HOME;
  const originalPath = Deno.env.get("PATH") ?? "";
  const failure = async (action: () => Promise<unknown>) => {
    try {
      await action();
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
    return "";
  };
  try {
    configureScoopixHome(root);
    const other = join(root, "other-bin");
    await ensureDir(other);
    await Deno.writeTextFile(join(other, "clash"), "#!/bin/sh\necho other\n");
    Deno.env.set("PATH", [other, BIN_DIR].join(Deno.build.os === "windows" ? ";" : ":"));
    const bucket = join(root, "ctest.json");
    await Deno.writeTextFile(bucket, JSON.stringify({ clash: { version: "1.0", url: "data:text/plain,clash-1.0", bin: "clash" } }));
    await addBucket(bucket, "ctest");
    const shimsNow = async () => {
      const names: string[] = [];
      if (await exists(BIN_DIR)) for await (const entry of Deno.readDir(BIN_DIR)) names.push(entry.name);
      return names.filter((name) => name.startsWith("clash")).sort().join(",");
    };

    const failed = await failure(() => installApp("ctest/clash", { suppressOutput: true, onCollision: "fail" }));
    assertIncludes(failed, "command collision: 'clash'", "fail policy should refuse a command already on PATH");
    assertIncludes(failed, "--as <name>", "fail policy should suggest renaming");
    if (await readAppState("clash") || await shimsNow()) throw new Error("fail policy should install nothing");

    const noAlias = await failure(() => installApp("ctest/clash", { suppressOutput: true, onCollision: "alias" }));
    assertIncludes(noAlias, "--alias <name>", "alias policy should require --alias");
    if (await readAppState("clash")) throw new Error("alias policy without --alias should install nothing");

    const takenAlias = await failure(() => checkPathCollisions(["x"], { alias: "clash" }));
    assertIncludes(takenAlias, "already on PATH", "an alias must not collide itself");
    assertIncludes(await failure(() => checkPathCollisions(["x"], { onCollision: "maybe" })), "--on-collision must be one of", "unknown policy");
    if (await failure(() => checkPathCollisions(["clash"], {}))) throw new Error("warn (default) should allow the collision");
    if (await failure(() => checkPathCollisions(["clash-renamed"], { onCollision: "fail" }))) throw new Error("a renamed command does not collide");

    await installApp("ctest/clash", { suppressOutput: true, onCollision: "alias", alias: "clash2" });
    if (await shimsNow() !== "clash,clash2") throw new Error(`alias install should link clash and clash2, got ${await shimsNow()}`);
    const aliasTarget = await Deno.realPath(join(BIN_DIR, "clash2"));
    if (aliasTarget !== await Deno.realPath(join(BIN_DIR, "clash"))) throw new Error("the alias should run the same program");
    if (JSON.stringify((await readAppState("clash"))?.provenance?.aliases) !== '["clash2"]') throw new Error("the alias should be recorded");

    // A reinstall without --alias keeps the recorded alias, which also satisfies the alias policy.
    await installApp("ctest/clash", { suppressOutput: true, onCollision: "alias", ignoreDownloadCache: true });
    if (await shimsNow() !== "clash,clash2") throw new Error(`reinstall should keep the alias, got ${await shimsNow()}`);

    await uninstallApp("clash");
    if (await shimsNow()) throw new Error(`uninstall should remove the command and its alias, got ${await shimsNow()}`);
    console.log("autotest passed: path-collisions");
  } finally {
    Deno.env.set("PATH", originalPath);
    configureScoopixHome(originalHome);
    await Deno.remove(root, { recursive: true }).catch(() => {});
  }
}

async function testDesktopEntries() {
  status("autotest: shortcut and autostart entries");
  const root = await Deno.makeTempDir({ prefix: "scoopix-desktop-" });
  const originalHome = USER_HOME;
  const names = ["APPDATA", "XDG_DATA_HOME", "XDG_CONFIG_HOME"];
  const savedEnv = Object.fromEntries(names.map((name) => [name, Deno.env.get(name)]));
  try {
    configureScoopixHome(join(root, "home"));
    Deno.env.set("APPDATA", join(root, "appdata"));
    Deno.env.set("XDG_DATA_HOME", join(root, "data"));
    Deno.env.set("XDG_CONFIG_HOME", join(root, "config"));
    const bin = join(APPS_DIR, "demo", "current", "bin");
    await ensureDir(bin);
    const exe = join(bin, Deno.build.os === "windows" ? "demo.exe" : "demo");
    await Deno.writeTextFile(exe, "demo");
    await desktopEntry("shortcut", "demo");
    await desktopEntry("autostart", "demo", { args: "serve --quiet" });
    const shortcut = desktopEntryPath("shortcut", "demo")!;
    const autostart = desktopEntryPath("autostart", "demo")!;
    for (const path of [shortcut, autostart]) {
      if (!(await exists(path))) throw new Error(`desktop entry should exist: ${path}`);
    }
    if (Deno.build.os === "windows") {
      const read = await new Deno.Command("powershell", {
        args: ["-NoProfile", "-NonInteractive", "-Command", "$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:SX_LNK); $s.TargetPath + '|' + $s.Arguments"],
        env: { SX_LNK: autostart },
        stdout: "piped",
      }).output();
      assertIncludes(new TextDecoder().decode(read.stdout), `${exe}|serve --quiet`, "autostart .lnk should run current/bin with the arguments");
    } else {
      assertIncludes(await Deno.readTextFile(autostart), `Exec="${exe}" serve --quiet`, "autostart .desktop should run current/bin with the arguments");
    }
    await uninstallApp("demo");
    for (const path of [shortcut, autostart]) {
      if (await exists(path)) throw new Error(`uninstall should remove ${path}`);
    }
    // A reinstall recreates the remembered entries, with their arguments.
    await ensureDir(bin);
    await Deno.writeTextFile(exe, "demo");
    await restoreDesktopEntries("demo");
    for (const path of [shortcut, autostart]) {
      if (!(await exists(path))) throw new Error(`reinstall should recreate ${path}`);
    }
    if (Deno.build.os !== "windows") assertIncludes(await Deno.readTextFile(autostart), "serve --quiet", "recreated autostart should keep its arguments");
    await desktopEntry("autostart", "demo", { remove: true });
    if (await exists(autostart) || (await readDesktopEntryPrefs()).demo?.autostart) throw new Error("--remove should delete and forget the entry");
    // Shortcut by default only for an exe with an icon; --no-shortcut is remembered.
    await desktopEntry("shortcut", "demo", { remove: true });
    await restoreDesktopEntries("demo");
    if (await exists(shortcut)) throw new Error("a removed shortcut must not come back by default");
    await restoreDesktopEntries("demo", { shortcut: true });
    if (!(await exists(shortcut))) throw new Error("--shortcut should create the entry");
    if (Deno.build.os === "windows") {
      if (await exeHasIcon(exe)) throw new Error("a file without an icon resource is not a desktop app");
    }
    // A console exe with an icon gets a GUI-subsystem twin (no console window from shortcuts).
    const pe = new Uint8Array(0x400);
    const dv = new DataView(pe.buffer);
    dv.setUint16(0, 0x5a4d, true);
    dv.setUint32(0x3c, 0x80, true);
    dv.setUint32(0x80, 0x4550, true);
    dv.setUint16(0x86, 1, true); // one section
    dv.setUint16(0x94, 240, true); // optional header size
    dv.setUint16(0x98, 0x20b, true); // PE32+
    dv.setUint16(0x98 + 68, 3, true); // console
    dv.setUint32(0x98 + 112 + 16, 0x1000, true); // resource directory RVA
    for (const [at, value] of [[8, 0x100], [12, 0x1000], [16, 0x100], [20, 0x200]]) dv.setUint32(0x188 + at, value, true);
    dv.setUint16(0x200 + 14, 1, true); // one ID entry in the root
    dv.setUint32(0x210, 14, true); // RT_GROUP_ICON
    const gui = join(bin, "gui.exe");
    await Deno.writeFile(gui, pe);
    if (Deno.build.os === "windows") {
      const twin = await ensureWindowlessTwin(gui);
      if (!twin?.endsWith("guiw.exe")) throw new Error(`console exe with an icon should get a windowless twin, got ${twin}`);
      if (new DataView((await Deno.readFile(twin)).buffer).getUint16(0x98 + 68, true) !== 2) throw new Error("twin should use the GUI subsystem");
      if (await ensureWindowlessTwin(join(bin, "demo.exe")) !== null) throw new Error("no twin for a file without an icon");
    }
    if (installedAppName("D:/x/tool-one.rs") !== "tool-one" || installedAppName("main/micro@2.0") !== "micro") {
      throw new Error("installedAppName should derive the app name from sources and bucket specs");
    }
    const msiUrl = "https://github.com/simplex-chat/simplex-chat/releases/download/v7.1.7/simplex-desktop-windows-x86_64.msi";
    const fromProps = msiAppIdentity(msiUrl, { ProductName: "SimpleX", ProductVersion: "7.1.7" });
    const fromUrl = msiAppIdentity(msiUrl, {});
    if (fromProps.appName !== "simplex" || fromProps.version !== "7.1.7" || fromUrl.appName !== "simplex-desktop" || fromUrl.version !== "7.1.7") {
      throw new Error(`msiAppIdentity: got ${JSON.stringify([fromProps, fromUrl])}`);
    }
    if (msiAppIdentity(msiUrl, { ProductName: "SimpleX" }, "chat").appName !== "chat") throw new Error("msiAppIdentity should honor --name");
    const main = pickMainExe(["SimpleX/runtime/bin/java.exe", "SimpleX/unins000.exe", "Tools/x.exe", "SimpleX/SimpleX.exe"], "simplex");
    if (main !== "SimpleX/SimpleX.exe") throw new Error(`pickMainExe should pick the app's own exe, got ${main}`);
    console.log("autotest passed: desktop-entries");
  } finally {
    for (const name of names) savedEnv[name] === undefined ? Deno.env.delete(name) : Deno.env.set(name, savedEnv[name]!);
    configureScoopixHome(originalHome);
    await Deno.remove(root, { recursive: true }).catch(() => {});
  }
}

async function testBucketAutoupdate() {
  status("autotest: bucket autoupdate bumps versions, refreshes hashes, and commits");
  const root = await Deno.makeTempDir({ prefix: "scoopix-autoupdate-" });
  const originalHome = USER_HOME;
  const body = (version: string) => new TextEncoder().encode(`tool ${version}\n`);
  const server = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen() {} }, (req) => {
    const path = new URL(req.url).pathname;
    if (path === "/releases") return new Response("v1.0.0 v1.1.0 v1.2.0 v2.0.0-ignored");
    if (path.startsWith("/missing/")) return new Response("not found", { status: 404 });
    return new Response(body(path.split("-").pop() ?? ""));
  });
  const base = `http://127.0.0.1:${server.addr.port}`;
  const oldHash = hex(await crypto.subtle.digest("SHA-256", body("1.0.0")));
  const newHash = hex(await crypto.subtle.digest("SHA-256", body("1.2.0")));
  try {
    configureScoopixHome(join(root, "home"));
    const repo = join(root, "repo");
    await ensureDir(repo);
    const git = async (...args: string[]) => {
      const out = await gitResult(repo, args);
      if (!out.ok) throw new Error(`git ${args.join(" ")} failed: ${out.text}`);
      return out.text;
    };
    await git("init", "-q");
    await git("config", "user.name", "autotest");
    await git("config", "user.email", "autotest@example.invalid");
    const bucketFile = join(repo, "bucket.json");
    await Deno.writeTextFile(bucketFile, [
      "{",
      '  "tool": {',
      '    "version": "1.0.0",',
      '    "provides": ["tool"],',
      `    "url": "${base}/tool-1.0.0",`,
      `    "sha256": "${oldHash}",`,
      '    "bin": "tool",',
      `    "versionsFinder": { "url": "${base}/releases", "pattern": "v(\\\\d+\\\\.\\\\d+\\\\.\\\\d+)", "note": "1.0.0 stays" }`,
      "  },",
      '  "broken": {',
      '    "version": "1.0.0",',
      `    "url": "${base}/missing/broken-1.0.0",`,
      '    "bin": "broken",',
      `    "versionsFinder": { "url": "${base}/releases", "pattern": "v(1\\\\.\\\\d+\\\\.\\\\d+)" }`,
      "  },",
      '  "static": { "version": "3.0", "url": "https://example.invalid/static-3.0", "bin": "static" }',
      "}",
      "",
    ].join("\n"));
    await git("add", ".");
    await git("commit", "-qm", "init");
    await addBucket(bucketFile, "autotest");
    const ignored = await readIgnoredVersions();
    ignored.apps["autotest/tool"] = [{ version: "2.0.0", ignoredAt: new Date().toISOString() }];
    await writeIgnoredVersions(ignored);

    const failed = await bucketAutoupdate("autotest", { push: false });
    if (failed !== 1) throw new Error(`autoupdate should fail only the app whose new download is missing, got ${failed}`);
    if (JSON.parse(await Deno.readTextFile(bucketFile)).broken.version !== "1.0.0") {
      throw new Error("autoupdate must not write a version whose download does not exist");
    }
    const text = await Deno.readTextFile(bucketFile);
    const tool = JSON.parse(text).tool;
    if (tool.version !== "1.2.0") throw new Error(`autoupdate should apply the newest non-ignored version, got ${tool.version}`);
    if (tool.sha256 !== newHash) throw new Error("autoupdate should refresh the pinned sha256 of the changed url");
    assertIncludes(text, '"provides": ["tool"],', "autoupdate should keep the manifest formatting");
    assertIncludes(text, '"note": "1.0.0 stays"', "autoupdate should not touch versionsFinder");
    assertIncludes(await git("log", "-1", "--format=%s"), "chore(tool): update to 1.2.0", "autoupdate should commit each updated app");
    if (await git("status", "--porcelain")) throw new Error("autoupdate should leave the bucket clean after committing");
    if (await bucketAutoupdate("autotest/tool", { push: false }) !== 0) throw new Error("a second autoupdate should find nothing to do");
    console.log("autotest passed: bucket-autoupdate");
  } finally {
    configureScoopixHome(originalHome);
    await server.shutdown();
    await Deno.remove(root, { recursive: true }).catch(() => {});
  }
}

/** Multi-archive package (sha256 pinning, keep/extractRoot layout, config files, launchers, env, envArgs) and single-url sha256. */
async function testArchivePackage() {
  status("autotest: archives package with pinned hashes, launchers, env defaults, and config files");
  const root = await Deno.makeTempDir({ prefix: "scoopix-archives-" });
  const originalHome = USER_HOME;
  const text = (value: string) => ReadableStream.from([new TextEncoder().encode(value)]);
  const entry = (path: string, value: string) => ({ type: "file" as const, path, size: value.length, readable: text(value) });
  const tar = new Uint8Array(await new Response(
    ReadableStream.from([
      entry("usr/bin/tool.exe", "tool-binary"),
      entry("usr/bin/msys-demo-1.dll", "demo-dll"),
      entry("usr/bin/ignored.txt", "not kept"),
      entry("usr/share/doc/readme", "outside extractRoot"),
    ]).pipeThrough(new TarStream()),
  ).arrayBuffer());
  const tarGz = new Uint8Array(zlib.gzipSync(tar));
  const sha256 = hex(await crypto.subtle.digest("SHA-256", tarGz));
  const plain = new TextEncoder().encode("#!/bin/sh\necho single\n");
  const plainSha256 = hex(await crypto.subtle.digest("SHA-256", plain));
  const server = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen() {} },
    (req) => new Response(new URL(req.url).pathname.endsWith(".tar.gz") ? tarGz : plain),
  );
  const url = `http://127.0.0.1:${server.addr.port}/demo-1.0.tar.gz`;
  const single = (hash: string) => ({ version: "1.0", url: `http://127.0.0.1:${server.addr.port}/single`, sha256: hash, bin: "single" });
  const app = (hash: string) => ({
    version: "1.0",
    archives: [{ url, sha256: hash }],
    extractRoot: "usr/bin",
    keep: ["tool.exe", "msys-*.dll"],
    bin: ["tool.exe"],
    shims: { "tool.exe": "tool-x" },
    env: { "tool.exe": { TOOL_HOME: "{archiveBin}" } },
    envArgs: { "tool.exe": { TOOL_HOME: "--home" } },
    files: { "etc/demo.conf": ["line one", "line two"] },
    aliases: { "tool-alias.exe": "tool.exe" },
    pathPrepend: { "tool.exe": ["{archiveBin}"] },
  });
  try {
    configureScoopixHome(root);
    const bucket = join(root, "archtest.json");
    await Deno.writeTextFile(bucket, JSON.stringify({
      demo: app(sha256),
      tampered: app("0".repeat(64)),
      single: single(plainSha256.toUpperCase()),
      "single-tampered": single("0".repeat(64)),
    }));
    await addBucket(bucket, "archtest");
    await installApp("archtest/demo", { suppressOutput: true });

    const versionDir = join(APPS_DIR, "demo", "1.0");
    for (const name of ["tool.exe", "msys-demo-1.dll", "tool-alias.exe"]) {
      if (!(await exists(join(versionDir, "usr", "bin", name)))) throw new Error(`archives should keep usr/bin/${name}`);
    }
    if (await exists(join(versionDir, "usr", "bin", "ignored.txt"))) throw new Error("archives should skip files not matched by keep");
    assertIncludes(await Deno.readTextFile(join(versionDir, "etc", "demo.conf")), "line one\nline two", "files should be written relative to the version dir");
    for (const name of launcherNames("tool-x")) {
      if (!(await exists(join(BIN_DIR, name)))) throw new Error(`archives should link launcher ${name}`);
    }
    const sh = await Deno.readTextFile(join(versionDir, "bin", "tool-x"));
    assertIncludes(sh, `TOOL_HOME='${join(versionDir, "usr", "bin").replaceAll("\\", "/")}'`, "sh launcher should default env from {archiveBin}");
    assertIncludes(sh, '"--home=${TOOL_HOME}" "$@"', "sh launcher should pass envArgs before user arguments");
    assertIncludes(sh, `:"$PATH"; export PATH`, "sh launcher should prepend pathPrepend dirs for the command");
    if (Deno.build.os === "windows") {
      assertIncludes(await Deno.readTextFile(join(versionDir, "bin", "tool-x.cmd")), "if not defined TOOL_HOME", "cmd launcher should default env only when unset");
    }
    const state = await readAppState("demo");
    if ((state?.provenance?.archives as { sha256: string }[] | undefined)?.[0]?.sha256 !== sha256) {
      throw new Error("archives provenance should record each archive hash");
    }

    let rejected = "";
    try { await installApp("archtest/tampered", { suppressOutput: true }); } catch (err) { rejected = String(err); }
    assertIncludes(rejected, "sha256 mismatch", "a wrong pinned hash must stop the install");

    await installApp("archtest/single", { suppressOutput: true });
    if ((await readAppState("single"))?.provenance?.downloadSha256 !== plainSha256) {
      throw new Error("single-url provenance should record the verified download hash");
    }
    rejected = "";
    try { await installApp("archtest/single-tampered", { suppressOutput: true }); } catch (err) { rejected = String(err); }
    assertIncludes(rejected, "sha256 mismatch", "a wrong sha256 on a single-url download must stop the install");
    if (await exists(join(CACHE_DIR, "single-tampered#1.0.tar.gz"))) throw new Error("a mismatching download must be removed from the cache");
    console.log("autotest passed: archives");
  } finally {
    configureScoopixHome(originalHome);
    await server.shutdown();
    await Deno.remove(root, { recursive: true });
  }
}

async function testRemoteRustInstall() {
  const root = await Deno.makeTempDir({ prefix: "scoopix-remote-rust-" });
  const originalHome = USER_HOME;
  let revision = "1.0.0";
  const server = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen() {} }, () =>
    new Response(`const VERSION: &str = "${revision}";\nfn main() { println!("{}", VERSION); }`));
  const url = `http://127.0.0.1:${server.addr.port}/tool.rs`;
  try {
    configureScoopixHome(root);
    let denied = false;
    try { await installApp(url); } catch (err) {
      denied = String(err).includes("--approve-rustc-build");
    }
    if (!denied) throw new Error("Remote Rust must require approval");
    await installApp(url, { approveRustcBuild: true, name: "remote-test", as: "remote-alias" });
    const first = await installedVersion("remote-test");
    const executable = join(BIN_DIR, Deno.build.os === "windows" ? "remote-alias.exe" : "remote-alias");
    const before = await captureCommand(executable);
    assertIncludes(before.stdout, "1.0.0.h", "installed executable must report derived version");
    await upgradeApp("remote-test", { approveRustcBuild: true });
    revision = "1.1.0";
    await upgradeApp("direct/remote-test", { approveRustcBuild: true });
    const after = await captureCommand(executable);
    if (after.code !== 0) throw new Error(after.stderr);
    assertIncludes(after.stdout, "1.1.0.h", "upgrade must fetch changed source and preserve alias");
    if (first === await installedVersion("remote-test")) throw new Error("Upgrade did not change version");
    await upgradeApp("remote-test", { approveRustcBuild: true });
    const state = await readAppState("remote-test");
    if (state?.provenance?.directSourceUrl !== url || !state.provenance.artifactSha256) {
      throw new Error("Repeated upgrades must retain remote provenance and artifact hash");
    }
    console.log("autotest passed: remote-rust");
  } finally {
    configureScoopixHome(originalHome);
    await server.shutdown();
    await Deno.remove(root, { recursive: true });
  }
}

await new Command()
  .name("scoopix")
  .version("0.1.0")
  .description("Scoop like installer for Linux - user space, buckets, user light contributions")
  .arguments("[app:string] [script:string]")
  .action(async function (_opts, app, script) {
    // `scoopix <app> <script>` runs a package script, so a mistyped command (`unistall`) would otherwise be
    // looked up as an app. A near miss of a command name that is not an app stops with a suggestion.
    const suggestion = app ? closestCommandName(app, this.getCommands().flatMap((c) => [c.getName(), ...c.getAliases()])) : null;
    if (app && suggestion && !(await findApp(app).catch(() => null))) {
      error(`Unknown command '${app}'. Did you mean '${suggestion}'?`);
      console.error(`Run: scoopix ${[suggestion, script].filter(Boolean).join(" ")}`);
      Deno.exit(1);
    }
    if (app && script) {
      await runPackageScriptAction(app, script);
      return;
    }
    this.showHelp();
  })
  .globalOption("-v, --verbose", "Increase verbosity", {
    collect: true,
    value: () => {
      VERBOSITY++;
      return VERBOSITY;
    },
  })
  .globalOption("-q, --quiet", "Decrease verbosity", {
    collect: true,
    value: () => {
      QUIET++;
      return QUIET;
    },
  })
  .command("autotest [test:string]", "Run built-in tests")
  .action(async (_opts, test) => {
    try {
      await runAutotest(test ?? "all");
    } catch (err) {
      error("Autotest failed");
      console.error(`Reason: ${err instanceof Error ? err.message : String(err)}`);
      Deno.exit(1);
    }
  })
  .command("install <app:string>", "Install a bucket app or direct source")
  .option("--version <version:string>", "Install this exact discovered version")
  .option("-f, --force", "Force reinstall, ignoring download/build/artifact caches")
  .option("--ignore-build-cache", "Force rebuild from source, ignoring cached Docker image")
  .option("--ignore-download-cache", "Force re-download even if cached")
  .option("--force-artifact-build", "Force rebuilding artifact outputs even if cached")
  .option("--approve-rustc-build", "Allow compiling downloaded Rust source with local rustc")
  .option("--live", "Record a direct local source as live-followed for upgrade refreshes")
  .option("--as <name:string>", "Install the primary command shim under this name")
  .option("--alias <name:string>", "Also install the main command under this second name (kept on upgrade)")
  .option(
    "--on-collision <policy:string>",
    "When a command name is already on PATH: warn (default), fail, or alias (requires --alias); default from SCOOPIX_ON_COLLISION",
  )
  .option("--name <name:string>", "Set the app identity for direct source and .msi installs")
  .option("--shim-prefix <prefix:string>", "Prefix all installed command shim names")
  .option("--aria2", "Use aria2c for HTTP(S) downloads instead of the built-in downloader")
  .option("--keep-temp", "Keep extracted files in ~/.scoopix/temp/<app>")
  .option("--system", "Run system install commands after building, requires root")
  .option("--no-autoconfig", "Do not configure ~/.scoopix/bin on PATH after install")
  .option("--shortcut", "Add a Start menu entry (default for desktop apps: an exe with an icon)")
  .option("--no-shortcut", "Do not add a Start menu entry (remembered for reinstalls)")
  .option("--autostart", "Also start the app at login (remembered for reinstalls)")
  .action(async (opts, app) => {
    try {
      await withInstallLock(app, async () => {
        const previous = await readInstallState(app);
        if (previous?.status === "failed") {
          warn(`Previous install failed for '${app}' at ${previous.updatedAt}. Retrying now.`);
        }
        if (opts.system && !(await isRootUser())) {
          error(`install: --system requires root for '${app}'`);
          console.error("To install system-wide, start the command with sudo:");
          console.error(`  ${SCOOPIX_SYSTEM_COMMAND} install ${app} --system`);
          Deno.exit(1);
        }
        const installedName = await installApp(app, {
          ignoreBuildCache: opts.force || opts.ignoreBuildCache,
          ignoreDownloadCache: opts.force || opts.ignoreDownloadCache,
          forceArtifactBuild: opts.force || opts.forceArtifactBuild,
          approveRustcBuild: opts.approveRustcBuild,
          live: opts.live,
          as: opts.as,
          alias: opts.alias,
          onCollision: opts.onCollision,
          name: opts.name,
          shimPrefix: opts.shimPrefix,
          version: opts.version,
          aria2: opts.aria2,
          keepTemp: opts.keepTemp,
          system: opts.system,
        });
        await restoreDesktopEntries(installedName || installedAppName(app, opts), { shortcut: opts.shortcut, autostart: opts.autostart });
        if (opts.autoconfig) {
          await configurePath(undefined, { quietAlready: true });
        }
        await writeInstallState(app, "installed", { system: Boolean(opts.system) });
      });
      if (opts.system) {
        console.log(`System install complete for '${app}'.`);
      }
    } catch (err) {
      await writeInstallState(app, "failed", { reason: err instanceof Error ? err.message : String(err) }).catch(
        () => {},
      );
      error(`Install failed: ${app}`);
      console.error(`Reason: ${err instanceof Error ? err.message : String(err)}`);
      if (VERBOSITY - QUIET >= 2 && err instanceof Error && err.stack) {
        console.error(err.stack);
      }
      Deno.exit(1);
    }
  })
  .command("upgrade [app:string]", "Upgrade one installed app, or all installed apps")
  .option("--version <version:string>", "Install this exact discovered version")
  .option("--from-bucket", "Use only the bucket manifest version")
  .option("--from-source", "Use versionsFinder when available (default)")
  .option("--update-bucket-manifest", "Persist the resolved version back to the local bucket manifest")
  .option("--force-bucket-update", "Run git pull --ff-only for matching local git-backed buckets before resolving")
  .option("--ignore-build-cache", "Force rebuild from source, ignoring cached Docker image")
  .option("--ignore-download-cache", "Force re-download even if cached")
  .option("--force-artifact-build", "Force rebuilding artifact outputs even if cached")
  .option("--approve-rustc-build", "Allow compiling downloaded Rust source with local rustc")
  .option("--keep-temp", "Keep extracted files in ~/.scoopix/temp/<app>")
  .option("--system", "Run system install commands after building, requires root")
  .action(async (opts, app) => {
    try {
      if (!app && opts.version) {
        throw new Error("--version requires an app");
      }
      if (opts.system && !(await isRootUser())) {
        error(`upgrade: --system requires root`);
        console.error("To upgrade system-wide, start the command with sudo:");
        console.error(`  ${SCOOPIX_SYSTEM_COMMAND} upgrade${app ? ` ${app}` : ""} --system`);
        Deno.exit(1);
      }
      await upgradeApps(app, {
        ignoreBuildCache: opts.ignoreBuildCache,
        ignoreDownloadCache: opts.ignoreDownloadCache,
        forceArtifactBuild: opts.forceArtifactBuild,
        approveRustcBuild: opts.approveRustcBuild,
        keepTemp: opts.keepTemp,
        system: opts.system,
        version: opts.version,
        fromBucket: opts.fromBucket,
        fromSource: opts.fromSource,
        updateBucketManifest: opts.updateBucketManifest,
        forceBucketUpdate: opts.forceBucketUpdate,
      });
    } catch (err) {
      error(`Upgrade failed${app ? `: ${app}` : ""}`);
      console.error(`Reason: ${err instanceof Error ? err.message : String(err)}`);
      if (VERBOSITY - QUIET >= 2 && err instanceof Error && err.stack) {
        console.error(err.stack);
      }
      Deno.exit(1);
    }
  })
  .command("reinstall <app:string>", "Reinstall the current app version or source identity")
  .option("--ignore-build-cache", "Force rebuild from source, ignoring cached Docker image")
  .option("--ignore-download-cache", "Force re-download even if cached")
  .option("--force-artifact-build", "Force rebuilding artifact outputs even if cached")
  .option("--approve-rustc-build", "Allow compiling downloaded Rust source with local rustc")
  .option("--keep-temp", "Keep extracted files in ~/.scoopix/temp/<app>")
  .option("--system", "Run system install commands after building, requires root")
  .option("--live", "Make a direct local source live-followed (default: keep the recorded mode)")
  .option("--no-live", "Make a live direct local source a snapshot again")
  .action(async (opts, app) => {
    try {
      if (opts.system && !(await isRootUser())) {
        error(`reinstall: --system requires root`);
        console.error("To reinstall system-wide, start the command with sudo:");
        console.error(`  ${SCOOPIX_SYSTEM_COMMAND} reinstall ${app} --system`);
        Deno.exit(1);
      }
      await reinstallApp(app, {
        ignoreBuildCache: opts.ignoreBuildCache,
        ignoreDownloadCache: opts.ignoreDownloadCache,
        forceArtifactBuild: opts.forceArtifactBuild,
        approveRustcBuild: opts.approveRustcBuild,
        keepTemp: opts.keepTemp,
        system: opts.system,
        live: opts.live,
      });
    } catch (err) {
      error(`Reinstall failed: ${app}`);
      console.error(`Reason: ${err instanceof Error ? err.message : String(err)}`);
      Deno.exit(1);
    }
  })
  .command("downgrade <app:string>", "Install an explicit older app version")
  .option("--version <version:string>", "Version to install, alternative to app@version")
  .option("--approve-rustc-build", "Allow compiling downloaded Rust source with local rustc")
  .option("--keep-temp", "Keep extracted files in ~/.scoopix/temp/<app>")
  .action(async (opts, app) => {
    try {
      await downgradeApp(app, {
        version: opts.version,
        approveRustcBuild: opts.approveRustcBuild,
        keepTemp: opts.keepTemp,
      });
    } catch (err) {
      error(`Downgrade failed: ${app}`);
      console.error(`Reason: ${err instanceof Error ? err.message : String(err)}`);
      Deno.exit(1);
    }
  })
  .command("switch <app:string>", "Switch current symlink to an already installed app version")
  .option("--version <version:string>", "Version to switch to, alternative to app@version")
  .action(async (opts, app) => {
    try {
      await switchApp(app, opts.version);
    } catch (err) {
      error(`Switch failed: ${app}`);
      console.error(`Reason: ${err instanceof Error ? err.message : String(err)}`);
      Deno.exit(1);
    }
  })
  .command("cleanup <app:string>", "Remove old installed versions while keeping current")
  .action(async (_opts, app) => {
    try {
      await cleanupApp(app);
    } catch (err) {
      error(`Cleanup failed: ${app}`);
      console.error(`Reason: ${err instanceof Error ? err.message : String(err)}`);
      Deno.exit(1);
    }
  })
  .command("shortcut [app:string]", "Add a Start menu entry for an installed app (per user); without app, list them")
  .option("--remove", "Remove the entry")
  .option("--command <name:string>", "Command in the app's bin to start (default: the app name)")
  .option("--args <args:string>", "Arguments for the command")
  .action(async (opts, app) => {
    try {
      await desktopEntry("shortcut", app, opts);
    } catch (err) {
      error(`Shortcut failed${app ? `: ${app}` : ""}`);
      console.error(`Reason: ${err instanceof Error ? err.message : String(err)}`);
      Deno.exit(1);
    }
  })
  .command("autostart [app:string]", "Start an installed app at login (per user, no registry); without app, list them")
  .option("--remove", "Stop starting it at login")
  .option("--command <name:string>", "Command in the app's bin to start (default: the app name)")
  .option("--args <args:string>", "Arguments for the command")
  .action(async (opts, app) => {
    try {
      await desktopEntry("autostart", app, opts);
    } catch (err) {
      error(`Autostart failed${app ? `: ${app}` : ""}`);
      console.error(`Reason: ${err instanceof Error ? err.message : String(err)}`);
      Deno.exit(1);
    }
  })
  .command("pin <app:string>", "Pin current or explicit app version and hold it from bulk upgrades")
  .option("--version <version:string>", "Version to pin, alternative to app@version")
  .option("--reason <reason:string>", "Why this version is pinned")
  .action(async (opts, app) => {
    try {
      await pinVersion(app, opts.version, opts.reason);
    } catch (err) {
      error(`Pin failed: ${app}`);
      console.error(`Reason: ${err instanceof Error ? err.message : String(err)}`);
      Deno.exit(1);
    }
  })
  .command("unpin <app:string>", "Remove app pin")
  .option("--version <version:string>", "Version to unpin, alternative to app@version")
  .action(async (opts, app) => {
    try {
      await unpinVersion(app, opts.version);
    } catch (err) {
      error(`Unpin failed: ${app}`);
      console.error(`Reason: ${err instanceof Error ? err.message : String(err)}`);
      Deno.exit(1);
    }
  })
  .command("fetch [target:string]", "Fetch configured bucket metadata without changing installed apps")
  .action(async (_opts, target) => {
    try {
      await forceBucketUpdate(target);
    } catch (err) {
      error(`Fetch failed${target ? `: ${target}` : ""}`);
      console.error(`Reason: ${err instanceof Error ? err.message : String(err)}`);
      Deno.exit(1);
    }
  })
  .command(
    "update [target:string]",
    "Compatibility alias for fetch",
  )
  .action(async (_opts, target) => {
    try {
      warn("'update' is kept for compatibility. Prefer: scoopix fetch");
      await forceBucketUpdate(target);
    } catch (err) {
      error(`Update failed${target ? `: ${target}` : ""}`);
      console.error(`Reason: ${err instanceof Error ? err.message : String(err)}`);
      if (VERBOSITY - QUIET >= 2 && err instanceof Error && err.stack) {
        console.error(err.stack);
      }
      Deno.exit(1);
    }
  })
  .command("save <app:string>", "Save a preferred app version outside buckets")
  .option("--version <version:string>", "Version to save, alternative to app@version")
  .option("--reason <reason:string>", "Why this version is saved")
  .action(async (opts, app) => {
    try {
      await saveVersion(app, opts.version, opts.reason);
    } catch (err) {
      error(`Save failed: ${app}`);
      console.error(`Reason: ${err instanceof Error ? err.message : String(err)}`);
      Deno.exit(1);
    }
  })
  .command("unsave <app:string>", "Remove a saved preferred app version")
  .option("--version <version:string>", "Version to remove, alternative to app@version")
  .action(async (opts, app) => {
    try {
      await unsaveVersion(app, opts.version);
    } catch (err) {
      error(`Unsave failed: ${app}`);
      console.error(`Reason: ${err instanceof Error ? err.message : String(err)}`);
      Deno.exit(1);
    }
  })
  .command("saved [app:string]", "List saved preferred app versions")
  .action(async (_opts, app) => {
    await printSavedVersions(app);
  })
  .command("uninstall <app:string>", "Uninstall an app")
  .option("--all", "Remove all installed versions for the app")
  .action(async (opts, app) => {
    try {
      await uninstallApp(app, { all: opts.all });
    } catch (err) {
      error(`Uninstall failed: ${app}`);
      console.error(`Reason: ${err instanceof Error ? err.message : String(err)}`);
      Deno.exit(1);
    }
  })
  .command("run <app:string> <script:string>", "Run a package script")
  .action(async (_opts, app, script) => {
    await runPackageScriptAction(app, script);
  })
  .command(
    "bucket",
    new Command()
      .description("Manage buckets")
      .action(function () {
        this.showHelp();
      })
      .command("add <url:string> [name:string]", "Add a bucket manifest from url")
      .action(async (_opts, url, name) => {
        await addBucket(url, name);
      })
      .command("rm <name:string>", "Remove a configured bucket")
      .action(async (_opts, name) => {
        await removeBucket(name);
      })
      .command("remove <name:string>", "Remove a configured bucket")
      .action(async (_opts, name) => {
        await removeBucket(name);
      })
      .command("fetch [name:string]", "Fetch one configured bucket, or all git-backed local buckets")
      .action(async (_opts, name) => {
        await forceBucketUpdate(name);
      })
      .command("apply <app:string> <version:string>", "Apply a discovered version to a local bucket manifest")
      .action(async (_opts, app, version) => {
        try {
          await updateManifestAppVersion(app, version);
        } catch (err) {
          error(`Bucket apply failed: ${app}`);
          console.error(`Reason: ${err instanceof Error ? err.message : String(err)}`);
          Deno.exit(1);
        }
      })
      .command("autoupdate [target:string]", "Apply the newest discovered versions in local buckets, commit and push")
      .option("--dry-run", "Only report which apps would be updated")
      .option("--no-commit", "Write manifest changes without committing them")
      .option("--no-push", "Commit but do not push")
      .action(async (opts, target) => {
        try {
          const failed = await bucketAutoupdate(target, { dryRun: opts.dryRun, commit: opts.commit, push: opts.push });
          if (failed > 0) Deno.exit(1);
        } catch (err) {
          error(`Bucket autoupdate failed${target ? `: ${target}` : ""}`);
          console.error(`Reason: ${err instanceof Error ? err.message : String(err)}`);
          Deno.exit(1);
        }
      })
      .command("discover <app:string>", "Discover available versions for a bucket app without mutating manifests")
      .action(async (_opts, app) => {
        await bucketDiscover(app);
      })
      .command("import <app:string> [version:string]", "Import discovered version records into local saved metadata")
      .action(async (_opts, app, version) => {
        try {
          await bucketImport(app, version);
        } catch (err) {
          error(`Bucket import failed: ${app}`);
          console.error(`Reason: ${err instanceof Error ? err.message : String(err)}`);
          Deno.exit(1);
        }
      })
      .command("ignore <app:string> <version:string>", "Record an intentionally ignored discovered version")
      .option("--reason <reason:string>", "Why this version is ignored")
      .action(async (opts, app, version) => {
        try {
          await bucketIgnore(app, version, opts.reason);
        } catch (err) {
          error(`Bucket ignore failed: ${app}`);
          console.error(`Reason: ${err instanceof Error ? err.message : String(err)}`);
          Deno.exit(1);
        }
      })
      .command("test <app:string>", "Build/install-test a bucket app")
      .option("--approve-rustc-build", "Allow compiling downloaded Rust source with local rustc")
      .action(async (opts, app) => {
        try {
          await bucketTest(app, { approveRustcBuild: opts.approveRustcBuild, suppressOutput: false });
        } catch (err) {
          error(`Bucket test failed: ${app}`);
          console.error(`Reason: ${err instanceof Error ? err.message : String(err)}`);
          Deno.exit(1);
        }
      })
      .command("commit [target:string]", "Commit local bucket metadata changes")
      .option("-m, --message <message:string>", "Commit message")
      .action(async (opts, target) => {
        try {
          await bucketCommit(target, opts.message);
        } catch (err) {
          error(`Bucket commit failed${target ? `: ${target}` : ""}`);
          console.error(`Reason: ${err instanceof Error ? err.message : String(err)}`);
          Deno.exit(1);
        }
      })
      .command("push [name:string]", "Push a local git-backed bucket")
      .action(async (_opts, name) => {
        try {
          await bucketPush(name ?? "main");
        } catch (err) {
          error(`Bucket push failed${name ? `: ${name}` : ""}`);
          console.error(`Reason: ${err instanceof Error ? err.message : String(err)}`);
          Deno.exit(1);
        }
      })
      .command("reset <target:string>", "Reset local bucket manifest changes from git")
      .action(async (_opts, target) => {
        try {
          await bucketReset(target);
        } catch (err) {
          error(`Bucket reset failed: ${target}`);
          console.error(`Reason: ${err instanceof Error ? err.message : String(err)}`);
          Deno.exit(1);
        }
      })
      .command("lint [target:string]", "Validate bucket manifests")
      .action(async (_opts, target) => {
        try {
          await bucketLint(target);
        } catch (err) {
          error(`Bucket lint failed${target ? `: ${target}` : ""}`);
          console.error(`Reason: ${err instanceof Error ? err.message : String(err)}`);
          Deno.exit(1);
        }
      })
      .command("list", "List available buckets")
      .action(async () => {
        await ensureDefaultMainBucket();
        const buckets = await listBuckets();
        for (const b of buckets) console.log(b);
      }),
  )
  .command("list", "List installed apps; use --all to also list bucket catalog apps")
  .option("--full", "Also show app descriptions")
  .option("--installed", "Show only installed apps; kept for compatibility")
  .option("--all", "Show all available apps from configured buckets")
  .action(async (cliOpts) => {
    if (cliOpts.all && cliOpts.installed) {
      error("list: --all and --installed cannot be combined");
      Deno.exit(1);
    }
    await listApps(cliOpts.full ?? false, !cliOpts.all);
  })
  .command("ls", "Alias for list")
  .option("--full", "Also show app descriptions")
  .option("--installed", "Show only installed apps; kept for compatibility")
  .option("--all", "Show all available apps from configured buckets")
  .action(async (cliOpts) => {
    if (cliOpts.all && cliOpts.installed) {
      error("ls: --all and --installed cannot be combined");
      Deno.exit(1);
    }
    await listApps(cliOpts.full ?? false, !cliOpts.all);
  })
  .command("search [query:string]", "Search configured bucket catalog apps")
  .option("--full", "Also show app descriptions")
  .action(async (cliOpts, query) => {
    await listApps(cliOpts.full ?? false, false, query);
  })
  .command("available [query:string]", "List available bucket catalog apps, optionally filtered by query")
  .option("--full", "Also show app descriptions")
  .action(async (cliOpts, query) => {
    await listApps(cliOpts.full ?? false, false, query);
  })
  .command("installed", "List installed apps")
  .option("--full", "Also show app descriptions")
  .action(async (cliOpts) => {
    await listApps(cliOpts.full ?? false, true);
  })
  .command("info <app:string>", "Show installed app provenance and build information")
  .action(async (_opts, app) => {
    try {
      await printAppInfo(app);
    } catch (err) {
      error(`Info failed: ${app}`);
      console.error(`Reason: ${err instanceof Error ? err.message : String(err)}`);
      Deno.exit(1);
    }
  })
  .command("versions <app:string>", "List installed, saved, bucket, and source versions for an app")
  .action(async (_opts, app) => {
    try {
      await printVersions(app);
    } catch (err) {
      error(`Versions failed: ${app}`);
      console.error(`Reason: ${err instanceof Error ? err.message : String(err)}`);
      Deno.exit(1);
    }
  })
  .command("checkver <app:string>", "Check whether an app manifest is current")
  .action(async (_opts, app) => {
    await checkVersion(app);
  })
  .command(
    "config",
    new Command()
      .description("Configure Scoopix")
      .action(function () {
        this.showHelp();
      })
      .command("path [shell:string]", "Configure Scoopix app commands on PATH")
      .option("--remove", "Remove Scoopix app commands from PATH")
      .option("--shell-only", "Only configure shell startup files; on Windows, do not update the Windows user PATH")
      .action(async (opts, shell) => {
        try {
          await configurePath(shell, { shellOnly: opts.shellOnly, remove: opts.remove });
          if (!opts.remove) printCurrentShellActivationHint(shell);
        } catch (err) {
          error("Config path failed");
          console.error(`Reason: ${err instanceof Error ? err.message : String(err)}`);
          Deno.exit(1);
        }
      }),
  )
  .command("system-info", "Show system architecture and distribution")
  .action(async () => {
    console.log("Platform:", Deno.build.os);
    console.log("Arch:", Deno.build.arch);

    try {
      const uname = new Deno.Command("uname", { args: ["-a"] });
      const { stdout } = await uname.output();
      console.log("Uname:", new TextDecoder().decode(stdout).trim());
    } catch {
      console.log("Uname: not available");
    }
  })
  .command("doctor [topic:string]", "Check host compatibility for Scoopix packages")
  .description("Available topics: host")
  .action(async (_opts, topic) => {
    await doctor(topic);
  })
  .parse(Deno.args);
