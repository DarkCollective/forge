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
 * The live check of an ext parameter (UI-TOOLKIT.md sections 3.3 and 3.5), without the DOM. `ExtChecker` runs the
 * helper's tier-1 `check` on every change and, once that passes and typing has stopped, its tier-2 `checkAsync`, with a
 * sequence number so that a reply for older text is dropped, an `AbortSignal` for the superseded request, and silence
 * when the check cannot run. Checks are advice: nothing here reaches the validator or blocks a bake.
 */
import { RECIPE_LIMITS, dataSourcePath } from "@forge/recipe";
import type { Recipe } from "@forge/recipe";
import type { BakeResult } from "@forge/worker";
import { inputSources } from "./ext-columns.js";
import type { CheckResult, HelperContext, HelperInput, ParamHelper } from "../packs/page-types.js";

/** Tier 2 is asked this long after typing stops (UI-TOOLKIT.md section 3.5, rule 2). */
export const ASYNC_DEBOUNCE_MS = 400;
/** The count appears from this many code points (UI-TOOLKIT.md section 3.1). */
export const COUNT_FROM = 3800;

/** The number of code points of a text (not `.length`). */
export function codePoints(text: string): number {
  return [...text].length;
}

/** "4,012 of 4,096" once the text is near the limit, else "". */
export function countText(text: string): string {
  const n = codePoints(text);
  if (n < COUNT_FROM) return "";
  return `${n.toLocaleString("en-US")} of ${RECIPE_LIMITS.maxExtChars.toLocaleString("en-US")}`;
}

/**
 * The UTF-16 index of a 1-based line and column counted in code points. A position past the end of its line is clamped
 * to the end of the line, and one past the last line to the end of the text.
 */
export function offsetOf(text: string, line: number, column: number): number {
  let at = 0;
  for (let l = 1; l < line; l++) {
    const nl = text.indexOf("\n", at);
    if (nl < 0) return text.length;
    at = nl + 1;
  }
  let col = 1;
  while (col < column && at < text.length && text[at] !== "\n") {
    const cp = text.codePointAt(at) as number;
    at += cp > 0xffff ? 2 : 1;
    col++;
  }
  return at;
}

/** The span (UTF-16 `start`, `end`) a failure points at: the code point at its position, or the end of the text. */
export function spanOf(
  text: string,
  result: { readonly line?: number; readonly column?: number },
): { start: number; end: number } | null {
  if (result.line === undefined && result.column === undefined) return null;
  const start = offsetOf(text, result.line ?? 1, result.column ?? 1);
  const cp = text.codePointAt(start);
  const end = cp === undefined || cp === 10 ? start : start + (cp > 0xffff ? 2 : 1);
  return { start, end };
}

/** What the status line shows. */
export type ExtStatus =
  | { readonly phase: "none" }
  | { readonly phase: "checking" }
  | { readonly phase: "valid" }
  | {
      readonly phase: "invalid";
      readonly tier: 1 | 2;
      readonly message: string;
      readonly line?: number;
      readonly column?: number;
    };

const NONE: ExtStatus = { phase: "none" };

function failure(tier: 1 | 2, r: Extract<CheckResult, { ok: false }>): ExtStatus {
  return {
    phase: "invalid",
    tier,
    message: r.message,
    ...(r.line !== undefined ? { line: r.line } : {}),
    ...(r.column !== undefined ? { column: r.column } : {}),
  };
}

function isResult(x: unknown): x is CheckResult {
  if (typeof x !== "object" || x === null) return false;
  const r = x as { ok?: unknown; message?: unknown };
  return r.ok === true || (r.ok === false && typeof r.message === "string");
}

export interface ExtCheckerOptions {
  readonly debounceMs?: number;
  /** Resolves when no bake is running; tier 2 waits for it (UI-TOOLKIT.md section 3.5, rule 3). */
  readonly whenIdle?: () => Promise<void>;
  readonly onStatus: (status: ExtStatus) => void;
}

/** One checker per field. `update` is called with each new text; `dispose` drops anything in flight. */
export class ExtChecker {
  private seq = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private abort: AbortController | undefined;
  private last: ExtStatus = NONE;

  constructor(private readonly options: ExtCheckerOptions) {}

  get status(): ExtStatus {
    return this.last;
  }

  private emit(status: ExtStatus): void {
    this.last = status;
    this.options.onStatus(status);
  }

  private cancel(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    this.abort?.abort();
    this.abort = undefined;
  }

  /** Checks `text`. A text that is empty, or a helper that is missing or that throws, shows nothing. */
  update(text: string, helper: ParamHelper | undefined, ctx: HelperContext): void {
    this.cancel();
    const mine = ++this.seq;
    if (helper === undefined || text === "") {
      this.emit(NONE);
      return;
    }
    let tier1: unknown;
    try {
      tier1 = helper.check(text, ctx);
    } catch {
      tier1 = null;
    }
    if (!isResult(tier1)) {
      this.emit(NONE);
      return;
    }
    if (!tier1.ok) {
      this.emit(failure(1, tier1));
      return;
    }
    if (helper.checkAsync === undefined) {
      this.emit({ phase: "valid" });
      return;
    }
    this.emit({ phase: "checking" });
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.runAsync(mine, text, helper, ctx);
    }, this.options.debounceMs ?? ASYNC_DEBOUNCE_MS);
  }

  private async runAsync(
    mine: number,
    text: string,
    helper: ParamHelper,
    ctx: HelperContext,
  ): Promise<void> {
    const controller = new AbortController();
    this.abort = controller;
    const outcome = await this.ask(mine, text, helper, ctx, controller.signal);
    if (mine !== this.seq) return; // a reply for older text is dropped (rule 1)
    this.abort = undefined;
    if (outcome === null) this.emit(NONE);
    else this.emit(outcome.ok ? { phase: "valid" } : failure(2, outcome));
  }

  /** The answer of tier 2, or `null` when it could not run (failure is quiet, rule 5) or was superseded. */
  private async ask(
    mine: number,
    text: string,
    helper: ParamHelper,
    ctx: HelperContext,
    signal: AbortSignal,
  ): Promise<CheckResult | null> {
    try {
      await this.options.whenIdle?.();
      if (mine !== this.seq) return null;
      const answer: unknown = await helper.checkAsync?.(text, ctx, signal);
      return isResult(answer) ? answer : null;
    } catch {
      return null;
    }
  }

  dispose(): void {
    this.seq++;
    this.cancel();
  }
}

/**
 * The inputs of the step at `path` that the bake's per-step schema knows (UI-TOOLKIT.md section 3.4): the data that enters
 * it, from the last bake. A binary step has two, named by their headings ("Left: from step 3"), a unary step one, named
 * by the path of the step that feeds it. The list is empty before a bake, and a step after a failed one has an input with
 * no schema.
 */
export function inputsFor(
  recipe: Recipe,
  path: string,
  result: BakeResult | null,
): readonly HelperInput[] {
  if (result === null) return [];
  const sources = inputSources(recipe, path) ?? [
    { heading: null, from: dataSourcePath(recipe, path) },
  ];
  const inputs: HelperInput[] = [];
  for (const source of sources) {
    if (source.from === null) continue;
    const out = result.steps.find((s) => s.path === source.from)?.out;
    inputs.push({
      name: source.heading ?? source.from,
      ...(out?.schema !== undefined ? { schema: out.schema } : {}),
      ...(out?.schemaTruncated === true ? { truncated: true } : {}),
    });
  }
  return inputs;
}
