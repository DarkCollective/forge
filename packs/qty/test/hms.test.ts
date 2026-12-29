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
 * The ops of `hms`: random times against sums on BigInt counts of a small unit, there and back in every style, and the
 * forms that are read or refused. The vectors of `vocab/hms.test.json` run with the pack's own (pack.test.ts).
 */
import type { ForgeRuntime } from "@forge/lang";
import { beforeAll, describe, expect, test } from "vitest";
import { loadRuntime } from "./helpers/runtime.js";

let rt: ForgeRuntime;
beforeAll(async () => {
  rt = await loadRuntime();
}, 60_000);

const q = (s: string): string => JSON.stringify(s);
async function run(source: string): Promise<string> {
  const r = await rt.run(`${source} .`);
  return r.ok ? r.output.trim() : r.error.code;
}
const exact = (t: string): Promise<string> => run(`${q(t)} "exact" hms:to-decimal`);

/** A repeatable stream of whole numbers below n. */
function stream(seed: number): (n: number) => number {
  let s = seed;
  return (n) => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return Math.floor((s / 2147483648) * n);
  };
}

/** Microseconds as h:mm:ss with only the decimals that are needed. */
function clock(us: bigint): string {
  const a = us < 0n ? -us : us;
  const two = (n: bigint): string => String(n).padStart(2, "0");
  const tail = String(a % 1_000_000n)
    .padStart(6, "0")
    .replace(/0+$/, "");
  const text = `${a / 3_600_000_000n}:${two((a / 60_000_000n) % 60n)}:${two((a / 1_000_000n) % 60n)}${tail === "" ? "" : `.${tail}`}`;
  return us < 0n ? `-${text}` : text;
}

describe("random times", () => {
  test("sums, differences, multiples and shares", async () => {
    const next = stream(7);
    const time = (): bigint => {
      const us =
        BigInt(next(200)) * 3_600_000_000n +
        BigInt(next(3600)) * 1_000_000n +
        BigInt(next(1_000_000));
      return next(3) === 0 ? -us : us;
    };
    for (let i = 0; i < 150; i++) {
      const [a, b, k] = [time(), time(), BigInt(1 + next(40))];
      const go = (y: string, op: string): Promise<string> =>
        run(`${q(clock(a))} ${q(y)} "${op}" "same" 6 hms:arith`);
      expect(await go(clock(b), "add")).toBe(clock(a + b));
      expect(await go(clock(b), "sub")).toBe(clock(a - b));
      expect(await go(String(k), "mul")).toBe(clock(a * k));
      // Half away from zero at the last place.
      const size = a < 0n ? -a : a;
      const share = (2n * size + k) / (2n * k);
      expect(await go(String(k), "div")).toBe(clock(a < 0n ? -share : share));
    }
  });
  test("there and back in every style", async () => {
    const next = stream(11);
    for (let i = 0; i < 100; i++) {
      const n = `${next(2) === 0 ? "-" : ""}${next(400) * 3600 + next(3600) + 1}/3600`;
      const value = await exact(n);
      for (const style of ["colon", "letters", "degrees"]) {
        const t = await run(`${q(n)} "${style}" 6 hms:from-decimal`);
        expect(await exact(t), t).toBe(value);
      }
    }
  });
});

describe("the forms", () => {
  test.each([
    ["2:30:15", "601/240"],
    [" 2:30\n", "5/2"],
    ["2h30m15s", "601/240"],
    ["2 hrs 30 mins 15 secs", "601/240"],
    ["2H 15S", "481/240"],
    ["12°30′15″", "3001/240"],
    ["12° 30' 15''", "3001/240"],
    ["12 degrees 30 minutes", "25/2"],
    ["+1:30", "3/2"],
    ["- 1h 30m", "-3/2"],
    ["100:00", "100"],
    ["0:00:00.000001", "1/3600000000"],
    ["2.504", "313/125"],
    ["1e-3", "1/1000"],
    ["1.5E+2", "150"],
    ["12.1[deg]", "121/10"],
    ["-12.1[deg]", "-121/10"],
    ["1/2[turn]", "180"],
    ["90[min]", "3/2"],
  ])("%s is %s", async (t, want) => {
    expect(await exact(t)).toBe(want);
  });
  test.each([
    "",
    "-",
    "--1:00",
    "abc",
    "1:2:3:4",
    "2:",
    ":30",
    "1:-5",
    "1:2.5:3",
    "5s 2h",
    "1 2h",
    "2h 30",
    "2h 3h",
    "1h 2.5m 3s",
    "1.2.3",
    "1/0",
    "1/2/3",
    "1e",
    "1e999",
    "1e5e5",
    "e5",
    "3+4i",
    "3[m]",
    "2 30 15",
    "0x10",
    "٣:٠٠",
    "1[1/s]",
  ])("%s is refused", async (t) => {
    expect(await exact(t)).toBe("E_COERCE");
  });
  test.each(["1:60", "1:00:60", "2h 75m", "1° 0' 60\""])(
    "%s has a part of 60 or more",
    async (t) => {
      expect(await exact(t)).toBe("E_RANGE");
    },
  );
  test("nothing is not below zero", async () => {
    expect(await run('"-0.0000001" "colon" 0 hms:from-decimal')).toBe("0:00:00");
    expect(await run('"1:00" "1:00" "sub" "letters" 0 hms:arith')).toBe("0h 0m 0s");
  });
});
