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

// Imports the reference corpus of relix-web (RELIX.md section 12.1) as the committed conformance corpus of the pack.
//
//   node packs/relix/gen/import-corpus.mjs <relix-web checkout>
//
// Reads `corpus/jvm.json` (every `relix` and `relix-invalid` block of the engine's reference, each with the page's earlier
// blocks as context, run twice on the JVM with the unpatched engine) and `corpus/probes.json` with `probes-jvm.json` (the
// extra probes of R0: variance, hashes and wide decimals). Writes `packs/relix/test/corpus/reference-corpus.json`: per
// example its id, whether it is valid, the script, the JVM answer, and whether the two JVM runs agreed. The test of
// `packs/relix/test/conformance.test.ts` runs every script through the engine of the pack and compares.

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import prettier from "prettier";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const OUT = "packs/relix/test/corpus/reference-corpus.json";

async function main(argv) {
  const src = argv[0];
  if (src === undefined) {
    process.stderr.write("usage: node packs/relix/gen/import-corpus.mjs <relix-web checkout>\n");
    return 2;
  }
  const read = (name) => JSON.parse(readFileSync(join(src, "corpus", name), "utf8"));
  const examples = read("jvm.json").map((e) => ({
    id: e.id,
    valid: e.kind === "valid",
    script: e.script,
    jvm: e.jvm,
    stable: e.jvm === e.jvm2,
  }));
  const probes = read("probes.json");
  const probeAnswers = read("probes-jvm.json");
  probes.forEach((script, i) =>
    examples.push({
      id: `probes#${i + 1}`,
      valid: true,
      script,
      jvm: probeAnswers[i],
      stable: true,
    }),
  );
  const file = join(REPO_ROOT, OUT);
  const config = (await prettier.resolveConfig(file)) ?? {};
  const text = await prettier.format(`${JSON.stringify(examples, null, 2)}\n`, {
    ...config,
    parser: "json",
  });
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  process.stdout.write(`import-corpus: ${examples.length} examples written to ${OUT}\n`);
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (e) => {
    process.stderr.write(`import-corpus failed: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exitCode = 1;
  },
);
