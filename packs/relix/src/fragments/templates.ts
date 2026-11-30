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
 * The wrapper templates of the fragment kinds (RELIX.md section 4.2, RQ4, TOOLKIT T34).
 *
 * `relix-parser` has public entry points for an expression and for one operand and none for a bare condition or projection
 * list, so a clause is embedded in a full statement and the wrapper is parsed. A template is the text before the clause
 * and the text after it; the engine's parser reports positions in the wrapper, and `positions.ts` takes the template's
 * length off them. The templates are the ones of `relix-web`'s `Fragments.java` (its `checkFragment`) and are tested
 * against it (`test/fragments.test.ts`): they use the ASCII keywords, so a prefix is the same length in every spelling.
 *
 * Two forms of the wrapper:
 *
 * - `statement`: the text the engine's own fragment check parses (`R` is the placeholder relation). It is for a syntax
 *   check; the engine verifies that the parsed tree is the one node the template makes over `R`, which is what stops a
 *   clause from closing its template early (`1=1 (T) }; ...`).
 * - `script`: the same statement inside `query { ... };`, which `schema` and `run` of the session take. It is for a check
 *   that needs the schema (unknown columns, wrong types), with `input` naming the relation the step reads. A script
 *   wrapper does not verify the shape of the tree, so tier 2 asks `checkFragment` for syntax first.
 *
 * The suffix starts on a new line, so that a `--` comment at the end of the clause cannot swallow it. The module imports
 * nothing and is the same on the worker and the page.
 */

/** The shapes of the operator table (RELIX.md section 4.2), in the order of that table. */
export const FRAGMENT_SHAPES = [
  "cond",
  "proj",
  "group",
  "sort",
  "cols",
  "operand",
  "rename",
  "equations",
  "starts",
  "window-fn",
  "agg-call",
  "frame",
  "optimize",
  "inline-table",
] as const;

export type FragmentShape = (typeof FRAGMENT_SHAPES)[number];

export function isFragmentShape(x: unknown): x is FragmentShape {
  return typeof x === "string" && (FRAGMENT_SHAPES as readonly string[]).includes(x);
}

/** How the engine's fragment check reads the clause. */
export type FragmentParse =
  /** The wrapper is parsed as an expression and the tree must be the one node over the placeholder. */
  | "expression"
  /** `RelAlgebraParser.parseOperand` reads the text itself; there is no wrapper. */
  | "operand"
  /** The wrapper is a statement of a script: one inline table. */
  | "table";

export interface FragmentTemplate {
  readonly shape: FragmentShape;
  /** What the clause is, for a message: "a condition". */
  readonly label: string;
  readonly parse: FragmentParse;
  /** The text before the clause in the `statement` form. Reads the clause for `inline-table`, whose flavour it shows. */
  readonly open: (text: string) => string;
  /** The text after the clause, starting with a line feed. `relation` is how the input relation is written. */
  readonly close: (relation: string) => string;
  /** The text before the clause in the `script` form when it is not the statement's (an operand has no wrapper). */
  readonly scriptOpen?: string;
  /** The extra rule of the shape that the engine checks after parsing: every item is a bare column name. */
  readonly extra?: "bare-names";
}

const expression = (
  shape: FragmentShape,
  label: string,
  open: string,
  tail: string,
  extra?: "bare-names",
): FragmentTemplate => ({
  shape,
  label,
  parse: "expression",
  open: () => open,
  close: (r) => `\n${tail.replace("{R}", r)}`,
  ...(extra === undefined ? {} : { extra }),
});

export const FRAGMENT_TEMPLATES: Readonly<Record<FragmentShape, FragmentTemplate>> = {
  cond: expression("cond", "a condition", "SELECT ", " ({R})"),
  proj: expression("proj", "a projection list", "PROJECT ", " ({R})"),
  group: expression("group", "a grouping clause", "GROUP ", " ({R})"),
  sort: expression("sort", "a list of sort keys", "SORT ", " ({R})"),
  cols: expression("cols", "a column list", "PROJECT ", " ({R})", "bare-names"),
  // `parseOperand` reads the text with no wrapper. The script form puts it in a projection, in parentheses so that a
  // list of two operands is not read as two columns.
  operand: {
    shape: "operand",
    label: "an operand",
    parse: "operand",
    open: () => "",
    close: () => "",
    scriptOpen: "PROJECT (",
  },
  rename: expression("rename", "a rename clause", "RENAME ", " ({R})"),
  equations: expression("equations", "a list of equations", "SOLVE ", " ({R})"),
  starts: expression("starts", "a START clause", "SOLVE _y = _x START ", " ({R})"),
  "window-fn": expression("window-fn", "a window function call", "WINDOW ", " SORT _k AS _o ({R})"),
  "agg-call": expression(
    "agg-call",
    "an aggregate call",
    "ROLLING ",
    " OVER 1 ROWS SORT _k AS _o ({R})",
  ),
  frame: expression("frame", "a frame", "ROLLING SUM(_x) OVER ", " SORT _k AS _o ({R})"),
  optimize: expression("optimize", "an OPTIMIZE body", "OPTIMIZE ", " ({R})"),
  "inline-table": {
    shape: "inline-table",
    label: "the rows of an inline table",
    parse: "table",
    // A table whose first line starts with `|` is Markdown flavour, anything else is CSV.
    open: (text) => (text.trimStart().startsWith("|") ? "_X := [\n" : "_X := csv[\n"),
    close: () => "\n];",
  },
};

export type FragmentForm = "statement" | "script";

export interface WrapOptions {
  /** `statement` (default) or `script`. */
  readonly form?: FragmentForm;
  /** The relation the clause is checked against, in the `script` form (default `R`, which the caller must have defined). */
  readonly input?: string;
}

/** A clause inside its wrapper. */
export interface WrappedFragment {
  readonly shape: FragmentShape;
  readonly form: FragmentForm;
  /** The text to parse. */
  readonly source: string;
  /** The UTF-16 offset of the clause in `source`: the length of the template before it. */
  readonly start: number;
  /** The UTF-16 offset in `source` where the clause ends. */
  readonly end: number;
}

/** A relation name as the wrapper writes it: between backticks, which any name may be. */
export function relationRef(name: string): string {
  return `\`${name.replace(/`/g, "``")}\``;
}

/** The clause inside the template of its shape. */
export function wrapFragment(
  shape: FragmentShape,
  text: string,
  options: WrapOptions = {},
): WrappedFragment {
  const t = FRAGMENT_TEMPLATES[shape];
  const form = options.form ?? "statement";
  const relation = options.input === undefined ? "R" : relationRef(options.input);
  let before = t.open(text);
  let after = t.close(relation);
  if (form === "script" && t.parse !== "table") {
    if (t.scriptOpen !== undefined) {
      before = t.scriptOpen;
      after = `\n) -> _o (${relation})`;
    }
    before = `query { ${before}`;
    after = `${after} };`;
  }
  return {
    shape,
    form,
    source: `${before}${text}${after}`,
    start: before.length,
    end: before.length + text.length,
  };
}
