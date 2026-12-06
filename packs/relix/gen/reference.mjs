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

/* global process */

// The extractor of `relix-reference.json` (RELIX.md section 10.1, WP R10).
//
//   npm run gen:relix:reference                       read a relix-core checkout and rewrite relix-reference.json
//   npm run gen:relix:reference -- --core <dir>       the checkout (default: $RELIX_CORE, else /home/user/darkcollective/relix-core)
//
// This is the only step that needs a relix-core checkout. `npm run gen:relix` and its `--check` read the committed
// `relix-reference.json` and never the checkout. The checkout must be the pinned release: the pack's engine version (the
// `externalCode` entry of manifest.json) names the relix-core version, and `PINNED_COMMIT` names its commit.
//
// What it writes, for every doc key that a row of operators.json cites:
//   pages  the page as plain text, split into its `# Name:` / `# Syntax:` / ... sections, in the page's own order. The text
//          is the reference's own, line breaks included; nothing is rewritten (RX16). A line that starts a section is a
//          line `# <Words>:` outside a code fence.
//   tasks  the lines of `operators-by-task.md` that link the page, as the question that the page answers ("in a question's
//          words"): the text before the first arrow, which the generator uses as `use-when`.
//   words  each operator word and the doc keys it cites, so that the page entry of the pack can answer "the pages of this
//          word" from this file alone.
//
// Plain .mjs for the reason generate.mjs is: Node 20 in CI strips no types.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import prettier from "prettier";

const GEN_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(GEN_DIR, "..", "..", "..");

export const REFERENCE_FILE = "packs/relix/gen/relix-reference.json";
export const DEFAULT_CORE = "/home/user/darkcollective/relix-core";
/** The commit of relix-core at `v1.0.0-rc13`, the version the engine of the pack is built against. */
export const PINNED_COMMIT = "1758be6e8f4c959a109c7fc91f5602cf1d8a6a86";
export const PAGES_PATH = "docs/reference";

/** The section lines of a page: `# Name: text`, `# Syntax:`, `# Technical Description:`, and so on. */
const SECTION = /^# ([A-Za-z][A-Za-z ]*):[ \t]*(.*)$/;

/**
 * Splits a page into its sections. A section starts at a line `# <Words>:` that is outside a code fence; its text is
 * everything up to the next such line, with trailing blank space removed and runs of blank lines kept as written.
 * Text before the first section line is an error: a page of this reference starts with `# Name:`.
 */
export function splitPage(text, key) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const sections = [];
  let fence = null;
  for (const line of lines) {
    const m = /^(```+|~~~+)/.exec(line);
    if (m !== null) {
      if (fence === null) fence = m[1][0];
      else if (m[1][0] === fence) fence = null;
    }
    const head = fence === null ? SECTION.exec(line) : null;
    if (head !== null) {
      sections.push({ name: head[1], lines: head[2] === "" ? [] : [head[2]] });
    } else if (sections.length > 0) {
      sections[sections.length - 1].lines.push(line);
    } else if (line.trim() !== "") {
      throw new Error(`${key}: text before the first '# Name:' section`);
    }
  }
  if (sections.length === 0 || sections[0].name !== "Name")
    throw new Error(`${key}: the page does not start with '# Name:'`);
  return sections.map((s) => ({ name: s.name, text: s.lines.join("\n").trim() }));
}

/** The first paragraph of a section, its lines joined with single spaces. */
export function firstParagraph(text) {
  const para = text.split(/\n[ \t]*\n/)[0] ?? "";
  return para.replace(/\s+/g, " ").trim();
}

/**
 * The tasks of `operators-by-task.md`: doc key to the questions that link it. A bullet is a line that starts `- ` and the
 * lines that continue it; its question is the text before the first arrow, and the links between that arrow and the next
 * one (a bullet may name a second page after a second arrow, whose question is not this text) are the pages it answers.
 */
export function readTasks(text) {
  const bullets = [];
  let open = false;
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    if (line.startsWith("- ")) {
      bullets.push(line.slice(2).trim());
      open = true;
    } else if (open && /^\s+\S/.test(line)) {
      bullets[bullets.length - 1] += ` ${line.trim()}`;
    } else {
      open = false;
    }
  }
  const tasks = {};
  for (const b of bullets) {
    const arrow = b.indexOf("→");
    if (arrow < 0) continue;
    const question = b.slice(0, arrow).replace(/\s+/g, " ").trim();
    const rest = b.slice(arrow + 1);
    const second = rest.indexOf("→");
    const answered = second < 0 ? rest : rest.slice(0, second);
    for (const m of answered.matchAll(/\]\(([^)#\s]+\.md)(?:#[^)]*)?\)/g)) {
      const list = (tasks[m[1]] ??= []);
      if (!list.includes(question)) list.push(question);
    }
  }
  return tasks;
}

/** The commit a checkout is at, read from its `.git` files (no git process; an absent checkout is an error). */
export function readCommit(core) {
  const git = join(core, ".git");
  if (!existsSync(git)) throw new Error(`${core} is not a git checkout (no .git)`);
  const head = readFileSync(join(git, "HEAD"), "utf8").trim();
  if (!head.startsWith("ref: ")) return head;
  const ref = head.slice(5);
  const loose = join(git, ref);
  if (existsSync(loose)) return readFileSync(loose, "utf8").trim();
  const packed = existsSync(join(git, "packed-refs"))
    ? readFileSync(join(git, "packed-refs"), "utf8")
    : "";
  const line = packed.split("\n").find((l) => l.endsWith(` ${ref}`));
  if (line === undefined) throw new Error(`cannot read the commit of ${ref} in ${core}`);
  return line.split(" ")[0];
}

/** The relix-core version the pack's engine is built against: the `externalCode` version without its `+web` suffix. */
export function pinnedVersion(root = REPO_ROOT) {
  const manifest = JSON.parse(readFileSync(join(root, "packs/relix/manifest.json"), "utf8"));
  const engine = (manifest.externalCode ?? []).find((e) => e.id === "relix-web");
  if (engine === undefined) throw new Error("manifest.json has no relix-web externalCode entry");
  return engine.version.split("+")[0];
}

/** Builds the reference from a checkout. Pure of the repository except for the pinned version and the operator table. */
export function buildReference(core, rows, version, commit) {
  const base = join(core, PAGES_PATH);
  const keys = [...new Set(rows.flatMap((r) => r.docKeys))].sort();
  const pages = {};
  for (const key of keys) {
    const file = join(base, key);
    if (!existsSync(file)) throw new Error(`${key}: no such page in ${base}`);
    pages[key] = { sections: splitPage(readFileSync(file, "utf8"), key) };
  }
  const allTasks = readTasks(readFileSync(join(base, "operators-by-task.md"), "utf8"));
  const tasks = {};
  for (const key of keys) if (allTasks[key] !== undefined) tasks[key] = allTasks[key];
  const words = {};
  for (const r of rows) words[r.word] = r.docKeys;
  return {
    format: 1,
    source: {
      name: "relix-core",
      repository: "https://github.com/DarkCollective/relix-core",
      version,
      tag: `v${version}`,
      commit,
      path: PAGES_PATH,
      licence: "Apache-2.0",
      copyright: "Copyright 2026 Darkcollective, LLC",
    },
    words,
    tasks,
    pages,
  };
}

async function main(argv) {
  const at = argv.indexOf("--core");
  const core = resolve(at >= 0 ? argv[at + 1] : (process.env.RELIX_CORE ?? DEFAULT_CORE));
  const version = pinnedVersion();
  const commit = readCommit(core);
  if (commit !== PINNED_COMMIT && !argv.includes("--unpinned")) {
    process.stderr.write(
      `gen:relix:reference: ${core} is at ${commit}, not at v${version} (${PINNED_COMMIT}). Check out the tag, or pass --unpinned to write it anyway.\n`,
    );
    return 1;
  }
  const rows = JSON.parse(readFileSync(join(GEN_DIR, "operators.json"), "utf8")).rows;
  const reference = buildReference(core, rows, version, commit);
  const config = (await prettier.resolveConfig(join(REPO_ROOT, REFERENCE_FILE))) ?? {};
  const text = await prettier.format(`${JSON.stringify(reference, null, 2)}\n`, {
    ...config,
    parser: "json",
  });
  writeFileSync(join(REPO_ROOT, REFERENCE_FILE), text);
  process.stdout.write(
    `gen:relix:reference: ${Object.keys(reference.pages).length} pages from relix-core ${version} (${commit.slice(0, 7)}) into ${REFERENCE_FILE}\n`,
  );
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      process.stderr.write(
        `gen:relix:reference failed: ${e instanceof Error ? e.message : String(e)}\n`,
      );
      process.exitCode = 1;
    },
  );
}
