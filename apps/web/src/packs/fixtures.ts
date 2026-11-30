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

/* Test fixtures for the pack manager: fake packs in the shape of the generated registry, and fake fragments. */
import type { Catalogue, CatalogueOp } from "@forge/ops";
import { catalogueVersionOf } from "@forge/ops";
import type { ManagedPack } from "./manager.js";

export function fakeOp(vocab: string, name: string): CatalogueOp {
  return {
    qname: `${vocab}:${name}`,
    name,
    vocab,
    category: null,
    doc: null,
    aliases: [],
    seeAlso: [],
    input: "bytes",
    output: "bytes",
    effect: "( bytes -- bytes )",
    params: [],
    effects: [],
    version: "1",
    hash: `h-${vocab}-${name}`,
  } as unknown as CatalogueOp;
}

export function fakeCatalogue(vocabs: Record<string, string[]>): Catalogue {
  const ops = Object.entries(vocabs)
    .flatMap(([vocab, names]) => names.map((n) => fakeOp(vocab, n)))
    .sort((a, b) => (a.qname < b.qname ? -1 : 1));
  return { format: 1, version: catalogueVersionOf(ops), vocabs: Object.keys(vocabs).sort(), ops };
}

export interface FakePackOptions {
  readonly id: string;
  readonly vocab?: string;
  readonly requires?: readonly string[];
  readonly effects?: readonly string[];
  readonly csp?: Record<string, readonly string[]>;
  readonly version?: string;
  readonly kinds?: ManagedPack["kinds"];
  readonly loadPage?: ManagedPack["loadPage"];
}

export function fakePack(o: FakePackOptions): ManagedPack {
  const vocab = o.vocab ?? `${o.id}v`;
  return {
    id: o.id,
    name: o.id.toUpperCase(),
    version: o.version ?? "0.1.0",
    channel: "stable",
    requires: o.requires ?? [],
    vocabularies: [{ name: vocab, internal: false }],
    capabilities: { effects: o.effects ?? [], csp: o.csp ?? {} },
    kinds: o.kinds ?? [],
    loadPage: o.loadPage,
    fragments: () => Promise.resolve({ catalogue: `/packs/${o.id}/catalogue.json` }),
  };
}

/** The fragment a fake pack serves: two ops in its vocabulary. */
export function fakeFragment(pack: ManagedPack): Catalogue {
  return fakeCatalogue({ [pack.vocabularies[0]?.name as string]: ["one", "two"] });
}
