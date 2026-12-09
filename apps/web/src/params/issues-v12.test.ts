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
// RW10: the plain-language texts of the issue codes and reasons that recipe format 1.2 added, and of the missing-tab error.
import type { RecipeIssue } from "@forge/recipe";
import { describe, expect, it } from "vitest";
import { bakeErrorText } from "../bake/format.js";
import { createActions, createAppStore } from "../state/actions.js";
import { describeIssue } from "./issues.js";

const issue = (
  code: RecipeIssue["code"],
  detail: Record<string, unknown>,
  message = "validator message",
): RecipeIssue => ({ code, severity: "error", path: "/steps/0", message, detail });

describe("describeIssue: the 1.2 codes", () => {
  const cases: [RecipeIssue, RegExp][] = [
    [issue("bad-slot", { reason: "not-slot-op", op: "x:y" }), /x:y has no lanes/],
    [issue("bad-slot", { reason: "mixed-slots" }), /mixes the lanes/],
    [
      issue("bad-slot", { reason: "wrong-slots", op: "relix:fix", expected: "base,step" }),
      /base and step/,
    ],
    [issue("bad-slot", { reason: "piped-slot-present", slot: "left" }), /"left" lane takes/],
    [issue("bad-slot", { reason: "slot-in-params", slot: "right", op: "a:b" }), /is a lane/],
    [issue("missing-slot", { reason: "absent", slot: "right" }), /"right" lane is missing/],
    [issue("missing-slot", { reason: "empty", slot: "step" }), /no enabled step/],
    [issue("missing-slot", { reason: "no-slots", op: "a:b" }), /needs its lanes/],
    [issue("unused-pipe", { op: "a:b" }), /not used/],
    [issue("pack-not-enabled", { op: "relix:run", vocab: "relix", pack: "relix" }), /turned off/],
    [
      issue("bad-position", { kind: "relix:recur", reason: "outside-step-slot" }),
      /step lane of Fix or Iterate/,
    ],
    [issue("bad-position", { containerKind: "op", slot: "left" }), /"left" lane of a step/],
  ];
  it.each(cases)("%#: says what to do", (i, pattern) => {
    expect(describeIssue(i)).toMatch(pattern);
    expect(describeIssue(i)).not.toBe(i.message);
  });

  it("keeps the validator message for a reason it does not know", () => {
    expect(describeIssue(issue("bad-slot", { reason: "new-reason" }))).toBe("validator message");
    expect(describeIssue(issue("missing-slot", {}))).toBe("validator message");
  });
});

describe("bakeErrorText", () => {
  it("turns no-such-input into the text of RECIPES-1.2.md section 7.4", () => {
    const text = bakeErrorText({
      message: "there is no input tab named 'customers.csv'",
      detail: { reason: "no-such-input", tab: "customers.csv", tabs: ["orders.b64"] },
    });
    expect(text).toBe(
      'This pipeline reads the tab "customers.csv". There is no such tab. Add one with that name, or change the step.',
    );
  });
  it("leaves every other error alone", () => {
    expect(bakeErrorText({ message: "boom", detail: { reason: "other" } })).toBe("boom");
    expect(bakeErrorText({ message: "boom" })).toBe("boom");
  });
});

describe("loadDocument with the tabs of a link", () => {
  const recipe = { forge: 1, steps: [] } as never;
  const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);

  it("names the active tab, and adds or fills the other tabs by name", () => {
    const store = createAppStore({
      layout: { sizes: [1, 1, 1] } as never,
      theme: "system",
    });
    const actions = createActions(store, false);
    actions.loadDocument({
      recipe,
      input: bytes("main"),
      inputName: "orders",
      tabs: [{ name: "customers", bytes: bytes("c1") }],
    });
    expect(store.get().inputs.map((t) => t.name)).toEqual(["orders", "customers"]);
    expect(store.get().inputs[0]?.bytes).toEqual(bytes("main"));
    expect(store.get().activeInputId).toBe(store.get().inputs[0]?.id);
    // a tab of that name is filled, not duplicated
    actions.loadDocument({ recipe, tabs: [{ name: "customers", bytes: bytes("c2") }] });
    expect(store.get().inputs).toHaveLength(2);
    expect(store.get().inputs[1]?.bytes).toEqual(bytes("c2"));
  });
});
