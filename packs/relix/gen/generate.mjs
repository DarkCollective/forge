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

// The generator of the `relix` pack's vocabulary, printer table and help index (RELIX.md section 4.8, WP R2b).
//
//   npm run gen:relix            write the three generated files
//   npm run gen:relix -- --check  regenerate in memory and fail if a committed file differs (CI runs this)
//
// Inputs: packs/relix/gen/operators.json (checked against operators.schema.json), packs/relix/gen/relix-reference.json (the
// Relix reference pages as plain text, written by `npm run gen:relix:reference` from a relix-core source tree; this generator
// never reads that tree, RELIX.md 10.1) and packs/relix/gen/words.fth, the hand-written sources and terminals (RELIX.md
// 3.2, 3.6, 4.8; TOOLKIT T54). Outputs:
//   packs/relix/vocab/relix.fth       one FL word per operator row, plus the words.fth body
//   packs/relix/gen/printer-table.json how each row prints as Relix text (keyword, glyph, parameter order)
//   packs/relix/gen/help-source.json  the index of doc keys to words, and where each word's `doc` and `use-when` came from
//   packs/relix/src/operators.generated.ts  the rows as a typed table, for the primitives (`_node` reads each row's
//                                       children and parameters from it, the printer its spelling)
//
// This is a plain .mjs file rather than .ts because CI runs Node 22, where the repository does not rely on type
// stripping, and no TypeScript runner is a dependency of the repository. `generate.d.mts` declares its exports for the
// type checker.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import prettier from "prettier";
import { firstParagraph } from "./reference.mjs";

const GEN_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(GEN_DIR, "..", "..", "..");

/** The vocabulary file and the generated sidecars, relative to the repository root. */
export const OUTPUTS = Object.freeze({
  vocab: "packs/relix/vocab/relix.fth",
  printer: "packs/relix/gen/printer-table.json",
  help: "packs/relix/gen/help-source.json",
  table: "packs/relix/src/operators.generated.ts",
});

const LICENCE =
  "\\ Copyright 2026 Darkcollective, LLC. Licensed under the Apache License, Version 2.0.";
const GENERATED_LINE =
  "\\ GENERATED from packs/relix/gen/operators.json and packs/relix/gen/words.fth by `npm run gen:relix`. Do not edit.";

const cpLength = (s) => [...s].length;
const jstr = (s) => JSON.stringify(s);
const kebab = (name) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/**
 * An optional parameter without a declared default is written as text whose empty value means "absent": `_node` leaves
 * the parameter out of the node and the printer writes no clause for it (RELIX.md 3.1). Only `expr`, `int`, `num` and
 * `str` parameters can be optional.
 */
export function isTextOptional(p) {
  if (!p.optional || "default" in p) return false;
  if (!["expr", "int", "num", "str"].includes(p.type))
    throw new Error(
      `optional parameter '${p.name}' has the type '${p.type}', which has no absent value`,
    );
  return true;
}

/** The FL type of an operator parameter (RELIX.md 3.1, 5.x); `expr` is `ext{relix-expr}` whatever its shape. */
function paramType(p) {
  // An optional parameter with no default has no value of its own type that means "absent" (a seed of -1 is a seed), so
  // its header says `str` with the empty text as the default, which the FL header grammar allows (LANGUAGE.md 5.4: a
  // default is pushed by the recipe compiler and the UI, never by the VM). A number is text that matches a pattern, and
  // `_node` reads the text back as that number. See `isTextOptional`.
  if (isTextOptional(p)) {
    switch (p.type) {
      case "int":
        // The text is a whole number; a lower bound of 0 or more rules out the sign.
        return p.min !== undefined && p.min >= 0 ? "str[/[0-9]*/]" : "str[/-?[0-9]*/]";
      case "num":
        return "str[/[0-9.]*/]";
      default:
        return "str";
    }
  }
  switch (p.type) {
    case "expr":
      return "ext{relix-expr}";
    case "int":
    case "num": {
      // An exclusive lower bound (solve.within, above 0) has no interval form in the header grammar; it is stated in
      // the parameter help, so only the inclusive bounds are written.
      const lo = p.minExclusive ? undefined : p.min;
      const hi = p.max;
      if (lo === undefined && hi === undefined) return p.type;
      return `${p.type}[${lo ?? ""}..${hi ?? ""}]`;
    }
    case "str":
    case "bool":
      return p.type;
    case "choice":
      return `choice{${p.choices.join("|")}}`;
    default:
      throw new Error(`unknown parameter type '${p.type}' (param '${p.name}')`);
  }
}

/** The FL default literal of a parameter, or undefined when it has none. */
function defaultLiteral(p) {
  if (isTextOptional(p)) return '""';
  if (!("default" in p)) return undefined;
  switch (p.type) {
    case "bool":
      return p.default ? "true" : "false";
    case "int":
    case "num":
      return String(p.default);
    case "str":
      return jstr(p.default);
    case "choice":
      return p.default;
    default:
      throw new Error(`parameter '${p.name}' has a default of an unsupported type`);
  }
}

/** The input items of a row's header and the names its body pushes, in stack order. */
function dataInputs(row) {
  switch (row.arity) {
    case "unary":
      return [{ name: "r", type: "ext{relation}" }];
    case "binary":
      return [
        { name: "left", type: "ext{relation}" },
        { name: "right", type: "ext{relation}" },
      ];
    case "base-step":
      return [
        { name: "base", type: "ext{relation}" },
        { name: "step", type: "ext{relation}" },
      ];
    default:
      throw new Error(`row '${row.word}' has an unknown arity '${row.arity}'`);
  }
}

/** The stack effect of an operator word: relations, then the parameters in table order, then the relation out. */
function operatorEffect(row) {
  const items = [
    ...dataInputs(row).map((i) => `${i.name}:${i.type}`),
    ...row.params.map((p) => {
      const d = defaultLiteral(p);
      return `${kebab(p.name)}:${paramType(p)}${d === undefined ? "" : `=${d}`}`;
    }),
  ];
  return `( ${items.join(" ")} -- ext{relation} )`;
}

/** The locals a body pushes, in the header's order. */
function effectLocals(row) {
  return [...dataInputs(row).map((i) => i.name), ...row.params.map((p) => kebab(p.name))];
}

/** Cuts `text` at the last sentence end that fits in `max` code points; at the last space when there is none. */
export function cutAtSentence(text, max) {
  const cps = [...text];
  if (cps.length <= max) return text;
  const head = cps.slice(0, max).join("");
  const ends = [...head.matchAll(/[.!?](?=\s|$)/g)];
  if (ends.length > 0) {
    const last = ends[ends.length - 1];
    return head.slice(0, last.index + 1);
  }
  return head.slice(0, head.lastIndexOf(" ")).trimEnd();
}

/**
 * The `doc` of a row (RELIX.md 10.2): the first paragraph of the `Description` section of its page, as one line, cut at a
 * sentence end to at most 2,000 code points.
 */
export function docFromPage(page) {
  const description = page.sections.find((s) => s.name === "Description");
  if (description === undefined) throw new Error("the page has no Description section");
  const text = firstParagraph(description.text);
  if (text === "") throw new Error("the Description section is empty");
  return cutAtSentence(text, 2000);
}

/**
 * The `use-when` of a row (RELIX.md 10.2): its question in `operators-by-task.md`, which is already in a question's words, at
 * most 160 code points. A question that is longer is cut at its first colon. A page that no task names has none, and the
 * row's own Forge-written line stands.
 */
export function useWhenFromTasks(tasks) {
  for (const q of tasks ?? []) {
    const one = q.replace(/\s+/g, " ").trim();
    if (cpLength(one) <= 160) return one;
    const colon = one.indexOf(": ");
    if (colon >= 10 && cpLength(one.slice(0, colon)) <= 160) return one.slice(0, colon);
  }
  return undefined;
}

/**
 * The links of a page's `See Also` section, as doc keys of the reference: `[name](path)` with the path resolved against the
 * page's own directory. A link that leaves the reference tree is dropped.
 */
export function seeAlsoKeys(pageKey, page) {
  const section = page.sections.find((s) => s.name === "See Also");
  if (section === undefined) return [];
  const dir = pageKey.split("/").slice(0, -1);
  const keys = [];
  for (const m of section.text.matchAll(/\[[^\]]*\]\(([^)\s#]+)(?:#[^)\s]*)?\)/g)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(m[1])) continue;
    const parts = [...dir];
    let outside = false;
    for (const seg of m[1].split("/")) {
      if (seg === "" || seg === ".") continue;
      if (seg === "..") {
        if (parts.pop() === undefined) outside = true;
      } else parts.push(seg);
    }
    if (!outside) keys.push(parts.join("/"));
  }
  return keys;
}

/**
 * The `see-also` of a row (RELIX.md 10.2): the words of the operator pages that the page's `See Also` section links, in the
 * page's order, once each, without the word itself. A link to a page that is not an operator page (a predicate, a function,
 * a guide) names no word and is left out.
 */
export function seeAlsoFromPage(row, reference) {
  const byKey = new Map();
  for (const [word, keys] of Object.entries(reference.words))
    for (const k of keys) byKey.set(k, [...(byKey.get(k) ?? []), word]);
  const out = [];
  for (const key of row.docKeys) {
    const page = reference.pages[key];
    if (page === undefined) continue;
    for (const k of seeAlsoKeys(key, page))
      for (const w of byKey.get(k) ?? []) if (w !== row.word && !out.includes(w)) out.push(w);
  }
  return out;
}

/**
 * The rows with `help` (the `doc` clause) and `useWhen` taken from the reference where the reference has them. Each row
 * gets `docFrom` and `useWhenFrom` ("reference", or "table" for the Forge-written line) for the help index. A row whose page
 * is not in the reference is an error: every word has a page.
 */
export function resolveRows(rows, reference) {
  const stale = [];
  for (const r of rows) {
    const cited = reference.words[r.word];
    if (JSON.stringify(cited) !== JSON.stringify(r.docKeys)) stale.push(r.word);
  }
  if (stale.length > 0 || Object.keys(reference.words).length !== rows.length) {
    throw new Error(
      `relix-reference.json is out of date with operators.json (${stale.join(", ") || "the set of words"}): run npm run gen:relix:reference`,
    );
  }
  return rows.map((r) => {
    const key = r.docKeys[0];
    const page = reference.pages[key];
    if (page === undefined)
      throw new Error(`row '${r.word}': no page '${key}' in relix-reference.json`);
    const useWhen = useWhenFromTasks(reference.tasks[key]);
    return {
      ...r,
      seeAlso: seeAlsoFromPage(r, reference),
      help: docFromPage(page),
      useWhen: useWhen ?? r.useWhen,
      docFrom: "reference",
      seeAlsoFrom: "reference",
      useWhenFrom: useWhen === undefined ? "table" : "reference",
    };
  });
}

/** The FL word of one operator row: header, doc, category, the body that builds the node, and its META block. */
function operatorWord(row, wordSet) {
  const lines = [];
  lines.push(`: ${row.word} ${operatorEffect(row)}`);
  lines.push(`  ${jstr(row.help)} doc`);
  lines.push(`  ${jstr(row.category)} category`);
  // A primitive has a fixed arity and the words do not, so the values travel in one list and the primitive takes the list
  // and the row (words.fth explains the design).
  lines.push(`  { ${effectLocals(row).join(" ")} } ${jstr(row.word)} relix:_node ;`);
  lines.push("");
  lines.push(`META: ${row.word}`);
  lines.push(`  use-when ${jstr(row.useWhen)} ;`);
  for (const p of row.params) lines.push(`  param ${kebab(p.name)} ${jstr(p.help)} ;`);
  if (row.seeAlso.length > 0) {
    for (const s of row.seeAlso) {
      if (!wordSet.has(s))
        throw new Error(`row '${row.word}': see-also '${s}' is not a word of relix`);
    }
    lines.push(`  see-also ${row.seeAlso.join(" ")} ;`);
  }
  lines.push(";");
  return lines.join("\n");
}

/** Checks the table beyond what the schema says: lengths, unique names and the FL word and parameter names. */
function checkRows(rows) {
  const seen = new Set();
  for (const row of rows) {
    if (seen.has(row.word)) throw new Error(`duplicate word '${row.word}'`);
    seen.add(row.word);
    if (cpLength(row.useWhen) > 160)
      throw new Error(`row '${row.word}': use-when is over 160 code points`);
    if (cpLength(row.help) > 2000)
      throw new Error(`row '${row.word}': help is over 2000 code points`);
    const pnames = new Set(row.params.map((p) => kebab(p.name)));
    if (pnames.size !== row.params.length)
      throw new Error(`row '${row.word}': parameter names collide`);
    for (const n of pnames) {
      if (!/^[a-z][a-z0-9-]*$/.test(n))
        throw new Error(`row '${row.word}': parameter '${n}' is not a pname`);
    }
  }
}

/** The hand-written words file: its licence line is replaced by the generated header, the rest is copied. */
function handWritten(genDir) {
  const text = readFileSync(join(genDir, "words.fth"), "utf8");
  if (!text.startsWith("\\ Copyright 2026 Darkcollective, LLC.")) {
    throw new Error("words.fth must start with the Apache-2.0 header line");
  }
  if (/^\s*IN:/m.test(text))
    throw new Error("words.fth must not name a vocabulary; the generator writes IN: relix");
  return text.slice(text.indexOf("\n") + 1);
}

/** The FL words of the hand-written file: the names every `: name` line defines, in file order. */
export function handWrittenWords(fthBody) {
  return [...fthBody.matchAll(/^: ([^\s]+) \(/gm)].map((m) => m[1]);
}

/**
 * Renders relix.fth: the generated header, `IN: relix`, the hand-written sources and terminals (copied from words.fth),
 * then one word per operator row.
 */
export function renderVocab(rows, fthBody) {
  checkRows(rows);
  const hand = handWrittenWords(fthBody);
  const names = new Set([...rows.map((r) => r.word), ...hand]);
  if (names.size !== rows.length + hand.length) {
    const clash = hand.find((h) => rows.some((r) => r.word === h));
    throw new Error(
      `a hand-written word collides with an operator word${clash ? `: '${clash}'` : ""}`,
    );
  }
  const out = [
    LICENCE,
    GENERATED_LINE,
    "",
    "IN: relix",
    "",
    fthBody.trimEnd(),
    "",
    "\\ ---- The operator words: one per row of operators.json (RELIX.md section 4) ----",
    "",
    rows.map((r) => operatorWord(r, names)).join("\n\n"),
    "",
  ];
  return out.join("\n");
}

/** The printer table: per row, what the printer writes and in which order the parameters go (RELIX.md 4.8, 9.1). */
export function renderPrinter(rows) {
  return {
    generatedFrom: "packs/relix/gen/operators.json",
    generator: "npm run gen:relix",
    rows: rows.map((r) => ({
      word: r.word,
      keyword: r.keyword,
      glyph: r.glyph,
      aliases: r.aliases,
      ...(r.phrases ? { phrases: r.phrases } : {}),
      form: r.form,
      astClass: r.astClass,
      arity: r.arity,
      slots: r.slots,
      ...(r.sides ? { sides: r.sides } : {}),
      ...(r.mirror !== undefined ? { mirror: r.mirror } : {}),
      parameters: r.params.map((p) => ({
        name: kebab(p.name),
        type: p.type,
        ...(p.shape ? { shape: p.shape } : {}),
        ...(p.optional ? { optional: true } : {}),
        ...(p.choices ? { choices: p.choices } : {}),
      })),
    })),
  };
}

/**
 * The operator table as TypeScript, for `src/prims/relix.ts` and the printer: per row the word, its spellings, its arity and
 * its parameters in header order. The pack's code reads this and not the JSON files, which are outside `src/` and so
 * outside the compiled package.
 */
export function renderOperatorsModule(rows) {
  const spec = rows.map((r) => ({
    word: r.word,
    keyword: r.keyword,
    glyph: r.glyph,
    arity: r.arity,
    browser: r.browser?.state ?? "yes",
    params: r.params.map((p) => ({
      name: kebab(p.name),
      type: p.type,
      ...(p.shape ? { shape: p.shape } : {}),
      ...(p.choices ? { choices: p.choices } : {}),
      ...(p.min !== undefined ? { min: p.min } : {}),
      ...(p.max !== undefined ? { max: p.max } : {}),
      ...(p.minExclusive ? { minExclusive: true } : {}),
      ...(isTextOptional(p) ? { optional: true } : {}),
      ...("default" in p ? { default: p.default } : {}),
    })),
  }));
  return [
    "/*",
    " * Copyright 2026 Darkcollective, LLC",
    " *",
    ' * Licensed under the Apache License, Version 2.0 (the "License");',
    " * you may not use this file except in compliance with the License.",
    " * You may obtain a copy of the License at",
    " *",
    " *     http://www.apache.org/licenses/LICENSE-2.0",
    " *",
    " * Unless required by applicable law or agreed to in writing, software",
    ' * distributed under the License is distributed on an "AS IS" BASIS,',
    " * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.",
    " * See the License for the specific language governing permissions and",
    " * limitations under the License.",
    " */",
    "",
    "// GENERATED from packs/relix/gen/operators.json by `npm run gen:relix`. Do not edit.",
    "",
    "export interface OperatorParamSpec {",
    "  readonly name: string;",
    "  readonly type: string;",
    "  readonly shape?: string;",
    "  readonly choices?: readonly string[];",
    "  readonly min?: number;",
    "  readonly max?: number;",
    "  readonly minExclusive?: boolean;",
    "  readonly optional?: boolean;",
    "  readonly default?: string | number | boolean;",
    "}",
    "",
    "export interface OperatorSpec {",
    "  readonly word: string;",
    "  readonly keyword: string;",
    "  readonly glyph: string | null;",
    '  readonly arity: "unary" | "base-step" | "binary";',
    "  readonly browser: string;",
    "  readonly params: readonly OperatorParamSpec[];",
    "}",
    "",
    `export const OPERATORS: readonly OperatorSpec[] = ${JSON.stringify(spec)};`,
    "",
  ].join("\n");
}

/**
 * The help index: doc key to the words that cite it, each word to its doc keys and the source of its `doc` and `use-when`
 * (RELIX.md 10). `reference` is the relix-core version and commit the text was read from.
 */
export function renderHelp(rows, reference) {
  const byDocKey = {};
  for (const r of rows) {
    for (const k of r.docKeys) (byDocKey[k] ??= []).push(r.word);
  }
  const sortedKeys = Object.keys(byDocKey).sort();
  return {
    generatedFrom: "packs/relix/gen/operators.json",
    generator: "npm run gen:relix",
    note: "Index and provenance. The page text is in relix-reference.json (RELIX.md 10.1); doc is the first paragraph of the page's Description, use-when is the page's line in operators-by-task.md or, where it has none, the Forge-written line of the table; see-also is the words of the operator pages that the page's See Also section links.",
    reference,
    byDocKey: Object.fromEntries(sortedKeys.map((k) => [k, byDocKey[k]])),
    byWord: Object.fromEntries(
      rows.map((r) => [
        r.word,
        {
          category: r.category,
          docKeys: r.docKeys,
          doc: r.docFrom,
          useWhen: r.useWhenFrom,
          seeAlso: r.seeAlsoFrom,
        },
      ]),
    ),
  };
}

/** Reads and validates the inputs. Throws with every schema error named. */
export function loadInputs(genDir = GEN_DIR) {
  const table = JSON.parse(readFileSync(join(genDir, "operators.json"), "utf8"));
  const schema = JSON.parse(readFileSync(join(genDir, "operators.schema.json"), "utf8"));
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  const validate = ajv.compile(schema);
  if (!validate(table)) {
    const errs = (validate.errors ?? []).slice(0, 5).map((e) => `${e.instancePath} ${e.message}`);
    throw new Error(`operators.json fails its schema: ${errs.join("; ")}`);
  }
  const fth = handWritten(genDir);
  const reference = JSON.parse(readFileSync(join(genDir, "relix-reference.json"), "utf8"));
  if (reference.format !== 1) throw new Error("relix-reference.json has an unknown format");
  return { rows: resolveRows(table.rows, reference), fth, reference };
}

async function formatTs(text, file) {
  const config = (await prettier.resolveConfig(join(REPO_ROOT, file))) ?? {};
  return prettier.format(text, { ...config, parser: "typescript" });
}

async function formatJson(value, file) {
  const config = (await prettier.resolveConfig(join(REPO_ROOT, file))) ?? {};
  return prettier.format(`${JSON.stringify(value, null, 2)}\n`, { ...config, parser: "json" });
}

/** Everything the generator writes, as a map from repository-relative path to its exact text. */
export async function generate(genDir = GEN_DIR) {
  const { rows, fth, reference } = loadInputs(genDir);
  return new Map([
    [OUTPUTS.vocab, renderVocab(rows, fth)],
    [OUTPUTS.printer, await formatJson(renderPrinter(rows), OUTPUTS.printer)],
    [
      OUTPUTS.help,
      await formatJson(
        renderHelp(rows, {
          name: reference.source.name,
          version: reference.source.version,
          commit: reference.source.commit,
        }),
        OUTPUTS.help,
      ),
    ],
    [OUTPUTS.table, await formatTs(renderOperatorsModule(rows), OUTPUTS.table)],
  ]);
}

/** The outputs that differ from what is on disk (missing counts as different). */
export function staleOutputs(files, root = REPO_ROOT) {
  return [...files.keys()].filter((rel) => {
    const path = join(root, rel);
    return !existsSync(path) || readFileSync(path, "utf8") !== files.get(rel);
  });
}

async function main(argv) {
  const check = argv.includes("--check");
  const files = await generate();
  if (check) {
    const stale = staleOutputs(files);
    if (stale.length > 0) {
      process.stderr.write(
        `gen:relix --check failed: stale generated file(s):\n${stale.map((f) => `  ${f}`).join("\n")}\nRun npm run gen:relix and commit the result.\n`,
      );
      return 1;
    }
    process.stdout.write(`gen:relix --check: ${files.size} generated files are current\n`);
    return 0;
  }
  for (const [rel, text] of files) {
    const path = join(REPO_ROOT, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  process.stdout.write(`gen:relix: wrote ${files.size} files\n`);
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      process.stderr.write(`gen:relix failed: ${e instanceof Error ? e.message : String(e)}\n`);
      process.exitCode = 1;
    },
  );
}
