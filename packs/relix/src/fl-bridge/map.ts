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
 * The value mapping of RELIX.md section 5 for the `fl` function library: scalar arguments and results of `fl.*` calls, in both
 * directions. Table cells are R4's (`../interchange`); the two agree on every shared rule (bytes as the carrier
 * `{ bytes_hex }`, decimals as plain text, temporals as ISO text).
 *
 * Relix side. The engine shim speaks tagged values, `{ t, v }` (`t` the Relix kind, `v` its value as in a table cell). A NUMBER
 * is decimal text, the temporal kinds are ISO text, STRUCT and ARRAY are JSON in which every number is a `RelixDecimal`
 * (`exact-json.ts`) and every object a `Map`. A NULL argument never gets here: the bridge returns NULL without a call
 * (section 5.4), and `hasNullArgument` is that test.
 *
 * FL side. The values of `@forge/lang`:
 *
 *   Relix -> FL                                           FL -> Relix
 *   NUMBER integral         int (bigint beyond 2^53)      int            NUMBER, scale 0
 *   NUMBER not integral     num; rat for a rat slot       num            NUMBER, shortest decimal; -0 is 0
 *   STRING                  str                           rat            NUMBER if terminating, else E_COERCE
 *   BOOLEAN                 bool                          bool, str      BOOLEAN, STRING
 *   DATE TIME TIMESTAMP     str, the ISO text             bytes          STRUCT { bytes_hex }
 *     TIMESTAMPTZ DURATION                                list           ARRAY
 *   STRUCT                  record, keys in order         record         STRUCT, keys in order; case collision E_COERCE
 *   ARRAY                   list                          ext{null}      NULL (a field, an element, or the whole result)
 *   carrier { bytes_hex }   bytes, in a `bytes` slot      ext{table}     ARRAY of STRUCT, one per row (section 6.7)
 *   NULL inside a value     ext{null}                     quot file other ext   not mappable, E_COERCE
 */
import { ForgeError, bool, int, list, nullValue, num, record, str } from "@forge/lang";
import type { ParamType, Value } from "@forge/lang";
import { plainDecimal } from "../interchange/decimal.js";
import { faithfulOf } from "../interchange/to-engine.js";
import {
  RelixDecimal,
  decimal,
  decimalText,
  isDecimal,
  parseRelixJson,
  stringifyRelixJson,
} from "./exact-json.js";
import type { RelixJson } from "./exact-json.js";

export { parseRelixJson, stringifyRelixJson } from "./exact-json.js";
export { RelixDecimal };
export type { RelixJson } from "./exact-json.js";

/** The Relix kinds of a tagged value. */
export type RelixKind =
  | "NUMBER"
  | "STRING"
  | "BOOLEAN"
  | "DATE"
  | "TIME"
  | "TIMESTAMP"
  | "TIMESTAMPTZ"
  | "DURATION"
  | "STRUCT"
  | "ARRAY";

/** An argument as the shim reports it in a miss. `v` is as in the header comment. */
export interface TaggedArg {
  readonly t: RelixKind;
  readonly v: RelixJson;
}

/** What an FL slot is: the data input or a parameter of the op. */
export interface FlSlot {
  readonly type: ParamType;
  readonly kind?: string;
}

/**
 * The reading and making of `rat` values, supplied by the symbolic pack when it is on (section 5.5). The core bridge knows no
 * rational type, so with no codec a `rat` slot or result is `E_COERCE`.
 */
export interface RatCodec {
  /** The numerator and denominator of a `rat` value (the denominator positive), or null when it is not one. */
  parts(value: Value): { readonly num: bigint; readonly den: bigint } | null;
  /** A `rat` value; the fraction is reduced and the denominator positive. */
  make(num: bigint, den: bigint): Value;
}

export interface MapOptions {
  readonly rat?: RatCodec;
  /** Rows of one table-valued result (section 6.7). Default 10,000. */
  readonly maxRowsPerCall?: number;
  /** Nesting of a struct or array. Default 512. */
  readonly maxDepth?: number;
}

export const DEFAULT_MAX_ROWS_PER_CALL = 10_000;
export const DEFAULT_MAX_DEPTH = 512;

/** The result of an `fl.*` call as a Relix value. `NULL` is the result `ext{null}`. */
export type RelixResult =
  | { readonly t: "NULL" }
  | { readonly t: "NUMBER"; readonly v: string }
  | { readonly t: "STRING"; readonly v: string }
  | { readonly t: "BOOLEAN"; readonly v: boolean }
  | { readonly t: "STRUCT"; readonly v: ReadonlyMap<string, RelixJson> }
  | { readonly t: "ARRAY"; readonly v: readonly RelixJson[] };

/** The type a registered `fl` function declares for an argument or result. */
export type EngineType = "STRING" | "NUMBER" | "BOOLEAN" | "ANY";

function coerce(message: string, detail: Record<string, unknown> = {}): ForgeError {
  return new ForgeError({
    code: "E_COERCE",
    message,
    detail: { source: "relix", ...detail },
  });
}

function tooDeep(): ForgeError {
  return new ForgeError({
    code: "E_LIMIT_VALUE",
    message: "a struct or array is nested too deep",
    detail: { source: "relix", limit: "depth" },
  });
}

/** True when any argument is NULL: the bridge returns NULL and does not call FL (section 5.4). */
export function hasNullArgument(args: readonly (TaggedArg | null | undefined)[]): boolean {
  return args.some((a) => a === null || a === undefined);
}

// ---------------------------------------------------------------------------------------------------------------------
// Bytes carriers (section 5.6)
// ---------------------------------------------------------------------------------------------------------------------

const HEX_RE = /^(?:[0-9a-fA-F]{2})*$/;

/** The hex of a carrier `{ bytes_hex: "..." }` (exactly that one key, a string), or null for any other value. */
export function carrierHex(v: RelixJson): string | null {
  if (!(v instanceof Map) || v.size !== 1) return null;
  const hex = v.get("bytes_hex");
  return typeof hex === "string" ? hex : null;
}

function hexToBytes(hex: string): Uint8Array {
  if (!HEX_RE.test(hex)) throw coerce("bytes_hex is not hexadecimal text", { reason: "bytes_hex" });
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return out;
}

function bytesToHex(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += x.toString(16).padStart(2, "0");
  return s;
}

/** The carrier struct of some bytes. */
export function carrierOf(b: Uint8Array): ReadonlyMap<string, RelixJson> {
  return new Map<string, RelixJson>([["bytes_hex", bytesToHex(b)]]);
}

// ---------------------------------------------------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------------------------------------------------

function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) [x, y] = [y, x % y];
  return x;
}

/** The FL number of a plain decimal text: `int` when integral, else the nearest double (section 5.1). */
function numberToFl(text: string): Value {
  const plain = plainDecimal(text);
  if (!/^-?\d+(?:\.\d+)?$/.test(plain))
    throw coerce(`'${text}' is not a number`, { reason: "number" });
  return plain.includes(".") ? num(Number(plain)) : int(BigInt(plain));
}

/** NUMBER to `rat`: the unscaled value over 10^scale, reduced (section 5.5). */
function numberToRat(text: string, codec: RatCodec): Value {
  const plain = plainDecimal(text);
  if (!/^-?\d+(?:\.\d+)?$/.test(plain))
    throw coerce(`'${text}' is not a number`, { reason: "number" });
  const [whole = "0", frac = ""] = plain.split(".");
  const n = BigInt(whole + frac);
  const d = 10n ** BigInt(frac.length);
  const g = gcd(n, d);
  return codec.make(n / g, d / g);
}

/** A reduced fraction as exact decimal text, or null when the denominator has a prime factor other than 2 and 5. */
export function fractionToDecimal(n: bigint, d: bigint): string | null {
  if (d === 0n) return null;
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const g = gcd(n, d);
  n /= g;
  d /= g;
  let rest = d;
  let twos = 0;
  let fives = 0;
  while (rest % 2n === 0n) {
    rest /= 2n;
    twos++;
  }
  while (rest % 5n === 0n) {
    rest /= 5n;
    fives++;
  }
  if (rest !== 1n) return null;
  const k = Math.max(twos, fives);
  const scaled = n * (10n ** BigInt(k) / d);
  const neg = scaled < 0n;
  const digits = (neg ? -scaled : scaled).toString().padStart(k + 1, "0");
  const text =
    k === 0 ? digits : `${digits.slice(0, digits.length - k)}.${digits.slice(digits.length - k)}`;
  return plainDecimal(neg ? `-${text}` : text);
}

function flNumberText(v: Value, opts: MapOptions): string | null {
  if (v.tag === "int") return String(v.v);
  if (v.tag === "num") {
    if (!Number.isFinite(v.v))
      throw new ForgeError({
        code: "E_RANGE",
        message: "a number that is not finite does not cross",
      });
    return plainDecimal(String(v.v));
  }
  if (v.tag === "ext" && v.kind === "rat") {
    const parts = opts.rat?.parts(v);
    if (parts === undefined || parts === null)
      throw coerce("a rat result needs the symbolic pack", {
        reason: "rat without the symbolic pack",
      });
    const text = fractionToDecimal(parts.num, parts.den);
    if (text === null)
      throw coerce("not a terminating decimal", {
        reason: "not a terminating decimal",
        hint: "approximate first (the symbolic pack's >num)",
      });
    return text;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Relix to FL (section 5.1)
// ---------------------------------------------------------------------------------------------------------------------

/** A value nested in a STRUCT or ARRAY as an FL value. A NULL is `ext{null}`; a nested carrier stays a record. */
export function relixJsonToFl(v: RelixJson, opts: MapOptions = {}, depth = 0): Value {
  if (depth > (opts.maxDepth ?? DEFAULT_MAX_DEPTH)) throw tooDeep();
  if (v === null) return nullValue();
  switch (typeof v) {
    case "boolean":
      return bool(v);
    case "string":
      return str(v);
    case "number":
      return numberToFl(String(v));
    default:
  }
  if (isDecimal(v)) return numberToFl(v.decimal);
  if (Array.isArray(v))
    return list((v as readonly RelixJson[]).map((x) => relixJsonToFl(x, opts, depth + 1)));
  const entries: [string, Value][] = [];
  for (const [k, x] of v as ReadonlyMap<string, RelixJson>)
    entries.push([k, relixJsonToFl(x, opts, depth + 1)]);
  return record(entries);
}

/**
 * An argument of an `fl.*` call as an FL value. `slot` is the FL slot it goes to: a `bytes` slot reads the carrier as bytes,
 * and an `ext{rat}` slot makes a `rat` of a NUMBER (only when the symbolic pack gave a codec). Any other slot gets the value
 * by its own kind, and FL's coercions or `E_TYPE` do the rest.
 */
export function relixArgToFl(arg: TaggedArg, slot?: FlSlot, opts: MapOptions = {}): Value {
  switch (arg.t) {
    case "NUMBER": {
      if (typeof arg.v !== "string" && typeof arg.v !== "number" && !isDecimal(arg.v))
        throw coerce("a NUMBER argument is decimal text", { reason: "NUMBER" });
      const text = typeof arg.v === "string" ? arg.v : decimalText(arg.v);
      if (slot?.type === "ext" && slot.kind === "rat") {
        if (opts.rat === undefined)
          throw coerce("a rat slot needs the symbolic pack", { reason: "rat" });
        return numberToRat(text, opts.rat);
      }
      return numberToFl(text);
    }
    case "STRING":
    case "DATE":
    case "TIME":
    case "TIMESTAMP":
    case "TIMESTAMPTZ":
    case "DURATION":
      if (typeof arg.v !== "string") throw coerce(`a ${arg.t} argument is text`, { reason: arg.t });
      return str(arg.v);
    case "BOOLEAN":
      if (typeof arg.v !== "boolean")
        throw coerce("a BOOLEAN argument is true or false", { reason: arg.t });
      return bool(arg.v);
    case "STRUCT": {
      if (slot?.type === "bytes") {
        const hex = carrierHex(arg.v);
        if (hex !== null) return { tag: "bytes", v: hexToBytes(hex) };
      }
      return relixJsonToFl(arg.v, opts);
    }
    case "ARRAY":
      return relixJsonToFl(arg.v, opts);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// FL to Relix (section 5.2)
// ---------------------------------------------------------------------------------------------------------------------

/** Case folding as Relix field lookup does it (`StructValue.field`: `equalsIgnoreCase`, one character at a time). */
function foldKey(k: string): string {
  let out = "";
  for (const c of k) {
    let u = c.toUpperCase();
    if ([...u].length !== 1) u = c;
    let l = u.toLowerCase();
    if ([...l].length !== 1) l = u;
    out += l;
  }
  return out;
}

function notMappable(v: Value): ForgeError {
  const what = v.tag === "ext" ? `ext{${v.kind}}` : v.tag;
  return coerce(`a ${what} value does not map to Relix`, { reason: "not mappable", value: what });
}

type TableCell = string | number | boolean | null;

/** The rows of a `table` payload as structs, one per row (section 6.7). */
function tableToArray(payload: unknown, opts: MapOptions): RelixJson[] {
  const f = faithfulOf(payload);
  const max = opts.maxRowsPerCall ?? DEFAULT_MAX_ROWS_PER_CALL;
  if (f.rows.length > max)
    throw new ForgeError({
      code: "E_LIMIT_VALUE",
      message: `a table-valued call returned ${f.rows.length} rows, more than ${max}`,
      detail: { source: "relix", limit: "maxRowsPerCall", value: f.rows.length },
    });
  return f.rows.map((row) => {
    const o = new Map<string, RelixJson>();
    f.columns.forEach((c, k) => {
      const cell = row[k] as TableCell;
      let out: RelixJson;
      if (cell === null) out = null;
      else if (c.type === "int" || c.type === "num") out = decimal(String(cell));
      else if (c.type === "bool") out = cell as boolean;
      else if (c.type === "json") out = parseJson(cell as string, c.name);
      else if (c.origin === "BYTES") out = new Map([["bytes_hex", String(cell).toLowerCase()]]);
      else out = String(cell);
      o.set(c.name, out);
    });
    return o;
  });
}

function parseJson(text: string, column: string): RelixJson {
  try {
    return parseRelixJson(text);
  } catch {
    throw coerce(`column '${column}': the cell is not JSON text`, { column });
  }
}

/** An FL value nested in a STRUCT or ARRAY, as Relix JSON. */
export function flToRelixJson(v: Value, opts: MapOptions = {}, depth = 0): RelixJson {
  if (depth > (opts.maxDepth ?? DEFAULT_MAX_DEPTH)) throw tooDeep();
  const n = flNumberText(v, opts);
  if (n !== null) return decimal(n);
  switch (v.tag) {
    case "str":
      return v.v;
    case "bool":
      return v.v;
    case "bytes":
      return carrierOf(v.v);
    case "list":
      return v.v.map((x) => flToRelixJson(x, opts, depth + 1));
    case "record": {
      const seen = new Map<string, string>();
      const out = new Map<string, RelixJson>();
      for (const [k, x] of v.v) {
        const folded = foldKey(k);
        const other = seen.get(folded);
        if (other !== undefined)
          throw coerce(`the keys '${other}' and '${k}' differ only in case`, {
            reason: "case-colliding keys",
            keys: [other, k],
          });
        seen.set(folded, k);
        out.set(k, flToRelixJson(x, opts, depth + 1));
      }
      return out;
    }
    case "ext":
      if (v.kind === "null") return null;
      if (v.kind === "table") return tableToArray(v.v, opts);
      throw notMappable(v);
    default:
      throw notMappable(v);
  }
}

/** The result of an `fl.*` call as a Relix value. */
export function flResultToRelix(v: Value, opts: MapOptions = {}): RelixResult {
  const n = flNumberText(v, opts);
  if (n !== null) return { t: "NUMBER", v: n };
  switch (v.tag) {
    case "str":
      return { t: "STRING", v: v.v };
    case "bool":
      return { t: "BOOLEAN", v: v.v };
    case "bytes":
      return { t: "STRUCT", v: carrierOf(v.v) };
    case "list":
    case "record": {
      const j = flToRelixJson(v, opts);
      return v.tag === "list"
        ? { t: "ARRAY", v: j as readonly RelixJson[] }
        : { t: "STRUCT", v: j as ReadonlyMap<string, RelixJson> };
    }
    case "ext":
      if (v.kind === "null") return { t: "NULL" };
      if (v.kind === "table") return { t: "ARRAY", v: tableToArray(v.v, opts) };
      throw notMappable(v);
    default:
      throw notMappable(v);
  }
}

/**
 * The value of a `flFill` entry for a result: JSON text read by the function's declared return type (the shim reads a NUMBER
 * as a decimal and ANY as any JSON). A NUMBER is written as a bare number so that no digit is lost.
 */
export function fillValueText(result: RelixResult): string {
  switch (result.t) {
    case "NULL":
      return "null";
    case "NUMBER":
      return result.v;
    case "STRING":
      return JSON.stringify(result.v);
    case "BOOLEAN":
      return result.v ? "true" : "false";
    default:
      return stringifyRelixJson(result.v);
  }
}
