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
 * Which FL ops a Relix query can call, and what they are called (RELIX.md sections 6.2 and 6.3).
 *
 * `computeExposure` reads the catalogue (`CatalogueOp`) and decides op by op. An op is exposed when every rule of section
 * 6.3 holds; otherwise it is excluded and the report says why, with every reason that applies, not only the first. The
 * decision is a pure function of the catalogue and of whether the symbolic pack is on, so the report is generated and a
 * test holds the committed one equal to it.
 *
 *   rule 2  the data input is bytes, str, int, num or bool, or ext{rat} with the symbolic pack on
 *   rule 3  every other parameter is str, int, num, number, bool, choice, toggle, regex or charset; `key` never
 *   rule 4  the output is bytes, str, int, num, bool, list or record, or ext{table} (and ext{rat} with the symbolic pack on)
 *   rule 5  no `+random` or `+time` effect (`+async` is fine: FL runs outside the engine)
 *   6.2     the name is `fl.<vocab>.<word>` with every `-` written `_`, lower case, from characters `[A-Za-z0-9_-]` only
 *
 * What the engine registers is `shim`: `{ name, args, returns }` with the engine types `STRING`, `NUMBER`, `BOOLEAN` and
 * `ANY` (the `flConfigure` call of the engine shim, which takes one fixed argument list per name).
 */
import type { CatalogueOp } from "@forge/ops";
import type { ParamType } from "@forge/lang";
import type { EngineType } from "./map.js";

/** Why an op is not exposed. */
export type ExclusionCode =
  | "name"
  | "input-type"
  | "input-needs-symbolic"
  | "param-key"
  | "param-type"
  | "output-type"
  | "effect-random"
  | "effect-time";

export interface ExclusionReason {
  readonly code: ExclusionCode;
  readonly detail: string;
}

/** One parameter of an exposed function, the data input first. */
export interface FlParam {
  readonly name: string;
  /** The FL type of the slot. */
  readonly fl: ParamType;
  readonly kind?: string;
  /** The engine type the argument is declared with. */
  readonly engine: EngineType;
  readonly required: boolean;
  /** A `choice`'s options. */
  readonly options?: readonly string[];
  /** A `toggle`'s encoding: the text of the argument is read in it to make the bytes FL gets. */
  readonly enc?: string;
}

export interface FlFunction {
  /** The Relix name, `fl.<vocab>.<word>`, lower case. */
  readonly name: string;
  /** The op, `vocab:word`. */
  readonly qname: string;
  readonly vocab: string;
  readonly word: string;
  readonly params: readonly FlParam[];
  /** Arguments that must be given (the data input and every parameter up to the last without a default). */
  readonly required: number;
  /** All arguments. */
  readonly total: number;
  readonly returns: EngineType;
  /** The output is `ext{table}`: the function returns an ARRAY of STRUCT (section 6.7). */
  readonly tableValued: boolean;
  readonly category: "fl";
  readonly properties: readonly ["PURE", "DETERMINISTIC"];
  /** Doc key `fl/<vocab>/<word>`. */
  readonly docKey: string;
  /** The op runs in an engine that cannot be stopped by the shared flag (RECIPES-1.2.md section 19.1). */
  readonly needsHardKill: boolean;
}

export interface ExcludedOp {
  readonly qname: string;
  readonly reasons: readonly ExclusionReason[];
}

export interface ExposureReport {
  /** The catalogue's content id. */
  readonly catalogueVersion: string;
  readonly symbolic: boolean;
  readonly counts: {
    readonly ops: number;
    readonly exposed: number;
    readonly excluded: number;
    /** Excluded ops by each reason that applies to them (an op with two reasons counts under both). */
    readonly byReason: Readonly<Record<string, number>>;
  };
  readonly exposed: readonly FlFunction[];
  readonly excluded: readonly ExcludedOp[];
}

export interface ExposureOptions {
  /** The symbolic pack is on: `ext{rat}` crosses (section 5.5). */
  readonly symbolic?: boolean;
}

const NAME_PART_RE = /^[A-Za-z0-9_-]+$/;

/** `fl.<vocab>.<word>`, lower case, `-` as `_` (RX7); null when a part has a character the name cannot carry. */
export function flName(vocab: string, word: string): string | null {
  if (!NAME_PART_RE.test(vocab) || !NAME_PART_RE.test(word)) return null;
  return `fl.${vocab.replace(/-/g, "_")}.${word.replace(/-/g, "_")}`.toLowerCase();
}

const DATA_INPUTS: ReadonlySet<string> = new Set(["bytes", "str", "int", "num", "bool"]);
const PARAM_TYPES: ReadonlySet<string> = new Set([
  "str",
  "int",
  "num",
  "number",
  "bool",
  "choice",
  "toggle",
  "regex",
  "charset",
]);
const OUTPUTS: ReadonlySet<string> = new Set([
  "bytes",
  "str",
  "int",
  "num",
  "bool",
  "list",
  "record",
]);

function typeText(type: string, kind: string | undefined): string {
  return type === "ext" ? `ext{${kind ?? "?"}}` : type;
}

/** The engine type of an argument of this FL type. A `bytes` slot is `ANY`: it takes text or the carrier. */
function argType(type: string, kind: string | undefined): EngineType {
  switch (type) {
    case "int":
    case "num":
    case "number":
      return "NUMBER";
    case "bool":
      return "BOOLEAN";
    case "bytes":
      return "ANY";
    case "ext":
      return kind === "rat" ? "NUMBER" : "ANY";
    default:
      return "STRING";
  }
}

function resultType(type: string, kind: string | undefined): EngineType {
  switch (type) {
    case "str":
      return "STRING";
    case "int":
    case "num":
      return "NUMBER";
    case "bool":
      return "BOOLEAN";
    case "ext":
      return kind === "rat" ? "NUMBER" : "ANY";
    default:
      return "ANY";
  }
}

/** Every reason that keeps an op out; none means exposed. The name is not checked here. */
function reasonsOf(op: CatalogueOp, symbolic: boolean): ExclusionReason[] {
  const out: ExclusionReason[] = [];
  if (flName(op.vocab, op.name) === null)
    out.push({ code: "name", detail: `'${op.qname}' has a character outside [A-Za-z0-9_-]` });
  const rat = op.input === "ext" && op.inputKind === "rat";
  if (rat && !symbolic)
    out.push({
      code: "input-needs-symbolic",
      detail: "the data input is ext{rat}: needs the symbolic pack",
    });
  else if (!rat && !DATA_INPUTS.has(op.input))
    out.push({
      code: "input-type",
      detail: `the data input is ${typeText(op.input, op.inputKind)}`,
    });
  for (const p of op.params) {
    if (p.type === "key")
      out.push({
        code: "param-key",
        detail: `parameter '${p.name}' is a key: a key written in a Relix expression would travel in share links`,
      });
    else if (!PARAM_TYPES.has(p.type))
      out.push({
        code: "param-type",
        detail: `parameter '${p.name}' is ${typeText(p.type, p.kind)}`,
      });
  }
  const ratOut = op.output === "ext" && op.outputKind === "rat" && symbolic;
  const tableOut = op.output === "ext" && op.outputKind === "table";
  if (!OUTPUTS.has(op.output) && !ratOut && !tableOut)
    out.push({
      code: "output-type",
      detail: `the output is ${typeText(op.output, op.outputKind)}`,
    });
  if (op.effects.includes("+random"))
    out.push({ code: "effect-random", detail: "+random: a call is not deterministic" });
  if (op.effects.includes("+time"))
    out.push({ code: "effect-time", detail: "+time: a call is not deterministic" });
  return out;
}

function functionOf(op: CatalogueOp, name: string): FlFunction {
  const slot = (
    name: string,
    type: ParamType,
    kind: string | undefined,
    required: boolean,
    extra: { options?: readonly string[]; enc?: string },
  ): FlParam => ({
    name,
    fl: type,
    ...(kind === undefined ? {} : { kind }),
    engine: argType(type, kind),
    required,
    ...(extra.options === undefined ? {} : { options: extra.options }),
    ...(extra.enc === undefined ? {} : { enc: extra.enc }),
  });
  const params: FlParam[] = [slot("data", op.input, op.inputKind, true, {})];
  let lastRequired = 0;
  op.params.forEach((p, i) => {
    const def = p.default;
    const enc =
      p.type === "toggle"
        ? typeof def === "object" && def !== null
          ? def.enc
          : p.options?.[0]
        : undefined;
    params.push(
      slot(p.name, p.type, p.kind, p.required, {
        ...(p.type === "choice" && p.options !== undefined ? { options: p.options } : {}),
        ...(enc === undefined ? {} : { enc }),
      }),
    );
    if (p.required) lastRequired = i + 1;
  });
  return {
    name,
    qname: op.qname,
    vocab: op.vocab,
    word: op.name,
    params,
    required: 1 + lastRequired,
    total: params.length,
    returns: resultType(op.output, op.outputKind),
    tableValued: op.output === "ext" && op.outputKind === "table",
    category: "fl",
    properties: ["PURE", "DETERMINISTIC"],
    docKey: `fl/${op.vocab}/${op.name}`,
    needsHardKill: op.needsHardKill,
  };
}

/**
 * The exposure of a catalogue. Two exposed ops that map to one name (they differ in hyphen against underscore or in case)
 * make this throw: the build that generates the library list fails (section 6.2).
 */
export function computeExposure(
  ops: readonly CatalogueOp[],
  catalogueVersion: string,
  options: ExposureOptions = {},
): ExposureReport {
  const symbolic = options.symbolic === true;
  const exposed: FlFunction[] = [];
  const excluded: ExcludedOp[] = [];
  const byName = new Map<string, string>();
  const byReason: Record<string, number> = {};
  for (const op of ops) {
    const reasons = reasonsOf(op, symbolic);
    if (reasons.length > 0) {
      excluded.push({ qname: op.qname, reasons });
      for (const r of reasons) byReason[r.code] = (byReason[r.code] ?? 0) + 1;
      continue;
    }
    const name = flName(op.vocab, op.name) as string;
    const other = byName.get(name);
    if (other !== undefined)
      throw new Error(`the ops '${other}' and '${op.qname}' are both called ${name}`);
    byName.set(name, op.qname);
    exposed.push(functionOf(op, name));
  }
  exposed.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return {
    catalogueVersion,
    symbolic,
    counts: {
      ops: ops.length,
      exposed: exposed.length,
      excluded: excluded.length,
      byReason: Object.fromEntries(Object.entries(byReason).sort(([a], [b]) => (a < b ? -1 : 1))),
    },
    exposed,
    excluded,
  };
}

/** The Relix names of the exposed functions, for completion (`HelperContext.flFunctions`). */
export function exposedNames(report: Pick<ExposureReport, "exposed">): string[] {
  return report.exposed.map((f) => f.name);
}

/** What `flConfigure` takes for one function. */
export function shimSpec(f: FlFunction): { name: string; args: EngineType[]; returns: EngineType } {
  return { name: f.name, args: f.params.map((p) => p.engine), returns: f.returns };
}

/**
 * The op of a Relix function name, by the catalogue: split on the dots and give each `_` back as the `-` the catalogue has
 * (section 6.2, reason 3). Null when the name is not an exposed function.
 */
export function opOfName(report: Pick<ExposureReport, "exposed">, name: string): FlFunction | null {
  const lower = name.toLowerCase();
  return report.exposed.find((f) => f.name === lower) ?? null;
}

/**
 * The report as written to `gen/fl-exposure.json`: every excluded op with every reason, and each exposed function by name,
 * op, engine argument types and result (the rest of a function is derived from the catalogue).
 */
export function reportJson(report: ExposureReport): unknown {
  return {
    catalogueVersion: report.catalogueVersion,
    symbolic: report.symbolic,
    counts: report.counts,
    excluded: report.excluded,
    exposed: report.exposed.map((f) => ({
      name: f.name,
      op: f.qname,
      args: f.params.map((p) => p.engine),
      required: f.required,
      returns: f.returns,
      ...(f.tableValued ? { tableValued: true } : {}),
    })),
  };
}
