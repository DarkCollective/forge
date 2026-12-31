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
// The only router (UI.md WP 3.6): load the recipe (and input) from a `#` share fragment, and keep the
// fragment in step with the recipe. The window and the codec are injected so this is testable.
import type { DecodeShareFn, EncodeShareFn, Recipe, ShareVariable } from "@forge/recipe";
import { packOptions, recipeCatalogue } from "../packs/view.js";
import type { Actions, AppStore } from "../state/actions.js";
import { createDebouncer, realTimers } from "./debounce.js";
import type { Timers } from "./debounce.js";
import { bakeUi } from "./ui-state.js";
import type { BakeUiStore } from "./ui-state.js";
import {
  FRAGMENT_DEBOUNCE_MS,
  autoFragmentFor,
  classifyHash,
  describeShareError,
  describeWarnings,
  fragmentOf,
  ownWordOf,
  urlWithFragment,
} from "./url.js";

export interface UrlSyncEnv {
  readonly location: { readonly hash: string; readonly pathname: string; readonly search: string };
  readonly history: { replaceState(data: unknown, unused: string, url: string): void };
  addEventListener(type: "hashchange", listener: () => void): void;
  removeEventListener(type: "hashchange", listener: () => void): void;
}

export interface UrlSyncDeps {
  readonly store: AppStore;
  readonly actions: Actions;
  readonly env: UrlSyncEnv;
  readonly encode: EncodeShareFn;
  readonly decode: DecodeShareFn;
  readonly ui?: BakeUiStore;
  /**
   * Settles when the pack manager has published the `PackIndex` (or failed to start). The first link is decoded after it:
   * the features start together, and a link decoded before the index exists would take an op of a pack for an unknown op.
   */
  readonly ready?: Promise<void>;
  /**
   * Where a link that needs packs goes (PACKS.md section 7.4): `present` asks the person, `dismiss` drops an offer that a
   * newer link replaces. Neither enables a pack. Without it, such a link is reported as the notice of any other error.
   */
  readonly offer?: {
    present(offer: { readonly recipe: Recipe; readonly open: () => void }): void;
    dismiss(): void;
  };
  /**
   * A link's pipeline was loaded straight from the link. Not called for a link that needs packs: the offer says when that
   * pipeline was accepted.
   */
  readonly onLoaded?: () => void;
  /** The variables of a link whose pipeline was loaded, none included: only the person stores them. */
  readonly receive?: (variables: readonly ShareVariable[]) => void;
  readonly timers?: Timers;
  readonly debounceMs?: number;
}

export interface UrlSync {
  start(): void;
  dispose(): void;
  /** Resolves when the work started by the last hash event or recipe change has finished (tests). */
  idle(): Promise<void>;
}

/** How long a link waits for the person's own words: until it is known that there are none, and at most. */
const NO_WORDS_MS = 1000;
const WORDS_MS = 15_000;

export function createUrlSync(deps: UrlSyncDeps): UrlSync {
  const { store, actions, env, encode, decode } = deps;
  const ui = deps.ui ?? bakeUi;
  let lastWritten: string | null = null;
  /** The recipe object that `loadDocument` installed from a link: do not rewrite the link for it. */
  let loadedRecipe: unknown = null;
  let work: Promise<void> = Promise.resolve();
  const unsubs: (() => void)[] = [];
  let started = false;

  const track = (p: Promise<void>): void => {
    work = work.then(() => p).catch(() => undefined);
  };

  /** The recipe view of the catalogue (PACKS.md section 5.4): the core version stamp whatever packs are on. */
  function catalogueView() {
    return recipeCatalogue(store.get());
  }

  function decodeNow(fragment: string) {
    const catalogue = catalogueView();
    return decode(fragment, {
      ...(catalogue === undefined ? {} : { catalogue }),
      ...packOptions(store.get()),
    });
  }

  /**
   * Wait until the operations have the person's own words, which are read from storage and compiled after the page has
   * started; not long when there are none.
   */
  function ownWords(): Promise<void> {
    const timers = deps.timers ?? realTimers;
    return new Promise((resolve) => {
      const handles: unknown[] = [];
      const done = (): void => {
        for (const h of handles) timers.clear(h);
        off();
        resolve();
      };
      handles.push(
        timers.set(() => {
          if (store.get().user.source === "") done();
        }, NO_WORDS_MS),
        timers.set(done, WORDS_MS),
      );
      const off = store.select(
        (s) =>
          s.user.error !== null ||
          (s.catalogue.status === "ready" && s.catalogue.catalogue.vocabs.includes("user")),
        (there) => {
          if (there) done();
        },
      );
      unsubs.push(() => done());
    });
  }

  async function applyHash(): Promise<void> {
    const action = classifyHash(env.location.hash, lastWritten);
    if (action !== "decode") return;
    const { hash } = env.location;
    const fragment = fragmentOf(hash);
    let result = await decodeNow(fragment);
    if (!result.ok && ownWordOf(result.error) !== undefined) {
      const { catalogue, recipe } = store.get();
      if (catalogue.status === "ready" && !catalogue.catalogue.vocabs.includes("user")) {
        await ownWords();
        if (env.location.hash !== hash || store.get().recipe !== recipe) return; // overtaken
        result = await decodeNow(fragment);
      }
    }
    // A link that is not another offer ends an offer that is still waiting. (A link that is one replaces it: the dialog is
    // never closed and opened again, because a native dialog's late `close` event would close the new one.)
    if (result.ok || result.error.code !== "packs-needed") deps.offer?.dismiss();
    if (!result.ok) {
      const { error } = result;
      if (error.code === "packs-needed" && error.recipe !== undefined && deps.offer !== undefined) {
        // The link is sound and names ops of packs that are off. Ask; enable nothing (PK15). What the link carried is
        // held until the person decides, and `open` installs it the way a link without packs is installed.
        const recipe = error.recipe;
        ui.set({ notice: null });
        deps.offer.present({
          recipe,
          open: () => {
            loadedRecipe = recipe;
            actions.loadDocument({
              recipe,
              ...(error.input === undefined ? {} : { input: error.input }),
              ...(error.inputEncoding === undefined ? {} : { inputEncoding: error.inputEncoding }),
              ...(error.inputName === undefined ? {} : { inputName: error.inputName }),
              ...(error.tabs === undefined ? {} : { tabs: error.tabs }),
            });
            actions.announce("Opened the pipeline from the link.");
            deps.receive?.(error.variables ?? []);
          },
        });
        actions.announce(
          "This link needs a pack that is turned off. Choose whether to turn it on.",
        );
        return;
      }
      ui.set({ notice: describeShareError(result.error) });
      actions.announce(`This link could not be opened: ${result.error.message}`);
      return;
    }
    loadedRecipe = result.recipe;
    actions.loadDocument({
      recipe: result.recipe,
      ...(result.input === undefined ? {} : { input: result.input }),
      inputEncoding: result.inputEncoding,
      ...(result.inputName === undefined ? {} : { inputName: result.inputName }),
      ...(result.tabs === undefined ? {} : { tabs: result.tabs }),
    });
    deps.onLoaded?.();
    const notice = describeWarnings(result.warnings);
    ui.set({ notice });
    actions.announce(
      notice === null
        ? "Opened the pipeline from the link."
        : "Opened the pipeline from the link, with warnings.",
    );
    deps.receive?.(result.variables ?? []);
  }

  async function writeFragment(): Promise<void> {
    const snapshot = store.get();
    const catalogue = catalogueView();
    if (catalogue === undefined) return;
    const result = await encode(
      { recipe: snapshot.recipe },
      { catalogue, ...packOptions(snapshot) },
    );
    if (store.get().recipe !== snapshot.recipe) return; // a newer edit will write
    const decision = autoFragmentFor(result);
    if (decision.action === "set") {
      if (decision.fragment === lastWritten && fragmentOf(env.location.hash) === lastWritten)
        return;
      lastWritten = decision.fragment;
      env.history.replaceState(null, "", urlWithFragment(env.location, decision.fragment));
    } else if (decision.action === "clear") {
      lastWritten = null;
      if (env.location.hash !== "" && env.location.hash !== "#") {
        env.history.replaceState(null, "", urlWithFragment(env.location, null));
      }
    }
  }

  const writer = createDebouncer(
    () => track(writeFragment()),
    deps.debounceMs ?? FRAGMENT_DEBOUNCE_MS,
    deps.timers ?? realTimers,
  );

  const onHashChange = (): void => {
    if (catalogueView() === undefined && store.get().catalogue.status === "loading") return; // handled when ready
    track(applyHash());
  };

  return {
    start(): void {
      if (started) return;
      started = true;
      // Wait for the catalogue (decoding validates against it), then apply the initial hash once.
      let initial = false;
      let armed = false;
      const gate = deps.ready ?? Promise.resolve();
      unsubs.push(
        store.select(
          (s) => s.catalogue.status,
          (status) => {
            if (armed || status === "loading") return;
            armed = true;
            track(
              gate.then(() => {
                initial = true;
                return applyHash();
              }),
            );
          },
          { immediate: true },
        ),
      );
      unsubs.push(
        store.select(
          (s) => s.recipe,
          (recipe) => {
            if (!initial) return;
            if (recipe === loadedRecipe) return;
            writer.schedule();
          },
        ),
      );
      env.addEventListener("hashchange", onHashChange);
    },
    dispose(): void {
      writer.cancel();
      for (const u of unsubs.splice(0)) u();
      env.removeEventListener("hashchange", onHashChange);
      started = false;
    },
    async idle(): Promise<void> {
      writer.flush();
      let seen: Promise<void>;
      do {
        seen = work;
        await seen;
      } while (seen !== work);
    },
  };
}
