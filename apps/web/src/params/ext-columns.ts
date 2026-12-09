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
import { NAMED_INPUT_OPS, NAMED_INPUT_PARAM, dataSourcePath } from "@forge/recipe";
import type { Recipe, Step } from "@forge/recipe";
import type { BakeResult, ExtCountAnswer } from "@forge/worker";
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
  /** The step left a value of an `ext` kind (a lazy query) whose columns the analysis could not give. */
  | { readonly kind: "unknown" }
  | {
      readonly kind: "known";
      readonly columns: readonly HelperColumn[];
      /** The schema was cut at the display limit. */
      readonly truncated: boolean;
      /** The bake is older than the recipe: "Columns from the last run." */
      readonly stale: boolean;
    };

type Options = { readonly stale: boolean; readonly autoBake: boolean };

/** The columns of the data that leaves the step at `from`, as the field shows them. */
function infoOf(from: string | null, result: BakeResult | null, options: Options): ColumnsInfo {
  const run: ColumnsInfo = { kind: "run", offerBake: !options.autoBake };
  if (result === null) return run;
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
  if (report?.out?.tag === "ext" && report.out.kind !== undefined && report.out.kind !== "table") {
    return { kind: "unknown" };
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

/** The columns of the step at `path` as the field shows them. */
export function columnsInfo(
  recipe: Recipe,
  path: string,
  result: BakeResult | null,
  options: Options,
): ColumnsInfo {
  return infoOf(result === null ? null : dataSourcePath(recipe, path), result, options);
}

/** One input of a binary step: the side it is on, where its data comes from, and the step that leaves it. */
export interface InputSource {
  /** "Left: from step 3", "Right: customers.csv". */
  readonly heading: string;
  /** JSON pointer of the step whose output is the input, or null when there is none (an empty lane, no data above). */
  readonly from: string | null;
}

const INDEX = /^(0|[1-9][0-9]*)$/;

/** The path of the step that `path` names (a path inside the step is cut back to it), and the step. */
function stepAt(recipe: Recipe, path: string): { step: Step; path: string } | undefined {
  const tokens = path.split("/").slice(1);
  if (tokens[0] !== "steps") return undefined;
  let list: readonly Step[] = recipe.steps;
  let i = 1;
  for (;;) {
    const raw = tokens[i] ?? "";
    const step = INDEX.test(raw) ? list[Number(raw)] : undefined;
    if (step === undefined) return undefined;
    i++;
    const end = i;
    const key = tokens[i];
    let next: readonly Step[] | undefined;
    if (key === "steps" || key === "then" || key === "else") {
      const held = (step as unknown as Record<string, unknown>)[key];
      next = Array.isArray(held) ? (held as readonly Step[]) : undefined;
      i += 1;
    } else if (
      step.kind === "op" &&
      (key === "left" || key === "right" || key === "base" || key === "step") &&
      tokens[i + 1] === "steps"
    ) {
      next = step[key]?.steps;
      i += 2;
    }
    if (next === undefined || tokens[i] === undefined || !INDEX.test(tokens[i] as string)) {
      return { step, path: `/${tokens.slice(0, end).join("/")}` };
    }
    list = next;
  }
}

/** True for a step that carries data in a lane: not a comment or a register, not disabled. */
function carriesData(step: Step): boolean {
  return step.kind !== "comment" && step.kind !== "register" && step.disabled !== true;
}

/** A lane's name in a heading (the tab its first step reads, else the step that leaves its value) and that step. */
function laneSource(
  steps: readonly Step[],
  lanePath: string,
): { name: string; from: string | null } {
  const live = steps.map((s, i) => (carriesData(s) ? i : -1)).filter((i) => i >= 0);
  const last = live[live.length - 1];
  const head = steps[live[0] ?? 0];
  if (last === undefined || head === undefined) return { name: "empty", from: null };
  const tab =
    head.kind === "op" && NAMED_INPUT_OPS.includes(head.op)
      ? head.params?.[NAMED_INPUT_PARAM]
      : undefined;
  const from = `${lanePath}/${last}`;
  return { name: typeof tab === "string" ? tab : `from step ${stepLabel(from)}`, from };
}

/**
 * The inputs of the step at `path` when it is a binary step (UI-TOOLKIT.md section 3.4), left then right: the piped side
 * (the data above) and the lane's value (the output of the last enabled step of the slot lane). Null for any other step,
 * whose one input is `dataSourcePath`.
 */
export function inputSources(recipe: Recipe, path: string): readonly InputSource[] | null {
  const at = stepAt(recipe, path);
  if (at === undefined || at.step.kind !== "op") return null;
  const step = at.step;
  const out: InputSource[] = [];
  for (const side of ["left", "right"] as const) {
    const title = side === "left" ? "Left" : "Right";
    if (step.pipe === side) {
      const from = dataSourcePath(recipe, at.path);
      out.push({
        heading:
          from === null ? `${title}: no data above` : `${title}: from step ${stepLabel(from)}`,
        from,
      });
      continue;
    }
    const lane = step[side];
    if (lane === undefined) continue;
    const src = laneSource(lane.steps, `${at.path}/${side}/steps`);
    out.push({ heading: `${title}: ${src.name}`, from: src.from });
  }
  return out.length === 0 ? null : out;
}

/** One heading and the columns under it. A unary step has one group, with no heading. */
export interface ColumnsGroup {
  readonly heading: string | null;
  readonly info: ColumnsInfo;
}

/** The groups the field lists for the step at `path`: two for a binary step, one for any other. */
export function columnsGroups(
  recipe: Recipe,
  path: string,
  result: BakeResult | null,
  options: Options,
): readonly ColumnsGroup[] {
  const sources = inputSources(recipe, path);
  if (sources === null)
    return [{ heading: null, info: columnsInfo(recipe, path, result, options) }];
  return sources.map((s) => ({ heading: s.heading, info: infoOf(s.from, result, options) }));
}

/** The line of one group: its heading, then what `columnsText` says (or that there are no columns to list). */
export function groupText(group: ColumnsGroup): string {
  const text = columnsText(group.info);
  if (group.heading === null) return text;
  return `${group.heading}. ${text === "" ? "No columns." : text}`;
}

/** The line that tells the person which columns there are, or why there are none to show. Empty for `none`. */
export function columnsText(info: ColumnsInfo): string {
  switch (info.kind) {
    case "run":
      return "Run the pipeline to see the columns.";
    case "failed":
      return `Columns are not known: step ${info.step} failed.`;
    case "none":
      return "";
    case "unknown":
      return "Columns are not known: the query could not be analysed.";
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

/** The data of a step that can be counted on request: the step that feeds this one, when it left a lazy query. */
export interface CountOffer {
  /** JSON pointer of the step whose rows are counted. */
  readonly path: string;
  /** The ext kind that left it. */
  readonly kind: string;
}

/**
 * The count that the field may offer (RELIX.md RQ2): the step that feeds this one left a value of an `ext` kind other than
 * `table` (a table's rows are known and shown). Null before a bake, after a failed one that did not reach the step, and
 * for data that is not a lazy query. The count is only ever made on request.
 */
export function countOffer(
  recipe: Recipe,
  path: string,
  result: BakeResult | null,
): CountOffer | null {
  if (result === null) return null;
  const from = dataSourcePath(recipe, path);
  if (from === null) return null;
  const out = result.steps.find((s) => s.path === from)?.out;
  if (out?.tag !== "ext" || out.kind === undefined || out.kind === "table") return null;
  return { path: from, kind: out.kind };
}

/** What the count of a step is, from the moment it is asked for. */
export type CountState =
  | { readonly phase: "idle" }
  | { readonly phase: "counting" }
  | { readonly phase: "done"; readonly rows: number }
  | { readonly phase: "failed"; readonly message: string };

/** The line that says what the count is. Empty when it has not been asked for. */
export function rowsText(state: CountState): string {
  switch (state.phase) {
    case "idle":
      return "";
    case "counting":
      return "Counting rows.";
    case "done":
      return state.rows === 1 ? "1 row." : `${state.rows.toLocaleString("en-US")} rows.`;
    case "failed":
      return `The rows could not be counted: ${state.message}`;
  }
}

/** The count state that an answer of the Worker gives (`ExtCountAnswer`). A stopped count is not shown. */
export function countStateOf(answer: ExtCountAnswer): CountState {
  switch (answer.status) {
    case "ok":
      return { phase: "done", rows: answer.rows };
    case "failed":
      return {
        phase: "failed",
        message: answer.code === "E_LIMIT_TIME" ? "it took too long." : answer.message,
      };
    case "unavailable":
      return answer.reason === "aborted"
        ? { phase: "idle" }
        : {
            phase: "failed",
            message:
              answer.reason === "no-value" || answer.reason === "not-ready"
                ? "run the pipeline, then count."
                : answer.reason === "busy"
                  ? "a run is running."
                  : "it is not available now.",
          };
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
