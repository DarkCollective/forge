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

// GENERATED from packs/relix/gen/operators.json by `npm run gen:relix`. Do not edit.

export interface OperatorParamSpec {
  readonly name: string;
  readonly type: string;
  readonly shape?: string;
  readonly choices?: readonly string[];
  readonly min?: number;
  readonly max?: number;
  readonly minExclusive?: boolean;
  readonly optional?: boolean;
  readonly default?: string | number | boolean;
}

export interface OperatorSpec {
  readonly word: string;
  readonly keyword: string;
  readonly glyph: string | null;
  readonly arity: "unary" | "base-step" | "binary";
  readonly browser: string;
  readonly params: readonly OperatorParamSpec[];
}

export const OPERATORS: readonly OperatorSpec[] = [
  {
    word: "select",
    keyword: "SELECT",
    glyph: "σ",
    arity: "unary",
    browser: "yes",
    params: [{ name: "cond", type: "expr", shape: "cond" }],
  },
  {
    word: "project",
    keyword: "PROJECT",
    glyph: "π",
    arity: "unary",
    browser: "yes",
    params: [{ name: "columns", type: "expr", shape: "proj" }],
  },
  {
    word: "rename",
    keyword: "RENAME",
    glyph: "ρ",
    arity: "unary",
    browser: "yes",
    params: [{ name: "spec", type: "expr", shape: "rename" }],
  },
  {
    word: "group",
    keyword: "GROUP",
    glyph: "γ",
    arity: "unary",
    browser: "yes",
    params: [{ name: "spec", type: "expr", shape: "group" }],
  },
  {
    word: "sort",
    keyword: "SORT",
    glyph: "τ",
    arity: "unary",
    browser: "yes",
    params: [{ name: "keys", type: "expr", shape: "sort" }],
  },
  {
    word: "limit",
    keyword: "LIMIT",
    glyph: "λ",
    arity: "unary",
    browser: "yes",
    params: [
      { name: "count", type: "int", min: 0 },
      { name: "offset", type: "int", min: 0, default: 0 },
      { name: "ties", type: "bool", default: false },
    ],
  },
  { word: "distinct", keyword: "DISTINCT", glyph: "δ", arity: "unary", browser: "yes", params: [] },
  {
    word: "unnest",
    keyword: "UNNEST",
    glyph: "μ",
    arity: "unary",
    browser: "yes",
    params: [
      { name: "column", type: "str" },
      { name: "ordinality", type: "str", default: "" },
    ],
  },
  { word: "why", keyword: "WHY", glyph: "ω", arity: "unary", browser: "yes", params: [] },
  {
    word: "forall",
    keyword: "FORALL",
    glyph: "∀",
    arity: "unary",
    browser: "yes",
    params: [
      { name: "keys", type: "expr", shape: "cols" },
      { name: "cond", type: "expr", shape: "cond" },
    ],
  },
  {
    word: "closure",
    keyword: "CLOSURE",
    glyph: "⁺",
    arity: "unary",
    browser: "yes",
    params: [
      { name: "from", type: "str" },
      { name: "to", type: "str" },
      { name: "reflexive", type: "bool", default: false },
      { name: "undirected", type: "bool", default: false },
    ],
  },
  {
    word: "cluster",
    keyword: "CLUSTER",
    glyph: null,
    arity: "unary",
    browser: "yes",
    params: [
      { name: "from", type: "str" },
      { name: "to", type: "str" },
      { name: "label", type: "str" },
    ],
  },
  {
    word: "path",
    keyword: "PATH",
    glyph: null,
    arity: "unary",
    browser: "yes",
    params: [
      { name: "from", type: "str" },
      { name: "to", type: "str" },
      { name: "undirected", type: "bool", default: false },
      { name: "min-hops", type: "int", min: 1, default: 1 },
      { name: "max-hops", type: "int", min: 1 },
      { name: "depth", type: "str" },
    ],
  },
  {
    word: "trace",
    keyword: "TRACE",
    glyph: null,
    arity: "unary",
    browser: "yes",
    params: [
      { name: "from", type: "str" },
      { name: "to", type: "str" },
      { name: "undirected", type: "bool", default: false },
      { name: "weight", type: "str" },
      { name: "sense", type: "choice", choices: ["minimize", "maximize"] },
      { name: "path", type: "str" },
    ],
  },
  {
    word: "sample",
    keyword: "SAMPLE",
    glyph: null,
    arity: "unary",
    browser: "yes-seed",
    params: [
      { name: "probability", type: "num", min: 0, max: 1 },
      { name: "seed", type: "int", min: 0, optional: true },
    ],
  },
  {
    word: "sample-rows",
    keyword: "SAMPLE",
    glyph: null,
    arity: "unary",
    browser: "yes-seed",
    params: [
      { name: "count", type: "int", min: 0 },
      { name: "seed", type: "int", min: 0, optional: true },
    ],
  },
  {
    word: "shuffle",
    keyword: "SHUFFLE",
    glyph: null,
    arity: "unary",
    browser: "yes-seed",
    params: [{ name: "seed", type: "int", min: 0, optional: true }],
  },
  {
    word: "roll",
    keyword: "ROLL",
    glyph: null,
    arity: "unary",
    browser: "yes-seed",
    params: [
      { name: "weight", type: "expr", shape: "operand", optional: true },
      { name: "seed", type: "int", min: 0, optional: true },
    ],
  },
  {
    word: "solve",
    keyword: "SOLVE",
    glyph: null,
    arity: "unary",
    browser: "yes",
    params: [
      { name: "equations", type: "expr", shape: "equations" },
      { name: "per", type: "expr", shape: "cols", optional: true },
      { name: "within", type: "num", min: 0, minExclusive: true, optional: true },
      { name: "max-rounds", type: "int", min: 1, optional: true },
      { name: "start", type: "expr", shape: "starts", optional: true },
    ],
  },
  {
    word: "optimize",
    keyword: "OPTIMIZE",
    glyph: null,
    arity: "unary",
    browser: "no",
    params: [{ name: "spec", type: "expr", shape: "optimize" }],
  },
  {
    word: "top",
    keyword: "TOP",
    glyph: null,
    arity: "unary",
    browser: "yes",
    params: [
      { name: "count", type: "int", min: 0 },
      { name: "offset", type: "int", min: 0, default: 0 },
      { name: "ties", type: "bool", default: false },
      { name: "keys", type: "expr", shape: "sort" },
      { name: "per", type: "expr", shape: "cols", optional: true },
    ],
  },
  {
    word: "cover",
    keyword: "COVER",
    glyph: null,
    arity: "unary",
    browser: "partial",
    params: [
      { name: "strength", type: "int", min: 1 },
      { name: "exact", type: "bool", default: false },
    ],
  },
  {
    word: "downsample",
    keyword: "DOWNSAMPLE",
    glyph: null,
    arity: "unary",
    browser: "yes",
    params: [
      { name: "timestamp", type: "str" },
      { name: "interval", type: "str" },
      { name: "function", type: "choice", choices: ["avg", "sum", "min", "max", "count"] },
      { name: "per", type: "expr", shape: "cols", optional: true },
      { name: "rows", type: "int", min: 1, optional: true },
    ],
  },
  {
    word: "rolling",
    keyword: "ROLLING",
    glyph: null,
    arity: "unary",
    browser: "yes",
    params: [
      { name: "aggregate", type: "expr", shape: "agg-call" },
      { name: "frame", type: "expr", shape: "frame" },
      { name: "sort", type: "expr", shape: "sort", optional: true },
      { name: "per", type: "expr", shape: "cols", optional: true },
      { name: "as", type: "str" },
    ],
  },
  {
    word: "window",
    keyword: "WINDOW",
    glyph: null,
    arity: "unary",
    browser: "yes",
    params: [
      { name: "function", type: "expr", shape: "window-fn" },
      { name: "frame", type: "expr", shape: "frame", optional: true },
      { name: "sort", type: "expr", shape: "sort" },
      { name: "per", type: "expr", shape: "cols", optional: true },
      { name: "as", type: "str" },
    ],
  },
  {
    word: "sessionize",
    keyword: "SESSIONIZE",
    glyph: null,
    arity: "unary",
    browser: "yes",
    params: [
      { name: "order", type: "str" },
      { name: "gap", type: "expr", shape: "operand" },
      { name: "per", type: "expr", shape: "cols", optional: true },
      { name: "as", type: "str" },
    ],
  },
  {
    word: "pivot",
    keyword: "PIVOT",
    glyph: null,
    arity: "unary",
    browser: "yes",
    params: [
      { name: "value", type: "str" },
      { name: "by", type: "str" },
      { name: "per", type: "expr", shape: "cols", optional: true },
    ],
  },
  {
    word: "unpivot",
    keyword: "UNPIVOT",
    glyph: null,
    arity: "unary",
    browser: "yes",
    params: [
      { name: "columns", type: "expr", shape: "cols" },
      { name: "name", type: "str" },
      { name: "value", type: "str" },
    ],
  },
  {
    word: "tree",
    keyword: "TREE",
    glyph: null,
    arity: "unary",
    browser: "yes",
    params: [
      { name: "key", type: "str" },
      { name: "parent", type: "str" },
      { name: "order", type: "expr", shape: "sort", optional: true },
      { name: "children", type: "str" },
    ],
  },
  {
    word: "fix",
    keyword: "FIX",
    glyph: null,
    arity: "base-step",
    browser: "yes",
    params: [{ name: "name", type: "str" }],
  },
  {
    word: "iterate",
    keyword: "ITERATE",
    glyph: null,
    arity: "base-step",
    browser: "yes",
    params: [
      { name: "name", type: "str" },
      { name: "rounds", type: "int", min: 0, optional: true },
      {
        name: "until",
        type: "choice",
        choices: ["rounds", "stable", "converged"],
        default: "rounds",
      },
      { name: "max", type: "int", min: 1, optional: true },
      { name: "within", type: "num", optional: true },
      { name: "columns", type: "expr", shape: "cols", optional: true },
      { name: "per", type: "expr", shape: "cols", optional: true },
    ],
  },
  { word: "join", keyword: "JOIN", glyph: "⋈", arity: "binary", browser: "yes", params: [] },
  {
    word: "join-using",
    keyword: "JOIN",
    glyph: "⋈",
    arity: "binary",
    browser: "yes",
    params: [
      {
        name: "kind",
        type: "choice",
        choices: ["inner", "left", "right", "full"],
        default: "inner",
      },
      { name: "columns", type: "expr", shape: "cols" },
    ],
  },
  {
    word: "theta-join",
    keyword: "><",
    glyph: "⨝",
    arity: "binary",
    browser: "yes",
    params: [{ name: "on", type: "expr", shape: "cond" }],
  },
  {
    word: "left-join",
    keyword: "|><",
    glyph: "⟕",
    arity: "binary",
    browser: "yes",
    params: [{ name: "on", type: "expr", shape: "cond" }],
  },
  {
    word: "right-join",
    keyword: "><|",
    glyph: "⟖",
    arity: "binary",
    browser: "yes",
    params: [{ name: "on", type: "expr", shape: "cond" }],
  },
  {
    word: "full-join",
    keyword: "|><|",
    glyph: "⟗",
    arity: "binary",
    browser: "yes",
    params: [{ name: "on", type: "expr", shape: "cond" }],
  },
  {
    word: "semi-join",
    keyword: "SEMI",
    glyph: "⋉",
    arity: "binary",
    browser: "yes",
    params: [{ name: "on", type: "expr", shape: "cond" }],
  },
  {
    word: "anti-join",
    keyword: "ANTI",
    glyph: "▷",
    arity: "binary",
    browser: "yes",
    params: [{ name: "on", type: "expr", shape: "cond" }],
  },
  {
    word: "universal-semi-join",
    keyword: "USEMI",
    glyph: null,
    arity: "binary",
    browser: "yes",
    params: [{ name: "on", type: "expr", shape: "cond" }],
  },
  {
    word: "asof-join",
    keyword: "ASOF",
    glyph: null,
    arity: "binary",
    browser: "yes",
    params: [
      { name: "on", type: "expr", shape: "cond" },
      { name: "inner", type: "bool", default: false },
      { name: "within", type: "expr", shape: "operand", optional: true },
      { name: "ties", type: "choice", choices: ["first", "last"], default: "last" },
    ],
  },
  {
    word: "interval-join",
    keyword: "IJOIN",
    glyph: null,
    arity: "binary",
    browser: "yes",
    params: [
      {
        name: "relation",
        type: "choice",
        choices: [
          "precedes",
          "preceded_by",
          "meets",
          "met_by",
          "overlaps",
          "overlapped_by",
          "starts",
          "started_by",
          "during",
          "contains",
          "finishes",
          "finished_by",
          "equals",
          "intersects",
        ],
      },
      { name: "left-start", type: "str" },
      { name: "left-end", type: "str" },
      { name: "right-start", type: "str" },
      { name: "right-end", type: "str" },
    ],
  },
  {
    word: "lateral",
    keyword: "LATERAL",
    glyph: null,
    arity: "binary",
    browser: "yes",
    params: [{ name: "outer", type: "bool", default: false }],
  },
  { word: "cross", keyword: "CROSS", glyph: "×", arity: "binary", browser: "yes", params: [] },
  { word: "union", keyword: "UNION", glyph: "∪", arity: "binary", browser: "yes", params: [] },
  { word: "union-all", keyword: "UALL", glyph: "⊎", arity: "binary", browser: "yes", params: [] },
  {
    word: "outer-union",
    keyword: "OUNION",
    glyph: "⊔",
    arity: "binary",
    browser: "yes",
    params: [],
  },
  { word: "difference", keyword: "DIFF", glyph: "−", arity: "binary", browser: "yes", params: [] },
  { word: "intersect", keyword: "INTER", glyph: "∩", arity: "binary", browser: "yes", params: [] },
  { word: "divide", keyword: "DIV", glyph: "÷", arity: "binary", browser: "yes", params: [] },
  {
    word: "symmetric-difference",
    keyword: "SYMDIFF",
    glyph: "∆",
    arity: "binary",
    browser: "yes",
    params: [],
  },
  { word: "compose", keyword: "COMPOSE", glyph: "∘", arity: "binary", browser: "yes", params: [] },
];
