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
 * What an ext field says about the columns of the data entering its step (UI-TOOLKIT.md section 3.4), and the rules of the
 * list that completes them, without the DOM. The columns come from the per-step schema of the last bake; schemas are known
 * up to the first failure.
 */
import { dataSourcePath } from "@forge/recipe";
import type { Recipe } from "@forge/recipe";
import type { BakeResult } from "@forge/worker";
import { stepLabel } from "../bake/format.js";
import type { HelperColumn } from "../packs/page-types.js";

/** A failed check is announced once it has stood this long without typing (UI-TOOLKIT.md section 3.3). */
export const ANNOUNCE_DELAY_MS = 600;

/** The most columns the list shows in the line above it; the rest are in the list itself. */
export const COLUMNS_LINE_MAX = 12;

export type ColumnsInfo =
  /** No bake has produced a schema for this step yet. `offerBake` is true when auto-bake is off. */
  | { readonly kind: "run"; readonly offerBake: boolean }
  /** An earlier step failed, so there are no columns past it: `step` is its label ("3"). */
  | { readonly kind: "failed"; readonly step: string }
  /** The data entering the step has no columns (it is not a table), or the step has no data source. */
  | { readonly kind: "none" }
  | {
      readonly kind: "known";
      readonly columns: readonly HelperColumn[];
      /** The schema was cut at the display limit. */
      readonly truncated: boolean;
      /** The bake is older than the recipe: "Columns from the last run." */
      readonly stale: boolean;
    };

/** The columns of the step at `path` as the field shows them. */
export function columnsInfo(
  recipe: Recipe,
  path: string,
  result: BakeResult | null,
  options: { readonly stale: boolean; readonly autoBake: boolean },
): ColumnsInfo {
  const run: ColumnsInfo = { kind: "run", offerBake: !options.autoBake };
  if (result === null) return run;
  const from = dataSourcePath(recipe, path);
  if (from === null) return { kind: "none" };
  const report = result.steps.find((s) => s.path === from);
  const schema = report?.out?.schema;
  if (schema !== undefined) {
    return {
      kind: "known",
      columns: schema,
      truncated: report?.out?.schemaTruncated === true,
      stale: options.stale,
    };
  }
  if (report?.out !== undefined) return { kind: "none" };
  if (!result.ok && result.error.path !== null) {
    // An error is attributed to the step, or to a parameter or test inside it (`/steps/1/params/cond`).
    return {
      kind: "failed",
      step: stepLabel(result.error.path.replace(/\/(params|test)(\/.*)?$/, "")),
    };
  }
  return run;
}

/** The line that tells the person which columns there are, or why there are none to show. Empty for `none`. */
export function columnsText(info: ColumnsInfo): string {
  switch (info.kind) {
    case "run":
      return "Run the recipe to see the columns.";
    case "failed":
      return `Columns are not known: step ${info.step} failed.`;
    case "none":
      return "";
    case "known": {
      const shown = info.columns.slice(0, COLUMNS_LINE_MAX).map((c) => `${c.name} ${c.type}`);
      const more = info.columns.length - shown.length;
      const parts = [
        info.columns.length === 0
          ? "No columns."
          : `Columns: ${shown.join(", ")}${more > 0 ? `, and ${more} more` : ""}`,
      ];
      if (info.truncated) parts.push("The first 256 columns.");
      if (info.stale) parts.push("Columns from the last run.");
      return parts.join(" ");
    }
  }
}

/** The index in a list of `count` after a key: Down and Up wrap round, Home and End go to the ends. */
export function nextActive(current: number, count: number, key: string): number {
  if (count <= 0) return -1;
  switch (key) {
    case "ArrowDown":
      return current < 0 || current >= count - 1 ? 0 : current + 1;
    case "ArrowUp":
      return current <= 0 ? count - 1 : current - 1;
    default:
      return current;
  }
}

/** True for a character that goes into an identifier, so typing it opens the list on its own. */
export function isIdentifierChar(char: string): boolean {
  return /^[\p{L}\p{N}_.]$/u.test(char);
}

/** `text` with the span [from, to) replaced by `insert`, and the caret after it (UTF-16 offsets). */
export function applyCompletion(
  text: string,
  caret: number,
  completion: { readonly insert: string; readonly from?: number; readonly to?: number },
): { readonly text: string; readonly caret: number } {
  let from = completion.from;
  if (from === undefined) {
    from = caret;
    while (from > 0 && isIdentifierChar(text.charAt(from - 1))) from--;
  }
  const to = completion.to ?? caret;
  return {
    text: text.slice(0, from) + completion.insert + text.slice(to),
    caret: from + completion.insert.length,
  };
}

/** The part of a check's status that the announcer reads (`ExtStatus` of `ext-check.ts`). */
export type AnnouncedStatus =
  | { readonly phase: "invalid"; readonly message: string }
  | { readonly phase: "none" | "checking" | "valid" };

/**
 * Says a failed check once (UI-TOOLKIT.md section 3.3): when a field goes from valid to invalid, after `delayMs` with no
 * further status (typing sends one each time). While the field stays invalid it says nothing more, and when the check
 * passes or is cleared it clears what it said, so that the next failure is new. "Checking" changes nothing.
 */
export class FailureAnnouncer {
  private spoken = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private latest: AnnouncedStatus = { phase: "none" };

  constructor(
    private readonly say: (text: string) => void,
    private readonly delayMs: number = ANNOUNCE_DELAY_MS,
  ) {}

  update(status: AnnouncedStatus): void {
    if (status.phase === "checking") return;
    this.latest = status;
    this.stop();
    if (status.phase !== "invalid") {
      if (this.spoken) this.say("");
      this.spoken = false;
      return;
    }
    if (this.spoken) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.latest.phase !== "invalid") return;
      this.spoken = true;
      this.say(`Check: ${this.latest.message}`);
    }, this.delayMs);
  }

  private stop(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }

  dispose(): void {
    this.stop();
  }
}
