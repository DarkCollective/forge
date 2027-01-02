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

import { fileURLToPath } from "node:url";
import { createBundleLoader } from "@forge/ops";
import type { Catalogue } from "@forge/ops";
import { createNodeProvider } from "@forge/ops/node";
import { compileRecipe } from "@forge/recipe";
import { createBakerCore } from "@forge/worker";
import type { Baker } from "@forge/worker";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createConsoleCore } from "../fl/console-core.js";
import type { ConsoleCore } from "../fl/console-core.js";
import type { WorkerMessage } from "../fl/protocol.js";
import { MAX_TEXT, promptLine } from "./from-pipeline.js";
import type { PromptLine } from "./from-pipeline.js";

const ops = fileURLToPath(new URL("../../../../packages/ops", import.meta.url));
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

let core: ConsoleCore;
let baker: Baker;
let catalogue: Catalogue;
let id = 0;

async function send(message: object): Promise<WorkerMessage[]> {
  const out: WorkerMessage[] = [];
  await core.handle({ ...message, id: ++id } as never, (m) => void out.push(m));
  return out;
}

beforeAll(async () => {
  const loadBundle = createBundleLoader(createNodeProvider(ops));
  core = createConsoleCore({ loadBundle });
  const ready = (await send({ type: "init", units: [], packs: [] })).find(
    (m) => m.type === "ready",
  );
  if (ready === undefined) throw new Error("the console did not start");
  ({ catalogue } = ready);
  baker = createBakerCore({ loadBundle });
  await baker.init({});
}, 60_000);
afterAll(() => baker.dispose());

const op = (name: string, params: object = {}) => ({ kind: "op", op: name, params });
const utf8 = (value: string) => ({ value, enc: "utf8" });

function lineOf(steps: readonly unknown[], input: Uint8Array | string): PromptLine {
  const c = compileRecipe({ forge: 1, steps } as never, catalogue);
  if (!c.ok) throw new Error(JSON.stringify(c.issues));
  return promptLine(c.text, typeof input === "string" ? bytes(input) : input);
}

/** What the prompt leaves on top of an empty stack, as text. */
async function typed(line: string): Promise<string> {
  await send({ type: "run", source: "clear" });
  const r = (await send({ type: "run", source: line })).find((m) => m.type === "result");
  if (r === undefined) return "no result";
  if (!r.ok) return r.error?.message ?? "failed";
  return `${r.panel?.depth}: ${r.stack.at(-1)?.replace(/^<\d+> /, "") ?? ""}`;
}

describe("a pipeline as a line", () => {
  it("is the input and the steps, without comments and steps that are off", () => {
    const { line, notes } = lineOf(
      [
        { kind: "comment", text: "a comment" },
        { ...op("case:swap-case"), note: "a note" },
        { ...op("case:swap-case"), disabled: true },
        op("fl:run", { code: 'rev  \\ turn "it"', takes: "text" }),
      ],
      'say "hi"\n',
    );
    expect(line).toBe('"say \\"hi\\"\\n" case:swap-case "rev  \\\\ turn \\"it\\"" "text" fl:run');
    expect(notes).toEqual([]);
  });

  it.each([
    ["operations", [op("case:swap-case"), op("fl:run", { code: "len 2 *", takes: "text" })], "aBc"],
    [
      "a fork with an if",
      [
        {
          kind: "fork",
          split: utf8(","),
          join: utf8("-"),
          steps: [
            {
              kind: "if",
              test: { kind: "regex", pattern: "b" },
              then: [op("case:swap-case")],
              else: [op("fl:run", { code: "rev", takes: "text" })],
            },
          ],
        },
      ],
      "ab,cd",
    ],
    [
      "a variable of the run",
      [
        { kind: "register", name: "x", steps: [op("case:swap-case")] },
        op("fl:run", { code: "rev", takes: "text" }),
        { kind: "repeat", times: 2, steps: [op("case:swap-case")] },
      ],
      "ab",
    ],
    ["a return", [op("case:swap-case"), { kind: "return" }, op("case:swap-case")], "ab"],
  ])("gives in the console what the pipeline gives: %s", async (_name, steps, input) => {
    const baked = await baker.bake({ forge: 1, steps } as never, bytes(input), {
      trust: "trusted",
    });
    if (!baked.ok) throw new Error(baked.error.message);
    const { text } = baked.output as { text: string };
    const shown = baked.output.kind === "int" ? text : JSON.stringify(text);
    const got = (await typed(lineOf(steps, input).line)).replace(
      /#\[ ([0-9a-f ]*) \]/,
      (_all, hex: string) => JSON.stringify(Buffer.from(hex.replaceAll(" ", ""), "hex").toString()),
    );
    expect(got).toBe(`1: ${shown}`);
  });

  it("writes an input that is no text as bytes", async () => {
    const { line } = lineOf(
      [op("fl:run", { code: "len", takes: "as-is" })],
      new Uint8Array([255, 0]),
    );
    expect(await typed(line)).toBe("1: 2");
  });

  it("leaves a long input out and says so", () => {
    const { line, notes } = lineOf([op("case:swap-case")], "x".repeat(MAX_TEXT + 1));
    expect(line).toBe(" case:swap-case");
    expect(notes).toEqual([expect.stringContaining("too long for one line")]);
  });

  it("warns of another tab and of a variable that is kept", () => {
    expect(lineOf([op("input:tab", { tab: "b" })], "").notes[0]).toContain("another input tab");
    const keep = { kind: "register", name: "a", keep: true, steps: [] };
    expect(lineOf([keep], "1").notes).toEqual(["It stores a variable when you press Enter."]);
  });
});
