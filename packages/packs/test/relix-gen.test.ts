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
// The generator of the relix pack's vocabulary (RELIX.md 4.8, WP R2b) and the round-trip test of RELIX.md 12.2.
//
// The generator is plain JavaScript (packs/relix/gen/generate.mjs), so it is imported here through its declarations.
// What is checked: the committed output is current; relix.fth holds one word per operator row plus the hand-written
// sources and terminals, and no other; each row maps to exactly one word and each word back to one row; the parameter
// order of a word's header is the order the printer table gives; every header is read by the FL header grammar; the
// META clauses name the header's parameters; and the whole file passes the FL reader. The engine round trip of 12.2
// (print a sample node, parse it, print again) needs the engine and the `_node` primitive, which R3 supplies, so it is
// not here.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { isReservedWord, isWordName, parseHeader, read } from "@forge/lang";
import {
  OUTPUTS,
  generate,
  handWrittenWords,
  isTextOptional,
  loadInputs,
  renderHelp,
  renderPrinter,
  staleOutputs,
} from "../../../packs/relix/gen/generate.mjs";
import type { OperatorRow } from "../../../packs/relix/gen/generate.mjs";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const readRepo = (rel: string): string => readFileSync(join(repoRoot, rel), "utf8");

/** The hand-written sources and terminals of words.fth (RELIX.md 3.2 and 3.6), which are not operator rows. */
const HAND_WORDS = [
  "input",
  "from",
  "inline",
  "generate",
  "unit",
  "empty",
  "recur",
  "run",
  "explain",
  "optimized",
  "schema",
  ">text",
  "parse",
];

interface WordDef {
  readonly name: string;
  readonly inputs: readonly string[];
  readonly header: string;
  readonly body: string;
  readonly metaParams: readonly string[];
  readonly seeAlso: readonly string[];
}

/** Splits relix.fth into its word definitions: the header line, the body line and the META block of each word. */
function wordsOf(vocab: string): WordDef[] {
  const lines = vocab.split("\n");
  const defs: WordDef[] = [];
  lines.forEach((line, i) => {
    const m = /^: (\S+) \((.*) -- (.*) \)$/.exec(line);
    if (m === null) return;
    const name = m[1] as string;
    const headerItems = (m[2] as string).trim();
    // Every word has the same layout: header, doc, category, body. The generator writes nothing else before the META.
    const body = lines[i + 3] ?? "";
    const metaAt = lines.findIndex((l) => l === `META: ${name}`);
    const meta = metaAt < 0 ? [] : lines.slice(metaAt + 1, lines.indexOf(";", metaAt));
    const metaParams = meta
      .map((l) => /^\s+param (\S+) "/.exec(l)?.[1])
      .filter((x): x is string => x !== undefined);
    const seeLine = meta.find((l) => /^\s+see-also /.test(l));
    const seeAlso =
      seeLine === undefined
        ? []
        : seeLine
            .trim()
            .replace(/^see-also /, "")
            .replace(/ ;$/, "")
            .split(" ")
            .filter((x) => x !== "");
    const inputs = headerItems === "" ? [] : headerItems.split(" ").filter((x) => x !== "");
    defs.push({
      name,
      inputs: inputs.map((s) => s.split(":")[0] as string),
      header: `${headerItems} -- ${m[3]}`,
      body: body.trim(),
      metaParams,
      seeAlso,
    });
  });
  return defs;
}

describe("packs/relix: the generator", () => {
  test("the committed generated files are current (gen:relix --check)", async () => {
    const files = await generate();
    expect(staleOutputs(files, repoRoot)).toEqual([]);
  });

  test("the operator table has 52 rows: 29 unary, 2 base-step and 21 binary", () => {
    const { rows } = loadInputs();
    expect(rows).toHaveLength(52);
    const byArity = (a: OperatorRow["arity"]) => rows.filter((r) => r.arity === a).length;
    expect([byArity("unary"), byArity("base-step"), byArity("binary")]).toEqual([29, 2, 21]);
  });

  test("the words.fth body is copied in verbatim after the generated header", () => {
    const vocab = readRepo(OUTPUTS.vocab);
    const { fth } = loadInputs();
    expect(vocab.startsWith("\\ Copyright 2026 Darkcollective, LLC.")).toBe(true);
    expect(vocab).toContain("IN: relix\n");
    expect(vocab).toContain(fth.trimEnd());
    expect(handWrittenWords(fth).sort()).toEqual([...HAND_WORDS].sort());
  });
});

describe("packs/relix: the round trip (RELIX.md 12.2)", () => {
  const vocab = readRepo(OUTPUTS.vocab);
  const { rows } = loadInputs();
  const defs = wordsOf(vocab);
  const printer = renderPrinter(rows) as {
    rows: { word: string; slots: string[]; parameters: { name: string }[] }[];
  };

  test("relix.fth has one word per operator row and per hand-written word, and no others", () => {
    const names = defs.map((d) => d.name);
    expect(names).toHaveLength(rows.length + HAND_WORDS.length);
    expect(new Set(names).size).toBe(names.length);
    expect(names.filter((n) => HAND_WORDS.includes(n)).sort()).toEqual([...HAND_WORDS].sort());
    expect(names.filter((n) => rows.some((r) => r.word === n)).sort()).toEqual(
      rows.map((r) => r.word).sort(),
    );
  });

  test("each operator row maps to exactly one word, and each word back to one row", () => {
    // The body of an operator word is `{ <locals> } "<word>" relix:_node ;`: its string is the row it builds.
    const built = defs
      .filter((d) => d.body.endsWith("_node ;"))
      .map((d) => /"([^"]+)" relix:_node ;$/.exec(d.body)?.[1]);
    expect(built.every((b) => b !== undefined)).toBe(true);
    expect([...built].sort()).toEqual(rows.map((r) => r.word).sort());
    // and the printer table lists the same rows, once each, in the table's order
    expect(printer.rows.map((r) => r.word)).toEqual(rows.map((r) => r.word));
  });

  test("the parameter order of each word is the order its printer entry gives", () => {
    for (const row of rows) {
      const def = defs.find((d) => d.name === row.word);
      expect(def, row.word).toBeDefined();
      const headerNames = def!.inputs.slice(row.slots.length);
      const printed = printer.rows.find((p) => p.word === row.word)!;
      expect(headerNames, row.word).toEqual(printed.parameters.map((p) => p.name));
      expect(def!.inputs.slice(0, row.slots.length), row.word).toEqual(
        row.arity === "unary"
          ? ["r"]
          : row.arity === "binary"
            ? ["left", "right"]
            : ["base", "step"],
      );
      expect(printed.slots).toEqual(row.slots);
    }
  });

  test("every header is read by the FL header grammar, strict as a public word's", () => {
    for (const def of defs) {
      const effect = parseHeader(def.header, { offset: 0, line: 1, col: 1 }, "strict");
      expect(effect.inputs.length, def.name).toBeGreaterThanOrEqual(1);
      expect(effect.outputs.length, def.name).toBeGreaterThanOrEqual(1);
    }
  });

  test("an optional parameter without a default is text whose default is empty, which means absent", () => {
    const optional = rows.flatMap((r) =>
      r.params.filter((p) => isTextOptional(p)).map((p) => ({ row: r.word, p })),
    );
    expect(optional).toHaveLength(25);
    for (const { row, p } of optional) {
      const def = defs.find((d) => d.name === row)!;
      const effect = parseHeader(def.header, { offset: 0, line: 1, col: 1 }, "strict");
      const slot = effect.inputs.find(
        (i) => i.name === p.name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`),
      );
      expect(slot?.type, `${row}.${p.name}`).toBe("str");
      expect(slot?.default, `${row}.${p.name}`).toBe("");
    }
  });

  test("every META block names the header's parameters", () => {
    for (const row of rows) {
      const def = defs.find((d) => d.name === row.word)!;
      // An operator's first inputs are its relations (one for unary, two for binary and base-step); the rest are parameters.
      expect(def.metaParams, row.word).toEqual(def.inputs.slice(row.slots.length));
    }
    for (const word of HAND_WORDS) {
      const def = defs.find((d) => d.name === word)!;
      // A source's first input is its data input (`any`, the table it lifts, or for parse the text), which has no param help.
      expect(def.metaParams, word).toEqual(def.inputs.slice(1));
    }
  });

  test("every see-also names a word of the vocabulary", () => {
    const names = new Set(defs.map((d) => d.name));
    for (const def of defs)
      for (const s of def.seeAlso) expect(names.has(s), `${def.name} -> ${s}`).toBe(true);
  });

  test("every word name is a valid FL word name and not a reserved word", () => {
    for (const def of defs) {
      expect(isWordName(def.name), def.name).toBe(true);
      expect(isReservedWord(def.name), def.name).toBe(false);
    }
  });

  test("the FL reader reads the whole file", () => {
    expect(() => read(vocab)).not.toThrow();
  });

  test("the help index covers every operator row under its doc keys", () => {
    const help = renderHelp(rows) as {
      byDocKey: Record<string, string[]>;
      byWord: Record<string, { docKeys: string[] }>;
    };
    for (const row of rows) {
      for (const k of row.docKeys) expect(help.byDocKey[k], k).toContain(row.word);
      expect(help.byWord[row.word]?.docKeys).toEqual(row.docKeys);
    }
  });
});
