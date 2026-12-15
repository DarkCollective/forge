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
// The search box of the reference pages (UI.md section 8.2). It finds any operation of the build, core or pack, with the
// scope control of the app's Operations pane. The index (dist/ops/search-index.json) is fetched on first use, from the
// same origin. Everything is drawn with DOM APIs and textContent: no innerHTML, no inline style, nothing from the index
// is ever markup. The pages work without this script: the box stays hidden and the index page lists every operation.
import { CORE, offPackNote, scopeLabel, toggleSource } from "../../src/ops/scope.js";
import type { Scope } from "../../src/ops/scope.js";
import { readEnabledPacks } from "../../src/pages/enabled-packs.js";
import {
  SEARCH_INDEX_URL,
  SITE_DEFAULT_SCOPE,
  loadSiteScope,
  packNameOf,
  parseIndex,
  runSearch,
} from "../../src/pages/site-search.js";
import type { GuideHit, SearchIndex, SiteOp } from "../../src/pages/site-search.js";

const SCOPE_KEY = "forge.siteOpsScope";

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: { className?: string; text?: string } = {},
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.className !== undefined) node.className = props.className;
  if (props.text !== undefined) node.textContent = props.text;
  return node;
}

function start(root: HTMLElement): void {
  const input = root.querySelector<HTMLInputElement>("input[type=search]");
  const scopeHost = root.querySelector<HTMLElement>("[data-site-search-scope]");
  const status = root.querySelector<HTMLElement>("[data-site-search-status]");
  const list = root.querySelector<HTMLElement>("[data-site-search-results]");
  const guideList = root.querySelector<HTMLElement>("[data-site-search-guides]");
  const guideLabel = root.querySelector<HTMLElement>("[data-site-search-guides-label]");
  if (
    input === null ||
    scopeHost === null ||
    status === null ||
    list === null ||
    guideList === null ||
    guideLabel === null
  )
    return;
  root.hidden = false;

  let index: SearchIndex | null = null;
  let loading: Promise<void> | null = null;
  let failed = false;
  /** The packs turned on in this browser; null when it cannot be read (then "Turned on" is not offered). */
  let enabled: string[] | null = null;
  let scope: Scope = SITE_DEFAULT_SCOPE;
  let sync: () => void = () => undefined;

  const ids = (): string[] => (index === null ? [] : index.packs.map((p) => p.id));

  /** One guide of the second list: its title, its pack and each stage whose question matched. */
  function guideItem(hit: GuideHit, idx: SearchIndex): HTMLElement {
    const item = el("li");
    const link = el("a", { text: hit.guide.title });
    link.href = hit.guide.path;
    const head = el("span", { className: "site-search__head" });
    head.append(
      link,
      el("span", {
        className: "value-meta site-search__pack",
        text: `in the ${packNameOf(idx, hit.guide.pack)} pack`,
      }),
      el("span", { className: "sr-only", text: "." }),
    );
    item.append(head);
    if (hit.stages.length > 0) {
      const stages = el("ul", { className: "plain" });
      for (const st of hit.stages) {
        const li = el("li");
        const a = el("a", { text: `Stage ${st.n}: ${st.question}` });
        a.href = `${hit.guide.path}#stage-${st.n}`;
        li.append(a);
        stages.append(li);
      }
      item.append(stages);
    }
    return item;
  }

  function render(): void {
    list.replaceChildren();
    list.hidden = true;
    guideList.replaceChildren();
    guideList.hidden = true;
    guideLabel.textContent = "";
    if (failed) {
      status.textContent =
        "The search list could not be loaded. The Operations page lists every operation.";
      return;
    }
    const query = input.value;
    if (query.trim() === "") {
      status.textContent = "";
      return;
    }
    if (index === null) {
      status.textContent = "Loading the operation list...";
      return;
    }
    const found = runSearch(index, query, scope, enabled ?? []);
    const notes: string[] = [];
    if (found.unknown.length > 0) notes.push(`no pack called ${found.unknown.join(", ")}`);
    const tail = notes.length === 0 ? "" : ` (${notes.join("; ")})`;
    if (found.mode === "idle") {
      status.textContent = notes.length === 0 ? "" : `Type a word to search for${tail}.`;
      return;
    }
    const n = found.results.length;
    const g = found.guides.length;
    if (n === 0 && g === 0) {
      status.textContent = `No operations or guides match "${query.trim()}"${tail}.`;
      return;
    }
    const counts = [
      ...(n > 0 ? [n === 1 ? "1 operation" : `${n} operations`] : []),
      ...(g > 0 ? [g === 1 ? "1 guide" : `${g} guides`] : []),
    ].join(" and ");
    status.textContent = `${counts} found${found.cut ? " (the first 100 of a list are shown; add a word to narrow them)" : ""}${tail}.`;
    const pack = (op: SiteOp): string | null =>
      op.source === CORE ? null : offPackNote(packNameOf(index as SearchIndex, op.source));
    for (const op of found.results) {
      const item = el("li");
      const link = el("a");
      link.href = op.path;
      link.append(el("code", { text: op.qname }));
      const head = el("span", { className: "site-search__head" });
      head.append(link);
      const where = pack(op);
      if (where !== null) {
        head.append(
          el("span", { className: "value-meta site-search__pack", text: where }),
          // read as a separate phrase by a screen reader
          el("span", { className: "sr-only", text: "." }),
        );
      }
      item.append(head, el("span", { className: "site-search__text", text: op.doc }));
      list.append(item);
    }
    list.hidden = n === 0;
    if (g > 0) {
      guideLabel.textContent = "Guides";
      for (const hit of found.guides) guideList.append(guideItem(hit, index));
      guideList.hidden = false;
    }
  }

  function buildScope(idx: SearchIndex): void {
    const all = idx.packs.map((p) => p.id);
    const nameOf = (id: string): string => packNameOf(idx, id);
    const button = el("button", { className: "site-search__toggle" });
    button.type = "button";
    button.id = "site-search-scope-button";
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-controls", "site-search-scope-menu");
    const note = el("span", { className: "site-search__note" });
    const menu = el("div", { className: "site-search__menu" });
    menu.id = "site-search-scope-menu";
    menu.hidden = true;

    const group = el("div");
    group.setAttribute("role", "radiogroup");
    group.setAttribute("aria-label", "Search scope");
    const radios = new Map<Scope["kind"], HTMLInputElement>();
    const addRadio = (kind: Scope["kind"], text: string): void => {
      const label = el("label");
      const radio = el("input");
      radio.type = "radio";
      radio.name = "site-search-scope";
      radio.addEventListener("change", () =>
        choose(kind === "some" ? { kind: "some", sources: [CORE] } : { kind }),
      );
      label.append(radio, text);
      group.append(label);
      radios.set(kind, radio);
    };
    addRadio("all", "All packs");
    if (enabled !== null) addRadio("enabled", "Turned on");
    addRadio("some", "Specific packs");

    const fieldset = el("fieldset");
    fieldset.append(el("legend", { text: "Search in these" }));
    const boxes = new Map<string, HTMLInputElement>();
    for (const id of [CORE, ...all]) {
      const label = el("label");
      const box = el("input");
      box.type = "checkbox";
      box.addEventListener("change", () => choose(toggleSource(scope, id, all)));
      label.append(box, id === CORE ? "Core" : nameOf(id));
      fieldset.append(label);
      boxes.set(id, box);
    }
    menu.append(group, fieldset);

    sync = () => {
      button.textContent = `Search in: ${scopeLabel(scope, nameOf)}`;
      for (const [kind, radio] of radios) radio.checked = kind === scope.kind;
      const chosen = scope.kind === "some" ? scope.sources : [];
      for (const [id, box] of boxes) box.checked = chosen.includes(id);
      fieldset.hidden = scope.kind !== "some";
      const typed = input.value.trim() === "" ? [] : input.value.split(/\s+/u);
      note.textContent = typed.some((w) => /^pack:./iu.test(w))
        ? "pack: in the search overrides this"
        : "";
    };
    const setOpen = (open: boolean): void => {
      menu.hidden = !open;
      button.setAttribute("aria-expanded", open ? "true" : "false");
    };
    function choose(next: Scope): void {
      scope = next;
      storage()?.setItem(SCOPE_KEY, JSON.stringify(next));
      sync();
      render();
    }
    button.addEventListener("click", () => setOpen(menu.hidden));
    // A click outside the control closes the menu.
    document.addEventListener("pointerdown", (e) => {
      if (!menu.hidden && e.target instanceof Node && !scopeHost.contains(e.target)) setOpen(false);
    });
    menu.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      button.focus();
    });
    scopeHost.replaceChildren(button, menu);
    scopeHost.after(note);
    sync();
  }

  function ensureLoaded(): Promise<void> {
    loading ??= fetch(SEARCH_INDEX_URL)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(async (raw: unknown) => {
        const parsed = parseIndex(raw);
        if (parsed === null) throw new Error("bad index");
        index = parsed;
        enabled = await readEnabledPacks(window.indexedDB, ids());
        scope = loadSiteScope(storage()?.getItem(SCOPE_KEY) ?? null, ids(), enabled !== null);
        buildScope(parsed);
      })
      .catch(() => {
        failed = true;
      })
      .then(render);
    return loading;
  }

  input.addEventListener("focus", () => void ensureLoaded());
  input.addEventListener("input", () => {
    sync();
    render();
    void ensureLoaded();
  });
  const links = (): HTMLAnchorElement[] => [
    ...list.querySelectorAll("a"),
    ...guideList.querySelectorAll("a"),
  ];
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      const first = links()[0];
      if (first === undefined) return;
      e.preventDefault();
      first.focus();
    } else if (e.key === "Enter") {
      e.preventDefault();
      links()[0]?.click();
    } else if (e.key === "Escape" && input.value !== "") {
      e.preventDefault();
      input.value = "";
      sync();
      render();
    }
  });
  const onResultKey = (e: KeyboardEvent): void => {
    const all = links();
    const at = all.indexOf(document.activeElement as HTMLAnchorElement);
    if (at < 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      all[Math.min(at + 1, all.length - 1)]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (at === 0) input.focus();
      else all[at - 1]?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      input.focus();
    }
  };
  list.addEventListener("keydown", onResultKey);
  guideList.addEventListener("keydown", onResultKey);
}

const root = document.querySelector<HTMLElement>("[data-site-search]");
if (root !== null) start(root);
