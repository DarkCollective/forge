/*
 * Copyright 2026 Darkcollective, LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// Copies the packs listed in forge-packs.lock.json from the pinned commit of the forge-packs repository into
// packs/<id>. Run it BEFORE `npm ci` / `npm install`: package-lock.json lists the copies as workspaces.
//
//   node scripts/fetch-packs.mjs                  fetch the pinned commit (cache: .forge-packs/) and copy the packs
//   node scripts/fetch-packs.mjs --local <dir>    copy from a local forge-packs working copy (development)
//   node scripts/fetch-packs.mjs --check          exit non-zero if a copy is missing or does not match the pin
//
// The copies are real directories (not symlinks: Vite resolves symlinks to real paths and the chunk attribution keyed
// on `packs/<id>/` would break). They are untracked; packs/.gitignore, generated here, ignores them (and itself).
// Private repository: set FORGE_PACKS_TOKEN (or GITHUB_TOKEN); it is passed to git through the environment and is
// never printed. An empty `packs` list is a no-op.
/* global Buffer, console, process, URL */
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const MARKER = ".forge-packs-commit";
const SKIP = new Set(["node_modules", "dist", "dist-scripts", ".git"]);

function fail(msg) {
  console.error(`fetch-packs: ${msg}`);
  process.exit(1);
}

function parseArgs(argv) {
  const opts = { check: false, local: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--check") opts.check = true;
    else if (argv[i] === "--local") {
      opts.local = argv[++i];
      if (!opts.local) fail("--local needs a path");
    } else fail(`unknown argument '${argv[i]}'`);
  }
  return opts;
}

function readPin() {
  const file = join(root, "forge-packs.lock.json");
  let pin;
  try {
    pin = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    fail(`cannot read forge-packs.lock.json: ${e.message}`);
  }
  if (typeof pin.repo !== "string" || !Array.isArray(pin.packs) || typeof pin.commit !== "string") {
    fail("forge-packs.lock.json must have string 'repo' and 'commit' and an array 'packs'");
  }
  for (const id of pin.packs) {
    if (typeof id !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(id))
      fail(`invalid pack id ${JSON.stringify(id)}`);
  }
  if (new Set(pin.packs).size !== pin.packs.length) fail("duplicate pack id in the pin");
  if (pin.packs.length > 0 && !/^[0-9a-f]{40}$/.test(pin.commit)) {
    fail("'commit' must be a full 40-character lowercase sha");
  }
  return pin;
}

function git(args, opts = {}) {
  const r = spawnSync("git", args, {
    encoding: "utf8",
    env: { ...process.env, ...opts.env },
    cwd: opts.cwd ?? root,
  });
  if (r.status !== 0 && !opts.allowFail) {
    // stderr from git does not contain the token (it travels in the environment), but redact defensively.
    const err = (r.stderr || r.error?.message || "").replaceAll(opts.secret ?? "\0", "***").trim();
    fail(`'git ${args[0]}' failed: ${err}`);
  }
  return r;
}

function isTracked(id) {
  return git(["ls-files", "--", `packs/${id}`]).stdout.trim() !== "";
}

function authEnv() {
  const token = process.env.FORGE_PACKS_TOKEN || process.env.GITHUB_TOKEN;
  if (!token) return { env: {}, secret: undefined };
  const basic = Buffer.from(`x-access-token:${token}`).toString("base64");
  return {
    secret: token,
    env: {
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "http.extraHeader",
      GIT_CONFIG_VALUE_0: `Authorization: Basic ${basic}`,
      GIT_TERMINAL_PROMPT: "0",
    },
  };
}

function fetchPinned(pin) {
  const dir = join(root, ".forge-packs");
  mkdirSync(dir, { recursive: true });
  const { env, secret } = authEnv();
  if (!existsSync(join(dir, ".git"))) git(["init", "-q"], { cwd: dir });
  const head = git(["rev-parse", "HEAD"], { cwd: dir, allowFail: true });
  if (head.status !== 0 || head.stdout.trim() !== pin.commit) {
    console.log(`fetch-packs: fetching ${pin.repo} @ ${pin.commit.slice(0, 12)}`);
    git(["fetch", "-q", "--depth", "1", pin.repo, pin.commit], { cwd: dir, env, secret });
    git(["-c", "advice.detachedHead=false", "checkout", "-q", "--force", "FETCH_HEAD"], {
      cwd: dir,
    });
  }
  const actual = git(["rev-parse", "HEAD"], { cwd: dir }).stdout.trim();
  if (actual !== pin.commit) fail(`checked out ${actual}, but the pin says ${pin.commit}`);
  return dir;
}

function writeIgnore(ids) {
  const lines = [
    "# Generated by scripts/fetch-packs.mjs from forge-packs.lock.json; do not edit.",
    ".gitignore",
  ];
  for (const id of ids) lines.push(`/${id}/`);
  writeFileSync(join(root, "packs", ".gitignore"), lines.join("\n") + "\n");
}

function markerOf(id) {
  const f = join(root, "packs", id, MARKER);
  return existsSync(f) ? readFileSync(f, "utf8").trim() : null;
}

function check(pin) {
  const bad = [];
  for (const id of pin.packs) {
    const m = markerOf(id);
    if (m === null) bad.push(`packs/${id}: missing (run 'npm run packs:fetch')`);
    else if (m.split(/\s+/)[0] !== pin.commit)
      bad.push(`packs/${id}: stale (copy is ${m.slice(0, 12)}, pin is ${pin.commit.slice(0, 12)})`);
  }
  if (bad.length) fail(`out of date:\n  ${bad.join("\n  ")}`);
  console.log(`fetch-packs: ${pin.packs.length} pack(s) match the pin`);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const pin = readPin();
  const packsDir = join(root, "packs");
  if (opts.check) return check(pin);

  // Drop previously fetched copies that left the pin (only dirs carrying our marker, never tracked ones).
  for (const e of existsSync(packsDir) ? readdirSync(packsDir, { withFileTypes: true }) : []) {
    if (
      e.isDirectory() &&
      !pin.packs.includes(e.name) &&
      existsSync(join(packsDir, e.name, MARKER)) &&
      !isTracked(e.name)
    ) {
      rmSync(join(packsDir, e.name), { recursive: true, force: true });
      console.log(`fetch-packs: removed packs/${e.name} (no longer in the pin)`);
    }
  }
  if (pin.packs.length === 0) {
    if (existsSync(packsDir)) writeIgnore([]);
    console.log("fetch-packs: no packs pinned, nothing to do");
    return;
  }
  for (const id of pin.packs) {
    if (isTracked(id))
      fail(
        `packs/${id} is tracked by forge; refusing to overwrite it (remove '${id}' from the pin)`,
      );
  }

  const src = opts.local ? resolve(opts.local) : fetchPinned(pin);
  for (const id of pin.packs) {
    if (!existsSync(join(src, "packs", id))) fail(`${src}/packs/${id} does not exist`);
  }
  for (const id of pin.packs) {
    const dest = join(packsDir, id);
    rmSync(dest, { recursive: true, force: true });
    cpSync(join(src, "packs", id), dest, {
      recursive: true,
      filter: (p) => !SKIP.has(p.split(/[\\/]/).pop()),
    });
    writeFileSync(join(dest, MARKER), pin.commit + (opts.local ? " local" : "") + "\n");
    console.log(`fetch-packs: packs/${id}${opts.local ? " (local copy, unverified)" : ""}`);
  }
  writeIgnore(pin.packs);
}

main();
