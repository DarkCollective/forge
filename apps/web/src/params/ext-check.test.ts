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
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Recipe } from "@forge/recipe";
import type { BakeResult } from "@forge/worker";
import type { CheckResult, HelperContext, ParamHelper } from "../packs/page-types.js";
import {
  ASYNC_DEBOUNCE_MS,
  ExtChecker,
  codePoints,
  countText,
  inputsFor,
  offsetOf,
  spanOf,
  type ExtStatus,
} from "./ext-check.js";

const ctx: HelperContext = { op: "demo:tally", param: "counts" };

describe("positions", () => {
  test("code points, not UTF-16 units", () => {
    expect(codePoints("a\u{1F600}b")).toBe(3);
    expect(countText("x".repeat(3799))).toBe("");
    expect(countText("x".repeat(4012))).toBe("4,012 of 4,096");
    expect(countText("\u{1F600}".repeat(3800))).toBe("3,800 of 4,096");
  });

  test("a line and column in code points become a UTF-16 index", () => {
    const text = "a\u{1F600}b\ncd";
    expect(offsetOf(text, 1, 1)).toBe(0);
    expect(offsetOf(text, 1, 3)).toBe(3); // after the astral character
    expect(offsetOf(text, 2, 2)).toBe(text.indexOf("d"));
    expect(offsetOf(text, 1, 99)).toBe(4); // clamped to the end of the line
    expect(offsetOf(text, 9, 1)).toBe(text.length);
  });

  test("the span is the code point at the position", () => {
    expect(spanOf("a\u{1F600}b", { line: 1, column: 2 })).toEqual({ start: 1, end: 3 });
    expect(spanOf("ab", { line: 1, column: 3 })).toEqual({ start: 2, end: 2 });
    expect(spanOf("ab", {})).toBeNull();
  });
});

describe("ExtChecker", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const make = (opts: { whenIdle?: () => Promise<void> } = {}) => {
    const seen: ExtStatus[] = [];
    const checker = new ExtChecker({ onStatus: (s) => seen.push(s), ...opts });
    return { checker, seen };
  };
  const helper = (over: Partial<ParamHelper> = {}): ParamHelper => ({
    kind: "k",
    check: (t) =>
      t.includes("!") ? { ok: false, message: "no bang", line: 1, column: 1 } : { ok: true },
    ...over,
  });

  test("tier 1 only: valid, invalid with a position, and nothing for no helper or empty text", () => {
    const { checker } = make();
    checker.update("ok", helper(), ctx);
    expect(checker.status).toEqual({ phase: "valid" });
    checker.update("a!", helper(), ctx);
    expect(checker.status).toEqual({
      phase: "invalid",
      tier: 1,
      message: "no bang",
      line: 1,
      column: 1,
    });
    checker.update("ok", undefined, ctx);
    expect(checker.status).toEqual({ phase: "none" });
    checker.update("", helper(), ctx);
    expect(checker.status).toEqual({ phase: "none" });
  });

  test("a helper that throws or answers nonsense shows nothing", () => {
    const { checker } = make();
    checker.update(
      "x",
      helper({
        check: () => {
          throw new Error("boom");
        },
      }),
      ctx,
    );
    expect(checker.status).toEqual({ phase: "none" });
    checker.update("x", helper({ check: () => ({}) as unknown as CheckResult }), ctx);
    expect(checker.status).toEqual({ phase: "none" });
  });

  test("tier 2 runs after the debounce, and only when tier 1 passed", async () => {
    const checkAsync = vi.fn(() =>
      Promise.resolve<CheckResult>({ ok: false, message: "parse", line: 1, column: 4 }),
    );
    const { checker } = make();
    checker.update("a!", helper({ checkAsync }), ctx);
    await vi.advanceTimersByTimeAsync(ASYNC_DEBOUNCE_MS * 2);
    expect(checkAsync).not.toHaveBeenCalled();

    checker.update("abcd", helper({ checkAsync }), ctx);
    expect(checker.status).toEqual({ phase: "checking" });
    await vi.advanceTimersByTimeAsync(ASYNC_DEBOUNCE_MS - 1);
    expect(checkAsync).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(checkAsync).toHaveBeenCalledTimes(1);
    expect(checker.status).toEqual({
      phase: "invalid",
      tier: 2,
      message: "parse",
      line: 1,
      column: 4,
    });
  });

  test("typing again aborts the request and drops its late reply (sequence numbers)", async () => {
    const signals: AbortSignal[] = [];
    const resolvers: ((r: CheckResult) => void)[] = [];
    const checkAsync = (_t: string, _c: HelperContext, signal: AbortSignal) => {
      signals.push(signal);
      return new Promise<CheckResult>((resolve) => resolvers.push(resolve));
    };
    const { checker } = make();
    checker.update("one", helper({ checkAsync }), ctx);
    await vi.advanceTimersByTimeAsync(ASYNC_DEBOUNCE_MS);
    checker.update("two", helper({ checkAsync }), ctx);
    expect(signals[0]?.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(ASYNC_DEBOUNCE_MS);
    resolvers[1]?.({ ok: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(checker.status).toEqual({ phase: "valid" });
    resolvers[0]?.({ ok: false, message: "stale" }); // the older reply arrives late
    await vi.advanceTimersByTimeAsync(0);
    expect(checker.status).toEqual({ phase: "valid" });
  });

  test("a check that cannot run is quiet", async () => {
    const { checker } = make();
    checker.update(
      "abc",
      helper({ checkAsync: () => Promise.reject(new Error("worker busy")) }),
      ctx,
    );
    await vi.advanceTimersByTimeAsync(ASYNC_DEBOUNCE_MS);
    expect(checker.status).toEqual({ phase: "none" });
  });

  test("the request waits for a running bake", async () => {
    let release: () => void = () => undefined;
    const idle = new Promise<void>((resolve) => (release = resolve));
    const checkAsync = vi.fn(() => Promise.resolve<CheckResult>({ ok: true }));
    const { checker } = make({ whenIdle: () => idle });
    checker.update("abc", helper({ checkAsync }), ctx);
    await vi.advanceTimersByTimeAsync(ASYNC_DEBOUNCE_MS * 3);
    expect(checkAsync).not.toHaveBeenCalled();
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(checkAsync).toHaveBeenCalledTimes(1);
    expect(checker.status).toEqual({ phase: "valid" });
  });

  test("dispose drops what is in flight", async () => {
    const checkAsync = vi.fn(() => Promise.resolve<CheckResult>({ ok: false, message: "late" }));
    const { checker } = make();
    checker.update("abc", helper({ checkAsync }), ctx);
    checker.dispose();
    await vi.advanceTimersByTimeAsync(ASYNC_DEBOUNCE_MS * 2);
    expect(checkAsync).not.toHaveBeenCalled();
  });
});

describe("inputsFor", () => {
  const recipe = {
    forge: 1,
    steps: [
      { kind: "op", op: "csv:parse" },
      { kind: "op", op: "table:filter", params: { expr: "x" } },
    ],
  } as unknown as Recipe;
  const result = (steps: unknown[]) => ({ steps }) as unknown as BakeResult;

  test("the schema of the step that feeds this one", () => {
    const schema = [{ name: "id", type: "int" }];
    expect(
      inputsFor(recipe, "/steps/1", result([{ path: "/steps/0", out: { tag: "ext", schema } }])),
    ).toEqual([{ name: "/steps/0", schema }]);
  });

  test("none before a bake, none for the first step, an input with no schema after a failure", () => {
    expect(inputsFor(recipe, "/steps/1", null)).toEqual([]);
    expect(inputsFor(recipe, "/steps/0", result([]))).toEqual([]);
    expect(inputsFor(recipe, "/steps/1", result([{ path: "/steps/0" }]))).toEqual([
      { name: "/steps/0" },
    ]);
    expect(
      inputsFor(
        recipe,
        "/steps/1",
        result([{ path: "/steps/0", out: { tag: "ext", schemaTruncated: true } }]),
      ),
    ).toEqual([{ name: "/steps/0", truncated: true }]);
  });
});
