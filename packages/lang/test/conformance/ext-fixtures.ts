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
 * The fixtures of docs/LANGUAGE-0.3.md section 17.0: the kinds `fx-pair`, `fx-other` and `fx-big`, the
 * literal tags `pair` and `big`, and the primitives `fx:pair`, `fx:pair-a`, `fx:other`, `fx:big`,
 * `fx:charge`, `fx:spin` and `fx:media-op`.
 *
 * Most of these need features that do not exist yet (`ext` values, tagged literals, `charge`,
 * `+media`), so this file declares them as plain data and never imports `ext.ts`:
 *
 * - the kinds and tags are described by `ExtKindFixture` and `LiteralTagFixture`, which have the shape
 *   of sections 4.2 and 6.3, and `registerExtFixtures(api)` hands them to the registry functions of
 *   `ext.ts` (injected, so it can be tested with a stand-in) once per process;
 * - the primitives are built with `definePrimitive`, which does not validate, and `run.ts` keeps the
 *   ones the runtime under test accepts (it probes each with `createRuntime`).
 */
import { ForgeError } from "../../src/errors.js";
import { getExtKind } from "../../src/ext.js";
import { definePrimitive } from "../../src/primitives.js";
import type { PrimitiveDef, Value } from "../../src/types.js";

/** An `ext` Value (LANGUAGE-0.3.md section 4.1). `types.ts` does not have the variant until X1. */
export interface ExtValue {
  readonly tag: "ext";
  readonly kind: string;
  readonly v: unknown;
}

/** A Value of any tag, including `ext`, as a method sees its operands. */
export type AnyValue = Value | ExtValue;

/** Builds an `ext` Value. Registration passes the real `ext()` of `ext.ts`; the default is a plain object. */
export type MakeExt = (kind: string, payload: unknown) => ExtValue;

export const plainExt: MakeExt = (kind, payload) => ({ tag: "ext", kind, v: payload });

/** The part of `ExtKind` (section 4.2) that the fixtures use. */
export interface ExtKindFixture {
  readonly kind: string;
  equals(a: unknown, b: unknown): boolean;
  sizeOf(p: unknown): number;
  toText(p: unknown, max: number): string;
  fromText?(text: string): unknown;
  readonly methods?: Readonly<
    Record<string, (args: readonly AnyValue[], ctx: unknown) => AnyValue | undefined>
  >;
  /** Pack verbs (MATH.md section 4.2). */
  readonly verbs?: Readonly<
    Record<string, (args: readonly AnyValue[], ctx: unknown) => AnyValue | undefined>
  >;
  /** The kind's place in the tower (MATH.md section 5.2). */
  readonly rank?: number;
}

/** The argument of `registerLiteralTag` (section 6.3). */
export interface LiteralTagFixture {
  readonly tag: string;
  readonly kind: string;
  parse(text: string): unknown;
}

/** The registry functions of `ext.ts` that `registerExtFixtures` calls. */
export interface ExtRegistryApi {
  registerExtKind(k: ExtKindFixture): void;
  registerLiteralTag(t: LiteralTagFixture): void;
  /** The `ext(kind, payload)` builder, when the module has one. */
  ext?: MakeExt;
}

export interface PairPayload {
  readonly a: number;
  readonly b: number;
}

function cut(text: string, max: number): string {
  return text.length <= max ? text : max <= 3 ? text.slice(0, max) : text.slice(0, max - 3) + "...";
}

function coerceError(text: string, offset: number): ForgeError {
  return new ForgeError({
    code: "E_COERCE",
    message: `not a pair: ${JSON.stringify(text)}`,
    detail: { offset },
  });
}

/**
 * `fromText` of `fx-pair`: `^-?\d+,-?\d+$`, two safe integers. `detail.offset` is the index of the
 * first character that does not fit; a text that ends too early reports its length, and an integer
 * beyond 2^53 reports the offset where that integer starts.
 */
export function parsePair(text: string): PairPayload {
  let i = 0;
  const number = (): number => {
    const start = i;
    if (text[i] === "-") i++;
    const digits = i;
    while (i < text.length && text.charCodeAt(i) >= 48 && text.charCodeAt(i) <= 57) i++;
    if (i === digits) throw coerceError(text, i);
    const n = Number(text.slice(start, i));
    if (!Number.isSafeInteger(n)) throw coerceError(text, start);
    return n;
  };
  const a = number();
  if (text[i] !== ",") throw coerceError(text, i);
  i++;
  const b = number();
  if (i !== text.length) throw coerceError(text, i);
  return { a, b };
}

function intOf(v: AnyValue | undefined): number | undefined {
  if (v === undefined || v.tag !== "int") return undefined;
  const n = Number(v.v);
  return Number.isSafeInteger(n) ? n : undefined;
}

function pairOf(v: AnyValue | undefined): PairPayload | undefined {
  return v !== undefined && v.tag === "ext" && v.kind === "fx-pair"
    ? (v.v as PairPayload)
    : undefined;
}

function safe(n: number): number {
  if (!Number.isSafeInteger(n)) {
    throw new ForgeError({ code: "E_RANGE", message: "fx-pair component beyond 2^53", detail: {} });
  }
  return n;
}

/** The kind `fx-pair` (section 17.0). */
export function pairKind(mk: MakeExt = plainExt): ExtKindFixture {
  const make = (a: number, b: number): ExtValue => mk("fx-pair", { a: safe(a), b: safe(b) });
  return {
    kind: "fx-pair",
    equals: (x, y) =>
      (x as PairPayload).a === (y as PairPayload).a &&
      (x as PairPayload).b === (y as PairPayload).b,
    sizeOf: () => 16,
    toText: (p, max) => cut(`${(p as PairPayload).a},${(p as PairPayload).b}`, max),
    fromText: parsePair,
    methods: {
      "+": ([x, y]) => {
        const px = pairOf(x);
        const py = pairOf(y);
        if (px !== undefined && py !== undefined) return make(px.a + py.a, px.b + py.b);
        const ix = intOf(x);
        const iy = intOf(y);
        if (px !== undefined && iy !== undefined) return make(px.a + iy, px.b + iy);
        if (ix !== undefined && py !== undefined) return make(py.a + ix, py.b + ix);
        return undefined;
      },
      "*": ([x, y]) => {
        const px = pairOf(x);
        const py = pairOf(y);
        const ix = intOf(x);
        const iy = intOf(y);
        if (px !== undefined && iy !== undefined) return make(px.a * iy, px.b * iy);
        if (ix !== undefined && py !== undefined) return make(py.a * ix, py.b * ix);
        return undefined; // pair * pair declines
      },
      neg: ([x]) => {
        const px = pairOf(x);
        return px === undefined ? undefined : make(-px.a, -px.b);
      },
      compare: ([x, y]) => {
        const px = pairOf(x);
        const py = pairOf(y);
        if (px === undefined || py === undefined) return undefined;
        const d = px.a !== py.a ? Math.sign(px.a - py.a) : Math.sign(px.b - py.b);
        return { tag: "int", v: d };
      },
      len: ([x]) => (pairOf(x) === undefined ? undefined : { tag: "int", v: 2 }),
      nth: ([x, i]) => {
        const px = pairOf(x);
        if (px === undefined) return undefined;
        const n = intOf(i);
        if (n === 0) return { tag: "int", v: px.a };
        if (n === 1) return { tag: "int", v: px.b };
        throw new ForgeError({
          code: "E_RANGE",
          message: "fx-pair index must be 0 or 1",
          detail: {},
        });
      },
    },
  };
}

/** The kind `fx-other` (section 17.0): no methods, no `fromText`. */
export function otherKind(): ExtKindFixture {
  return { kind: "fx-other", equals: () => true, sizeOf: () => 16, toText: () => "o" };
}

/** The kind `fx-big` (section 17.0): the payload is an integer `n`, and `sizeOf` is `n`. */
export function bigKind(): ExtKindFixture {
  return {
    kind: "fx-big",
    equals: (a, b) => a === b,
    sizeOf: (p) => p as number,
    toText: () => "big",
  };
}

// ---------------------------------------------------------------------------------------------
// Toy kinds for re-entry (MATH.md section 4.2, LANGUAGE-0.3.md section 17.12)
// ---------------------------------------------------------------------------------------------

/** The parts of `PrimitiveContext` the re-entry fixtures call. */
export interface ReentryContext {
  generic(word: string, args: readonly AnyValue[]): AnyValue;
  verb(name: string, args: readonly AnyValue[]): AnyValue;
  option(key: string): string | number | boolean | undefined;
}

export const FX_NUM_RANK = 10;
export const FX_VEC_RANK = 20;

const rankOfKind = (kind: string): number | undefined => getExtKind(kind)?.rank;

/** The decline rule of MATH.md section 5.3: an ext operand of a higher rank, or of no rank, declines. */
function declinesByRank(args: readonly AnyValue[], self: number): boolean {
  for (const a of args) {
    if (a.tag !== "ext") continue;
    const r = rankOfKind(a.kind);
    if (r === undefined || r > self) return true;
  }
  return false;
}

const isScalar = (v: AnyValue): boolean =>
  v.tag === "int" || (v.tag === "ext" && v.kind === "fx-num");

const scalarText = (v: AnyValue): string => (v.tag === "int" ? String(v.v) : `${String(v.v)}u`);

/**
 * Kind `fx-num` (rank 10): payload a safe integer, written `3u`. `+` and `*` take an `int` or an `fx-num`
 * and return an `fx-num` (the kind lifts the `int`); they decline an operand of a higher or no rank.
 * Verb `value`: the payload as an `int`.
 */
export function numKind(mk: MakeExt = plainExt): ExtKindFixture {
  const arith =
    (f: (a: number, b: number) => number) =>
    (args: readonly AnyValue[]): AnyValue | undefined => {
      if (declinesByRank(args, FX_NUM_RANK)) return undefined;
      const [x, y] = args as readonly [AnyValue, AnyValue];
      if (!isScalar(x) || !isScalar(y)) return undefined;
      return mk("fx-num", safe(f(Number(x.v), Number(y.v))));
    };
  return {
    kind: "fx-num",
    rank: FX_NUM_RANK,
    equals: (a, b) => a === b,
    sizeOf: () => 16,
    toText: (p, max) => cut(`${String(p)}u`, max),
    methods: { "+": arith((a, b) => a + b), "*": arith((a, b) => a * b) },
    verbs: {
      value: ([x]) =>
        x !== undefined && x.tag === "ext" ? { tag: "int", v: x.v as number } : undefined,
    },
  };
}

/**
 * Kind `fx-vec` (rank 20): payload an array of scalars (`int` or `fx-num`), written `<1,2u>`. `+` adds two vectors
 * of one length, or a scalar to each element; `*` scales by a scalar or, vector by vector, gives the dot product.
 * Every element operation goes back through `ctx.generic`, so `fx-num` elements stay `fx-num`. Verb `value`: the sum
 * of the elements' values (each through `ctx.verb`).
 */
export function vecKind(mk: MakeExt = plainExt): ExtKindFixture {
  const items = (v: AnyValue): readonly AnyValue[] | undefined =>
    v.tag === "ext" && v.kind === "fx-vec" ? (v.v as readonly AnyValue[]) : undefined;
  const length = (): ForgeError =>
    new ForgeError({ code: "E_RANGE", message: "fx-vec lengths differ", detail: {} });
  const sizeOfItems = (a: readonly unknown[]): number => 16 + 16 * a.length;
  const add = (args: readonly AnyValue[], ctx: unknown): AnyValue | undefined => {
    if (declinesByRank(args, FX_VEC_RANK)) return undefined;
    const g = (ctx as ReentryContext).generic;
    const [x, y] = args as readonly [AnyValue, AnyValue];
    const a = items(x);
    const b = items(y);
    if (a !== undefined && b !== undefined) {
      if (a.length !== b.length) throw length();
      return mk(
        "fx-vec",
        a.map((e, i) => g("+", [e, b[i] as AnyValue])),
      );
    }
    if (a !== undefined && isScalar(y))
      return mk(
        "fx-vec",
        a.map((e) => g("+", [e, y])),
      );
    if (b !== undefined && isScalar(x))
      return mk(
        "fx-vec",
        b.map((e) => g("+", [x, e])),
      );
    return undefined;
  };
  const mul = (args: readonly AnyValue[], ctx: unknown): AnyValue | undefined => {
    if (declinesByRank(args, FX_VEC_RANK)) return undefined;
    const g = (ctx as ReentryContext).generic;
    const [x, y] = args as readonly [AnyValue, AnyValue];
    const a = items(x);
    const b = items(y);
    if (a !== undefined && b !== undefined) {
      if (a.length !== b.length) throw length();
      let acc: AnyValue = { tag: "int", v: 0 };
      for (let i = 0; i < a.length; i++) {
        acc = g("+", [acc, g("*", [a[i] as AnyValue, b[i] as AnyValue])]);
      }
      return acc;
    }
    if (a !== undefined && isScalar(y))
      return mk(
        "fx-vec",
        a.map((e) => g("*", [e, y])),
      );
    if (b !== undefined && isScalar(x))
      return mk(
        "fx-vec",
        b.map((e) => g("*", [x, e])),
      );
    return undefined;
  };
  return {
    kind: "fx-vec",
    rank: FX_VEC_RANK,
    equals: (a, b) => {
      const x = a as readonly AnyValue[];
      const y = b as readonly AnyValue[];
      return (
        x.length === y.length && x.every((e, i) => scalarText(e) === scalarText(y[i] as AnyValue))
      );
    },
    sizeOf: (p) => sizeOfItems(p as readonly unknown[]),
    toText: (p, max) => cut(`<${(p as readonly AnyValue[]).map(scalarText).join(",")}>`, max),
    methods: { "+": add, "*": mul },
    verbs: {
      value: ([x], ctx) => {
        const a = x === undefined ? undefined : items(x);
        if (a === undefined) return undefined;
        const c = ctx as ReentryContext;
        let acc: AnyValue = { tag: "int", v: 0 };
        for (const e of a) {
          const n: AnyValue = e.tag === "int" ? e : c.verb("value", [e]);
          acc = c.generic("+", [acc, n]);
        }
        return acc;
      },
    },
  };
}

/**
 * Kind `fx-loop` (no rank): `+` calls `ctx.generic("+")` on its own operands, so it recurses until the depth cap;
 * `*` calls `ctx.generic` on plain numbers in a loop, so only the step limit stops it.
 */
export function loopKind(): ExtKindFixture {
  return {
    kind: "fx-loop",
    equals: () => true,
    sizeOf: () => 16,
    toText: () => "loop",
    methods: {
      "+": (args, ctx) => (ctx as ReentryContext).generic("+", args),
      "*": (_args, ctx) => {
        const g = (ctx as ReentryContext).generic;
        for (;;)
          g("+", [
            { tag: "int", v: 1 },
            { tag: "int", v: 1 },
          ]);
      },
    },
  };
}

/** The kinds, in registration order. */
export function extKinds(mk: MakeExt = plainExt): readonly ExtKindFixture[] {
  return [pairKind(mk), otherKind(), bigKind(), numKind(mk), vecKind(mk), loopKind()];
}

/** The literal tags `pair` and `big` (section 17.0). */
export function literalTags(): readonly LiteralTagFixture[] {
  return [
    { tag: "pair", kind: "fx-pair", parse: parsePair },
    {
      tag: "big",
      kind: "fx-big",
      parse: (text) => {
        if (!/^\d+$/.test(text)) throw coerceError(text, Math.max(0, text.search(/\D/)));
        return Number(text);
      },
    },
  ];
}

const registered = new WeakSet<object>();

/**
 * Registers the kinds and tags with `api` (the exports of `ext.ts`), once per process and per module
 * instance. Registration is idempotent and the last one wins (section 4.2), so a second call would be
 * harmless; the guard only avoids the work. Returns true when it registered.
 */
export function registerExtFixtures(api: ExtRegistryApi): boolean {
  if (registered.has(api)) return false;
  registered.add(api);
  for (const k of extKinds(api.ext ?? plainExt)) api.registerExtKind(k);
  for (const t of literalTags()) api.registerLiteralTag(t);
  return true;
}

/** The qualified names of the primitives of section 17.0, in table order. */
export const EXT_PRIMITIVE_NAMES = [
  "fx:pair",
  "fx:pair-a",
  "fx:other",
  "fx:big",
  "fx:charge",
  "fx:spin",
  "fx:media-op",
  "fx:num",
  "fx:vec",
  "fx:loop",
  "fx:generic1",
  "fx:generic2",
  "fx:verb1",
  "fx:option",
] as const;

/** The context argument of a primitive, as far as the fixtures use it. */
interface ChargeContext {
  charge?: (n: number) => void;
}

/**
 * The primitives of section 17.0, all in vocabulary `fx`. A primitive whose slot is `ext{kind}`
 * receives the bare payload and returns the bare payload; the call boundary tags it with the slot's
 * kind (LANGUAGE-0.3.md section 4.8, decided by X1). A runtime that lacks the feature a primitive
 * needs rejects it when it is registered (the label `+media`) or fails when it runs (no
 * `ctx.charge`); `run.ts` handles both, and none of them loops forever without `charge`.
 */
export function extPrimitives(): readonly PrimitiveDef[] {
  const needCharge = (ctx: unknown, qname: string): ((n: number) => void) => {
    const c = (ctx as ChargeContext | undefined)?.charge;
    if (typeof c !== "function") throw new Error(`${qname} needs PrimitiveContext.charge (L8)`);
    return c;
  };
  return [
    definePrimitive(
      "fx",
      "pair",
      "( a:int b:int -- ext{fx-pair} )",
      (a, b): PairPayload => ({ a: Number(a), b: Number(b) }),
      { doc: "Builds an fx-pair (conformance fixture)." },
    ),
    definePrimitive("fx", "pair-a", "( p:ext{fx-pair} -- int )", (p) => (p as PairPayload).a, {
      doc: "The first component of an fx-pair (conformance fixture).",
    }),
    definePrimitive("fx", "other", "( -- ext{fx-other} )", () => ({}), {
      doc: "An fx-other value (conformance fixture).",
    }),
    definePrimitive("fx", "big", "( n:int -- ext{fx-big} )", (n) => Number(n), {
      doc: "An fx-big of size n (conformance fixture).",
    }),
    definePrimitive(
      "fx",
      "charge",
      "( n:int -- )",
      (n, ctx) => {
        needCharge(ctx, "fx:charge")(Number(n));
      },
      { doc: "Charges n steps once (conformance fixture)." },
    ),
    definePrimitive(
      "fx",
      "spin",
      "( -- )",
      (ctx) => {
        const charge = needCharge(ctx, "fx:spin");
        for (;;) charge(0);
      },
      {
        doc: "Loops forever calling charge(0), so that only a limit stops it (conformance fixture).",
      },
    ),
    definePrimitive("fx", "media-op", "( -- int )", () => 1, {
      // `+media` became an EffectLabel with P6 (PACKS.md section 6.2); an older runtime rejects the primitive.
      effects: ["+media"] as never,
      doc: "Returns 1 and carries the label +media (conformance fixture).",
    }),
    definePrimitive("fx", "num", "( n:int -- ext{fx-num} )", (n) => Number(n), {
      doc: "Builds an fx-num (re-entry fixture).",
    }),
    definePrimitive(
      "fx",
      "vec",
      "( items:list -- ext{fx-vec} )",
      (items) => {
        const xs = items as readonly AnyValue[];
        for (const e of xs) {
          if (!isScalar(e)) throw new Error("fx:vec takes ints and fx-nums");
        }
        return xs.slice();
      },
      { doc: "Builds an fx-vec from a list of ints and fx-nums (re-entry fixture)." },
    ),
    definePrimitive("fx", "loop", "( -- ext{fx-loop} )", () => ({}), {
      doc: "An fx-loop value, whose methods re-enter without end (re-entry fixture).",
    }),
    definePrimitive(
      "fx",
      "generic1",
      "( x:any word:str -- any )",
      (x, word, ctx) => (ctx as ReentryContext).generic(word as string, [x as AnyValue]),
      { doc: "Runs ctx.generic(word, [x]) (re-entry fixture)." },
    ),
    definePrimitive(
      "fx",
      "generic2",
      "( a:any b:any word:str -- any )",
      (a, b, word, ctx) =>
        (ctx as ReentryContext).generic(word as string, [a as AnyValue, b as AnyValue]),
      { doc: "Runs ctx.generic(word, [a, b]) (re-entry fixture)." },
    ),
    definePrimitive(
      "fx",
      "verb1",
      "( x:any name:str -- any )",
      (x, name, ctx) => (ctx as ReentryContext).verb(name as string, [x as AnyValue]),
      { doc: "Runs ctx.verb(name, [x]) (re-entry fixture)." },
    ),
    definePrimitive(
      "fx",
      "option",
      "( key:str -- str )",
      (key, ctx) => {
        const v = (ctx as ReentryContext).option(key as string);
        return v === undefined ? "unset" : `${typeof v}:${String(v)}`;
      },
      { doc: "The run's option `key` as `type:value`, or `unset` (re-entry fixture)." },
    ),
  ];
}
