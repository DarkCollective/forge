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
 * The options reader (MATH.md section 4.4): defaults equal the manifest's, bad values are treated as unset, and a run
 * with `RunOptions.options` reaches `ctx.option`.
 */
import { readFileSync } from "node:fs";
import { createRuntime, definePrimitive } from "@forge/lang";
import type { PrimitiveContext } from "@forge/lang";
import { describe, expect, test } from "vitest";
import { MATH_OPTION_DEFAULTS, MATH_OPTION_KEYS, readMathOptions } from "./options.js";

const ctxOf = (o: Record<string, string | number | boolean>) => ({ option: (k: string) => o[k] });

interface ManifestOption {
  key: string;
  type: string;
  choices?: string[];
  default: string | boolean;
}
const manifest = JSON.parse(
  readFileSync(new URL("../../manifest.json", import.meta.url), "utf8"),
) as { options: ManifestOption[] };

describe("readMathOptions", () => {
  test("nothing set gives the defaults", () => {
    expect(readMathOptions(ctxOf({}))).toEqual({ mode: "exact", angle: "rad", complex: true });
    expect(readMathOptions(ctxOf({}))).toEqual(MATH_OPTION_DEFAULTS);
  });

  test("each option is read independently", () => {
    expect(readMathOptions(ctxOf({ "math.mode": "approx" }))).toEqual({
      mode: "approx",
      angle: "rad",
      complex: true,
    });
    expect(readMathOptions(ctxOf({ "math.angle": "deg" })).angle).toBe("deg");
    expect(readMathOptions(ctxOf({ "math.complex": false })).complex).toBe(false);
    expect(
      readMathOptions(ctxOf({ "math.mode": "approx", "math.angle": "deg", "math.complex": false })),
    ).toEqual({
      mode: "approx",
      angle: "deg",
      complex: false,
    });
  });

  test("a value of the wrong type or outside the choices is treated as unset", () => {
    expect(readMathOptions(ctxOf({ "math.mode": "fast" })).mode).toBe("exact");
    expect(readMathOptions(ctxOf({ "math.mode": 1 })).mode).toBe("exact");
    expect(readMathOptions(ctxOf({ "math.angle": "gradians" })).angle).toBe("rad");
    expect(readMathOptions(ctxOf({ "math.complex": "false" })).complex).toBe(true);
    expect(readMathOptions(ctxOf({ "math.complex": 0 })).complex).toBe(true);
  });

  test("reads only its own three keys", () => {
    const seen: string[] = [];
    readMathOptions({
      option: (k) => {
        seen.push(k);
        return undefined;
      },
    });
    expect(seen.sort()).toEqual(["math.angle", "math.complex", "math.mode"]);
  });
});

describe("the manifest declares what the reader defaults to", () => {
  test("keys, types, choices and defaults agree", () => {
    const byKey = new Map(manifest.options.map((o) => [o.key, o]));
    expect([...byKey.keys()].sort()).toEqual(Object.values(MATH_OPTION_KEYS).sort());
    expect(byKey.get(MATH_OPTION_KEYS.mode)).toMatchObject({
      type: "choice",
      choices: ["exact", "approx"],
      default: MATH_OPTION_DEFAULTS.mode,
    });
    expect(byKey.get(MATH_OPTION_KEYS.angle)).toMatchObject({
      type: "choice",
      choices: ["rad", "deg", "grad"],
      default: MATH_OPTION_DEFAULTS.angle,
    });
    expect(byKey.get(MATH_OPTION_KEYS.complex)).toMatchObject({
      type: "toggle",
      default: MATH_OPTION_DEFAULTS.complex,
    });
  });
});

describe("through a real run", () => {
  const prim = definePrimitive("mo", "read", "( -- str )", (ctx: unknown) =>
    JSON.stringify(readMathOptions(ctx as PrimitiveContext)),
  );
  const rt = createRuntime({ primitives: [prim] });

  test("RunOptions.options reaches ctx.option and an unset option is the default", async () => {
    const plain = await rt.run("mo:read");
    expect(plain.ok && plain.stack[0]?.v).toBe('{"mode":"exact","angle":"rad","complex":true}');
    const set = await rt.run("mo:read", {
      options: { "math.mode": "approx", "math.complex": false },
    });
    expect(set.ok && set.stack[0]?.v).toBe('{"mode":"approx","angle":"rad","complex":false}');
  });
});
