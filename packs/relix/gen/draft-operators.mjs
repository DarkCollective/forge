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

/* global console, process */

// One-off drafting tool for `operators.json` (RELIX.md section 4.9, WP R2a). It is a dev tool, kept so that the
// draft can be re-derived and compared when Relix moves; it is NOT a generator. `operators.json` is edited by
// hand (help lines, parameter shapes, categories, browser state) and is the source of truth after the first draft.
//
// What it reads, all from a relix-core checkout:
//   - relix-ast  RelNode.java, ConditionalJoinNode.java : the permitted node kinds (the coverage list);
//   - relix-ast  <Kind>.java records                   : the node's components (a starting point for parameters);
//   - relix-ast  Spelling.java                          : glyph -> printed ASCII spelling;
//   - relix-parser Lexer.java                           : the keyword table and the glyph cases (word -> token);
//   - docs/reference/<key>                              : the first lines of each page's "# Syntax:" block.
//
// What it does not know, and the SEED table below states by hand: the word name, the kind of each row and the
// reference page. Those are decisions of RELIX.md section 4, not facts of the source.
//
// Usage: node packs/relix/gen/draft-operators.mjs [path-to-relix-core] > draft.json
//   The path defaults to $RELIX_CORE, then /home/user/darkcollective/relix-core.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const core = process.argv[2] ?? process.env.RELIX_CORE ?? "/home/user/darkcollective/relix-core";
const ast = join(core, "relix-ast/src/main/java/com/darkcollective/relix/ast");
const lexerFile = join(
  core,
  "relix-parser/src/main/java/com/darkcollective/relix/parser/Lexer.java",
);
const refDir = join(core, "docs/reference");
for (const p of [ast, lexerFile, refDir]) {
  if (!existsSync(p)) {
    console.error(
      `draft-operators: ${p} not found; pass the relix-core checkout as the first argument.`,
    );
    process.exit(1);
  }
}
const read = (p) => readFileSync(p, "utf8");

// [word, astClass, arity, token (Lexer TokenType), doc keys]. `token` is the TokenType the word's head lexeme and glyph
// map to; `null` where the form is only a phrase of other tokens (USING join, SAMPLE n ROWS).
const SEED = [
  ["select", "SelectionNode", "unary", "SELECT", ["operators/select.md"]],
  ["project", "ProjectionNode", "unary", "PROJECT", ["operators/project.md"]],
  ["rename", "RenameNode", "unary", "RENAME", ["operators/rename.md"]],
  ["group", "AggregationNode", "unary", "AGGREGATION", ["operators/group.md"]],
  ["sort", "SortNode", "unary", "SORT", ["operators/sort.md"]],
  ["limit", "LimitNode", "unary", "LIMIT", ["operators/limit.md"]],
  ["distinct", "DistinctNode", "unary", "DISTINCT", ["operators/distinct.md"]],
  ["unnest", "UnnestNode", "unary", "UNNEST", ["operators/unnest.md"]],
  ["why", "WhyNode", "unary", "WHY", ["operators/why.md"]],
  ["forall", "UniversalNode", "unary", "FORALL", ["operators/forall.md"]],
  ["closure", "ClosureNode", "unary", "CLOSURE", ["advanced/closure.md"]],
  ["cluster", "ClusterNode", "unary", "CLUSTER", ["advanced/cluster.md"]],
  ["path", "PathNode", "unary", "PATH", ["advanced/path.md"]],
  ["trace", "TraceNode", "unary", "TRACE", ["advanced/trace.md"]],
  ["sample", "SampleNode", "unary", "SAMPLE", ["advanced/sample-bernoulli.md"]],
  ["sample-rows", "ReservoirSampleNode", "unary", "SAMPLE", ["advanced/sample-reservoir.md"]],
  ["shuffle", "ShuffleNode", "unary", "SHUFFLE", ["operators/shuffle.md"]],
  ["roll", "RollNode", "unary", "ROLL", ["operators/roll.md"]],
  ["solve", "SolveNode", "unary", "SOLVE", ["advanced/solve.md"]],
  ["optimize", "OptimizeNode", "unary", "OPTIMIZE", ["advanced/optimize.md"]],
  ["top", "TopKNode", "unary", "TOP", ["advanced/top.md"]],
  ["cover", "CoverNode", "unary", "COVER", ["advanced/cover.md"]],
  ["downsample", "DownsampleNode", "unary", "DOWNSAMPLE", ["advanced/downsample.md"]],
  ["rolling", "WindowNode", "unary", "ROLLING", ["operators/rolling.md"]],
  [
    "window",
    "WindowNode",
    "unary",
    "WINDOW",
    ["operators/window-offset.md", "operators/window-ranking.md"],
  ],
  ["sessionize", "SessionizeNode", "unary", "SESSIONIZE", ["advanced/sessionize.md"]],
  ["pivot", "PivotNode", "unary", "PIVOT", ["operators/pivot.md"]],
  ["unpivot", "UnpivotNode", "unary", "UNPIVOT", ["operators/unpivot.md"]],
  ["tree", "TreeNode", "unary", "TREE", ["operators/tree.md"]],
  ["fix", "FixpointNode", "base-step", "FIX", ["advanced/fix.md"]],
  ["iterate", "IterateNode", "base-step", "ITERATE", ["advanced/iterate.md"]],
  ["join", "NaturalJoinNode", "binary", "NATURAL_JOIN", ["joins/natural-join.md"]],
  ["join-using", "UsingJoinNode", "binary", null, ["joins/using-join.md"]],
  ["theta-join", "ThetaJoinNode", "binary", "THETA_JOIN", ["joins/theta-join.md"]],
  ["left-join", "LeftOuterJoinNode", "binary", "LEFT_OUTER_JOIN", ["joins/left-outer-join.md"]],
  ["right-join", "RightOuterJoinNode", "binary", "RIGHT_OUTER_JOIN", ["joins/right-outer-join.md"]],
  ["full-join", "FullOuterJoinNode", "binary", "FULL_OUTER_JOIN", ["joins/full-outer-join.md"]],
  ["semi-join", "SemiJoinNode", "binary", "SEMI_JOIN", ["joins/semi-join.md"]],
  ["anti-join", "AntiJoinNode", "binary", "ANTI_JOIN", ["joins/anti-join.md"]],
  [
    "universal-semi-join",
    "PairwiseUniversalNode",
    "binary",
    "UNIVERSAL_SEMI_JOIN",
    ["joins/universal-semi-join.md"],
  ],
  ["asof-join", "AsOfJoinNode", "binary", "ASOF_JOIN", ["joins/asof-join.md"]],
  ["interval-join", "IntervalJoinNode", "binary", "IJOIN", ["joins/interval-join.md"]],
  ["lateral", "LateralJoinNode", "binary", "LATERAL", ["joins/lateral-join.md"]],
  ["cross", "ProductNode", "binary", "PRODUCT", ["set-operations/cross.md"]],
  ["union", "UnionNode", "binary", "UNION", ["set-operations/union.md"]],
  ["union-all", "UnionAllNode", "binary", "UNION_ALL", ["set-operations/union-all.md"]],
  ["outer-union", "OuterUnionNode", "binary", "OUTER_UNION", ["set-operations/outer-union.md"]],
  ["difference", "DifferenceNode", "binary", "DIFFERENCE", ["set-operations/difference.md"]],
  ["intersect", "IntersectionNode", "binary", "INTERSECTION", ["set-operations/intersection.md"]],
  ["divide", "DivisionNode", "binary", "DIVISION", ["set-operations/division.md"]],
  [
    "symmetric-difference",
    "SymmetricDifferenceNode",
    "binary",
    "SYMMETRIC_DIFFERENCE",
    ["set-operations/symmetric-difference.md"],
  ],
  ["compose", "CompositionNode", "binary", "COMPOSITION", ["set-operations/composition.md"]],
];

const SLOTS = { unary: ["input"], "base-step": ["base", "step"], binary: ["left", "right"] };

// --- Lexer: lexeme -> token, char -> token --------------------------------------------------------------------------
const lexer = read(lexerFile);
const keywordMap = new Map();
for (const m of lexer.matchAll(/Map\.entry\("([^"]+)",\s*TokenType\.(\w+)\)/g))
  keywordMap.set(m[1], m[2]);
const glyphMap = new Map();
for (const m of lexer.matchAll(/case '(.)' -> token\(TokenType\.(\w+)/g)) glyphMap.set(m[1], m[2]);

// --- Spelling: glyph -> ASCII ---------------------------------------------------------------------------------------
const spelling = read(join(ast, "Spelling.java"));
const ascii = new Map();
for (const m of spelling.matchAll(/Map\.entry\("([^"]+)",\s*"([^"]+)"\)/g)) ascii.set(m[1], m[2]);

// --- Records: components ---------------------------------------------------------------------------------------------
function components(cls) {
  const file = join(ast, `${cls}.java`);
  if (!existsSync(file)) return [];
  const m = /public record \w+\(([\s\S]*?)\)\s*(?:implements|\{)/.exec(read(file));
  if (!m) return [];
  const parts = [];
  let depth = 0;
  let cur = "";
  for (const ch of m[1]) {
    if (ch === "<") depth++;
    if (ch === ">") depth--;
    if (ch === "," && depth === 0) {
      parts.push(cur);
      cur = "";
    } else cur += ch;
  }
  parts.push(cur);
  return parts
    .map((p) => p.trim().replace(/\s+/g, " "))
    .filter(Boolean)
    .map((p) => {
      const i = p.lastIndexOf(" ");
      return { name: p.slice(i + 1), javaType: p.slice(0, i) };
    })
    .filter((c) => !["input", "left", "right", "base", "step", "location"].includes(c.name));
}

function syntaxOf(key) {
  const file = join(refDir, key);
  if (!existsSync(file)) return null;
  const m = /# Syntax:\n([\s\S]*?)\n# /.exec(read(file));
  return m ? m[1].split("\n").slice(0, 3) : null;
}

const rows = SEED.map(([word, astClass, arity, token, docKeys]) => {
  const glyph = token === null ? "⋈" : ([...glyphMap].find(([, t]) => t === token)?.[0] ?? null);
  const lexemes =
    token === null
      ? []
      : [...keywordMap].filter(([, t]) => t === token).map(([k]) => k.toUpperCase());
  const printed = glyph ? ascii.get(glyph) : undefined;
  const keyword = printed ?? lexemes[0] ?? word.toUpperCase();
  return {
    word,
    glyph,
    keyword,
    aliases: lexemes.filter((l) => l !== keyword),
    astClass,
    arity,
    slots: SLOTS[arity],
    sourceComponents: components(astClass),
    docKeys,
    docKeysExist: docKeys.map((k) => existsSync(join(refDir, k))),
    syntax: syntaxOf(docKeys[0]),
  };
});

console.log(JSON.stringify({ rows }, null, 2));
