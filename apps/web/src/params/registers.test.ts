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
import { readFileSync } from "node:fs";
import { validateRecipe } from "@forge/recipe";
import type { Recipe, Step } from "@forge/recipe";
import type { Catalogue } from "@forge/ops";
import { describe, expect, it } from "vitest";
import { describeIssue, paramIssues } from "./issues.js";
import { fieldIssues, ownIssues, stepLevelIssues } from "../recipe/issues.js";
import {
  firstRef,
  modeOf,
  optionValue,
  pickerOptions,
  refName,
  refOfOption,
  refPathOf,
  refWith,
  variableChoices,
  valueAfterSwitchBack,
} from "./registers.js";

const catalogue = JSON.parse(
  readFileSync(new URL("../../../../packages/ops/dist/catalogue.json", import.meta.url), "utf8"),
) as Catalogue;

const reg = (name: string, steps: Step[] = [], extra: object = {}): Step =>
  ({ kind: "register", name, steps, ...extra }) as Step;
const rot = (amount: unknown, extra: object = {}): Step =>
  ({ kind: "op", op: "classical:rot", params: { amount }, ...extra }) as Step;
const fork = (steps: Step[]): Step => ({
  kind: "fork",
  split: { value: "\n", enc: "utf8" },
  join: { value: "\n", enc: "utf8" },
  steps,
});
const rec = (...steps: Step[]): Recipe => ({ forge: 1, steps });
const issuesOf = (r: Recipe) => validateRecipe(r, catalogue).issues;

describe("the variable picker", () => {
  const r = rec(reg("a"), fork([reg("b"), rot(1), rot(2)]), rot(3), reg("late"));

  it("offers the registers in scope at the step, outermost first", () => {
    expect(variableChoices(r, "/steps/1/steps/1", []).map((c) => c.name)).toEqual(["a", "b"]);
    expect(variableChoices(r, "/steps/2", []).map((c) => c.name)).toEqual(["a"]);
  });
  it("offers nothing before the first register, and nothing for a path that is not a step", () => {
    expect(variableChoices(rec(rot(1), reg("a")), "/steps/0", [])).toEqual([]);
    expect(variableChoices(r, "/steps/99", [])).toEqual([]);
  });
  it("uses the step an if test belongs to", () => {
    const withIf = rec(reg("a"), {
      kind: "if",
      test: { kind: "op", op: "text:is-empty" },
      then: [],
    } as Step);
    expect(variableChoices(withIf, "/steps/1/test", []).map((c) => c.name)).toEqual(["a"]);
  });
  it("marks a register that feeds a key parameter as secret", () => {
    const keyed = rec(reg("k"), {
      kind: "op",
      op: "aes:encrypt",
      params: { key: { ref: "k" } },
    } as Step);
    const choices = variableChoices(keyed, "/steps/1", [], catalogue);
    expect(choices.map((c) => [c.name, c.secret])).toEqual([["k", true]]);
    expect(variableChoices(keyed, "/steps/1", []).map((c) => c.secret)).toEqual([false]);
  });
  it("keeps a stored name that is not in scope visible in the list", () => {
    const choices = variableChoices(r, "/steps/2", []);
    expect(pickerOptions(choices, { ref: "late" })).toEqual([
      { name: "late", kept: false, secret: false, available: false },
      { name: "a", kept: false, secret: false, available: true },
    ]);
    expect(pickerOptions(choices, { ref: "a" }).map((o) => o.name)).toEqual(["a"]);
    expect(pickerOptions(choices, undefined).map((o) => o.name)).toEqual(["a"]);
  });
});

describe("kept variables in the picker", () => {
  const keep = (name: string): Step => reg(name, [], { keep: true });

  it("come after those of the run, which hide one of the same name, and those that the pipeline stores count", () => {
    const r = rec(reg("a"), keep("total"), rot(1));
    expect(variableChoices(r, "/steps/2", ["B", "a"])).toEqual([
      { name: "a", kept: false, secret: false },
      { name: "B", kept: true, secret: false },
      { name: "total", kept: true, secret: false },
    ]);
  });
  it("are told apart from a variable of the run of the same name", () => {
    const choices = variableChoices(rec(rot(1)), "/steps/0", ["A"]);
    expect(pickerOptions(choices, { var: "A" }).map((o) => o.available)).toEqual([true]);
    expect(pickerOptions(choices, { ref: "A" })[0]).toMatchObject({
      kept: false,
      available: false,
    });
    expect(pickerOptions(choices, { var: "gone" })[0]).toMatchObject({
      kept: true,
      available: false,
    });
  });
  it("are written as a reference of their own, through the option of the list too", () => {
    const [choice] = variableChoices(rec(rot(1)), "/steps/0", ["A"]);
    expect(firstRef([choice as NonNullable<typeof choice>])).toEqual({ var: "A" });
    const option = optionValue(choice as NonNullable<typeof choice>);
    expect(refOfOption(option, "")).toEqual({ var: "A" });
    expect(refOfOption(option, "k")).toEqual({ var: "A", path: "k" });
    expect(refOfOption("A", "k")).toEqual({ ref: "A", path: "k" });
    expect([modeOf({ var: "A" }), refName({ var: "A" })]).toEqual(["variable", "A"]);
  });
});

describe("the Value / Variable switch", () => {
  it("tells the two modes apart by shape", () => {
    expect(modeOf({ ref: "a" })).toBe("variable");
    expect(modeOf({ value: "a", enc: "utf8" })).toBe("value");
    expect(modeOf(3)).toBe("value");
    expect(modeOf(undefined)).toBe("value");
    expect(refName({ ref: "a" })).toBe("a");
    expect(refName("a")).toBeUndefined();
  });
  it("switches to the nearest register, or nothing when there is none", () => {
    expect(firstRef([])).toBeUndefined();
    const choices = variableChoices(rec(reg("a"), reg("b"), rot(1)), "/steps/2", []);
    expect(firstRef(choices)).toEqual({ ref: "b" });
  });
  it("switches back to the last value, or to the default", () => {
    expect(valueAfterSwitchBack(7)).toBe(7);
    expect(valueAfterSwitchBack({ value: "ab", enc: "hex" })).toEqual({ value: "ab", enc: "hex" });
    expect(valueAfterSwitchBack(undefined)).toBeUndefined();
    expect(valueAfterSwitchBack({ ref: "a" })).toBeUndefined();
  });
  it("a reference skips the static constraint check (it is checked when the pipeline runs)", () => {
    const bad = issuesOf(rec(rot(99)));
    expect(paramIssues(bad, "/steps/0", "amount").length).toBeGreaterThan(0);
    const viaRef = issuesOf(rec(reg("n"), rot({ ref: "n" }, {})));
    expect(viaRef.filter((i) => i.severity === "error")).toEqual([]);
  });
});

describe("a path into a register's value (RECIPES.md section 3.4.1)", () => {
  it("reads and writes the path of a reference; an empty path is not written", () => {
    expect(refPathOf({ ref: "a", path: "items[0]" })).toBe("items[0]");
    expect(refPathOf({ ref: "a" })).toBe("");
    expect(refPathOf("items")).toBe("");
    expect(refWith("a", "")).toEqual({ ref: "a" });
    expect(refWith("a", "key")).toEqual({ ref: "a", path: "key" });
    expect(modeOf({ ref: "a", path: "key" })).toBe("variable");
    expect(refName({ ref: "a", path: "key" })).toBe("a");
  });

  it("a malformed path is an issue on the parameter, shown with the validator's position", () => {
    const r = rec(reg("a"), rot({ ref: "a", path: "a b" }));
    const issues = paramIssues(issuesOf(r), "/steps/1", "amount");
    expect(issues.map((i) => `${i.code} ${i.path}`)).toEqual([
      "bad-value /steps/1/params/amount/path",
    ]);
    expect(describeIssue(issues[0] as never)).toBe("bad path at position 1: expected . or [");
    expect(
      paramIssues(issuesOf(rec(reg("a"), rot({ ref: "a", path: "n" }))), "/steps/1", "amount"),
    ).toEqual([]);
  });
});

describe("issue mapping of the register and return codes", () => {
  const find = (r: Recipe, code: string) => {
    const hit = issuesOf(r).find((i) => i.code === code);
    expect(hit, code).toBeDefined();
    return hit as NonNullable<typeof hit>;
  };

  it("unknown-register lands on the parameter, with a message for each reason", () => {
    const cases: [string, Recipe][] = [
      ["not-defined", rec(rot({ ref: "nope" }))],
      ["not-yet-defined", rec(rot({ ref: "a" }), reg("a"))],
      ["out-of-scope", rec(fork([reg("a")]), rot({ ref: "a" }))],
      ["disabled", rec(reg("a", [], { disabled: true }), rot({ ref: "a" }))],
    ];
    const seen = new Set<string>();
    for (const [reason, r] of cases) {
      const issue = find(r, "unknown-register");
      expect(issue.detail?.["reason"], reason).toBe(reason);
      const path = r.steps.findIndex((s) => s.kind === "op");
      expect(issue.path).toBe(`/steps/${path}/params/amount/ref`);
      expect(paramIssues([issue], `/steps/${path}`, "amount")).toHaveLength(1);
      const text = describeIssue(issue);
      expect(text, reason).toContain('"');
      expect(text).not.toBe(issue.message);
      seen.add(text);
    }
    expect(seen.size).toBe(4);
  });

  it("unknown-register in the op test of an if lands on that parameter", () => {
    const r = rec({
      kind: "if",
      test: { kind: "op", op: "regex:test", params: { pattern: "a", flags: { ref: "q" } } },
      then: [],
    } as Step);
    const issue = issuesOf(r).find((i) => i.code === "unknown-register");
    expect(issue?.path).toBe("/steps/0/test/params/flags/ref");
    expect(paramIssues(issuesOf(r), "/steps/0/test", "flags").map((i) => i.code)).toContain(
      "unknown-register",
    );
  });

  it("duplicate-register shows on the name field of the register card, not at step level", () => {
    const r = rec(reg("a"), reg("a"));
    const issue = find(r, "duplicate-register");
    expect(issue.path).toBe("/steps/1/name");
    expect(fieldIssues(issuesOf(r), "/steps/1", "name")).toHaveLength(1);
    expect(stepLevelIssues(issuesOf(r), "/steps/1")).toEqual([]);
    expect(describeIssue(issue)).toContain("step 1");
    expect(describeIssue(issue)).toContain("another name");
  });

  it("bad-position shows on the return card, with the container named", () => {
    const r = rec(fork([{ kind: "return" }]));
    const issue = find(r, "bad-position");
    expect(issue.path).toBe("/steps/0/steps/0");
    expect(stepLevelIssues(issuesOf(r), "/steps/0/steps/0").map((i) => i.code)).toEqual([
      "bad-position",
    ]);
    const text = describeIssue(issue);
    expect(text).toContain("Fork step 1");
    expect(text).toContain("branches of an If");
  });

  it("unreachable-step is a warning on the first step after the return", () => {
    const r = rec({ kind: "return" }, rot(1), rot(2));
    const issue = find(r, "unreachable-step");
    expect(issue.severity).toBe("warning");
    expect(issue.path).toBe("/steps/1");
    expect(ownIssues(issuesOf(r), "/steps/1").map((i) => i.code)).toContain("unreachable-step");
    expect(describeIssue(issue)).toContain("Return at step 1");
  });

  it("leaves the validator's text for every other code", () => {
    const issue = issuesOf(rec(rot(99)))[0];
    expect(issue).toBeDefined();
    expect(describeIssue(issue as NonNullable<typeof issue>)).toBe(issue?.message);
  });
});
