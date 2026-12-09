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
 * View as Relix (RELIX.md section 9.1): the recipe's relational part as a `.relix` script in either spelling, printed by the
 * engine, with the list of what the text loses. `walkRecipe` reads the recipe, `planScript` writes the script and the
 * engine's `print` parses and prints it again, so the text is the engine's own normal form.
 *
 * This is the pack's `TextView` for the app's "View as text" dialog (RELIX-LANES section 5.3, RL6): the dialog asks the
 * page entry for the views of the enabled packs and shows one tab for each.
 */
import { engineIfLoaded, loadEngine } from "../engine.js";
import { assertStatements } from "../guard.js";
import { ident, planScript } from "../kinds/relation/print.js";
import { MAX_DATA_ROWS, csvTable, readTable } from "./data.js";
import type { DataFormat } from "./data.js";
import { walkRecipe } from "./build.js";
import { createShield } from "./shield.js";
import type { LostItem, ViewRecipe } from "./build.js";

export { MAX_DATA_ROWS } from "./data.js";
export { walkRecipe } from "./build.js";
export { hasRelixSteps } from "./applies.js";
export type { LostItem, ViewRecipe } from "./build.js";

export type Spelling = "keywords" | "glyphs";

/** A tab of the page, by name. Only a tab that a `relix:input` reads is ever parsed. */
export interface ViewTab {
  readonly name: string;
  readonly bytes: Uint8Array;
}

export interface ViewOptions {
  readonly spelling?: Spelling;
  /** Write the tables of `relix:input` tabs (at most MAX_DATA_ROWS rows each) as inline tables. */
  readonly includeData?: boolean;
  readonly tabs?: readonly ViewTab[];
  /** The name of the table a recipe starts from when nothing names it (the active tab). */
  readonly defaultName?: string;
}

/** What the engine does for the view: `print` of the engine API, parsed. Injected so that tests need no page. */
export type PrintFn = (script: string, spelling: Spelling) => Promise<string>;

export interface ViewOk {
  readonly ok: true;
  /** The script, with the header comment when it has one. */
  readonly text: string;
  readonly spelling: Spelling;
  readonly lost: readonly LostItem[];
  /** The tables written as inline tables, with the rows kept and the rows the tab has. */
  readonly data: readonly {
    readonly name: string;
    readonly rows: number;
    readonly total: number;
  }[];
  readonly flFunctions: readonly string[];
}

export interface ViewFailed {
  readonly ok: false;
  readonly reason: "no-relix" | "engine";
  readonly message: string;
  readonly lost: readonly LostItem[];
}

export type ViewResult = ViewOk | ViewFailed;

/** The engine's `print`, in the bake Worker that holds the engine: loads it on the first call. */
export const enginePrint: PrintFn = async (script, spelling) => {
  const engine = await loadEngine();
  const r = JSON.parse(engine.print(script, { mode: "script", spelling })) as {
    ok: boolean;
    text?: string;
    error?: { message?: string; line?: number; column?: number };
  };
  if (!r.ok || r.text === undefined) {
    const e = r.error ?? {};
    const at = e.line === undefined ? "" : ` (line ${e.line}, column ${e.column ?? 1})`;
    throw new Error(`${e.message ?? "the engine could not print the script"}${at}`);
  }
  return r.text.trimEnd();
};

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Prints the recipe. Never throws: a failure is a `ViewFailed`. */
export async function viewAsRelix(
  recipe: ViewRecipe,
  options: ViewOptions = {},
  print: PrintFn = enginePrint,
): Promise<ViewResult> {
  const spelling = options.spelling ?? "keywords";
  const walked = walkRecipe(recipe, {
    ...(options.defaultName === undefined ? {} : { defaultName: options.defaultName }),
    plainNames: options.includeData === true,
  });
  if (walked.root === null) {
    return {
      ok: false,
      reason: "no-relix",
      message: "The pipeline has no Relix step, so there is no Relix text to show.",
      lost: walked.lost,
    };
  }
  const lost: LostItem[] = [...walked.lost];
  const plan = planScript(walked.root);
  const dataDecls: string[] = [];
  const data: { name: string; rows: number; total: number }[] = [];
  if (options.includeData === true) {
    const done = new Set<string>();
    for (const leaf of walked.leaves) {
      if (done.has(leaf.name)) continue;
      done.add(leaf.name);
      if (leaf.tab === null) {
        lose(lost, `Table \`${leaf.name}\` comes from byte steps, so its rows are not included.`);
        continue;
      }
      const tab = options.tabs?.find((t) => t.name === leaf.tab);
      const table =
        tab === undefined ? null : readTable(tab.bytes, leaf.format as DataFormat, leaf.header);
      if (table === null) {
        lose(
          lost,
          `Table \`${leaf.name}\` was not sent or could not be read as ${leaf.format}, so its rows are not included.`,
        );
        continue;
      }
      dataDecls.push(`${ident(leaf.name)} := csv[\n${csvTable(table)}\n];`);
      data.push({ name: leaf.name, rows: table.rows.length, total: table.total });
      if (table.total > table.rows.length) {
        lose(
          lost,
          `Table \`${leaf.name}\` has ${table.total} rows; the first ${MAX_DATA_ROWS} are included.`,
        );
      }
    }
  }
  const viewDecls: string[] = [];
  for (const v of walked.views) {
    const p = planScript(v.root);
    if (p.declarations.length > 0 || !NAME.test(v.name.replace(/-/g, "_"))) {
      lose(lost, `Register \`${v.name}\` is not printed as a view.`);
      continue;
    }
    viewDecls.push(`${v.name.replace(/-/g, "_")} := { ${p.expression} };`);
  }
  const script = [
    ...dataDecls,
    ...viewDecls,
    ...plan.declarations,
    `query { ${plan.expression} };`,
  ].join("\n");
  // What `print` is given has the names it would write wrongly (a dotted name, the names of a rename clause) hidden; the
  // guard below reads the script as written (`shield.ts`).
  const shield = createShield(script);
  const shielded = [
    ...dataDecls,
    ...viewDecls.map((d) => shield.apply(d)),
    // a view declaration holds an expression; an inline table or a generator source holds data the engine reads as it is
    ...plan.declarations.map((d) => (/^\w+ := \{/.test(d) ? shield.apply(d) : d)),
    `query { ${shield.apply(plan.expression)} };`,
  ].join("\n");
  let printed: string;
  try {
    printed = shield.restore(await print(shielded, spelling));
    // The text shown is what the recipe says and no more (RELIX.md section 11.2): the engine, which printed it, is asked
    // to count its statements, and a clause that closed its place early shows as one more.
    const engine = engineIfLoaded();
    if (engine !== null) {
      assertStatements(
        engine,
        script,
        dataDecls.length + viewDecls.length + plan.declarations.length,
      );
    }
  } catch (e) {
    return {
      ok: false,
      reason: "engine",
      message: e instanceof Error ? e.message : String(e),
      lost,
    };
  }
  const header: string[] = [];
  if (walked.flFunctions.length > 0) {
    header.push(
      `-- Calls ${walked.flFunctions.join(", ")}: this script runs in JVM Relix only with relix-fl installed.`,
    );
  }
  return {
    ok: true,
    text: `${header.length > 0 ? `${header.join("\n")}\n` : ""}${printed}\n`,
    spelling,
    lost,
    data,
    flFunctions: walked.flFunctions,
  };
}

function lose(into: LostItem[], message: string): void {
  into.push({ code: "data", message, paths: [] });
}
