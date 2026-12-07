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
// The schema and count line of a Tree node (UI-TOOLKIT.md section 4.6.1): the output columns of a step, cut to fit with a
// "+N more" tail, and its row count when the last bake knows it. The wording is that of section 3.4 and RQ2. Pure: no DOM,
// no store.
import type { BakeResult } from "@forge/worker";
import { stepLabel } from "../../bake/format.js";
import { columnsText } from "../../params/ext-columns.js";
import type { ColumnsInfo } from "../../params/ext-columns.js";

/** How many characters of column names a node shows before the "+N more" tail: two lines of the node's width. */
export const COLUMNS_FIT_CHARS = 48;

/** The columns of what the step at `path` left, from the last bake. Same states and words as a field (section 3.4). */
export function nodeColumns(result: BakeResult | null, stale: boolean, path: string): ColumnsInfo {
  if (result === null) return { kind: "run", offerBake: false };
  const report = result.steps.find((s) => s.path === path);
  const schema = report?.out?.schema;
  if (schema !== undefined) {
    return {
      kind: "known",
      columns: schema,
      truncated: report?.out?.schemaTruncated === true,
      stale,
    };
  }
  const out = report?.out;
  if (out?.tag === "ext" && out.kind !== undefined && out.kind !== "table") {
    return { kind: "unknown" };
  }
  if (out !== undefined) return { kind: "none" };
  // No report: the step failed, or it comes after the one that did, or it never ran (disabled).
  if (!result.ok && result.error.path !== null) {
    // An error is attributed to the step, or to a parameter or test inside it (`/steps/1/params/cond`).
    return {
      kind: "failed",
      step: stepLabel(result.error.path.replace(/\/(params|test)(\/.*)?$/, "")),
    };
  }
  return { kind: "none" };
}

export interface ColumnsLine {
  /** The names that fit, joined, with the tail: "id, status, +4 more". */
  readonly text: string;
  readonly shown: number;
  readonly more: number;
}

/**
 * The column names of a schema cut to `fit` characters, with a "+N more" tail. At least one name is shown, however long.
 * `truncated` says that the schema itself was cut (256 columns), so the number of the rest is a lower bound ("+4+ more").
 */
export function columnsLine(
  names: readonly string[],
  truncated = false,
  fit: number = COLUMNS_FIT_CHARS,
): ColumnsLine {
  if (names.length === 0) return { text: "No columns.", shown: 0, more: 0 };
  const tail = (more: number): string => `+${String(more)}${truncated ? "+" : ""} more`;
  let shown = 0;
  let used = 0;
  for (const name of names) {
    const left = names.length - (shown + 1);
    const next = used + (shown === 0 ? 0 : 2) + name.length;
    const needsTail = left > 0 || truncated;
    const total = next + (needsTail ? 2 + tail(Math.max(left, 1)).length : 0);
    if (shown > 0 && total > fit) break;
    shown += 1;
    used = next;
  }
  const more = names.length - shown;
  const parts = names.slice(0, shown);
  if (more > 0 || truncated) parts.push(tail(Math.max(more, 1)));
  return { text: parts.join(", "), shown, more };
}

/** What a node shows on its columns line, and what the title and the accessible name say in full. */
export interface NodeColumnsView {
  readonly text: string;
  readonly full: string;
  readonly stale: boolean;
}

/** The columns line of a node, or null when there is nothing to say (the step left no table or query). */
export function columnsView(info: ColumnsInfo): NodeColumnsView | null {
  if (info.kind === "none") return null;
  const full = columnsText(info);
  if (info.kind !== "known") return { text: full, full, stale: false };
  const line = columnsLine(
    info.columns.map((c) => c.name),
    info.truncated,
  );
  return {
    text: info.stale ? `From the last run: ${line.text}` : line.text,
    full,
    stale: info.stale,
  };
}

/**
 * The rows of the table that the recipe ended with, when the bake knows them: the viewer's `total`, not the page of rows
 * it holds. Only the last step's output crosses the Worker's boundary, so only the root of the Tree has it. Null for any
 * other node, and when the last bake failed or ended in something that is not a table.
 */
export function knownRows(result: BakeResult | null, path: string, isRoot: boolean): number | null {
  if (result === null || !result.ok || !isRoot) return null;
  if (result.steps.find((s) => s.path === path)?.out?.kind !== "table") return null;
  const out = result.output;
  if (out.kind !== "ext" || out.extKind !== "table") return null;
  const total = (out.view as { total?: unknown } | undefined)?.total;
  return typeof total === "number" ? total : null;
}

/** "1,204 rows." or "1 row.", and "from the last run" when the bake is older than the recipe. */
export function knownRowsText(rows: number, stale: boolean): string {
  const text = rows === 1 ? "1 row" : `${rows.toLocaleString("en-US")} rows`;
  return stale ? `${text}, from the last run.` : `${text}.`;
}
