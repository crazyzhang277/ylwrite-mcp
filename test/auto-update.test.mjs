import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { classifyChanges, runUpdateCheck } from "../scripts/auto-update-start.mjs";

test("auto-update classifyChanges detects install vs build vs docs-only changes", () => {
  assert.deepEqual(classifyChanges(["README.md", "skills/ylwrite/SKILL.md"]), {
    needsInstall: false,
    needsBuild: false,
  });
  assert.deepEqual(classifyChanges(["src/client.ts"]), {
    needsInstall: false,
    needsBuild: true,
  });
  assert.deepEqual(classifyChanges(["scripts/login-capture.ts"]), {
    needsInstall: false,
    needsBuild: true,
  });
  assert.deepEqual(classifyChanges(["scripts/auto-update-start.mjs"]), {
    needsInstall: false,
    needsBuild: false,
  });
  assert.deepEqual(classifyChanges(["package-lock.json", "README.md"]), {
    needsInstall: true,
    needsBuild: true,
  });
});

test("auto-update runUpdateCheck pulls fast-forward commits and skips dirty repos", async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), "ylwrite-upd-"));
  const bare = path.join(tmp, "origin.git");
  const workA = path.join(tmp, "a");
  const workB = path.join(tmp, "b");
  const git = (args, cwd) => {
    const r = spawnSync("git", args, { cwd, encoding: "utf8" });
    assert.equal(r.status, 0, `git ${args.join(" ")} failed: ${r.stderr}`);
  };

  try {
    git(["init", "--bare", "-b", "main", bare], tmp);
    git(["clone", bare, workA], tmp);
    git(["config", "user.email", "test@example.com"], workA);
    git(["config", "user.name", "test"], workA);
    await writeFile(path.join(workA, "README.md"), "v1\n", "utf8");
    await writeFile(path.join(workA, "package.json"), '{"version":"0.4.0"}\n', "utf8");
    git(["add", "-A"], workA);
    git(["commit", "-m", "init"], workA);
    git(["push", "-u", "origin", "main"], workA);

    git(["clone", bare, workB], tmp);

    await writeFile(path.join(workA, "README.md"), "v2\n", "utf8");
    git(["add", "README.md"], workA);
    git(["commit", "-m", "bump docs"], workA);
    git(["push"], workA);

    // Dirty repo must be skipped cleanly.
    await writeFile(path.join(workB, "README.md"), "local-edit\n", "utf8");
    const dirtyRes = runUpdateCheck({ force: true, repoDir: workB });
    assert.equal(dirtyRes.status, "dirty");

    // Clean repo fast-forwards cleanly without invoking npm.
    git(["checkout", "--", "README.md"], workB);
    const updatedRes = runUpdateCheck({ force: true, repoDir: workB });
    assert.equal(updatedRes.status, "updated");
    assert.equal(updatedRes.needsInstall, false);
    assert.equal(updatedRes.needsBuild, false);

    // Re-running returns up-to-date.
    const sameRes = runUpdateCheck({ force: true, repoDir: workB });
    assert.equal(sameRes.status, "up-to-date");
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});
