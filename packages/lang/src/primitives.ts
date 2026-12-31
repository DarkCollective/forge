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

/**
 * The primitive registry and the primitive call boundary (spec sections 4.4, 5.11 and 10.5).
 *
 * `createPrimitiveRegistry` validates definitions eagerly. `callPrimitive` is what the VM uses at
 * the `prim` instruction: it converts tagged values to plain payloads, calls `fn`, awaits a promise
 * if one is returned and converts the results back. Coercing and validating the inputs against the
 * declared slots is the VM's job and has already happened by the time `callPrimitive` runs.
 */
import { EFFECT_LABELS } from "./effects.js";
import { ForgeError, isForgeError } from "./errors.js";
import type { GenericSpec } from "./meta.js";
import { GENERIC_WORDS, isReservedWord, isVocabName, isWordName } from "./meta.js";
import type {
  CreatePrimitiveRegistryFn,
  EffectLabel,
  HeaderParseFn,
  PrimitiveContext,
  PrimitiveDef,
  PrimitiveRegistry,
  StackEffect,
  StackSlot,
  Tag,
  Value,
} from "./types.js";
import { getExtKind } from "./ext.js";
import type { ExtKind } from "./ext.js";
import { normaliseInt, num, runtimeTypeOf } from "./values.js";

const KNOWN_LABELS: readonly string[] = EFFECT_LABELS;
const TAGS: ReadonlySet<string> = new Set<Tag>([
  "bytes",
  "str",
  "int",
  "num",
  "bool",
  "list",
  "quot",
  "record",
  "file",
  "ext",
]);

/** Parsed effects of every registered definition, keyed by the definition object. */
const parsedEffects = new WeakMap<PrimitiveDef, StackEffect>();

/** The parsed (lenient) stack effect of a registered primitive, or undefined if it was never registered. */
export function primitiveEffect(def: PrimitiveDef): StackEffect | undefined {
  return parsedEffects.get(def);
}

/** Optional parts of a primitive definition. */
export interface PrimitiveOptions {
  readonly effects?: readonly EffectLabel[];
  readonly doc?: string;
  readonly category?: string;
  readonly version?: string;
  /** The primitive runs an engine the shared cancel flag cannot stop (RECIPES-1.2.md section 19.1 a). */
  readonly hardKill?: boolean;
  /** The promise of the primitive waits for a person, so its time is not charged to the run. */
  readonly waits?: boolean;
  /** Extra steps charged before `fn` runs (LANGUAGE-0.3.md section 11.2). */
  readonly cost?: (args: readonly unknown[]) => number;
}

/**
 * Builds a `PrimitiveDef`: `definePrimitive("hash", "md5", "( bytes -- bytes )", fn, { doc })`.
 * Nothing is validated until the definition is passed to `registry.define`.
 */
export function definePrimitive(
  vocab: string,
  name: string,
  effect: string,
  fn: PrimitiveDef["fn"],
  options: PrimitiveOptions = {},
): PrimitiveDef {
  return Object.freeze({ vocab, name, effect, fn, ...options });
}

function badName(message: string, name: string): ForgeError {
  return new ForgeError({ code: "E_NAME", message, detail: { name } });
}

function badEffect(message: string, item: string): ForgeError {
  return new ForgeError({ code: "E_HEADER", message, detail: { item } });
}

function validateDef(def: PrimitiveDef, parseHeader: HeaderParseFn): StackEffect {
  const qname = `${String(def.vocab)}:${String(def.name)}`;
  if (typeof def.vocab !== "string" || !isVocabName(def.vocab)) {
    throw badName(`invalid vocabulary name '${String(def.vocab)}'`, String(def.vocab));
  }
  if (typeof def.name !== "string" || !isWordName(def.name) || isReservedWord(def.name)) {
    throw badName(`invalid primitive name '${String(def.name)}'`, String(def.name));
  }
  if (typeof def.fn !== "function")
    throw new TypeError(`primitive ${qname}: fn must be a function`);
  for (const label of def.effects ?? []) {
    if (!KNOWN_LABELS.includes(label)) {
      throw new TypeError(`primitive ${qname}: unknown effect label '${String(label)}'`);
    }
  }
  for (const key of ["doc", "category", "version"] as const) {
    const x = def[key];
    if (x !== undefined && typeof x !== "string") {
      throw new TypeError(`primitive ${qname}: ${key} must be a string`);
    }
  }
  const raw: unknown = def.effect;
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text.startsWith("(") || !text.endsWith(")")) {
    throw badEffect(`primitive ${qname}: effect must be written ( ... -- ... )`, text);
  }
  const lead = (raw as string).length - (raw as string).trimStart().length;
  const effect = parseHeader(
    text.slice(1, -1),
    { offset: lead + 1, line: 1, col: lead + 2 },
    "lenient",
  );
  if (effect.unchecked || effect.variadicInput) {
    throw badEffect(`primitive ${qname}: a primitive must have a fixed arity`, text);
  }
  return effect;
}

/**
 * Creates a registry. Definitions are validated by `define`: names (`E_NAME`), `fn` and effect
 * labels (`TypeError`), and the effect string, which is parsed in lenient mode with the injected
 * header parser (`E_HEADER`) and must have a fixed arity. A duplicate is `E_REDEFINED`.
 * `list()` returns definitions in registration order.
 */
export const createPrimitiveRegistry: CreatePrimitiveRegistryFn = (
  parseHeader,
): PrimitiveRegistry => {
  const vocabs = new Map<string, Map<string, PrimitiveDef>>();
  return {
    define(def) {
      const effect = validateDef(def, parseHeader);
      const words = vocabs.get(def.vocab) ?? new Map<string, PrimitiveDef>();
      if (words.has(def.name)) {
        throw new ForgeError({
          code: "E_REDEFINED",
          message: `primitive '${def.vocab}:${def.name}' is already registered`,
          detail: { name: `${def.vocab}:${def.name}` },
        });
      }
      words.set(def.name, def);
      vocabs.set(def.vocab, words);
      parsedEffects.set(def, effect);
    },
    get(vocab, name) {
      return vocabs.get(vocab)?.get(name);
    },
    list(vocab) {
      if (vocab !== undefined) return [...(vocabs.get(vocab)?.values() ?? [])];
      return [...vocabs.values()].flatMap((words) => [...words.values()]);
    },
  };
};

// ---------------------------------------------------------------------------------------------
// The call boundary
// ---------------------------------------------------------------------------------------------

function isThenable(x: unknown): x is PromiseLike<unknown> {
  return (
    (typeof x === "object" || typeof x === "function") &&
    x !== null &&
    typeof (x as { then?: unknown }).then === "function"
  );
}

function qnameOf(def: PrimitiveDef): string {
  return `${def.vocab}:${def.name}`;
}

/** Fills in `word`/`vocab` of a ForgeError that lacks them; wraps anything else in E_PRIMITIVE. */
function annotate(e: unknown, def: PrimitiveDef): ForgeError {
  if (isForgeError(e)) {
    if (e instanceof ForgeError && e.word === null) {
      return e.with({ word: qnameOf(def), vocab: def.vocab });
    }
    return e as ForgeError;
  }
  return new ForgeError({
    code: "E_PRIMITIVE",
    message: e instanceof Error ? e.message : String(e),
    word: qnameOf(def),
    vocab: def.vocab,
    cause: e,
  });
}

function jsKind(x: unknown): string {
  if (x === null) return "null";
  if (Array.isArray(x)) return "array";
  if (x instanceof Uint8Array) return "Uint8Array";
  if (x instanceof Map) return "Map";
  return typeof x;
}

function badResult(def: PrimitiveDef, expected: string, actual: unknown, index: number) {
  return new ForgeError({
    code: "E_TYPE",
    message: `${qnameOf(def)}: result ${index} should be ${expected}, got ${jsKind(actual)}`,
    word: qnameOf(def),
    vocab: def.vocab,
    detail: { expected, actual: jsKind(actual), where: "result", index },
  });
}

function isValueLike(x: unknown): x is Value {
  return (
    typeof x === "object" &&
    x !== null &&
    TAGS.has((x as { tag?: unknown }).tag as string) &&
    "v" in x
  );
}

/** One-level check of a tagged value: known tag, int in normal form, num finite. */
function checkValue(
  def: PrimitiveDef,
  x: unknown,
  index: number,
  maxIntBits: number,
  argPayloads: readonly unknown[],
): Value {
  if (!isValueLike(x)) throw badResult(def, "a tagged value", x, index);
  const aliased = argPayloads.includes(x);
  switch (x.tag) {
    case "int": {
      const v: unknown = x.v;
      if (typeof v !== "bigint" && !(typeof v === "number" && Number.isInteger(v))) {
        throw badResult(def, "an integer", v, index);
      }
      const n = normaliseInt(v, maxIntBits);
      return n === v && !aliased ? x : { tag: "int", v: n };
    }
    case "num":
      if (typeof x.v !== "number") throw badResult(def, "a number", x.v, index);
      num(x.v); // E_RANGE when not finite
      return aliased ? { tag: "num", v: x.v } : x;
    case "bytes":
      if (!(x.v instanceof Uint8Array)) throw badResult(def, "a Uint8Array", x.v, index);
      return aliased || argPayloads.includes(x.v) ? { tag: "bytes", v: x.v.slice() } : x;
    case "ext": {
      // An `any` result may carry an ext value, but it must name a registered kind (section 4.8).
      const kind: unknown = x.kind;
      if (typeof kind !== "string" || getExtKind(kind) === undefined) {
        throw new ForgeError({
          code: "E_TYPE",
          message: `${qnameOf(def)}: result ${index} is an ext value of the unregistered kind '${String(kind)}'`,
          word: qnameOf(def),
          vocab: def.vocab,
          detail: {
            expected: "a registered ext kind",
            actual: `ext{${String(kind)}}`,
            where: "result",
            index,
            kind,
            reason: "unregistered",
          },
        });
      }
      return x;
    }
    default:
      return aliased ? ({ ...x } as Value) : x;
  }
}

function toValue(
  def: PrimitiveDef,
  slot: StackSlot,
  x: unknown,
  index: number,
  ctx: PrimitiveContext,
  argPayloads: readonly unknown[],
): Value {
  const maxIntBits = ctx.limits.maxIntBits;
  const target = runtimeTypeOf(slot.type);
  if (target === "any") return checkValue(def, x, index, maxIntBits, argPayloads);
  if (target === "number") {
    const v = checkValue(def, x, index, maxIntBits, argPayloads);
    if (v.tag !== "int" && v.tag !== "num") throw badResult(def, "int or num", v.tag, index);
    return v;
  }
  switch (target) {
    case "int":
      if (typeof x !== "bigint" && !(typeof x === "number" && Number.isInteger(x))) {
        throw badResult(def, "an integer", x, index);
      }
      return { tag: "int", v: normaliseInt(x, maxIntBits) };
    case "num":
      if (typeof x !== "number") throw badResult(def, "a number", x, index);
      return num(x);
    case "str":
      if (typeof x !== "string") throw badResult(def, "a string", x, index);
      return { tag: "str", v: x };
    case "bool":
      if (typeof x !== "boolean") throw badResult(def, "a boolean", x, index);
      return { tag: "bool", v: x };
    case "bytes":
      if (!(x instanceof Uint8Array)) throw badResult(def, "a Uint8Array", x, index);
      return { tag: "bytes", v: argPayloads.includes(x) ? x.slice() : x };
    case "list": {
      if (!Array.isArray(x)) throw badResult(def, "an array of values", x, index);
      const items: Value[] = new Array<Value>(x.length);
      for (let i = 0; i < x.length; i++) {
        items[i] = checkValue(def, x[i], index, maxIntBits, argPayloads);
      }
      return { tag: "list", v: items };
    }
    case "record": {
      if (!(x instanceof Map)) throw badResult(def, "a Map", x, index);
      for (const [k, v] of x as Map<unknown, unknown>) {
        if (typeof k !== "string") throw badResult(def, "a Map with string keys", k, index);
        checkValue(def, v, index, maxIntBits, argPayloads);
      }
      return { tag: "record", v: x as Map<string, Value> };
    }
    case "quot":
      if (typeof x !== "object" || x === null) throw badResult(def, "a quotation", x, index);
      return { tag: "quot", v: x as never };
    case "ext": {
      // A primitive with an `ext{kind}` output returns the bare payload; the call boundary tags it
      // with the slot's kind (LANGUAGE-0.3.md section 4.8).
      const kind = slot.kind;
      if (kind === undefined) throw badResult(def, "an ext{kind} slot", x, index);
      if (x === undefined) throw badResult(def, `a ${kind} payload`, x, index);
      if (getExtKind(kind) === undefined) {
        throw new ForgeError({
          code: "E_TYPE",
          message: `${qnameOf(def)}: result ${index} names the unregistered ext kind '${kind}'`,
          word: qnameOf(def),
          vocab: def.vocab,
          detail: {
            expected: `ext{${kind}}`,
            actual: "unregistered",
            where: "result",
            index,
            kind,
            reason: "unregistered",
          },
        });
      }
      return { tag: "ext", kind, v: x };
    }
    default: {
      const f = x as { name?: unknown; type?: unknown; bytes?: unknown } | null;
      if (
        typeof f !== "object" ||
        f === null ||
        typeof f.name !== "string" ||
        typeof f.type !== "string" ||
        !(f.bytes instanceof Uint8Array)
      ) {
        throw badResult(def, "a file", x, index);
      }
      return { tag: "file", v: x as never };
    }
  }
}

function convertResult(
  def: PrimitiveDef,
  effect: StackEffect,
  r: unknown,
  ctx: PrimitiveContext,
  argPayloads: readonly unknown[],
): Value[] {
  const outs = effect.outputs;
  let items: readonly unknown[];
  if (outs.length === 0) {
    if (r !== undefined) throw badResult(def, "no result (undefined)", r, 0);
    return [];
  }
  if (outs.length === 1) {
    items = [r];
  } else {
    if (!Array.isArray(r) || r.length !== outs.length) {
      throw badResult(def, `an array of ${outs.length} results`, r, 0);
    }
    items = r;
  }
  return outs.map((slot, i) => toValue(def, slot, items[i], i, ctx, argPayloads));
}

/**
 * Calls a registered primitive: payload conversion (spec 4.4), `fn`, result conversion. Returns the
 * result values (0, 1 or k of them), directly when `fn` is synchronous and as a promise when `fn`
 * returns a thenable, so the VM can race it against abort and deadline. Callers may `await` either.
 *
 * Failures are `ForgeError`s with `word`/`vocab` set: a thrown ForgeError is re-raised, any other
 * throw or rejection is `E_PRIMITIVE`, a wrongly typed result is `E_TYPE` with
 * `detail.where = "result"`, an oversize int is `E_LIMIT_VALUE`, a non-finite num `E_RANGE`.
 * Calling with an unregistered definition, or the wrong argument count, is a caller bug
 * (`E_INTERNAL`). A `bytes` result that is the very array of an argument is copied, so the
 * "no aliases" rule (spec 10.5) holds for the machine even for a careless primitive.
 */
export function callPrimitive(
  def: PrimitiveDef,
  args: readonly Value[],
  ctx: PrimitiveContext,
): Value[] | Promise<Value[]> {
  const effect = parsedEffects.get(def);
  if (effect === undefined) {
    throw new ForgeError({
      code: "E_INTERNAL",
      message: `primitive ${qnameOf(def)} is not registered`,
    });
  }
  if (args.length !== effect.inputs.length) {
    throw new ForgeError({
      code: "E_INTERNAL",
      message: `${qnameOf(def)} takes ${effect.inputs.length} inputs, got ${args.length}`,
    });
  }
  const aliasable: unknown[] = [];
  const payloads: unknown[] = effect.inputs.map((slot, i) => {
    const arg = args[i] as Value;
    const t = runtimeTypeOf(slot.type);
    if (t === "any" || t === "number") {
      aliasable.push(arg, arg.v);
      return arg;
    }
    aliasable.push(arg.v);
    return arg.v;
  });
  let r: unknown;
  try {
    if (def.cost !== undefined) ctx.charge(def.cost(payloads));
    r = def.fn(...payloads, ctx);
  } catch (e) {
    throw annotate(e, def);
  }
  const convert = (x: unknown): Value[] => {
    try {
      return convertResult(def, effect, x, ctx, aliasable);
    } catch (e) {
      throw annotate(e, def);
    }
  };
  if (isThenable(r)) {
    return Promise.resolve(r).then(convert, (e: unknown) => {
      throw annotate(e, def);
    });
  }
  return convert(r);
}

// ---------------------------------------------------------------------------------------------
// Generic dispatch (LANGUAGE-0.3.md section 5)
// ---------------------------------------------------------------------------------------------

const isNumberTag = (v: Value): boolean => v.tag === "int" || v.tag === "num";

/**
 * The `expected` of the `E_TYPE` of a generic word whose methods all declined: what the word's own
 * check says for the first `ext` operand (`at`), so the error reads as it did before dispatch.
 */
function expectedFor(word: string, args: readonly Value[], at: number): string {
  switch (word) {
    case "<":
    case ">":
    case "<=":
    case ">=": {
      if (at === 0) return "number, str or bytes";
      const a = args[0] as Value;
      return isNumberTag(a) ? "number" : a.tag;
    }
    case "len":
    case "rev":
    case "nth":
    case "slice":
      return "str, bytes or list";
    case "cat": {
      const a = args[0] as Value;
      return at === 0 || a.tag === "ext" ? "str, bytes or list" : a.tag;
    }
    case "pow":
      return "int";
    default:
      return "number";
  }
}

function resultError(word: string, expected: string, actual: string): ForgeError {
  return new ForgeError({
    code: "E_TYPE",
    message: `${word}: a method result should be ${expected}, got ${actual}`,
    detail: { expected, actual, where: "result", word },
  });
}

type MethodKey = keyof NonNullable<ExtKind["methods"]>;

/**
 * The method of `kind` for `method`, called with the operands; a throw that is not a `ForgeError`
 * is `E_PRIMITIVE`, as for a primitive.
 */
function callMethod(
  k: ExtKind | undefined,
  method: string,
  args: readonly Value[],
  ctx: PrimitiveContext,
  word: string,
  verbs = false,
): Value | undefined {
  const m = verbs
    ? k?.verbs !== undefined && Object.hasOwn(k.verbs, method)
      ? k.verbs[method]
      : undefined
    : k?.methods?.[method as MethodKey];
  if (m === undefined) return undefined;
  try {
    return m(args, ctx);
  } catch (e) {
    if (isForgeError(e)) throw e;
    throw new ForgeError({
      code: "E_PRIMITIVE",
      message: e instanceof Error ? e.message : String(e),
      word,
      cause: e,
    });
  }
}

/** The first non-undefined answer of the candidate kinds, in the order of section 5.3. */
function runCandidates(
  method: string,
  args: readonly Value[],
  scan: number,
  at: number,
  ctx: PrimitiveContext,
  word: string,
  verbs = false,
): Value | undefined {
  const first = args[at] as Extract<Value, { tag: "ext" }>;
  const r = callMethod(getExtKind(first.kind), method, args, ctx, word, verbs);
  if (r !== undefined) return r;
  for (let i = at + 1; i < scan; i++) {
    const o = args[i] as Value;
    if (o.tag === "ext" && o.kind !== first.kind) {
      return callMethod(getExtKind(o.kind), method, args, ctx, word, verbs);
    }
  }
  return undefined;
}

/**
 * Dispatches a generic word whose operands include an `ext` value (section 5.3). Returns undefined
 * when no operand in the dispatching positions is `ext`: the caller then runs the old path.
 * `args` are all the operands, deepest first. The result is checked like the result of an `any`
 * output (a registered kind, ints in normal form) and, for the ordering words, made a `bool`.
 */
export function dispatchGeneric(
  def: PrimitiveDef,
  args: readonly Value[],
  ctx: PrimitiveContext,
): Value[] | undefined {
  const spec = GENERIC_WORDS[def.name];
  if (spec === undefined) return undefined;
  return dispatchSpec(def, spec, args, ctx);
}

/** The `compare` method as `ctx.generic` runs it: the kind's -1, 0 or 1, not made a `bool`. */
export const COMPARE_SPEC: GenericSpec = Object.freeze({ method: "compare", operands: 2 });

/** The method keys a `GenericWord` can name (`compare` stands for `< > <= >=`). */
export const GENERIC_METHODS: ReadonlySet<string> = new Set(
  Object.values(GENERIC_WORDS).map((s) => s.method),
);

/** `dispatchGeneric` for a given spec (the VM's words and `ctx.generic` share it). */
export function dispatchSpec(
  def: PrimitiveDef,
  spec: GenericSpec,
  args: readonly Value[],
  ctx: PrimitiveContext,
): Value[] | undefined {
  let at = -1;
  for (let i = 0; i < spec.operands; i++) {
    if ((args[i] as Value).tag === "ext") {
      at = i;
      break;
    }
  }
  if (at < 0) return undefined;
  const word = def.name;
  const qname = qnameOf(def);
  let r: Value | undefined;
  try {
    r = runCandidates(spec.method, args, spec.operands, at, ctx, qname);
  } catch (e) {
    throw annotate(e, def);
  }
  if (r === undefined) {
    const first = args[at] as Extract<Value, { tag: "ext" }>;
    const expected = expectedFor(word, args, at);
    const actual = `ext{${first.kind}}`;
    throw new ForgeError({
      code: "E_TYPE",
      message: `expected ${expected}, got ${actual}`,
      word: qname,
      vocab: def.vocab,
      detail: { expected, actual, param: at, word },
    });
  }
  try {
    const argPayloads: unknown[] = [];
    for (const a of args) argPayloads.push(a, a.v);
    const v = checkValue(def, r, 0, ctx.limits.maxIntBits, argPayloads);
    if (spec.method === "compare") {
      const c = v.tag === "int" ? Number(v.v) : NaN;
      if (c !== -1 && c !== 0 && c !== 1) {
        throw resultError(word, "int -1, 0 or 1", v.tag === "int" ? String(v.v) : v.tag);
      }
      if (spec.test !== undefined) return [{ tag: "bool", v: spec.test(c) }];
    }
    if (word === "len" && v.tag !== "int") throw resultError(word, "int", v.tag);
    return [v];
  } catch (e) {
    throw annotate(e, def);
  }
}

/**
 * `ctx.verb` (MATH.md section 4.2): the pack verb `name` of the kind of the first `ext` operand, then of the
 * other operand's kind. No `ext` operand, or every candidate declining, is `E_TYPE`.
 */
export function dispatchVerb(name: string, args: readonly Value[], ctx: PrimitiveContext): Value {
  let at = -1;
  for (let i = 0; i < args.length; i++) {
    if ((args[i] as Value).tag === "ext") {
      at = i;
      break;
    }
  }
  const fail = (actual: string): ForgeError =>
    new ForgeError({
      code: "E_TYPE",
      message: `verb ${name}: expected an ext operand whose kind answers it, got ${actual}`,
      detail: { expected: "ext", actual, word: name, where: "verb" },
    });
  if (at < 0) {
    throw fail(args.length === 0 ? "no operand" : (args[0] as Value).tag);
  }
  const r = runCandidates(name, args, args.length, at, ctx, name, true);
  const first = args[at] as Extract<Value, { tag: "ext" }>;
  if (r === undefined) throw fail(`ext{${first.kind}}`);
  const pseudo = { vocab: "verb", name } as PrimitiveDef;
  const argPayloads: unknown[] = [];
  for (const a of args) argPayloads.push(a, a.v);
  return checkValue(pseudo, r, 0, ctx.limits.maxIntBits, argPayloads);
}

/**
 * `sort` and `sort-by` on `ext` keys (section 4.5): when the first key is `ext`, every key must be
 * `ext` of one kind whose `compare` method answers for each pair; the items are ordered stably by it.
 * Returns undefined when the first key is not `ext` (the old path, and its errors, apply).
 */
export function sortByExtKeys(
  word: "sort" | "sort-by",
  items: readonly Value[],
  keys: readonly Value[],
  ctx: PrimitiveContext,
): Value[] | undefined {
  const k0 = keys[0];
  if (k0 === undefined || k0.tag !== "ext") return undefined;
  const bad = (expected: string, actual: string, index: number): ForgeError =>
    new ForgeError({
      code: "E_TYPE",
      message: `expected ${expected}, got ${actual}`,
      detail: { expected, actual, word, index },
    });
  for (let i = 1; i < keys.length; i++) {
    const k = keys[i] as Value;
    if (k.tag !== "ext" || k.kind !== k0.kind) {
      throw bad(`ext{${k0.kind}}`, k.tag === "ext" ? `ext{${k.kind}}` : k.tag, i);
    }
  }
  const kind = getExtKind(k0.kind);
  if (kind?.methods?.compare === undefined) {
    throw bad("an ext kind with a compare method", `ext{${k0.kind}}`, 0);
  }
  const idx = keys.map((_, i) => i);
  idx.sort((a, b) => {
    const r = callMethod(kind, "compare", [keys[a] as Value, keys[b] as Value], ctx, word);
    if (r === undefined) throw bad("a compare method that answers", `ext{${k0.kind}}`, a);
    const c = r.tag === "int" ? Number(r.v) : NaN;
    if (c !== -1 && c !== 0 && c !== 1) {
      throw resultError(word, "int -1, 0 or 1", r.tag === "int" ? String(r.v) : r.tag);
    }
    return c;
  });
  return idx.map((i) => items[i] as Value);
}
