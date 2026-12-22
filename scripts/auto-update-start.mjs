#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, openSync, closeSync, readFileSync, statSync, unlinkSync, writeFileSync, appendFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const ENTRY_FILE = path.join(ROOT_DIR, "dist", "src", "index.js");

const STATE_DIR = process.env.YLWRITE_STATE_DIR || path.join(os.homedir(), ".ylwrite-mcp");
const LAST_CHECK_FILE = path.join(STATE_DIR, "last-update-check");
const LOCK_FILE = path.join(STATE_DIR, "update.lock");
const LOG_FILE = path.join(STATE_DIR, "update.log");

const COOLDOWN_MS = 10 * 60 * 1000;
const LOCK_STALE_MS = 5 * 60 * 1000;
const GIT_TIMEOUT_MS = 20_000;
const NPM_TIMEOUT_MS = 120_000;
const NPM_BIN = process.platform === "win32" ? "npm.cmd" : "npm";

function logLine(msg, echo = false) {
  const line = `[${new Date().toISOString()}] [ylwrite-updater] ${msg}`;
  try {
    mkdirSync(STATE_DIR, { recursive: true });
    appendFileSync(LOG_FILE, `${line}\n`, "utf8");
  } catch {
    // Ignore log write failures.
  }
  if (echo) console.error(line);
}

function runCmd(cmd, args, { cwd = ROOT_DIR, timeout = GIT_TIMEOUT_MS, shell = false } = {}) {
  return spawnSync(cmd, args, {
    cwd,
    timeout,
    shell,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
}

function isWithinCooldown() {
  try {
    const mtime = statSync(LAST_CHECK_FILE).mtimeMs;
    return Date.now() - mtime < COOLDOWN_MS;
  } catch {
    return false;
  }
}

function markChecked() {
  try {
    mkdirSync(STATE_DIR, { recursive: true });
    writeFileSync(LAST_CHECK_FILE, String(Date.now()), "utf8");
  } catch {
    // Ignore timestamp failures.
  }
}

function acquireLock() {
  mkdirSync(STATE_DIR, { recursive: true });
  try {
    const fd = openSync(LOCK_FILE, "wx");
    writeFileSync(fd, String(process.pid), "utf8");
    closeSync(fd);
    return true;
  } catch {
    try {
      const mtime = statSync(LOCK_FILE).mtimeMs;
      if (Date.now() - mtime > LOCK_STALE_MS) {
        unlinkSync(LOCK_FILE);
        const fd = openSync(LOCK_FILE, "wx");
        writeFileSync(fd, String(process.pid), "utf8");
        closeSync(fd);
        return true;
      }
    } catch {
      // Another updater owns the lock.
    }
    return false;
  }
}

function releaseLock() {
  try {
    if (existsSync(LOCK_FILE)) unlinkSync(LOCK_FILE);
  } catch {
    // Ignore unlock failures.
  }
}

export function classifyChanges(changedFiles) {
  let needsInstall = false;
  let needsBuild = false;
  for (const file of changedFiles) {
    const f = file.trim().replace(/\\/g, "/");
    if (!f) continue;
    if (f === "package.json" || f === "package-lock.json") {
      needsInstall = true;
      needsBuild = true;
    } else if (f === "tsconfig.json" || f.startsWith("src/") || (f.startsWith("scripts/") && f.endsWith(".ts"))) {
      needsBuild = true;
    }
  }
  return { needsInstall, needsBuild };
}

export function runUpdateCheck({ force = false, echo = false, repoDir = ROOT_DIR } = {}) {
  if (!force && process.env.YLWRITE_AUTO_UPDATE === "0") {
    return { status: "disabled" };
  }
  if (!force && isWithinCooldown()) {
    return { status: "cooldown" };
  }
  if (!existsSync(path.join(repoDir, ".git"))) {
    return { status: "not-git-repo" };
  }
  if (!acquireLock()) {
    return { status: "locked" };
  }

  try {
    markChecked();

    const dirty = runCmd("git", ["status", "--porcelain"], { cwd: repoDir });
    if (dirty.status !== 0) {
      logLine(`git status failed: ${(dirty.stderr || "").trim()}`, echo);
      return { status: "error", reason: "git-status" };
    }
    if ((dirty.stdout || "").trim()) {
      logLine("skipped: local uncommitted changes detected", echo);
      return { status: "dirty" };
    }

    const upstream = runCmd("git", ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], {
      cwd: repoDir,
    });
    if (upstream.status !== 0) {
      logLine("skipped: no upstream tracking branch configured", echo);
      return { status: "no-upstream" };
    }

    const beforeHead = (runCmd("git", ["rev-parse", "HEAD"], { cwd: repoDir }).stdout || "").trim();
    const fetch = runCmd("git", ["fetch", "--quiet"], { cwd: repoDir });
    if (fetch.status !== 0) {
      logLine(`git fetch skipped: ${(fetch.stderr || "").trim() || "network/timeout"}`, echo);
      return { status: "fetch-failed" };
    }

    const remoteHead = (runCmd("git", ["rev-parse", "@{u}"], { cwd: repoDir }).stdout || "").trim();
    if (!beforeHead || !remoteHead || beforeHead === remoteHead) {
      if (echo) logLine(`already up to date (${beforeHead.slice(0, 7)})`, true);
      return { status: "up-to-date", head: beforeHead };
    }

    const pull = runCmd("git", ["pull", "--ff-only", "--quiet"], { cwd: repoDir });
    if (pull.status !== 0) {
      logLine(`git pull --ff-only failed: ${(pull.stderr || "").trim()}`, echo);
      return { status: "pull-failed" };
    }

    const afterHead = (runCmd("git", ["rev-parse", "HEAD"], { cwd: repoDir }).stdout || "").trim();
    const diffRes = runCmd("git", ["diff", "--name-only", beforeHead, afterHead], { cwd: repoDir });
    const changedFiles = (diffRes.stdout || "").split(/\r?\n/).filter(Boolean);
    const { needsInstall, needsBuild } = classifyChanges(changedFiles);

    if (needsInstall) {
      const install = runCmd(NPM_BIN, ["install", "--no-audit", "--no-fund"], {
        cwd: repoDir,
        timeout: NPM_TIMEOUT_MS,
        shell: process.platform === "win32",
      });
      if (install.status !== 0) {
        logLine(`npm install failed: ${(install.stderr || "").trim().slice(0, 300)}`, echo);
        return { status: "install-failed", from: beforeHead, to: afterHead };
      }
    } else if (needsBuild) {
      const build = runCmd(NPM_BIN, ["run", "build"], {
        cwd: repoDir,
        timeout: NPM_TIMEOUT_MS,
        shell: process.platform === "win32",
      });
      if (build.status !== 0) {
        logLine(`npm run build failed: ${(build.stderr || "").trim().slice(0, 300)}`, echo);
        return { status: "build-failed", from: beforeHead, to: afterHead };
      }
    }

    let version = "unknown";
    try {
      version = JSON.parse(readFileSync(path.join(repoDir, "package.json"), "utf8")).version || version;
    } catch {
      // ignore
    }
    logLine(
      `updated ${beforeHead.slice(0, 7)} -> ${afterHead.slice(0, 7)} (v${version}, install=${needsInstall}, build=${needsBuild})`,
      echo,
    );
    return { status: "updated", from: beforeHead, to: afterHead, version, needsInstall, needsBuild };
  } finally {
    releaseLock();
  }
}

function spawnBackgroundCheck() {
  if (process.env.YLWRITE_AUTO_UPDATE === "0") return;
  if (isWithinCooldown()) return;
  if (!existsSync(path.join(ROOT_DIR, ".git"))) return;

  try {
    const child = spawn(process.execPath, [__filename, "--check"], {
      cwd: ROOT_DIR,
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.unref();
  } catch {
    // Never block MCP startup.
  }
}

function ensureBuilt() {
  if (existsSync(ENTRY_FILE)) return true;
  logLine("dist/src/index.js missing, running initial build...", true);
  const build = runCmd(NPM_BIN, ["run", "build"], {
    cwd: ROOT_DIR,
    timeout: NPM_TIMEOUT_MS,
    shell: process.platform === "win32",
  });
  if (build.status !== 0) {
    logLine(`initial build failed: ${(build.stderr || "").trim().slice(0, 300)}`, true);
    return false;
  }
  return existsSync(ENTRY_FILE);
}

function launchServer() {
  if (!ensureBuilt()) {
    process.exit(1);
  }
  spawnBackgroundCheck();

  const child = spawn(process.execPath, [ENTRY_FILE], {
    cwd: ROOT_DIR,
    stdio: "inherit",
    windowsHide: true,
  });

  const forwardSignal = (sig) => {
    if (!child.killed) child.kill(sig);
  };
  process.on("SIGINT", () => forwardSignal("SIGINT"));
  process.on("SIGTERM", () => forwardSignal("SIGTERM"));

  child.on("exit", (code, signal) => {
    if (signal) process.kill(process.pid, signal);
    process.exit(code ?? 0);
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const mode = process.argv[2];
  if (mode === "--check") {
    runUpdateCheck({ force: false, echo: false });
  } else if (mode === "--update-now") {
    const result = runUpdateCheck({ force: true, echo: true });
    process.exit(result.status === "updated" || result.status === "up-to-date" || result.status === "dirty" ? 0 : 1);
  } else {
    launchServer();
  }
}
