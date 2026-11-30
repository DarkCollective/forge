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

/*
 * Work package R11: the reference corpus as a conformance suite (RELIX.md section 12.1, RX17).
 *
 * Every `relix` and `relix-invalid` block of the engine's reference, with the page's earlier blocks as context, was run on
 * the JVM with the unpatched engine (`corpus/reference-corpus.json`, imported by `gen/import-corpus.mjs`). This test runs the
 * same scripts through the engine the pack ships, in Node, and compares the answers string for string: rows, order, column
 * names, types and decimal scale; a documented error must be refused with the same message.
 *
 * The gate (T12, RX17):
 *  - at least 95% of the valid, deterministic examples give the identical answer;
 *  - every decimal, date and time, and regex example among them is identical;
 *  - every difference is on `corpus/expected-differences.json`, and every row of that list still differs, so that a fix is
 *    recorded by removing its row and a new difference is a failure until someone decides about it.
 *
 * The pass rate is printed against the thresholds every time the test runs.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, test } from "vitest";
import { loadEngine, resetEngineForTests } from "../src/engine.js";

const dir = fileURLToPath(new URL("./corpus/", import.meta.url));

interface Example {
  readonly id: string;
  readonly valid: boolean;
  readonly script: string;
  readonly jvm: string;
  readonly stable: boolean;
}

interface Difference {
  readonly id: string;
  readonly cause: string;
  readonly status: string;
}

const corpus = JSON.parse(readFileSync(`${dir}reference-corpus.json`, "utf8")) as Example[];
const listed = new Map(
  (
    JSON.parse(readFileSync(`${dir}expected-differences.json`, "utf8")) as {
      differences: Difference[];
    }
  ).differences.map((d) => [d.id, d]),
);

/** The keyword classes of T12: a valid example is in every class its script matches. */
const CLASSES: readonly (readonly [string, RegExp])[] = [
  [
    "decimal",
    /\b(ROUND|CEIL|FLOOR|TRUNC|AVG|STDDEV\w*|VAR\w*|VARIANCE|MEDIAN|PERCENTILE\w*|SQRT|POWER|POW|EXP|LN|LOG\w*|MOD|DIV|CAST|NUMERIC|DECIMAL|SUM)\b|\d\.\d|\s\/\s/i,
  ],
  [
    "date and time",
    /\b(DATE\w*|TIME\w*|YEAR|MONTH|DAY|HOUR|MINUTE|SECOND|INTERVAL|EXTRACT|DATEDIFF|DATEADD|TO_DATE|TO_TIMESTAMP|AGE|WEEK|QUARTER)\b|\d{4}-\d{2}-\d{2}/i,
  ],
  [
    "regex",
    /\b(REGEX\w*|REGEXP\w*|MATCHES|SIMILAR|RLIKE|LIKE|REPLACE|SPLIT\w*|EXTRACT_ALL|REGEXP_\w+)\b|=~|!~/i,
  ],
];

const isOk = (s: string | null): boolean => s !== null && s.startsWith('{"ok":true');

/** What a refusal says, without a Java class name a debug build may prepend: kind, message, line and column. */
function refusal(s: string): unknown[] {
  try {
    const e = (
      JSON.parse(s) as {
        error: { kind?: string; message?: string; line?: number; column?: number };
      }
    ).error;
    return [
      e.kind,
      (e.message ?? "").replace(/^[\w.$]+(Exception|Error): /, ""),
      e.line ?? null,
      e.column ?? null,
    ];
  } catch {
    return [s];
  }
}

type Class =
  | "valid-same"
  | "valid-diff"
  | "invalid-same"
  | "invalid-msgdiff"
  | "invalid-diff"
  | "excluded-jvm-error"
  | "excluded-nondeterministic";

function classify(e: Example, ours: string): Class {
  if (e.valid) {
    if (!isOk(e.jvm)) return "excluded-jvm-error";
    if (!e.stable) return "excluded-nondeterministic";
    return ours === e.jvm ? "valid-same" : "valid-diff";
  }
  if (isOk(ours)) return "invalid-diff";
  return JSON.stringify(refusal(ours)) === JSON.stringify(refusal(e.jvm))
    ? "invalid-same"
    : "invalid-msgdiff";
}

describe("the reference corpus through the pack's engine (RELIX.md section 12.1, RX17)", () => {
  afterAll(() => resetEngineForTests());

  test("the pass rate meets T12 and the differences are exactly the expected list", async () => {
    const engine = await loadEngine();
    const rows = corpus.map((e) => {
      const opened = JSON.parse(engine.open()) as { session: number };
      const ours = engine.run(opened.session, e.script, null);
      engine.close(opened.session);
      return { e, ours, cls: classify(e, ours) };
    });

    const count = (c: Class): number => rows.filter((r) => r.cls === c).length;
    const valid = count("valid-same") + count("valid-diff");
    const invalid = count("invalid-same") + count("invalid-diff") + count("invalid-msgdiff");
    const pct = (100 * count("valid-same")) / valid;

    const classLines: string[] = [];
    const classFailures: string[] = [];
    for (const [name, rx] of CLASSES) {
      const sel = rows.filter((r) => r.cls.startsWith("valid-") && rx.test(r.e.script));
      const same = sel.filter((r) => r.cls === "valid-same").length;
      classLines.push(`  ${name}: ${same}/${sel.length} identical (threshold 100%)`);
      for (const r of sel) if (r.cls !== "valid-same") classFailures.push(`${name}: ${r.e.id}`);
    }
    const differing = rows
      .filter((r) => ["valid-diff", "invalid-diff", "invalid-msgdiff"].includes(r.cls))
      .map((r) => r.e.id)
      .sort();

    // The report: the pass rate against the thresholds of T12.
    console.log(
      [
        `relix conformance (RX17): ${rows.length} examples`,
        `  valid, deterministic: ${count("valid-same")}/${valid} identical = ${pct.toFixed(1)}% (threshold 95%)`,
        `  invalid: ${count("invalid-same")}/${invalid} refused with the same message`,
        `  excluded: ${count("excluded-jvm-error")} the JVM itself refuses, ${count("excluded-nondeterministic")} nondeterministic`,
        ...classLines,
        `  differences: ${differing.length} (${differing.join(", ") || "none"}), listed: ${listed.size}`,
      ].join("\n"),
    );

    const unexpected = differing.filter((id) => !listed.has(id));
    const stale = [...listed.keys()].filter((id) => !differing.includes(id)).sort();
    expect({ unexpected, stale }, "the expected-differences list").toEqual({
      unexpected: [],
      stale: [],
    });
    expect(pct, "pass rate of the valid examples").toBeGreaterThanOrEqual(95);
    expect(classFailures, "decimal, date and time, and regex examples").toEqual([]);
  }, 300_000);

  test("every id of the corpus is unique, and every listed difference names an example of it", () => {
    expect(new Set(corpus.map((e) => e.id)).size).toBe(corpus.length);
    for (const id of listed.keys())
      expect(
        corpus.some((e) => e.id === id),
        id,
      ).toBe(true);
    for (const d of listed.values()) expect(d.cause.length, d.id).toBeGreaterThan(0);
  });
});
