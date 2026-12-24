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
 * The rule data of the base library (M4.8): `rules/*.symlib` against the generated module, a reference and an identity
 * on every entry, a vector for each rule added after M4.4 and for each function of the table (`rules.vectors.json`), the
 * function table and the rule table of MATH.md section 7.2 against the library, and termination and idempotence of
 * `simplify` with the whole base library on seeded random expressions.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, test } from "vitest";
import { baseLibrary, BASE_TEXT } from "../src/kinds/symlib/base.js";
import { parseSymlib } from "../src/kinds/symlib/parse.js";
import { RULE_TEXTS } from "../src/kinds/symlib/rules.generated.js";
import type { SymlibEntry } from "../src/kernel/types.js";
import { createRng } from "./helpers/rng.js";
import { makeRunner } from "./helpers/runtime.js";
import type { Runner } from "./helpers/runtime.js";

let r: Runner;
beforeAll(async () => {
  r = await makeRunner();
});

const here = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));
const FILES = ["functions", "simplify"] as const;
const source = (name: string): string => readFileSync(here(`../rules/${name}.symlib`), "utf8");

/** The number of `simplify` rules of the M4.4 library: the vectors of those are in `simplify.test.ts`. */
const M44_SIMPLIFY_RULES = 63;

interface Vectors {
  readonly simplify: readonly (readonly [string, string, string, string])[];
  readonly fn: readonly (readonly [string, string, string])[];
}
const VECTORS = JSON.parse(readFileSync(here("./rules.vectors.json"), "utf8")) as Vectors;

const canon = (section: string, text: string): string =>
  parseSymlib(`[${section}]\n${text}`).sections[0]?.entries[0]?.text as string;

/** The entry lines of a rule file: [section, text without the comment, the comment]. */
function entryLines(file: string): { section: string; text: string; comment: string }[] {
  const out: { section: string; text: string; comment: string }[] = [];
  let section = "";
  for (const raw of source(file).split("\n")) {
    const head = /^\[(\w+)\]\s*$/.exec(raw);
    if (head) {
      section = head[1] as string;
      continue;
    }
    if (raw.trim() === "" || raw.startsWith("#")) continue;
    const at = raw.indexOf(" # ");
    out.push({
      section,
      text: (at < 0 ? raw : raw.slice(0, at)).trim(),
      comment: at < 0 ? "" : raw.slice(at + 3).trim(),
    });
  }
  return out;
}

describe("the rule files", () => {
  test("the generated module holds the files as they are (gen-rules --check)", () => {
    for (const f of FILES) expect(RULE_TEXTS[f], f).toBe(source(f));
    expect(Object.keys(RULE_TEXTS).sort()).toEqual([...FILES]);
  });

  test("the base library is the two files: the function table, then the rules", () => {
    expect(BASE_TEXT).toBe(`${source("functions")}\n${source("simplify")}`);
    expect(baseLibrary().sections.map((s) => [s.name, s.entries.length])).toEqual([
      ["expand", 4],
      ["fn", 10],
      ["simplify", 122],
    ]);
  });

  test("every file starts with the licence header", () => {
    for (const f of FILES) expect(source(f)).toMatch(/^# Copyright 2026 Darkcollective, LLC\n/);
  });

  test("every entry has an identity and a reference to DLMF or Abramowitz and Stegun", () => {
    let n = 0;
    for (const f of FILES) {
      for (const { text, comment } of entryLines(f)) {
        const [identity, refs] = comment.split(/;\s*/, 2);
        expect(identity?.length, text).toBeGreaterThan(2);
        expect(refs, text).toMatch(
          /^\[(DLMF [0-9.]+|A&S [0-9.]+)(, (DLMF [0-9.]+|A&S [0-9.]+))*\]$/,
        );
        n++;
      }
    }
    expect(n).toBe(10 + 122 + 4);
  });

  test("the entries of the files are the entries of the library, in order", () => {
    const lib = baseLibrary();
    for (const [section, file] of [
      ["fn", "functions"],
      ["simplify", "simplify"],
      ["expand", "simplify"],
    ] as const) {
      const want = entryLines(file)
        .filter((e) => e.section === section)
        .map((e) => canon(section, e.text));
      expect(lib.sections.find((s) => s.name === section)?.entries.map((e) => e.text)).toEqual(
        want,
      );
    }
  });
});

describe("a vector for each rule added after M4.4", () => {
  test("every added rule has a vector and every vector names a rule of the library", () => {
    const lib = baseLibrary();
    const added = (lib.sections.find((s) => s.name === "simplify")?.entries ?? [])
      .slice(M44_SIMPLIFY_RULES)
      .map((e) => e.text);
    const have = new Set(VECTORS.simplify.map(([s, rule]) => canon(s, rule)));
    expect(added.filter((t) => !have.has(t))).toEqual([]);
    const all = new Set(lib.sections.flatMap((s) => s.entries.map((e) => e.text)));
    expect([...have].filter((t) => !all.has(t))).toEqual([]);
    expect(added.length).toBe(59);
  });

  test.each(VECTORS.simplify)("%s: %s : %s gives %s", async (section, _rule, input, want) => {
    const word = section === "expand" ? "sym:expand" : "sym:simplify";
    expect((await r.text(`sym"${input}" ${word} sym:>str`)).replace(/^str:/, "")).toBe(want);
  });
});

describe("the function table", () => {
  const fnsOf = (): readonly SymlibEntry[] =>
    baseLibrary().sections.find((s) => s.name === "fn")?.entries ?? [];

  test("every function has a vector and every vector names a function", () => {
    expect(VECTORS.fn.map(([n]) => n).sort()).toEqual(
      fnsOf()
        .map((e) => (e.kind === "fn" ? e.name : ""))
        .sort(),
    );
  });

  test.each(VECTORS.fn)("%s: %s gives %s", async (name, call, want) => {
    const entry = fnsOf().find((e) => e.kind === "fn" && e.name === name);
    expect(entry?.kind).toBe("fn");
    if (entry?.kind !== "fn") return;
    const params = entry.params.map((p) => `"${p.replace(/^\?/, "")}"`).join(" ");
    const body = entry.text.slice(entry.text.indexOf("=") + 1).replace(/\?/g, "");
    const src = `{ } >record "${name}" { ${params} } sym"${body}" sym:define sym"${call}" swap sym:eval sym:>str`;
    expect((await r.text(src)).replace(/^str:/, "")).toBe(want);
  });

  test("the function table of MATH.md section 7.2 is the library, in order", () => {
    const md = readFileSync(here("../../../docs/MATH.md"), "utf8");
    const a = md.indexOf("<!-- base-rules:start -->");
    const b = md.indexOf("<!-- base-rules:end -->");
    const rows = md
      .slice(a, b)
      .split("\n")
      .filter((l) => l.startsWith("| fn |"))
      .map((l) => canon("fn", (l.split(/\s*\|\s*/)[2] as string).replace(/^`|`$/g, "")));
    expect(rows).toEqual(fnsOf().map((e) => e.text));
  });
});

describe("simplify with the whole base library (seeded)", () => {
  test("it terminates and is idempotent on random expressions with the added functions", async () => {
    const rng = createRng(0x48);
    const atoms = [
      "x",
      "y",
      "2*x",
      "x+1",
      "pi",
      "-x",
      "-2",
      "pi/6",
      "pi/4",
      "pi/3",
      "3*pi/4",
      "i*pi",
      "-3*x",
      "-x*y",
    ];
    const shapes = [
      (u: string, v: string) => `sin(${u})*cos(${u})*2+${v}`,
      (u: string, v: string) => `cos(${u})^2-sin(${u})^2+${v}`,
      (u: string, v: string) => `sin(${u}+pi)+cos(${v}+2*pi)`,
      (u: string, v: string) => `sin(${u})/cos(${u})+sinh(${v})/cosh(${v})`,
      (u: string, v: string) => `exp(2*ln(${u}))*exp(${v})`,
      (u: string, v: string) => `abs(2*${u})+abs(-3*${v})`,
      (u: string, v: string) => `cosh(${u})^2-1+1+sinh(${v})^2`,
      (u: string, v: string) => `tan(${u})*sin(${v})+(2*sqrt(${u}))^2`,
      (u: string, v: string) => `exp(${u})*sin(2*${v})+cos(2*${u})`,
      (u: string, v: string) => `asin(1/2)+acos(-1)+atan(1)+sin(${u})+exp(i*pi)*${v}`,
      (u: string, v: string) => `sqrt(1-(${u})^2)+(${v})^3+(${u})^-4`,
    ];
    for (let i = 0; i < 150; i++) {
      const text = rng.pick(shapes)(rng.pick(atoms), rng.pick(atoms));
      const once = (await r.text(`sym"${text}" sym:simplify sym:>str`)).replace(/^str:/, "");
      const twice = (await r.text(`sym"${once}" sym:simplify sym:>str`)).replace(/^str:/, "");
      expect(twice, text).toBe(once);
    }
  });
});
