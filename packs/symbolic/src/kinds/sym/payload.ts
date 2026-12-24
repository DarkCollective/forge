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
 * The payload of `sym` and the readers around it: a tree to a payload, a text to a payload (`fromText`, the literal tag
 * and `sym:parse`), a payload to its text, and equality. The kernel (`src/kernel`) does the work; this file supplies the
 * number services of the real kinds (`leaf.ts`) and the limits of the run.
 */
import { DEFAULT_LIMITS, ForgeError, ext, int } from "@forge/lang";
import type { Limits, PrimitiveContext, Value } from "@forge/lang";
import { bytesOf, depthOf, equalNodes, expandParts, makeEnv, mkVal } from "../../kernel/canon.js";
import type { Env, NumOps } from "../../kernel/canon.js";
import { parse, parseWithBindings } from "../../kernel/parse.js";
import type { Parsed } from "../../kernel/parse.js";
import { printNode } from "../../kernel/print.js";
import { MAX_NODES, MAX_TEXT, nodeCap, workCap } from "../../kernel/types.js";
import type { SymNode, SymPayload } from "../../kernel/types.js";
import { makeOps, miniContext } from "./leaf.js";

/** The bytes of a payload object itself, on top of its tree. */
const PAYLOAD_BYTES = 48;

let shared: NumOps | undefined;
/** The leaf services with no run behind them: enough to compare, print and test equality, and to read a text. */
export function defaultOps(): NumOps {
  shared ??= makeOps(miniContext());
  return shared;
}

/** The payload of a canonical tree. */
export function payloadOf(root: SymNode): SymPayload {
  return Object.freeze({
    root,
    hash: root.h,
    nodes: root.n,
    depth: depthOf(root),
    bytes: PAYLOAD_BYTES + bytesOf(root),
  });
}

export const symValue = (p: SymPayload): Value => ext("sym", p);

/** The payload of a value that is a `sym`, else `undefined`. */
export function symPayload(v: Value): SymPayload | undefined {
  return v.tag === "ext" && v.kind === "sym" ? (v.v as SymPayload) : undefined;
}

/** The integer of a leaf value with the most bits: its own, a fraction's parts, or a quantity's value. */
function largestInt(v: Value): bigint {
  const abs = (n: bigint): bigint => (n < 0n ? -n : n);
  if (v.tag === "int") return abs(BigInt(v.v));
  if (v.tag !== "ext") return 0n;
  if (v.kind === "rat") {
    const r = v.v as { n: bigint; d: bigint };
    return abs(r.n) > r.d ? abs(r.n) : r.d;
  }
  if (v.kind === "cplx") {
    const z = v.v as { re: Value; im: Value };
    const re = largestInt(z.re);
    const im = largestInt(z.im);
    return re > im ? re : im;
  }
  return v.kind === "qty" ? largestInt((v.v as { value: Value }).value) : 0n;
}

const largest = new WeakMap<SymNode, bigint>();

/**
 * Refuses a tree that holds an integer over the `maxIntBits` of the run, with the error of any other integer over it. A
 * literal is read with the default limit (it cannot see the limits of the run), so this is called where the node cap is,
 * after it: a tree under the default needs no walk.
 */
export function checkIntBits(root: SymNode, limits: Pick<Limits, "maxIntBits">): void {
  if (limits.maxIntBits >= DEFAULT_LIMITS.maxIntBits) return;
  let max = largest.get(root);
  if (max === undefined) {
    max = 0n;
    const stack: SymNode[] = [root];
    while (stack.length > 0) {
      const n = stack.pop() as SymNode;
      if (n.t === "val") {
        const x = largestInt(n.v);
        if (x > max) max = x;
      } else if (n.t === "lambda") stack.push(n.body);
      else if (n.t !== "var" && n.t !== "const") for (const a of n.args) stack.push(a);
    }
    largest.set(root, max);
  }
  int(max, limits.maxIntBits);
}

export interface ParseOpts {
  /** A name that starts with `?` is a pattern variable (the rules of a symlib only). */
  readonly allowPattern?: boolean;
}

/** The environment of a read: the services and node cap of a run, or the defaults of `fromText`. */
export function envFor(ctx: PrimitiveContext | undefined, o: ParseOpts = {}): Env {
  const ops = ctx === undefined ? defaultOps() : makeOps(ctx);
  return makeEnv(ops, {
    nodeCap: ctx === undefined ? MAX_NODES : nodeCap(ctx.limits),
    allowPattern: o.allowPattern ?? false,
    ...(ctx === undefined
      ? {}
      : { charge: (n: number) => ctx.charge(n), workCap: workCap(ctx.limits) }),
  });
}

/** The payload a text names, read with a run's context (its limits and budget) or without one. */
export function parsePayload(text: string, ctx?: PrimitiveContext, o: ParseOpts = {}): SymPayload {
  return payloadOf(parse(text, envFor(ctx, o)));
}

/** `expr | x = 1, y = 2`: the tree and the bindings (for the words of M4.2). */
export function parseBindings(text: string, ctx?: PrimitiveContext): Parsed {
  return parseWithBindings(text, envFor(ctx));
}

/** The text of a payload, at most `max` code units, a cut text ending in `...`. */
export function symText(p: SymPayload, max: number, ops: NumOps = defaultOps()): string {
  const t = printNode(ops, p.root, max);
  if (t.length <= max) return t;
  return max <= 3 ? t.slice(0, Math.max(0, max)) : `${t.slice(0, max - 3)}...`;
}

export function symEquals(a: SymPayload, b: SymPayload): boolean {
  if (a === b) return true;
  if (a.hash !== b.hash || a.nodes !== b.nodes) return false;
  return equalNodes(defaultOps(), a.root, b.root);
}

/**
 * The tree of a value that is a number, a quantity or an expression (the lift of MATH.md section 5.4). A fraction with a
 * denominator of 1 is its integer; a complex number is `re + im*i` (the grammar has no complex literal, so a complex
 * leaf could not be printed and read back). Anything else is `E_TYPE`.
 */
export function liftValue(env: Env, v: Value): SymNode {
  if (v.tag === "int" || v.tag === "num") return mkVal(env, v);
  if (v.tag === "ext") {
    if (v.kind === "sym") return (v.v as SymPayload).root;
    if (v.kind === "rat") {
      const r = v.v as { n: bigint; d: bigint };
      return mkVal(env, r.d === 1n ? env.ops.intOf(r.n) : v);
    }
    if (v.kind === "qty") return mkVal(env, v);
    if (v.kind === "cplx") return expandParts(env, v);
  }
  throw new ForgeError({
    code: "E_TYPE",
    message: `expected a number, a quantity or an expression, got ${v.tag === "ext" ? `ext{${v.kind}}` : v.tag}`,
    detail: { expected: "number", actual: v.tag === "ext" ? `ext{${v.kind}}` : v.tag },
  });
}

export { MAX_TEXT };
