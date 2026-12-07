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
 * The Relix text of a relation (RELIX.md sections 2.2 and 9.1), in keyword spelling, written without the engine so that
 * `toText` is synchronous and works before the engine is loaded. The engine's printer normalises it afterwards (`relix:>text`
 * runs the text through `print`, which also gives glyph spelling).
 *
 * Two forms come from one walk:
 *
 *  - `toExpression`: the expression only, table leaves shown by name and no data (the text form of the kind). A leaf that
 *    needs a statement (an inline table, a generator) shows the name it would have in the script.
 *  - `planScript`: what the engine is given: the statements that declare the inline tables, the generators and the shared
 *    sub-expressions (a node that is in the tree more than once prints once, as a view `V1 := { ... };`), then
 *    `query { ... };`, with the tables to register and the input tabs to bind.
 *
 * Each operator has a writer here, keyed by the word of the operator table; `printers` is checked against the table by a
 * test, so a row without a writer is found by the build. The syntax is the reference's (`docs/reference` of relix-core, the
 * "Syntax" block of each page) and is checked against the engine by the pack's tests: a sample of every operator is printed
 * and read back by `print` of the engine.
 */
import type { TableLike as TablePayload } from "./table-like.js";
import { tabNamesOf } from "./free-names.js";
import { LEAF_OPS } from "./node.js";
import type { ExprParam, ParamValue, RelationNode } from "./node.js";

/** Words that cannot be a bare name: the keywords of the language, which a table or a column may not be called. */
const RESERVED: ReadonlySet<string> = new Set(
  (
    "SELECT PROJECT RENAME GROUP SORT ORDER BY LIMIT OFFSET FETCH FIRST NEXT ROW ROWS ONLY TIES WITH DISTINCT UNNEST WHY FORALL " +
    "CLOSURE RCLOSURE CLUSTER PATH TRACE SAMPLE SHUFFLE ROLL SOLVE OPTIMIZE TOP COVER DOWNSAMPLE ROLLING WINDOW SESSIONIZE " +
    "PIVOT UNPIVOT TREE FIX ITERATE JOIN LJOIN RJOIN FJOIN SEMI ANTI USEMI ASOF IJOIN LATERAL OUTER CROSS UNION UALL OUNION " +
    "DIFF MINUS EXCEPT INTER INTERSECT DIV SYMDIFF COMPOSE UNIT DEE EMPTY DUM AS ON USING PER SEED HOPS TO VIA MINIMIZE MAXIMIZE " +
    "OVER SORT GAP ASC DESC NULLS LAST INNER WITHIN FOR UNTIL STABLE MAX ROUNDS SUBJECT QUERY SOURCE FROM IMPORT DEF AND OR NOT " +
    "TRUE FALSE NULL IN LIKE EXISTS BETWEEN IS CASE WHEN THEN ELSE END"
  ).split(" "),
);

/** A name as Relix reads it: plain when it is an identifier and not a keyword, else between backticks. */
export function ident(name: string): string {
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && !RESERVED.has(name.toUpperCase())) return name;
  return `\`${name.replace(/`/g, "``")}\``;
}

const quote = (s: string): string => `'${s.replace(/'/g, "''")}'`;

/** What a writer reads of a node: its parameters, by their names in the printer table (kebab case). */
interface Args {
  str(name: string): string;
  num(name: string): string;
  bool(name: string): boolean;
  /** A parameter that is present and not empty text. */
  has(name: string): boolean;
}

function argsOf(params: Readonly<Record<string, ParamValue>>): Args {
  const raw = (name: string): ParamValue | undefined => params[name];
  const text = (v: ParamValue | undefined): string =>
    v === undefined ? "" : typeof v === "object" ? v.expr : String(v);
  // A clause that holds a `--` comment ends on a line of its own, so the comment cannot swallow what the writer puts after
  // it (`(T) };`), which would leave the brace unclosed. The fragment wrapper does the same (`fragments/templates.ts`).
  const clause = (v: ParamValue | undefined): string => {
    const t = text(v).trim();
    return typeof v === "object" && t.includes("--") ? `${t}\n` : t;
  };
  return {
    str: (n) => clause(raw(n)),
    num: (n) => text(raw(n)),
    bool: (n) => raw(n) === true,
    has: (n) => raw(n) !== undefined && text(raw(n)).trim() !== "",
  };
}

type Writer = (a: Args, kids: readonly string[]) => string;

const join = (...parts: readonly (string | false | undefined)[]): string =>
  parts.filter((p): p is string => p !== false && p !== undefined && p !== "").join(" ");

const unary =
  (kw: string, ...params: readonly string[]): Writer =>
  (a, [r]) =>
    join(kw, ...params.map((p) => a.str(p)), `(${r})`);

/** `L KW [condition] R`: the operands of a binary operator are parenthesised unless they are plain names. */
const binary =
  (kw: string, withCond = false): Writer =>
  (a, [l, r]) =>
    join(l, kw, withCond && a.str("on"), r);

const from_to = (a: Args, arrow = false): string =>
  arrow && a.bool("undirected")
    ? `${ident(a.str("from"))} <-> ${ident(a.str("to"))}`
    : `${ident(a.str("from"))}, ${ident(a.str("to"))}`;

/** The writers, by the word of the operator table. */
export const printers: Readonly<Record<string, Writer>> = {
  select: unary("SELECT", "cond"),
  project: unary("PROJECT", "columns"),
  rename: unary("RENAME", "spec"),
  group: unary("GROUP", "spec"),
  sort: unary("SORT", "keys"),
  limit: (a, [r]) => {
    const offset = a.num("offset") !== "" && a.num("offset") !== "0";
    if (a.bool("ties")) {
      return join(
        offset && `OFFSET ${a.num("offset")} ROWS`,
        `FETCH FIRST ${a.num("count")} ROWS WITH TIES`,
        `(${r})`,
      );
    }
    return join(`LIMIT ${a.num("count")}`, offset && `OFFSET ${a.num("offset")}`, `(${r})`);
  },
  distinct: (_a, [r]) => `DISTINCT (${r})`,
  unnest: (a, [r]) =>
    join(
      "UNNEST",
      ident(a.str("column")),
      a.has("ordinality") && `WITH ORDINALITY ${ident(a.str("ordinality"))}`,
      `(${r})`,
    ),
  why: (_a, [r]) => `WHY (${r})`,
  forall: (a, [r]) => join("FORALL", a.has("keys") && a.str("keys"), ":", a.str("cond"), `(${r})`),
  closure: (a, [r]) =>
    join(a.bool("reflexive") ? "RCLOSURE" : "CLOSURE", from_to(a, true), `(${r})`),
  cluster: (a, [r]) => join("CLUSTER", from_to(a), "AS", ident(a.str("label")), `(${r})`),
  path: (a, [r]) =>
    join(
      "PATH",
      from_to(a, true),
      `HOPS ${a.num("min-hops") || "1"} TO ${a.num("max-hops")}`,
      "AS",
      ident(a.str("depth")),
      `(${r})`,
    ),
  trace: (a, [r]) =>
    join(
      "TRACE",
      from_to(a, true),
      "VIA",
      ident(a.str("weight")),
      a.str("sense").toUpperCase(),
      "AS",
      ident(a.str("path")),
      `(${r})`,
    ),
  sample: (a, [r]) =>
    join("SAMPLE", a.num("probability"), a.has("seed") && `SEED ${a.num("seed")}`, `(${r})`),
  "sample-rows": (a, [r]) =>
    join("SAMPLE", a.num("count"), "ROWS", a.has("seed") && `SEED ${a.num("seed")}`, `(${r})`),
  shuffle: (a, [r]) => join("SHUFFLE", a.has("seed") && `SEED ${a.num("seed")}`, `(${r})`),
  roll: (a, [r]) =>
    join(
      "ROLL",
      a.has("weight") && `BY ${a.str("weight")}`,
      a.has("seed") && `SEED ${a.num("seed")}`,
      `(${r})`,
    ),
  solve: (a, [r]) =>
    join(
      "SOLVE",
      a.str("equations"),
      a.has("per") && `PER ${a.str("per")}`,
      a.has("within") && `WITHIN ${a.num("within")}`,
      a.has("max-rounds") && `MAX ${a.num("max-rounds")} ROUNDS`,
      a.has("start") && `START ${a.str("start")}`,
      `(${r})`,
    ),
  optimize: unary("OPTIMIZE", "spec"),
  top: (a, [r]) => {
    const offset = a.num("offset") !== "" && a.num("offset") !== "0";
    return join(
      "TOP",
      offset && `${a.num("offset")},`,
      a.num("count"),
      a.bool("ties") && "WITH TIES",
      a.str("keys"),
      a.has("per") && `PER ${a.str("per")}`,
      `(${r})`,
    );
  },
  cover: (a, [r]) => join("COVER", a.num("strength"), `(${r})`),
  downsample: (a, [r]) =>
    join(
      "DOWNSAMPLE",
      ident(a.str("timestamp")),
      "BY",
      quote(a.str("interval")),
      "USING",
      a.str("function").toUpperCase(),
      a.has("per") && `PER ${a.str("per")}`,
      a.has("rows") && `FOR ${a.num("rows")} ROWS`,
      `(${r})`,
    ),
  rolling: (a, [r]) =>
    join(
      "ROLLING",
      a.str("aggregate"),
      "OVER",
      a.str("frame"),
      a.has("sort") && `SORT ${a.str("sort")}`,
      a.has("per") && `PER ${a.str("per")}`,
      "AS",
      ident(a.str("as")),
      `(${r})`,
    ),
  window: (a, [r]) =>
    join(
      "WINDOW",
      a.str("function"),
      a.has("frame") && `OVER ${a.str("frame")}`,
      a.has("sort") && `SORT ${a.str("sort")}`,
      a.has("per") && `PER ${a.str("per")}`,
      "AS",
      ident(a.str("as")),
      `(${r})`,
    ),
  sessionize: (a, [r]) =>
    join(
      "SESSIONIZE",
      ident(a.str("order")),
      "GAP",
      a.str("gap"),
      a.has("per") && `PER ${a.str("per")}`,
      "AS",
      ident(a.str("as")),
      `(${r})`,
    ),
  pivot: (a, [r]) =>
    join(
      "PIVOT",
      ident(a.str("value")),
      "BY",
      ident(a.str("by")),
      a.has("per") && `PER ${a.str("per")}`,
      `(${r})`,
    ),
  unpivot: (a, [r]) =>
    join(
      "UNPIVOT",
      `(${a.str("columns")})`,
      "AS",
      `(${ident(a.str("name"))}, ${ident(a.str("value"))})`,
      `(${r})`,
    ),
  tree: (a, [r]) =>
    join(
      "TREE",
      ident(a.str("key")),
      "BY",
      ident(a.str("parent")),
      a.has("order") && `ORDER ${a.str("order")}`,
      "AS",
      ident(a.str("children")),
      `(${r})`,
    ),
  fix: (a, [base, step]) => `FIX ${ident(a.str("name"))} (${base}, ${step})`,
  iterate: (a, [base, step]) => {
    const head = `ITERATE ${ident(a.str("name"))} (${base}, ${step})`;
    switch (a.str("until") || "rounds") {
      case "stable":
        return `${head} UNTIL STABLE MAX ${a.num("max")} ROUNDS`;
      case "converged":
        return join(
          head,
          "UNTIL",
          a.str("columns"),
          `WITHIN ${a.num("within")}`,
          a.has("per") && `PER ${a.str("per")}`,
          `MAX ${a.num("max")} ROUNDS`,
        );
      default:
        return `${head} ROUNDS ${a.num("rounds")}`;
    }
  },
  join: binary("JOIN"),
  "join-using": (a, [l, r]) =>
    join(
      l,
      { inner: "JOIN", left: "LJOIN", right: "RJOIN", full: "FJOIN" }[a.str("kind") || "inner"] ??
        "JOIN",
      r,
      `USING (${a.str("columns")})`,
    ),
  "theta-join": binary("><", true),
  "left-join": binary("LJOIN", true),
  "right-join": binary("RJOIN", true),
  "full-join": binary("FJOIN", true),
  "semi-join": binary("SEMI", true),
  "anti-join": binary("ANTI", true),
  "universal-semi-join": binary("USEMI", true),
  "asof-join": (a, [l, r]) =>
    join(
      l,
      "ASOF",
      a.bool("inner") && "INNER",
      a.str("on"),
      a.has("within") && `WITHIN ${a.str("within")}`,
      `TIES(${(a.str("ties") || "last").toUpperCase()})`,
      r,
    ),
  "interval-join": (a, [l, r]) =>
    join(
      l,
      "IJOIN",
      a.str("relation").toUpperCase(),
      `(${[a.str("left-start"), a.str("left-end"), a.str("right-start"), a.str("right-end")].join(", ")})`,
      r,
    ),
  lateral: (a, [l, r]) => join(l, a.bool("outer") && "OUTER", `LATERAL (${r})`),
  cross: binary("CROSS"),
  union: binary("UNION"),
  "union-all": binary("UALL"),
  "outer-union": binary("OUNION"),
  difference: binary("DIFF"),
  intersect: binary("INTER"),
  divide: binary("DIV"),
  "symmetric-difference": binary("SYMDIFF"),
  compose: binary("COMPOSE"),
};

/** A text that can stand as an operand of a binary operator: a name or a bracketed form. */
function operand(text: string, node: RelationNode): string {
  return node.children.length === 0 && node.op !== "text" ? text : `(${text})`;
}

export interface TableRef {
  readonly name: string;
  readonly table: TablePayload;
}

export interface GeneratorRef {
  readonly name: string;
}

/** What the engine is given, and what it needs bound first. */
export interface ScriptPlan {
  /** The statements before the query: inline tables, generator sources and views, in dependency order. */
  readonly declarations: readonly string[];
  /** The expression of the query. */
  readonly expression: string;
  /** The tables to register with the engine, by the name the script uses. */
  readonly tables: readonly TableRef[];
  /** The names of `tab` leaves, to be bound to input tabs. */
  readonly tabs: readonly string[];
  /** The script: the declarations, then `query { expression };`. */
  readonly script: string;
}

interface Walk {
  readonly views: boolean;
  readonly used: Set<string>;
  readonly counts: Map<RelationNode, number>;
  readonly done: Map<RelationNode, string>;
  readonly anonymous: Map<TablePayload, string>;
  readonly declarations: string[];
  readonly tables: Map<string, TablePayload>;
  readonly tabs: Set<string>;
  next: Record<string, number>;
}

function fresh(w: Walk, prefix: string): string {
  for (;;) {
    const n = (w.next[prefix] = (w.next[prefix] ?? 0) + 1);
    const name = `${prefix}${n}`;
    if (!w.used.has(name)) {
      w.used.add(name);
      return name;
    }
  }
}

/** The reference count of each non-leaf node: how many times the walk would reach it. Shared nodes become views. */
function countReach(root: RelationNode): Map<RelationNode, number> {
  const counts = new Map<RelationNode, number>();
  const visit = (n: RelationNode): void => {
    const seen = counts.get(n) ?? 0;
    counts.set(n, seen + 1);
    if (seen > 0) return;
    for (const c of n.children) visit(c);
  };
  visit(root);
  return counts;
}

function leafText(w: Walk, node: RelationNode, forScript: boolean): string {
  const p = node.params;
  switch (node.op) {
    case "table": {
      const table = node.table as TablePayload;
      const explicit = typeof p["name"] === "string" ? p["name"] : "";
      let name = explicit;
      if (name === "") {
        name = w.anonymous.get(table) ?? "";
        if (name === "") {
          name = fresh(w, "T");
          w.anonymous.set(table, name);
        }
      }
      w.tables.set(name, table);
      return ident(name);
    }
    case "tab": {
      const name = String(p["name"] ?? "");
      w.tabs.add(name);
      return ident(name);
    }
    case "text": {
      for (const name of tabNamesOf(node)) w.tabs.add(name);
      return (p["text"] as ExprParam).expr;
    }
    case "inline": {
      const name = w.done.get(node) ?? fresh(w, "I");
      w.done.set(node, name);
      if (forScript && !w.declarations.some((d) => d.startsWith(`${name} :=`))) {
        const body = (p["table"] as { expr: string }).expr;
        // The body is CSV rows unless it is Markdown flavour (first line starts with `|`), as the fragment wrapper reads it.
        // A single bare word is neither (no comma, no second line): it keeps the bracket form, which the engine refuses.
        const csv = !body.trimStart().startsWith("|") && /[,\n]/.test(body.trim());
        w.declarations.push(csv ? `${name} := csv[\n${body}\n];` : `${name} := [ ${body}\n];`);
      }
      return name;
    }
    case "generator": {
      const name = w.done.get(node) ?? fresh(w, "G");
      w.done.set(node, name);
      if (forScript && !w.declarations.some((d) => d.startsWith(`source ${name} `))) {
        const g = String(p["generator"]);
        // The name and the numbers are written between quotes: a bare word and whole numbers, or nothing is written.
        if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(g))
          throw new Error("the name of a generator is a bare word");
        const whole = (key: string): string => {
          const v = String(p[key]);
          if (!/^-?\d+$/.test(v)) throw new Error(`the '${key}' of a Range is a whole number`);
          return v;
        };
        const args =
          g === "Range"
            ? `, lo: "${whole("lo")}", hi: "${whole("hi")}"${
                p["step"] !== undefined && String(p["step"]) !== "1"
                  ? `, step: "${whole("step")}"`
                  : ""
              }`
            : "";
        w.declarations.push(`source ${name} from generator { name: "${g}"${args} };`);
      }
      return name;
    }
    case "unit":
      return "UNIT";
    case "empty":
      return "EMPTY";
    case "recur":
      return ident(String(p["name"] ?? ""));
    default:
      throw new Error(`not a leaf: ${node.op}`);
  }
}

function write(w: Walk, node: RelationNode, forScript: boolean): string {
  const have = w.done.get(node);
  if (have !== undefined && node.children.length > 0) return have;
  if ((LEAF_OPS as readonly string[]).includes(node.op)) return leafText(w, node, forScript);
  const writer = printers[node.op];
  if (writer === undefined) throw new Error(`no writer for the operator '${node.op}'`);
  const binaryOp = node.children.length === 2 && node.op !== "fix" && node.op !== "iterate";
  const kids = node.children.map((c) => {
    const text = write(w, c, forScript);
    return binaryOp && !w.done.has(c) ? operand(text, c) : text;
  });
  const text = writer(argsOf(node.params), kids);
  if (w.views && (w.counts.get(node) ?? 0) > 1) {
    const name = fresh(w, "V");
    w.declarations.push(`${name} := { ${text} };`);
    w.done.set(node, name);
    return name;
  }
  return text;
}

function walkOf(root: RelationNode, views: boolean): Walk {
  const used = new Set<string>(root.named.keys());
  return {
    views,
    used,
    counts: views ? countReach(root) : new Map(),
    done: new Map(),
    anonymous: new Map(),
    declarations: [],
    tables: new Map(),
    tabs: new Set(),
    next: {},
  };
}

/** The expression of a relation, in keyword spelling: table leaves by name, no data, no statements. */
export function toExpression(root: RelationNode): string {
  return write(walkOf(root, false), root, false);
}

/** The script the engine is given for a relation, and what has to be registered and bound for it. */
export function planScript(root: RelationNode): ScriptPlan {
  const w = walkOf(root, true);
  const expression = write(w, root, true);
  const declarations = [...w.declarations];
  return {
    declarations,
    expression,
    tables: [...w.tables].map(([name, table]) => ({ name, table })),
    tabs: [...w.tabs],
    script: `${declarations.length === 0 ? "" : `${declarations.join("\n")}\n`}query { ${expression} };`,
  };
}
