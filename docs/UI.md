# Forge UI specification (Phase 3)

Status: v1, written with WP 3.1 (2026-11-10). This is the authoritative spec for `apps/web`. It sits beside [PLAN.md](PLAN.md) (§4 UI, §5 security, §6 testing, §10 hosting), [RECIPES.md](RECIPES.md) (catalogue §2.3, pipeline JSON §3, share URL §7, run API §8) and [LANGUAGE.md](LANGUAGE.md). Where the three disagree about the UI, this document wins.

The shell (WP 3.1) is already implemented, and the shared contracts of §3 are real TypeScript under `apps/web/src/state/`. Every other work package builds against them and **only edits the files it owns** (§2.2).

## Contents

1. Layout and visual design
2. Architecture, file ownership, work packages
3. Shared contracts
4. Security rules imposed by the production CSP
5. User words and the console
6. Testing
7. Bundle budget
8. Static site pages

---

## 1. Layout and visual design

Forge's layout is its own. It is a **workbench with a pipeline in the middle**, not a three-column copy of any other tool: the pipeline is a vertical list of step cards, flanked on the left by a drawer of operations and on the right by the data (input over output).

### 1.1 Regions

```
┌───────────────────────────────────────────────────────────────────────────────────────────┐
│ top bar: [ops drawer toggle] Forge · recipe name ●           Share Save Open View-FL Console 🌓 ⋯ │
├──────────────┬─┬─────────────────────────┬─┬────────────────────────────────────────────────┤
│ OPERATIONS   │ │ RECIPE                  │ │ INPUT                                           │
│ (drawer)     │ │ ┌ step 1 ─────────────┐ │ │  tabs, file drop, encoding/EOL, length, entropy │
│  search      │ │ │ op · params · ⋮     │ │ ├─┴─────────────────────────────────────────────┤
│  favourites  │ │ └──────────┬──────────┘ │ │ OUTPUT                                          │
│  categories  │ │            ▼            │ │  text/hex view, copy, download, move to input,  │
│              │ │ ┌ step 2 ─────────────┐ │ │  structured error panel                         │
│              │ │ │ ...                 │ │ │                                                 │
├──────────────┴─┴─────────────────────────┴─┴────────────────────────────────────────────────┤
│ console (collapsible, own splitter)                                                          │
├───────────────────────────────────────────────────────────────────────────────────────────────┤
│ status bar: bake state · timing · step/continue · auto-bake        N operations · catalogue v │
└───────────────────────────────────────────────────────────────────────────────────────────────┘
```

| Region | Element | Notes |
|---|---|---|
| Top bar | `forge-topbar` | Brand (`<h1>`), editable pipeline name, unsaved dot, **Share / Save / Open / View FL / Console** buttons, a **Packs** button (it shows how many packs are on, "Packs: 2 on" or "Packs: none on", keeps the count at every width, and opens the Packs dialog), a theme menu (System, Light, Dark, High contrast) and a **More** menu (View pipeline as FL, Show/Hide console, Keyboard shortcuts, then links to About, Privacy, Terms, Security, Accessibility at `/about/`, `/privacy/`, ...). The left button toggles the operations drawer. Below 1100 px the button labels are hidden (the accessible names stay); below 560 px View FL, Console and Packs move into the More menu only. |
| Operations drawer | `forge-operations` | Left. Search, favourites, categories, help. Collapsible. |
| Pipeline | `forge-recipe` | Centre. Vertical step cards joined by a connector line; nested blocks for containers. Collapsible. |
| Data column | `forge-input` over `forge-output` | Right, takes the remaining width. The two panes share a horizontal splitter. |
| Console | `forge-console` | Bottom, full width, hidden until toggled. Own splitter above it. |
| Status bar | `forge-statusbar` | Left: `forge-bake-controls` (WP 3.6). Right: catalogue state (`N operations · catalogue <version>`, a retry button on failure). |
| Dialogs | `forge-share-dialog`, `forge-save-dialog`, `forge-open-dialog`, `forge-fl-dialog`, `forge-shortcuts-dialog`, `forge-op-help` | Native `<dialog>` via the `ForgeDialog` base class; opened with `actions.openDialog(id)`, except the operation help, which needs an operation and is opened with `actions.openOpHelp(qname)` (both set `ui.dialog`). |

Landmarks: `<header>` (top bar), `<main>` (workbench, console, compact tab bar), `<footer>` (status bar), each pane a labelled region (`Operations` is an `<aside>` with `role="region"`). A skip link ("Skip to pipeline") is the first focusable element. One shared polite live region (`role="status"`) carries `actions.announce(text)`.

### 1.2 Visual language, tokens, themes

- **One tokens file**: `src/styles/tokens.css`. It is the only place that writes raw colours, sizes or font names. It defines, as CSS custom properties on `:root`: colour roles (`--bg --surface --surface-2 --surface-3 --border --border-strong --text --text-muted --accent --accent-hover --accent-fg --accent-soft --focus --danger --danger-soft --warn --warn-soft --ok --ok-soft --link --selection --drop`), spacing (`--space-1..6`, 0.25 to 2 rem), radii (`--radius-s/m/l`), type scale (`--text-xs/sm/md/lg/xl`, `--leading-*`, `--weight-*`), fonts (`--font-ui`, `--font-mono`: system stacks only), the focus ring (`--focus-width`, `--focus-offset`), chrome sizes (`--topbar-h --statusbar-h --splitter-size --hit-min`), `--border-width` and `--motion`.
- **Themes** are selected by `data-theme="light|dark|contrast"` on `<html>`, set by `boot.ts` (`watchTheme`). The user preference is `system | light | dark | contrast`, remembered in `localStorage["forge.theme"]`. `system` resolves `prefers-contrast: more` to `contrast`, else `prefers-color-scheme`; the app follows live changes. With no attribute (before the script runs) a media query in tokens.css picks light or dark, so there is no flash and no inline script is needed.
- **Light** is warm paper with an ember accent (`--accent` `#a9420a`); **dark** is slate with a lighter ember; **contrast** is black and white with a yellow accent, 2 px borders (`--border-width: 2px`), a 4 px cyan focus ring and no shadows. Also honour `forced-colors: active` (system colours) and `prefers-reduced-motion` (`--motion: 0ms`).
- Text and UI contrast: body text at least 4.5:1, large text and component boundaries at least 3:1 in every theme (the axe audit of WP 3.9 enforces this on the whole page). Never convey state by colour alone.
- **Focus** is always an outline (`:focus-visible`, `--focus-width` solid `--focus`, `--focus-offset`), never removed.
- **Components** include `baseStyles` (and `paneStyles` for panes) from `src/styles/shared.ts` in their `static styles`, and use only tokens. Buttons are at least `--hit-min` (2.25 rem) square. Icons are inline SVG from `src/styles/icons.ts` (`aria-hidden`; the button carries the name).
- **No web fonts, no external hosts**, no images other than inline SVG.
- Type: UI text 15 px base; section titles are small caps-style (`pane-head h2`); output and parameter values in `--font-mono`.

### 1.3 Splitters, collapsing, remembered sizes

`forge-splitter` implements the WAI-ARIA window splitter pattern:

- Host attributes: `role="separator"`, `tabindex="0"`, `aria-orientation` (the separator line's orientation: **vertical** for a bar between side-by-side panes), `aria-label`, `aria-controls` (id of the controlled pane), `aria-valuenow` (current size; **0 while collapsed**), `aria-valuemin="0"`, `aria-valuemax`.
- Pointer: drag with pointer capture (works for mouse, pen, touch); double-click toggles collapse.
- Keyboard (pure logic in `state/layout.ts` `splitterKey`, unit tested): Left/Right on a vertical separator, Up/Down on a horizontal one, move the **handle** by `step`; Shift+Arrow and PageUp/PageDown by `largeStep`; Home and End jump to min and max; Enter toggles collapse. From the collapsed state a resize key re-opens the pane.
- `invert` is true when the controlled pane is after the handle (the console), so that dragging towards the start grows it.
- Splitters: operations width (px), pipeline width (px), input share of the data column (percent, 10 to 90), console height (px). The data column never shrinks below 320 px; maxima follow the window. Operations and pipeline panes collapse to zero width and become `inert`; the console collapses by closing it.
- Sizes and collapsed flags are **layout state** in `localStorage["forge.layout.v1"]` (versioned, sanitised on load by `sanitizeLayout`, errors swallowed). Data (pipelines, favourites, user words, options) goes to IndexedDB (§3.7), never to localStorage. Theme preference is the one other localStorage key (it must be readable synchronously before first paint).
- Sizes are applied as CSS custom properties on the host through the CSSOM (`style.setProperty`), never as `style="..."` attributes.

### 1.4 Responsive behaviour

- At 900 px and above: the four-pane workbench of §1.1.
- **Below 900 px** (`COMPACT_BREAKPOINT_PX`; `matchMedia` sets `ui.compact`, host attribute `compact`): one pane at a time (the Pipeline pane is shown first), chosen by a bottom tab bar (`role="tablist"`: Operations, Pipeline, Input, Output, plus Console when open; Arrow keys, Home and End move between tabs, roving tabindex). Panes stay in the DOM (hidden ones are `display: none`), so state is kept. Splitters are not shown. `actions.setCompactTab` switches; adding an op from the operations tab does not switch automatically (it announces "Added <op> to the pipeline" instead).
- Touch: all targets at least 36 px; drag and drop has a non-drag alternative everywhere (§2.3).

### 1.5 Keyboard map (global)

| Keys | Action |
|---|---|
| `Alt+1` .. `Alt+4` | Focus operations, pipeline, input, output (uncollapses, or switches tab when compact). Uses `event.code` so it works on every layout. |
| `Alt+5` | Open the console and focus it. |
| `Tab` / `Shift+Tab` | Normal document order: top bar, operations, pipeline, input, output, console, status bar. |
| `Esc` | Closes a menu or dialog, cancels a drag. |

Each pane element may implement `focusPrimary(): void` (search box, first step card, text area, ...); the shell calls it for the shortcuts, and falls back to focusing the pane's region. Panes may add their own keys (listed in their own sections); a pane must document them in its header comment and in the shortcuts dialog list (`forge-shortcuts-dialog.ts`, grouped by pane; the code is the authority). `F10` (step) and `F8` (continue) work anywhere while a run is paused and focus is not in a text field. `Esc` also cancels a pointer drag (`state/dnd.ts` listens on `window` in the capture phase).

### 1.6 Accessibility baseline (part of "done" for every WP)

- Everything works with the keyboard alone; focus order follows visual order; focus is never lost (after deleting a step focus goes to the next step, or the previous, or the list).
- Every control has an accessible name; icon-only buttons have `aria-label`; state is exposed (`aria-pressed`, `aria-expanded`, `aria-selected`, `aria-checked`, `aria-invalid`, `aria-describedby` for errors and help).
- Dynamic results are announced through `actions.announce` or a pane-local `role="status"` / `aria-live="polite"` region (not `assertive`, except for a failed run error summary, which uses `role="alert"` once per failure).
- Respect `prefers-reduced-motion`, forced colours and 200% zoom / 320 px reflow (no horizontal page scroll; the compact mode covers this).
- Drag and drop is never the only way to do something (§2.3, WP 3.2 and 3.3).
- Validation errors appear next to the field, are linked with `aria-describedby`, and the field has `aria-invalid="true"`.

---

## 2. Architecture, file ownership, work packages

### 2.1 Stack

Lit 3 web components (shadow DOM, `static styles` through adopted stylesheets), TypeScript strict with `experimentalDecorators` and `useDefineForClassFields: false` (see `tsconfig.json`), Vite 8, no UI framework, no router (hash-only state, §WP 3.6), no runtime dependency beyond `lit` and the `@forge/*` packages. State is a hand-written reactive store (§3.1).

### 2.2 File layout and ownership

All paths are under `apps/web/`. **A work package edits only the paths it owns.** If it needs a change elsewhere (a new store field, a new action, a new event, a shell hook) it reports it to the orchestrator; the shell owner (WP 3.1) makes it. Adding a *new file* inside your own directory is always fine. Merge conflicts then cannot occur except in `package-lock.json` and `package.json`, which the orchestrator resolves.

| Owner | Paths | Content |
|---|---|---|
| **3.1 shell** | `index.html`, `vite.config.ts`, `vitest.config.ts`, `tsconfig.json`, `package.json` (dependencies: only the orchestrator adds more), `src/main.ts`, `src/boot.ts`, `src/modules.ts`, `src/catalogue.ts`, `src/shell/**`, `src/styles/**`, `src/state/**` (the contracts), `public/favicon.svg` (handed to the pages WP once it exists) | tokens, themes, layout, splitters, menus, dialog base, top and status bar, store, actions, events, DnD service, pipeline tree operations, catalogue loader |
| **3.2 operations** | `src/ops/**` | `forge-operations` and everything it needs (search index, help popover, favourites UI) |
| **3.3 pipeline** | `src/recipe/**` | `forge-recipe`, step cards, drag and drop, nested blocks, step controls, `forge-fl-dialog` ("View FL") |
| **3.4 params** | `src/params/**` | `forge-param-form` and field components, issue-path mapping |
| **3.5 input/output** | `src/io/**` | `forge-input`, `forge-output`, encoding, entropy, hex view, error panel |
| **3.6 run** | `src/bake/**` | run controller, `forge-bake-controls`, `forge-share-dialog`, URL sync |
| **3.7 persistence** | `src/persist/**` | IndexedDB wrapper, repositories, `forge-save-dialog`, `forge-open-dialog`, promote-to-word |
| **3.8 console** | `src/console/**`, `src/fl/**` | `forge-console`, the console worker, the console client |
| **3.9 e2e** | `e2e/**`, `playwright.config.ts`, `scripts/**`, `devDependencies` and `scripts` entries for them in `package.json`, root `.github/workflows` additions | Playwright, axe, production-header server |
| **pages** | `pages/**` (HTML sources, one directory per page), `public/**` except `favicon.svg`'s initial version (which it may replace), `vite.pages.ts`, `src/styles/pages.css` | static site pages, `robots.txt`, `sitemap.xml`, `.well-known/security.txt` |
| **6.17 reference pages** | `pages/ops/template/index.html`, `pages/shared/reference.css`, `pages/shared/site-search.ts`, `src/pages/**` (pure generator modules and their tests, never imported by the app except `slug.ts`), `vite.reference.ts`, `e2e/reference.spec.ts` | the generated operation reference pages (§8.2) |

Each WP directory has an entry module `src/<dir>/index.ts` that **imports its custom elements (side effect registration) and exports `feature: Feature`** (§3.4). The 3.1 placeholders already exist; a WP replaces its placeholder files and keeps the entry's export. Placeholders to replace:

| Placeholder file | Tag | WP |
|---|---|---|
| `src/ops/forge-operations.ts` | `forge-operations` | 3.2 |
| `src/ops/forge-op-help.ts` | `forge-op-help` (a `ForgeDialog` with id `"op-help"`, rendered by `forge-app`) | 6.13 |
| `src/recipe/forge-recipe.ts` | `forge-recipe` | 3.3 |
| `src/recipe/forge-fl-dialog.ts` | `forge-fl-dialog` | 3.3 |
| `src/params/forge-param-form.ts` | `forge-param-form` | 3.4 |
| `src/io/forge-input.ts`, `src/io/forge-output.ts` | `forge-input`, `forge-output` | 3.5 |
| `src/bake/forge-bake-controls.ts` | `forge-bake-controls` | 3.6 |
| `src/bake/forge-share-dialog.ts` | `forge-share-dialog` | 3.6 |
| `src/persist/forge-save-dialog.ts`, `src/persist/forge-open-dialog.ts` | `forge-save-dialog`, `forge-open-dialog` | 3.7 |
| `src/console/forge-console.ts` | `forge-console` | 3.8 |

Tag names are fixed: the shell renders them by name. A WP may add further elements (prefix `forge-`) inside its own directory.

### 2.3 Work package specifications

All packages: Apache header on every new file; Lit components with the tokens and `baseStyles`; pure logic in separate `.ts` modules with Vitest unit tests (`*.test.ts` next to the module, node environment, no DOM); respect §1.6 and §4; `npm run lint && npm run typecheck && npm test && npm run build` pass; no edits outside owned paths.

**WP 3.2: Operations pane** (`forge-operations`).
- Data: `store.get().catalogue` (`status: "ready"`); re-renders when the catalogue changes (the console worker may publish a new one with user ops). Show a loading and an error state.
- Search box (`type="search"`, label "Search operations", `focusPrimary` focuses it): fuzzy ranking over `qname`, `name`, `aliases`, `doc` and `category` (pure module `search.ts`, tested; prefer prefix and word-boundary matches, name over alias over doc; result list capped, highlights as `<mark>`-free text spans). Empty query: **Favourites** (from `state.favourites`, star toggle per op via `actions.toggleFavourite`) then categories (collapsible, `<details>` or button + `aria-expanded`), ops grouped by `category` (null category: "Other"), user ops (vocab `user`) first. **The categories (and "Other") start collapsed; Favourites and User words start open.** The user opens and closes any section, and the choice holds for the session (kept as a per-section override in the component, so a section without a choice follows the default). A collapsed header shows its operation count; the arrow keys move over the rows of open sections only, and with every section collapsed Down from the search box lands on the first section header. Search results are never collapsed.
- **Search scope** (T45, decided 2026-12-14; pure module `scope.ts`, with `scope-search.ts` for the off-pack source). A button after the "Fits the data" toggle, labelled "Search in: <scope>", opens a menu with three radio choices: **Turned on** (core and the packs that are turned on; the default, and what the pane did before), **All packs** (core and every pack of the build, on or off) and **Specific packs** (a checkbox for Core and one for each pack by its `name`). The choice is remembered per browser (`localStorage`, key `forge.opsScope`; an unreadable value is the default) and announced ("Searching in: ..."). The button has `aria-expanded` and `aria-controls`, the radios and checkboxes are native and reached by Tab and the arrow keys, and Escape closes the menu and returns to the button. A `pack:<id>` word in the query (any case, several allowed, `pack:core` for core) restricts that search to those sources whatever the menu says, is removed from the text that is scored, and is noted beside the button; a query of `pack:` words only lists every operation of those sources as one flat result list, so a user can see what a pack contains; an id the build does not have finds nothing and the note says so. Only a search is scoped: browsing lists what is turned on. A result from a pack that is off carries the line "in the <pack name> pack" and its title says it is off. **Such a result is never usable directly**: Enter, double click, the Add button and a drag that moves the pointer all open the enable offer (PACKS.md §7.4) for the open pipeline with the op added, and the op is added only after Turn on; nothing else enables a pack. The off packs' operations come from each pack's catalogue fragment (PACKS.md §5.1), fetched when a search first needs that pack (not before) and kept for the page; they are never merged into `state.catalogue`, and a failed fetch is announced and tried again when the scope is changed.
- Each op row: name, vocab qualifier (muted), star. Activate with Enter or double click or an explicit **Add** button: `actions.addOp(qname)` and `actions.announce("Added …")`. Drag with the pointer via `beginPointerDrag` (`{ type: "op", op }`); drop targets are the pipeline pane's. Keyboard: Arrow Up/Down move through rows (roving tabindex in a `role="listbox"` or `role="tree"` with documented keys), `F` toggles favourite, `Enter` adds. In compact mode adding does not switch tabs.
- Help, two levels (WP 6.13). **Quick help**: hover and keyboard focus show a text-only popover (`popover="manual"`, `role="tooltip"`) with the op's `effect` (monospace), `doc`, `aliases`, `seeAlso`, parameters with types, constraints and defaults, and, once the help document has been loaded, its "use when" line. **Full help**: `?` on a row (and the row's `?` button, for touch) opens the modal help dialog (`forge-op-help`, `help-data.ts`, `help-view.ts`, `help-loader.ts`). A dialog, not the popover, because the popover vanishes with pointer and focus and so cannot hold buttons or links, and not a side panel, because that would take room from the working panes and does not exist in the compact layout; it is a `ForgeDialog` like the others (WP 6.13b), so the frame, title, close button, focus trap, Escape, backdrop and focus return are the shared ones in every theme and in the compact layout, and it is a little wider (44 rem) than the others. **State**: `DialogId` has `"op-help"` and `ui.helpOp: string | null` holds the qualified name of the operation shown. `actions.openOpHelp(qname)` sets both (and, while the dialog is open, switches it to another operation, which is how the inverse's help is reached); it ignores a name that is not in the ready catalogue; `closeDialog()` and `openDialog(other)` clear `helpOp`; `openDialog("op-help")` does nothing (no operation). `helpOp` is transient UI state: it is not persisted and not part of a share link. The one-step **Back** target is local to the element and forgotten when the dialog closes. **What the shared base changed**: it gained two additive options, `closeLabel` (the close button is still named "Close help") and `headingFocusable` (the heading takes focus after following the inverse or Back, as before). **Announcements** ("Added ... to the pipeline", "Loaded the example ...") are now made after the native dialog has closed, because the live region is inert while a modal is open; the dialog closing and the announcement are a moment apart instead of in one step. Everything else is unchanged: the in-dialog "Replace the pipeline?" step, Back, focus placement and the failed-load notice. It shows, when the lazily loaded help document has them: **Use this when**; the **inverse** (buttons to add it to the pipeline or to show its help, with a Back button); **Examples**, each with title, note, parameters, input and result as text (hex and base64 values are labelled and get an "As text" reading when they are readable UTF-8; control and direction characters are shown as escapes; values over 480 characters are cut and say so; an error result shows its code; a list or record shows as JSON; a CR is shown as `\r` and a line under the value names the line breaks, "Line breaks: CR LF"), the `ref` citation and a **Try it** button; and **Read more** links as `<a target="_blank" rel="noopener noreferrer">` for https URLs only (checked again in `viewLink`), each with its host and "opens in a new tab, leaves Forge" in the link text. **All metadata is rendered as text**, never HTML or Markdown (§4).
  - **Lazy data.** `@forge/ops/help.json` is a dynamic import made only when the dialog is first opened (never at start-up; it is its own chunk). The load is cached, a failed load is not cached, and a failure leaves the catalogue's own help in place with a notice and **Try again** (a browser may keep a failed module fetch until the page is reloaded; the notice says so). **Catalogue-version rule**: the document is used as is when `help.catalogue` equals the catalogue's `version`. User words change that version without changing any bundled op, so when the versions differ and the catalogue has user words, the bundled catalogue's version is read (the file the app already fetched) and, if it equals `help.catalogue`, the document applies to every op that is not a user word; in every other case it is ignored. A user word never gets help from the document.
  - **Try it** replaces the pipeline with the one step (the op and the example's parameters) and puts the example's input, in its own encoding, into the input pane. The bytes are exact (CR LF line breaks are not normalised to LF) and the tab's line-ending setting is set from the plan (`applyTryIt` in `try-it-apply.ts`, `detectEol` as for a loaded file: the most common ending, a tie goes to LF; the bytes stay exact, only the editor's view is normalised). It never destroys work: the input is never overwritten (an empty active tab is filled; otherwise the example opens in its own tab "Example: <title>", or an existing tab with that name and content is selected), and when the pipeline has steps the dialog first asks "Replace the pipeline?" (naming the number of steps, with **Replace the pipeline** focused and **Cancel**); the replacement goes through `actions.setRecipe`, so Undo (Ctrl+Z) brings the old pipeline back. The dialog closes, the compact layout switches to Output, and the live region says what was loaded (and whether the pipeline has issues). The pipeline and the input come from the pure `planTryIt` (`apps/web/src/ops/try-it.ts`), and `try-it.guard.test.ts` runs it over every example of the built `help.json`, requiring no validation issue and the example's expected result, so an example that would not work fails `npm test`; `help-view.real.test.ts` checks the display of every example.
  - **List marker not built.** Knowing which ops have examples needs the help document, which must not be loaded at start-up (bundle budget), so the rows carry no "has examples" marker; the quick help says "Press ? for examples, links and the full help".
- Disabled-state hints: an op whose `input` is not `bytes`/`str` is still shown.
- **Type fit** (pure module `fit.ts`, tested; WP 6.1). The pane header states the type of the data at the end of the pipeline ("Data here: text", "bytes", "list"; "any" when it cannot be told). It is the type of the last run output when there is a finished, successful, non-stale run; otherwise it is inferred from the last enabled, non-comment step (none: `bytes`; an op: its declared `output`; `fork`, `subsection`, `repeat`: `bytes`; `if`, an unknown op or an output of `any`: unknown), and it updates when the pipeline, the run or the catalogue changes. Since WP 6.21 the fit is a three-level traffic light (`fitLevel`), read from the LANGUAGE.md §4.2 table, and each row carries a mark and `data-fit="yes" | "converts" | "no"`. **Green** (`yes`, a filled disc): the type is unknown, the op's `input` is `any`, the types are equal, or it is `int` or `num` into `number` (the "ok" cells). **Amber** (`converts`, a half-filled disc plus a short visible hint that is part of the accessible name): a conversion has to happen and may fail (the "co" cells: `bytes`→`str`, "text only if valid UTF-8"; `str`→`bytes`, "converts to bytes"; `int`↔`num`, "converts to a number" or "a whole number"). **Red** (`no`, a cross): no coercion exists; the row is dimmed (muted text and a dashed edge) and says why, for example "needs a list", but stays addable. The marks are decorative (`aria-hidden`) and differ in shape, so colour is never the only signal; their colours are the `--fit-yes`, `--fit-converts` and `--fit-no` tokens. The UTF-8 refinement uses what is known about the bytes: for a finished, successful, non-stale run the output's `text` is non-null exactly when the bytes are well-formed UTF-8 (and within `RENDER_LIMITS.maxTextBytes`), and with an empty pipeline the whole active input is tested with a strict decoder. Known-valid bytes make text ops green and the header says "Data here: bytes (valid text)"; known-invalid bytes (not valid and within the limit, so the conversion will certainly fail with `E_COERCE`) make them red with "needs valid text"; over the limit or without a usable run they stay amber. `str`→`bytes` is always amber (a later work package will refine it with content checks). The **Fits the data** toggle button (`aria-pressed`) hides only the red ops, in the browse view and in search; amber and green stay. Section counts reflect the filter, and when it hides every search match the pane says "N matches hidden because they do not fit the data" instead of an empty list.
- **Content tier** (WP 6.28; `content.ts`, `checks-data.ts`, `checks-loader.ts`, all pure and tested except the loader's two `import()` lines). The type fit cannot tell Gunzip given plain text from Gunzip given gzip (both are `bytes`), so the pane also looks at the content: it says what the data is (`identifyData` of `@forge/ops/checks`, WP 6.23a) and what each op expects (`expectedName`, WP 6.23), and runs the input checks of every op with a clause on the data (`evaluateChecks`, WP 6.23).
  - **Lazy data.** `@forge/ops/checks.json` and the evaluator `@forge/ops/checks` are dynamic imports in their own chunks, never part of the start-up bundle (`npm run size` does not count them). The first load is made after the catalogue is ready and the data has been debounced, at an idle moment. The load is cached, a failed load is not cached (the next change of the data tries again), and until it has loaded, and after a failed load, the pane shows the 6.21 result. **Catalogue-version rule**: exactly that of `help.json` above (`judge` is shared): `checks.catalogue` equal to the catalogue's `version` applies to every op; with user words and another version the bundled catalogue's version decides; otherwise the document is ignored; a user word never gets checks. The pane imports the evaluator from `@forge/ops/checks` only, not the vocabularies.
  - **Which data.** The bytes of the last successful, non-stale run when its output is `bytes`; otherwise the active input when the pipeline has no active step (then the input is the data, as in 6.21). With a stale or failed run behind a pipeline that has steps, or any output that is not `bytes`, the bytes at the end of the pipeline are not known, so there is no content tier and the 6.21 result stands. Only the first 4 KiB are looked at (WP 6.23); the whole-data UTF-8 result is the `Utf8State` that 6.21 already has for these bytes, handed to the evaluator's `dataView` (a view whose `utf8Validity` is seeded), so the data is not decoded a second time. The work runs 150 ms after the last change of the data or the catalogue (a new array of bytes, a new UTF-8 state, a different catalogue), on the main thread: measured over the whole catalogue (123 ops with a clause, 85 with input checks) the median is about 0.4 to 1.1 ms for 4 KiB and for 1 MiB alike (0.06 ms for empty data); the first run after the load is up to about 14 ms (warm-up) and a rare outlier of a garbage collection a few ms more, always after the debounce and never on the typing path, so it does not move into the console Worker. If it ever exceeds a frame, the loop moves there and posts back the identification and a map from qname to level; the combination rules below do not change.
  - **Header.** "Data here: bytes (gzip data)" when the data is bytes and `identifyData` names them; otherwise the 6.1 text ("bytes", "bytes (valid text)", "text", ...). **A low-certainty identification (for example "random-looking bytes", or a bare signature that may be chance) is never claimed**: neither the header nor a row says more than the 6.1 text for it. Types other than `bytes` keep the 6.1 text.
  - **Rows.** Each row of an op with a clause says what it expects, in its hint: "Expects gzip data" (the `expects` text, else the name of the first `format` signature, else a plain name from the check: "binary data" for `binary`, "UTF-8 text" for `utf8`). When the input checks fail and the data is identified, both sides: "Expects gzip data; this looks like PNG image"; text is "this is UTF-8 text" or "this is ASCII text"; a failed `binary` check always names what it saw: "Expects binary data; this is UTF-8 text". When the data is not identified, or the op expects something no check can name, only the expected side: "Expects gzip data" (or "Expects other data" when nothing names it). The wording is as specific as the evidence allows and is for the owner to refine. The 6.21 hint, if the row has one, follows after a full stop ("Expects gzip data. Text only if valid UTF-8").
  - **Combination** (`contentLevel`, tested). Red from 6.21 stays red and shows only its own reason; a check never raises a row to red and never changes a red. Checks that fail make a green or amber row amber (`data-fit="converts"`, the half disc). Checks that pass, an `unknown` result (empty data, data over a check's cap, a regex cut by the prefix), an op with an `expects` text and no check, and an op with no clause keep the 6.21 level; a pass never turns an amber conversion green, because the conversion can still fail. The text of the row is part of its accessible name and carries the reason, so colour is never the only signal; the half disc differs in shape from the filled disc. **Fits the data** still hides only red rows: an amber row from a failed check stays visible.
- Done when: search, favourites, categories, add by keyboard and by drag work; unit tests for search ranking and for the fit rules; axe clean.

**WP 3.3: Pipeline pane** (`forge-recipe`, `forge-fl-dialog`).
- Renders `state.recipe.steps` as a **vertical pipeline of cards** joined by a connector; containers (`fork`, `subsection`, `if` with `then`/`else`, `repeat`) render their children as an indented nested list inside the card (`role="list"`/`listitem`, or `role="tree"` with `aria-level`; pick one and test it). A comment step is a note card. All edits go through the tree actions of §3.2 (`insertStep`, `removeStep`, `moveStep`, `duplicateStep`, `patchStep`, `addOp`); never mutate state.
- Step card: header with a position badge, the op's name and vocab, status (from `state.bake`: running, done with time from `bake.result.steps`, failed; failing step from `bake.result.error.path` highlighted and `aria-current`/described), issue count badge from `state.issues` whose `path` starts with the step path; body = `<forge-param-form path="<step path>">` (WP 3.4) for op steps, the container's own fields (fork split/join with encoding picker, subsection pattern/flags/encoding, if test, repeat times/until/max) for containers (these use the same validation mapping, see WP 3.4). **Step controls** (buttons with labels and tooltips): disable/enable (`disabled`), breakpoint (`breakpoint`), duplicate, delete, move up, move down, collapse the card. Selecting a card sets `ui.selectedPath`.
- **Drag and drop**: pointer (via `state/dnd.ts`: register the list areas as drop targets, show an insertion indicator at the computed gap; accept `op` payloads from the operations pane and `step` payloads from within, including into container lists; reject dropping a step into its own descendants, which `moveStep` also refuses) and **keyboard**: the card's drag handle is a button; Space or Enter "lifts" the step (announce "Lifted step 2, <op>. Use arrow keys to move, Enter to drop, Escape to cancel"), Up/Down move it among its siblings, Right moves it into the container above (as its last child) or out of its list to the parent list with Left, Enter drops, Escape cancels; every move is announced ("Step 2 of 5"). Also plain `Alt+Up` / `Alt+Down` on a focused card move it directly, and the move up/down buttons exist for touch.
- Empty state explains how to add (search then Add, or drag). A **Clear** and **Undo/Redo** (`actions.undo/redo`; `Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z` when focus is inside the pane and not in a text field) are in the pane header. A "container" menu adds fork, subsection, if, repeat and comment steps with valid defaults (a fork needs `split` and `join`, e.g. `{value:"\n",enc:"utf8"}`; a repeat `times: 2`; an `if` `test: {kind:"regex",pattern:"."}` with an empty `then`).
- **View as FL**: `forge-fl-dialog` shows `compileRecipe(state.recipe, catalogue).text` (monospace, selectable, Copy button, line numbers optional, `lines` map used to highlight the selected step), or the compile issues as a list. Text only.
- Done when: add, reorder, nest, disable, breakpoint, duplicate, delete work with pointer and keyboard alone, with announcements; unit tests for any pure move logic beyond `recipe-ops`; axe clean.

**WP 3.4: Parameter form** (`forge-param-form`, attribute `path` = JSON pointer of an op-like node: an op step `/steps/0`, or an op test `/steps/2/test`).
- Reads the op's `CatalogueOp.params` (`ParamSpec`: `name`, `type`, `required`, `constraint`, `default`, `doc`, options) for `op` from the pipeline node, and the current value from `node.params[name]`, falling back to the catalogue default (shown as the placeholder/"default" hint and **not written** to the pipeline until the user changes it).
- One field component per type: `int`/`num`/`number` (numeric input with min/max from the constraint, step), `str` (text, or textarea when the constraint allows long text), `bool` (checkbox/switch), `choice` (select or radio group for up to five options), `regex` (text with a note about flags), `charset`, `bytes` (hex text), `toggle`/`key` (value + an encoding select limited to `options`; keys get a visible "stored in the clear in links" hint). A reset-to-default button per parameter (`actions.setParam(path, name, undefined)`). Writes go through `actions.setParam(nodePath, name, value)` (debounced 150 ms for typing, immediate for selects).
- **Validation is `validateRecipe(recipe, catalogue)`** from `@forge/recipe`, already run by the store into `state.issues`. The form does **not** re-implement constraints: it filters `state.issues` for paths `${path}/params/${name}` (and `${path}/params/${name}/value` or `/enc` for encoded values), also `missing-param` at `${path}/params/${name}`, and shows the message text beside the field with `aria-invalid` and `aria-describedby`. Issues at the step level (`unknown-op`, `hash-mismatch`, `alias-used`) are shown by the step card (WP 3.3) through the same helper. Export a pure helper `issuesForPath(issues, pathPrefix)` from `src/params/issues.ts` with tests; the pipeline pane may import it.
- For container fields (fork `split`/`join`, subsection `pattern`/`flags`/`encoding`, if `test`, repeat `times`/`until`/`max`, step `note`) provide `forge-field-*` building blocks that WP 3.3 uses; the same issue mapping applies (paths like `/steps/1/split/value`).
- Parameter doc text is shown as text (help `aria-describedby`).
- Done when: every `ParamType` in the seed catalogue renders, edits flow to the store and revalidate, issues appear on the right field; unit tests for value conversion (JSON shape of RECIPES §3.4) and issue mapping.

**WP 3.5: Input and Output panes** (`forge-input`, `forge-output`).
- **Input**: tabs for `state.inputs` (add, close, rename; WAI-ARIA tabs pattern: the `role="tablist"` holds only `role="tab"` buttons with roving tabindex, and Arrow keys, Home and End move between them, F2 renames, Delete closes; the **New input tab** button, the **Close <active tab name>** button and the rename field sit beside the tablist, never inside it, because axe `aria-required-children` fails otherwise; `actions.addInput/closeInput/selectInput/setInputName`), text area bound to the active tab's bytes shown through its `encoding` (utf8, hex, latin1, base64: invalid text in a non-utf8 encoding keeps the previous bytes and shows an inline error) and `eol` (lf, crlf, cr: converts line endings when decoding/encoding the *text view*; bytes stay canonical), a file drop zone and an "Open file" button (reads the file as **bytes**, sets the tab's line ending with `detectEol`; input that arrives with its bytes any other way, such as a share link, a reference-page link or an opened saved pipeline, gets it from `inferEol`, capped at the `SHARE_LIMITS`-independent working limit of 64 MiB with a clear message), length (bytes and, for utf8, characters) and Shannon entropy (bits per byte, pure module `entropy.ts`, tested) readouts. Large inputs: show only the first N KB in the text area with a notice, keep all bytes.
- **Output**: renders `state.bake.result` (stale results are dimmed with a "Out of date" note while a run is queued/running). For `OutputValue`: `bytes` (text view when `text !== null`, hex dump view, selectable view toggle; remembered per session), `str`, `int`, `num`, `bool`, `list`, `record` (expandable tree, `total` vs shown), `other` (repr). Toolbar: **Copy** (text or hex), **Download** (`Blob` + `URL.createObjectURL` + `<a download>`; bytes as `application/octet-stream`, text as `text/plain;charset=utf-8`), **Move to input** (`actions.addInput(name, bytes)` or replace the active tab; announce), output length and time.
- **Error panel** on a failed result (`result.ok === false`): `error.code`, `error.message`, `error.word`, the failing step (`error.path` as "Step 3: <op name>", with a button that selects it: `actions.selectStep(path)` and the `forge-focus-pane` event for the pipeline), `error.detail` as a key/value list (text only), `issues` list for `E_RECIPE_INVALID`, the `partial` output if any, and the `terminated` note. Role `alert` once per new failure.
- Progress/status for long runs comes from `state.bake.progress`.
- Done when: all four encodings and EOLs round-trip, file drop yields bytes, copy/download/move work, errors render; unit tests for encoding/EOL conversion, entropy, hex dump formatting.

**WP 3.6: Run controller** (`src/bake/**`).
- `controller.ts` exports `feature` whose `start(ctx)` creates the runner once: `createBakerClient({ host: () => createWebWorkerHost(() => new WebWorker()), cancelGraceMs: 1000, deadlineGraceMs: 1000 })` with `import WebWorker from "@forge/worker/worker-web?worker"` (always `?worker`, never `?worker&inline`), `await baker.init({ vocabs: "all", units })` where `units = user.source === "" ? [] : [{ name: "user", source: user.source }]`. When `state.user.source` changes, re-run `init` (it may be called again to reload) and report a failure with `actions.setUserError(message)`. Compare `InitInfo.catalogueVersion` with the build-time catalogue's `version`; on a difference, log a console warning (the two agree because the browser has a single `@forge/ops` module instance, so a warning means a real mismatch; the console worker provides the authoritative catalogue including user ops, §5).
- **Auto-run**: subscribe to `recipe`, the active input's `bytes`, `user.source` and `settings.autoBake`. On change (and when auto-run is on) set `bake.status = "queued"`, debounce `settings.debounceMs`, then `baker.bake(recipe, bytes, { trust: "untrusted", onEvent })`. A new run **cancels the previous** automatically (the runner does it); ignore results whose run id is stale. Skip running while `state.issues` has errors, and show the issues instead (status `failed` with a synthetic message; the output pane shows the pipeline issues). With auto-run off, the **Run** button runs it. Write progress and results with `actions.setBake` (`status`, `result`, `runningPath`, `progress`, `paused`, `elapsedMs`, `stale`).
- **Step/continue/breakpoints**: a "Debug" toggle or button in `forge-bake-controls` starts `bake(..., { debug: { startPaused?: boolean } })`; breakpoints are the pipeline's `breakpoint: true` steps. On a `paused` event set `bake.status = "paused"`, `bake.paused = { path, reason, data }`, `selectStep(path)`. **Step**, **Continue** and **Cancel/Stop** buttons call `baker.step()`, `baker.continue()`, `baker.cancel()`. Keyboard shortcuts `F10` step, `F8` continue only while paused and not in a text field.
- **Timing**: per-step ms from `BakeResult.steps` is read by the pipeline pane; `forge-bake-controls` shows the status text (`Ran in 12 ms`, `Running...`, `Paused at step 3`, `Cancelled`, `Failed: E_...`), the whole-call time, and an auto-run checkbox. Status text is in a `role="status"` region.
- **URL sync** (the only router): `url.ts` encodes `{ recipe, input, inputEncoding }` with `encodeShare` into the `#` fragment **on explicit Share only**, never automatically for the input bytes: on every pipeline change the fragment is updated with the pipeline alone (`#v=1&r=...`) using `history.replaceState` (debounced 500 ms). **Deviation (accepted):** when the encoded pipeline has `secret-in-url` warnings (key parameters are set), the automatic sync does not write the fragment at all: it clears it, and the pipeline is linked only through the Share dialog, which asks for explicit confirmation. The input is added only when the user shares with "include input". On load, `decodeShare(location.hash, { catalogue })` (after the catalogue is ready) and `actions.loadDocument(...)`; on `hashchange` do the same. Decode failures are shown in a dismissible banner/dialog with the `ShareError` code and message, never thrown. Warnings (`hash-mismatch`, `alias-used`, `catalogue-mismatch`) are shown in the share/open flow. Decoded pipelines are **untrusted data** and are run with `trust: "untrusted"` (the default).
- **`forge-share-dialog`**: shows the full URL (`location.origin + location.pathname + "#" + fragment`), Copy button, checkboxes "Include the input" (default off) and a **prominent warning** (RECIPES §3.4, §7.4): *the pipeline, the input and any key values are stored in clear text in the link and anyone who has the link can read them; do not share secrets this way*. If `encodeShare` returns `secret-in-url` warnings, list the affected parameters and require an explicit confirmation before showing the link. Show `fragment-too-long` / `input-too-large` errors as text.
- Done when: typing in the input or editing a step re-runs after the debounce; a long run is cancelled by the next edit; breakpoints pause and step; reload of a `#` URL reproduces pipeline and result; unit tests for the debouncer and URL helpers (pure modules); the controller is tested with an in-process runner (`createInProcessBaker` with `loadBundleNode` from `@forge/ops/node`) injected through a factory parameter.

**WP 3.7: Persistence** (`src/persist/**`).
- `db.ts`: a tiny promise wrapper over IndexedDB (`indexedDB.open("forge", 1)`; object stores `recipes` (key `id`) and `kv` (key `key`)) with a pluggable factory so tests can use an in-memory fake. Every call tolerates IndexedDB being unavailable (private windows): the feature then works in memory and tells the user once through `actions.announce`.
- Stores: `recipes: { id, name, description, recipe (JSON), input?: bytes, inputEncoding?, createdAt, updatedAt }`; `kv: { key, value }` for `favourites` (string[]), `options` (`{ autoBake, debounceMs }`), `user-source` (string). Pipelines loaded from storage are **untrusted**: pass them through `validateRecipe` before use; invalid ones are listed as "damaged" and can be deleted.
- `feature.start`: load favourites, options and user source into the store (`setFavourites`, `setSetting`, `setUserSource`), then subscribe and write back on change (debounced 300 ms). This feature starts **first** (§3.4).
- `forge-save-dialog`: name, description, "Include the input" checkbox (default off), Save (new) or Save as copy / Overwrite when `doc.savedId` is set; `actions.markSaved(id)`. `forge-open-dialog`: list (newest first, search), Open (`actions.loadDocument`), Rename, Delete (with confirmation), Export/Import as a JSON file (download via blob URL; import through `<input type="file">`, validated), and **Promote to word** (below).
- **Promote pipeline to user word**: choose a word name (`^[a-z][a-z0-9-]{0,63}$`, not already defined in vocab `user`), a doc string and optionally a category (default "User pipelines"). Compile: `compileRecipe(recipe, catalogue, { word: name, vocab: "user" })`; on `ok`, take `text` (it starts with `\ forge-recipe 1` and `: <name> ( bytes -- any )`); insert `  "<doc>" doc` and `  "<category>" category` as two lines **right after the header line** (a user word without both `doc` and `category` is skipped from the catalogue; escape `"` and `\` in the strings the way the FL reader requires, and refuse control characters); append the result to the user source (which starts `IN: user`; create `IN: user\n` when empty) and call `actions.setUserSource(newSource)`. The console worker and the runner reload from it, and `buildCatalogue` then lists `user:<name>` as an op with input `bytes` and output `any`. Pure module `promote.ts` with tests (including: name clash, quotes in the doc, empty source, the compiled pipeline containing parameters). The user can also edit the whole user source in the open dialog's "My words" tab (a textarea, Save applies `setUserSource`; load errors come back through `state.user.error` and are shown there).
- Done when: saved pipelines, favourites, options and user words survive reload; promote works end to end (op appears in the operations pane and runs); unit tests with the fake IndexedDB.

**WP 3.8: FL console** (`forge-console`, `src/fl/**`): see §5 for the design. Pane: scrollback (`role="log"`, `aria-live="off"`; new results are announced by a separate polite status line "Result: ..." limited to the last line), input line with history (Up/Down), multi-line definitions, a vocabulary indicator (`current-vocab`) and picker, a "Stack" strip that shows `.s`, buttons Clear and Reset session. Help integration: typing `help word` or `see word` works through the language's own words; the pane additionally offers a "Word inspector" (search a qualified name, show `meta` and source text as text).
- Done when: REPL semantics match `packages/lang/scripts/repl.ts`; a definition typed in the console is usable next line; persistent user words load; the catalogue with user ops reaches the store; worker is terminated on hard failure and restarts; unit tests for the line-assembly logic (`openDefinitions`, history) and for the worker protocol using an in-process transport.

**WP 3.9: End to end and accessibility** (`e2e/**`): see §6.

**Pages WP** (`pages/**`, `public/**`, `vite.pages.ts`): see §8.

**Detect** (WP 6.30; `src/magic/**`; the engine is `@forge/worker/magic`, RECIPES.md §8.9).
- **Entry**: a **Detect** button in the Input pane's header (next to Open file and Clear; `aria-haspopup="dialog"`) opens the `forge-magic-dialog` (`DialogId` `"magic"`, a `ForgeDialog`, so frame, focus trap, Escape and focus return are the shared ones, in every theme and in the compact layout). Pressing the button is the request: the dialog runs Detect on the active input tab when it opens, and nothing runs before that (no automatic run, no run on typing). The input is a snapshot taken at that moment; "Run again" takes the tab as it is then.
- **Dialog**: a sentence saying that Detect only suggests; the input's name and size; a **Depth** select (1 to 6, default 3) and an optional **Crib** field (a regular expression the wanted output matches, at most 1024 characters), both with the engine's other defaults; and **Run again**. An empty input says "The input is empty" and does not run. An input over 4 MiB (the engine's per-run value limit) carries a note that Detect will probably find nothing. Everything else is the engine's own limits (deadline 10 s, 400 operation runs, results 5), so a large input cannot hang the page; when the deadline or the run limit ends the search, the dialog says so.
- **Running**: "Starting Detect..." and then "Searching: N operation runs, M candidates so far, S s." (from `onProgress`, not a live region) with a **Cancel** button; the options are disabled. Cancel aborts an `AbortController` whose signal is the engine's `signal`; the run in progress is cancelled by the runner's watchdog and the candidates found so far are shown ("Detect was cancelled. These candidates were found so far."). Closing the dialog (Escape, Close) cancels the run too. When a run ends focus moves to the result heading, because the Cancel button has gone.
- **Result**: a heading "N candidates, best first." or, with none, "No candidate. Detect found nothing that makes this input easier to read." plus a hint about a crib. Each candidate is a list item with: its steps (qualified names, in order), "Output:" the first 80 characters of the output as text on one line (control and direction characters as escapes, line feeds as `\n`, "..." when cut) or, for bytes that are not text, the first 24 bytes in hex; the score and the output length; the reasons (a list); and two buttons, **Add to pipeline** and **Add first step** (named "..., candidate N" for assistive technology, so each name is unique and still contains the visible label). **Add to pipeline** puts the whole candidate in the pipeline with `actions.setRecipe` (the engine's `recipe` is ready for it); when the pipeline has steps it first shows the in-dialog "Replace the pipeline?" group (as Try it does: "Replace the pipeline" and "Cancel"); it never touches the input; one Undo (the pipeline pane's Undo button or Ctrl+Z in the pipeline pane) restores the old pipeline. **Add first step** appends the candidate's first operation with `actions.addOp` and needs no prompt. Both close the dialog.
- **Announcements**: the live region of the page is inert while a modal dialog is open, so the dialog has its own `role="status"` region: "Detect started", "Detect found N candidates" (or "no candidate", with the reason the search stopped early), "Detect cancelled" and "Detect failed: ...". The announcements made after an add ("Replaced the pipeline with the N steps Detect found. Undo ... brings the old pipeline back.", "Added X to the pipeline") use `actions.announce` once the dialog has closed. Closing the dialog during a run says "Detect cancelled" through the page's region.
- **A runner of its own**: `controller.ts` (pure, tested with a fake runner and a fake engine) creates a second `BakerClient` (`createWebBaker`, a Web Worker, so a hard kill is available) on the first run, initialised with all vocabularies and the user words, and again only when the user words change or after a cancelled or killed run. A normal run is never blocked by Detect, one run runs at a time per runner, and a page that never uses Detect starts no second worker. The engine (`import("@forge/worker/magic")`, its own chunk) and the checks (`checksLoader`, the lazy `checks.json` of the Operations pane) are loaded on the first run. The budget count only grows by the dialog element and the button (`npm run size`); the engine, the checks and the second worker are lazy.
- **Tests**: `controller.test.ts` and the view helpers (`magic-view.ts`) are unit tested in the node environment; `e2e/magic.spec.ts` runs a layered input (Base64 of gzip of Base64) and checks the top candidate, Add to pipeline, the replace prompt and Undo, Add first step, Cancel, the empty and no-candidate messages, depth and crib, and axe in the three themes and in the compact layout.

**Registers and return** (WP 6.39 and 6.40; RECIPES.md §3.2, §3.4, §8.4; Pipeline JSON v1.1).

- **Pipeline pane.** The block menu gains **Register** and **Return** (`BlockKind`, `BLOCK_LABELS`, `defaultBlock`). A new
  register takes the first free name of `value`, `value-2`, `value-3` and so on (`uniqueRegisterName`). A register card is
  titled "Register" followed by its name, holds its children in a list captioned "Computed from a copy of the data", and has an
  editable **Register name** field checked by the pattern of RECIPES.md §3.2. Renaming a register re-points the references to
  it that are in scope, in one undo step, and the announcement gives the count ("Register renamed to <name>. Updated 2
  references to it."). When the new name is already visible, the references are not changed and the announcement says so. A
  return is a one-line card, "Return", with "stop here and output" beside it.
- **Placement.** A Return may go only at the top of the pipeline or inside the branches of an `if`. A drop or a move anywhere
  else is refused, and the announcement is `BAD_POSITION_TEXT`. `actions.insertStep` refuses the same placement by throwing a
  `RangeError`, with no change and no history entry. A register may go wherever a step may go.
- **Warnings and errors.** A step after an enabled Return in the same list shows "This step never runs: the Return at step N
  ends the pipeline first. Move it above the Return, or remove it." `duplicate-register` and `bad-position` show on the step card
  through the usual step-level issue helper. The texts are those of the issue list in RECIPES.md §3.7 and the placement message above.
- **Parameter form, Value / Register.** Each parameter of an op step and of an op test has a two-button switch, **Value** and
  **Register** (`aria-pressed`, grouped as "Source of <parameter>"). In Register mode the field is a select of the registers in
  scope at the step (`registersInScope`), the value written is `{ "ref": name }`, and the typed field is replaced by the
  select. The help line says the value is checked when the pipeline runs. With no register in scope the Register button is
  unavailable and the hint "No register defined before this step." is shown. A reference to a name that is not in scope
  shows "There is no register named "<name>". Add a Register block above this step, or switch this parameter back to a
  value." A `key` parameter that a register feeds keeps its key hint. The switch is offered on op and op-test parameters only.
  The other fields of RECIPES.md §3.4 (fork separators, a subsection pattern, the regex test of an `if`, repeat counts) take
  no reference.
- **Debug panel.** While a run is paused, the output pane shows the section "Registers at this pause" (`forge-output`). Each
  register that has a value at the pause is a line with its name, its value in the text view that the data uses, and a
  **Show step** button that selects the step that defines it. A secret register (one that feeds a `key` parameter) shows
  `<redacted>` and a note says that it is hidden. The section is absent when the run is not paused or no register has a
  value. The paused output is not dimmed while paused.
- **Errors.** A parameter error whose value came from a register says "The parameter `<p>` was supplied by register `<r>`."
  The error keeps its code, word and step as before.
- **Share dialog.** When the pipeline uses v1.1 (`recipeUsesV11`), the dialog shows one plain-text note above the link: "This
  pipeline needs Forge 1.1 or later; older versions show an error." When a register is secret, the same note adds "A register
  takes its key from the input, so a link that includes the input includes the key." No `secret-in-url` warning is raised for
  a reference (RECIPES.md §7.4); the key sentence above is the warning instead.
- **Tests.** The pure helpers are unit tested (`apps/web/src/recipe/registers.ts`, `apps/web/src/params/registers.ts`,
  `apps/web/src/state/recipe-ops.ts`). `apps/web/e2e/register-return.spec.ts` covers keyboard-only add, rename, reorder and
  placement of a return, with axe. `apps/web/e2e/register-recipe-m.spec.ts` runs pipeline M (CR131), a pause with the registers
  listed and redacted (CR137), a register error (CR133), the share-dialog notes and the FL dialog, and checks axe at the pause.

**Slots, named tabs and packs** (Pipeline JSON v1.2; RECIPES.md §3.2, §3.7, §7, §8.2, §12.9 and Appendix B; the editor design is RELIX-LANES.md, the pack design PACKS.md, the pane designs UI-TOOLKIT.md).

- **Where the work is.** The gestures for slot steps (Lanes view, Tree view, Swap sides, Main line, the operations drawer's Tables group, `fit` through the catalogue's conversions) belong to the work packages of RELIX-LANES.md (RL2 to RL7), and the editor's normal form for slots is `apps/web/src/state/slot-normal.ts` (RECIPES.md §3.2). This section lists only what the format asks of the page.
- **Run controller.** The controller passes the tabs that the pipeline reads **by name**: every tab that `inputNames(recipe)` lists (`input:tab` and `relix:input` steps) goes to `baker.bake(…, { inputs })` under its tab name (`namedInputsOf`, `bake/controller.ts`), and a change to such a tab re-runs. The main input is not named implicitly (RECIPES.md §8.2). A pipeline whose step names a tab that does not exist gets the error of the runner's early check; the output pane and the step card say "This pipeline reads the tab "<name>". There is no such tab. Add one with that name, or change the step." (`bakeErrorText`, `bake/format.ts`).
- **Issue texts.** `describeIssue` (`params/issues.ts`) gives plain text for `bad-slot` and `missing-slot` by reason, for `unused-pipe` ("This step has its own lane for every input, so the data from the step above is not used…"), for `pack-not-enabled` ("…belongs to the <pack> pack, which is turned off. Turn the pack on in Packs to use it."), for `relix:recur` outside a `step` lane ("Recur can be used only inside the step lane of Fix or Iterate…") and for a Return in a lane. It is used by the output pane, the share dialog, the link notice and the FL dialog; the validator's own message is the fallback.
- **Share dialog.** When the pipeline uses v1.2 (`recipeUsesV12`), the dialog shows one plain-text note above the link: "This pipeline needs Forge 1.2 or later; older versions show an error." (for a pipeline that uses only v1.1 the note keeps its v1.1 sentence), and a line for each pack that the pipeline needs (`packsUsed`). It lists **every tab that the pipeline reads** (`inputNames`), each with its name and size and a check box, selected by default, to leave it out (RECIPES.md §7.2: only tabs that a step names are ever carried, and they are in the clear in the link, as the input is), and says when a tab that a step reads is missing. The link carries `n` and `t` accordingly.
- **Opening a link.** A link that carries tabs opens them (`loadDocument` takes `inputName` and `tabs`). A link whose only errors are `pack-not-enabled` is `packs-needed`: the page shows the pack notice, enables the pack on the owner's say-so, re-initialises the runner with the new pack ids and validates again (RECIPES.md §7.3).
- **Per-step schema.** `StepReport.out` and the paused `dataInfo` (RECIPES.md §8.2) give the type badges, the schema column count of a node and the column buttons of an ext field; `StepReport.implicit` shows the lift and the run that the compiler inserted ("table → relation"). A step with no `out` (one that never started or failed) has none.
- **Help dialog.** An example that carries `setup`, `finish` or slot fields shows the steps around the op in plain text (UI-TOOLKIT.md §9.1): **Start with** (the setup steps, each a word with its parameters as text), the op's **Parameters**, one entry for each lane (**Left side**, **Right side**, **Base**, **Loop step**, with a line when the data above enters it), **Input**, **Then** (the finish steps) and **Result**. **Built 2026-12-07 (ex2).** An example with none of these fields shows and behaves as before. **Try it** loads the whole pipeline: `exampleSteps` (`help-view.ts`) chains the setup, the op with its lanes and the finish exactly as the vector runner (`runOpVectors`) does, and `planTryIt` puts that in the pipeline; the input pane gets the vector's `input` as before. The announcement says "the pipeline is now its N steps" for a multi-step example (a one-step example still says "is now the only step"), and the "Replace the pipeline?" step names the N steps. **Not built:** an example with `inputs` (named input tabs) is refused by `planTryIt` with a message; no example has them yet. `try-it.guard.test.ts` runs the pipeline Try it builds, for every example of the core `help.json` and of the Relix pack's help fragment, and compares it with the example's expected value.
- **Tests.** `apps/web/src/bake/controller.test.ts` (named tabs), `apps/web/e2e/named-tabs.spec.ts` and `named-tabs-packs.spec.ts`, and `apps/web/e2e/share-tabs.spec.ts` (axe in three themes on the share dialog with a tab list).

### 2.4 Dependency order for parallel work

3.1 first (done). Then 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, pages are independent of each other (they meet only through the store and the tag names). 3.3 imports `issuesForPath` from 3.4 and 3.4 may be developed against the recipe-ops helpers; until both land each can stub the other (the placeholder exists). 3.9 starts when most others have merged but may scaffold the server and axe harness against the shell immediately.

---

## 3. Shared contracts

These are real code in `src/state/`; the descriptions below summarise them. Changing any of them needs the orchestrator's agreement.

### 3.1 The store (`state/store.ts`)

```ts
interface Store<S extends object> {
  get(): S;
  set(patch: Partial<S> | ((s: S) => Partial<S>)): void;       // shallow merge; notifies only if a key changed (Object.is)
  subscribe(listener: (state: S, previous: S) => void): () => void;
  select<T>(selector: (s: S) => T, listener: (value: T, previous: T) => void,
            options?: { equals?: (a: T, b: T) => boolean; immediate?: boolean }): () => void;
}
```

State objects are immutable: replace, never mutate. Listeners run synchronously. In Lit components use `new StoreController(this, store, (s) => s.recipe)` (`state/store-controller.ts`), whose `.value` re-renders the host when the selected value changes.

### 3.2 State and actions (`state/types.ts`, `state/actions.ts`, `state/app.ts`)

`import { store, actions } from "../state/app.js"` gives the singleton; tests use `createAppStore()` and `createActions(store, false)` (`false` disables localStorage writes).

```ts
interface AppState {
  catalogue: { status: "loading" } | { status: "ready"; catalogue: Catalogue } | { status: "error"; message: string };
  recipe: Recipe;                         // the document the user edits (RECIPES §3)
  issues: readonly RecipeIssue[];         // validateRecipe(recipe, catalogue).issues, recomputed by the actions
  history: { past: Recipe[]; future: Recipe[] };   // undo/redo (100 deep)
  doc: { savedId: string | null; dirty: boolean };
  inputs: InputTab[];  activeInputId: string;      // InputTab { id, name, bytes: Uint8Array, encoding, eol }
  bake: BakeState;                        // written only by WP 3.6 (setBake)
  settings: { theme; autoBake: boolean; debounceMs: number };
  layout: LayoutState;                    // sizes and collapsed flags (localStorage)
  ui: { dialog; helpOp; consoleOpen; compact; compactTab; selectedPath; resolvedTheme; announcement };
  favourites: string[];                   // qualified op names
  user: { source: string; error: string | null };  // the persistent user words unit (§5)
}
```

`BakeState`: `status` (`idle | queued | baking | paused | done | failed | cancelled`), `result: BakeResult | null` (the last finished result, kept while the next run runs), `runningPath`, `paused { path, reason, data } | null`, `progress { done, total } | null`, `elapsedMs`, `stale` (set by the actions when the pipeline, input or user words change after a result exists).

Actions (all synchronous; the *only* way to change state):

| Group | Actions |
|---|---|
| catalogue | `setCatalogueLoading()`, `setCatalogue(catalogue)` (revalidates; also used by the console worker to publish a catalogue with user ops), `setCatalogueError(message)` |
| pipeline | `setRecipe(recipe)`, `setRecipeName(name)`, `addOp(qname, { listPath?, index? }) → stepPath`, `insertStep(listPath, index, step) → stepPath`, `removeStep(path)`, `moveStep(fromPath, toListPath, toIndexGap)`, `duplicateStep(path)`, `patchStep(path, patch)` (a key set to `undefined` is deleted), `setParam(nodePath, name, value)` (`undefined` clears; works on op steps and on `/steps/n/test`), `undo()`, `redo()`, `loadDocument({ recipe, input?, inputEncoding?, savedId? })` (resets history and `dirty`; when an input is given it also sets the active tab's line ending from the bytes with `inferEol` in `io/codec.ts`, the rule a loaded file gets: the most common ending, a tie or none goes to LF, and utf8 bytes that are not well formed, hex and base64 get LF; without an input the tab's bytes, encoding and line ending are left alone. Nothing new is stored in a link or a saved pipeline), `markSaved(id)` |
| inputs | `setInputBytes(id, bytes)`, `setInputEncoding`, `setInputEol`, `setInputName`, `addInput(name?, bytes?) → id`, `closeInput(id)`, `selectInput(id)` |
| run | `setBake(patch)` |
| settings/theme/layout | `setSetting(key, value)`, `setTheme(pref)` (persists), `setLayout(patch)` (persists), `resetLayout()` |
| ui | `openDialog(id)`, `openOpHelp(qname)`, `closeDialog()`, `setConsoleOpen(bool)`, `setCompact(bool)`, `setCompactTab(pane)`, `selectStep(path \| null)`, `setResolvedTheme(theme)`, `announce(text)` |
| data | `setFavourites(list)`, `toggleFavourite(qname)`, `setUserSource(source)` (clears `user.error`), `setUserError(message \| null)` |

Every pipeline-changing action goes through one `commit` that revalidates (`validateRecipe` is the **single source of truth** for validity), records history, marks `doc.dirty` and `bake.stale`.

**Pipeline tree paths** (`state/recipe-ops.ts`, pure and tested): a *step path* is an RFC 6901 pointer such as `/steps/1`, `/steps/1/steps/0` (child of a fork/subsection/repeat), `/steps/2/then/0` or `/steps/2/else/1` (branches of an `if`); a *list path* is the array that holds steps (`/steps`, `/steps/1/steps`, `/steps/2/then`, `/steps/2/else`). These are the same pointers that `RecipeIssue.path` and `BakeResult.steps[].path` / `BakeError.path` use, so issues, timings and failing-step highlights map to cards by plain string comparison and prefix. `moveStep`'s `toIndexGap` is the gap index in the target list *before* the move (what an insertion indicator shows); the function fixes up shifted indexes itself. Helpers: `getStep`, `getList`, `splitStepPath`, `childLists(step, path)`, `childPath`, `isWithin`, `countSteps`.

### 3.3 Events (`state/events.ts`)

State flows through the store. DOM `CustomEvent`s (bubbling, composed) exist only for widget gestures addressed to a parent:

| Event | Detail | From → to |
|---|---|---|
| `forge-splitter-change` | `{ value: number, source: "pointer" \| "keyboard" }` | `forge-splitter` → shell |
| `forge-splitter-toggle` | none | `forge-splitter` → shell |
| `forge-menu-select` | `{ id: string }` | `forge-menu` → its owner |
| `forge-focus-pane` | `{ pane: PaneId }` | any component → shell (reveal and focus a pane) |

A WP that needs another cross-component notification uses the store (add a field through the shell owner) or defines a `forge-<wp>-<name>` event inside its own directory and documents it in its entry file.

### 3.4 Custom elements and the feature entry

Tags the shell renders: `forge-app`, `forge-topbar`, `forge-statusbar`, `forge-splitter`, `forge-menu` (shell-owned) and `forge-operations`, `forge-recipe`, `forge-input`, `forge-output`, `forge-console`, `forge-bake-controls`, `forge-share-dialog`, `forge-save-dialog`, `forge-open-dialog`, `forge-fl-dialog` (WP-owned; the shell also renders `forge-shortcuts-dialog`). `forge-param-form` is rendered by `forge-recipe`.

Dialogs extend `ForgeDialog` (`shell/forge-dialog.ts`): set `dialogId`, `heading`, implement `renderBody()`; the base opens and closes the native `<dialog>` from `state.ui.dialog`, handles Escape and focus return, and renders the body only while open.

Panes are plain `LitElement`s; they should use `paneStyles` (a flex column with `.pane-head` and `.pane-body`) and render their own `<h2>` title. They may implement `focusPrimary()`.

Startup (`boot.ts`): theme watcher → `forge-app` → catalogue fetch started in parallel with every `feature.start(ctx)` in the order of `modules.ts` (persist, ops, params, pipeline, io, run, console), failures logged and isolated. **Catalogue ordering rule:** `loadCatalogue(actions, store)` publishes the build-time catalogue only while the store's catalogue is not yet `ready`; a catalogue already published by the console worker (which includes `user:` ops) always wins, and a failed fetch never replaces a ready catalogue with an error. The console worker's `setCatalogue` always replaces whatever is shown (unless its version is identical).

```ts
interface Feature { readonly name: string; start?(ctx: { store: AppStore; actions: Actions }): void | Promise<void>; }
```

### 3.5 Catalogue loading

`src/catalogue.ts` fetches the build-time catalogue (`import catalogueUrl from "@forge/ops/catalogue.json?url"`, a hashed asset of our own origin, `connect-src 'self'`), checks `format === 1`, and publishes it with `actions.setCatalogue`. `Catalogue.ops[]` is the only description of operations the UI reads (RECIPES §2.3): `qname`, `name`, `vocab`, `category`, `doc`, `aliases`, `seeAlso`, `input`, `output`, `effect`, `params` (`ParamSpec[]`), `effects`, `version`, `hash`, `needsHardKill`. `Catalogue` is assignable to `@forge/recipe`'s `CatalogueView`. The console worker later replaces it with a catalogue that includes user ops (§5).

### 3.6 Pointer drag and drop service (`state/dnd.ts`)

`beginPointerDrag(event, payload, label, options?)` (call from `pointerdown`; a 5 px threshold keeps clicks working), `registerDropTarget({ element, accepts, onOver, onLeave, onDrop })`, `onDragChange`, `activeDrag`. Payloads: `{ type: "op"; op: qname }` and `{ type: "step"; path }`. Hit-testing looks through shadow roots (`deepElementsFromPoint`, which visits each root once because Chromium's `ShadowRoot.elementsFromPoint` returns the host itself), the innermost registered target that accepts the payload wins, a ghost label follows the pointer (class `forge-drag-ghost`, positioned through the CSSOM), Escape cancels, the click after a drag is swallowed. This service is **only the pointer route**; keyboard alternatives are each pane's job (§2.3).

---

## 4. Security rules imposed by the production CSP

Production headers (PLAN §10):

```
Content-Security-Policy: default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self';
  img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none';
  form-action 'none'; frame-ancestors 'none'
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

Rules that follow, which every WP must obey (WP 3.9 tests them against a production build served with exactly these headers, and fails on any CSP violation in the console):

1. **No inline `<script>`** and no inline event handler attributes (`onclick="..."`). Lit `@click=${...}` is fine (it is `addEventListener`).
2. **No `style="..."` attributes** in `index.html`, page HTML or Lit templates (`style-src 'self'` blocks them). Lit's `styleMap` is **not** CSP-safe under `style-src 'self'` (no `'unsafe-inline'`): it writes a `style` attribute on first render, which violates `style-src-attr`. Set dynamic styles only through the CSSOM from script, e.g. in `updated()` (`el.style.setProperty(...)`, `el.style.transform = ...`, as `apps/web/src/io/forge-hex-view.ts` does for row positions), or set CSS custom properties the same way, or use classes (`classMap`, `static styles`, adopted stylesheets). Do not use `unsafeCSS` with user data. No `<style>` elements in templates (use `static styles`).
3. **Global CSS lives in `.css` files** imported from `main.ts` or a page entry (Vite emits them as same-origin files). Component CSS is in `static styles`.
4. **Workers** are separate files loaded from our origin: always `import W from "...?worker"` (or `new Worker(new URL(...), { type: "module" })`), **never** `?worker&inline` (that creates a `blob:` worker, which `worker-src 'self'` forbids). `worker: { format: "es" }` in `vite.config.ts` (already set) because lazy primitive chunks are ES modules. Workers inherit the same CSP.
5. **No `eval`, no `new Function`**, no string timers, no `import()` of data. (`'unsafe-eval'` is not allowed; Ajv is a test-only dependency and must not be imported by app code. `'wasm-unsafe-eval'` exists only for later WASM primitives.)
6. **Metadata, help, error messages, issue messages, op docs, pipeline names, user words and everything from a share URL or storage is rendered as text** (`${text}` bindings, `.textContent`), never through `unsafeHTML`, `innerHTML` or a Markdown renderer. Links the app creates are `href` to same-origin pages only. Untrusted strings never reach `href` (no `javascript:` risk), `src` or `import`.
7. **Downloads and previews** use `blob:` URLs (`img-src ... blob:` is allowed; `<a download href="blob:...">` is navigation of the user's own bytes and is fine). Revoke object URLs after use. Never navigate to or embed user content.
8. **Only same-origin requests** (`connect-src 'self'`): the catalogue, lazy op chunks and workers. There is no analytics, no font, no CDN, no third-party anything. `fetch` is used for the catalogue only; no other app code calls it.
9. **Cross-origin isolation** (`COOP same-origin` + `COEP require-corp`): every subresource must be same-origin or send CORP; there are none. The page is `crossOriginIsolated`, so the run client uses the shared abort flag (RECIPES §8.5). Do not add `<iframe>`s or third-party images.
10. Storage: `localStorage` for layout and theme only, IndexedDB for data; both wrapped in try/catch. No cookies.
11. `Referrer-Policy: no-referrer`, HSTS and `frame-ancestors 'none'` are set by the host; nothing in the app depends on a referrer or framing.
12. Share links contain the pipeline, optionally the input, and any key values **in the clear** (RECIPES §3.4, §7.4). The UI must say so wherever it creates a link or a text form (WP 3.6 dialog, WP 3.3 FL dialog note, WP 3.7 export).

`vite dev` has no CSP (HMR needs inline code) but sends COOP/COEP; the e2e suite is the CSP gate.

---

## 5. User words and the console

### 5.1 Model

- **Console definitions are session-only.** A definition needs a stack-effect header, e.g. `: sq ( n:int -- int ) n n * ;` (a bare `: sq dup * ;` without the header is rejected). The console is an FL REPL (semantics of `packages/lang/scripts/repl.ts`): the session keeps `stack` and `vars`; multi-line `:` definitions are collected until balanced (`openDefinitions`); after a successful line the stack is shown with `.s`.
- **Persistent user words are ONE editable source unit**: `IN: user` followed by definitions, stored as a string in IndexedDB (kv key `user-source`, §3.7 WP) and mirrored in `state.user.source`. It is the only persistent FL source. `user` is the only vocabulary a user unit may define into (the loaders refuse bundled and internal vocabularies with `E_READONLY`).
- Both consumers load the same unit: the **runner** with `baker.init({ vocabs: "all", units: [{ name: "user", source }] })` and the **console worker** with `assembleRuntime(bundle, { units: [{ name: "user", source }] })`. Neither changes the frozen packages.
- **The catalogue including user ops comes from the console worker.** `InitInfo` of the runner carries only `catalogueVersion`, not the catalogue, and its protocol must not be changed. So the console worker builds `buildCatalogue(runtime, { bundleVocabs, warn })` over the assembled runtime and posts it to the page, which calls `actions.setCatalogue(catalogue)`. The operations pane, parameter forms and validation then all see `user:<name>` ops. (A catalogue `version` that differs from the runner's `catalogueVersion` is expected only when the user unit is being reloaded; the controller re-inits the runner on `user.source` changes so they converge.)
- **Promote pipeline to word** (verified by experiment): `compileRecipe(recipe, catalogue, { word: "<name>", vocab: "user" })` yields text of the form

  ```
  \ forge-recipe 1
  : <name> ( bytes -- any )
    ...;
  ```

  Insert two lines right after the header line, `  "<doc>" doc` and `  "User pipelines" category` (a user word with neither `doc` nor `category` is skipped from the catalogue and a `warn` is issued), append the text to the user unit (which starts with `IN: user`), and `buildCatalogue` then lists `user:<name>` as an op with input `bytes` and output `any`. WP 3.7 owns this (`promote.ts`).

### 5.2 Console worker (`src/fl/`)

- Files: `src/fl/console-worker.ts` (the worker entry), `src/fl/protocol.ts` (message types, structured-clone-only), `src/fl/console-client.ts` (promise API over the worker with restart on failure). Loaded as `import ConsoleWorker from "./console-worker.ts?worker"` (never inline).
- The worker: `const bundle = await loadBundleVite("all")` (from `@forge/ops/vite`), `runtime = assembleRuntime(bundle, { units })`, `catalogue = buildCatalogue(runtime, { bundleVocabs: bundle.vocabs, warn })`. Evaluation: `runtime.run(source, { stack, vars })` returning `{ ok, output, stack, error }` as in the REPL; the worker keeps `stack` and `vars` per session. Limits: console runs are **trusted** for the user's own words but still bounded (a wall-clock watchdog in the client: if a run does not answer within 10 s the client terminates and recreates the worker, keeping the user source, losing the session stack; a "Stop" button does the same on demand).
- Messages (client → worker): `init { units }` (reload, resets the session), `run { id, source }`, `reset`, `inspect { qname }`, `dispose`. Worker → client: `ready { catalogue, warnings }`, `init-error { message }`, `result { id, ok, output, stack: string[] (rendered with `.s` text), vocab, error? }`, `inspect-result { qname, meta, source }`, `fatal`. All values rendered to text in the worker; no `Value` crosses the boundary.
- On `ready` and on every successful `init` the client calls `actions.setCatalogue(catalogue)` and `actions.setUserError(null)`; on `init-error` it calls `actions.setUserError(message)` and falls back to a runtime without the user unit (so the console stays usable and the catalogue stays valid).
- Reload: `feature.start` subscribes to `state.user.source` and re-inits the worker (debounced 300 ms). The console starts lazily: the worker is created when the pane is first opened, **but** the catalogue-with-user-ops publication must not wait for that if `user.source !== ""`: in that case `start` creates the worker immediately; otherwise the build-time catalogue is already correct.
- The console pane never shows raw HTML; output is text.

---

## 6. Testing

- **Unit tests** (Vitest): the root `vitest.config.ts` lists `apps/web` as a project (`apps/web/vitest.config.ts`: `name: "web"`, node environment, `src/**/*.test.ts`). Test pure modules only: store, actions, recipe-ops, layout/splitter logic, theme resolution (done in 3.1) and each WP's pure modules (search, entropy, encoding/EOL conversion, hex dump, issue mapping, promote, debouncer, URL helpers, console line assembly, IndexedDB wrapper against a fake). No DOM library is added; components are covered by e2e. `npm test` runs everything.
- **End to end** (WP 3.9): `@playwright/test` (or the installed `playwright` package with its own runner; chromium only, plus a webkit/firefox smoke if the CI image has them) in `apps/web/e2e/`. The server for e2e is `scripts/serve-prod.mjs`: it serves `apps/web/dist` after `vite build` with **exactly** the production headers of §4 (CSP, COOP, COEP, CORP, `Cache-Control` split) and the CloudFront-style rewrite of `/dir/` to `/dir/index.html`; the Playwright config starts it on port 4783, or on the port in the environment variable `FORGE_E2E_PORT`. The config always starts its own servers: a busy port is an error, never a silent reuse of whatever is listening there (set `FORGE_E2E_PORT` to a free port, e.g. when several worktrees run `npm run e2e` at once). `FORGE_E2E_REUSE=1` opts into reusing a running server, and only when you know it serves this checkout's build. Where the pinned Playwright browser is not installed, `FORGE_E2E_CHROMIUM` names a Chromium executable to launch instead (the chromium project's `launchOptions.executablePath`); unset, Playwright's own browser is used. Every test fails on any console error, any `securitypolicyviolation` event and any failed request. A dedicated test asserts `crossOriginIsolated === true`.
- **Accessibility**: `@axe-core/playwright` runs on the main page in light, dark and contrast themes, in the wide and compact layouts, with a pipeline loaded, with the console open, with a dialog open, with a menu open, and on every static page; zero violations of WCAG 2.2 A/AA rules (`wcag2a`, `wcag2aa`, `wcag21aa`, `wcag22aa` tags). Colour-contrast is checked by axe in all three themes.
- **Gate 3 test** (must exist and pass, keyboard only, no `click()` and no mouse): focus the search (`Alt+1`), type "base64", arrow to an op and press Enter to add it, add `hex:encode`; move to the first step and its parameter fields (`Alt+2`, Tab) and set one; focus the input (`Alt+3`) and type text; the output (`Alt+4`) shows the expected result (assert the exact value from a known vector); open Share (via the top bar buttons with Tab/Enter), copy the link text, close; reload the page at that URL; the same pipeline and input are restored and the same output appears.
- **Further e2e cases**: add/reorder/nest/disable/delete a step by keyboard; drag an op with the pointer; an invalid parameter shows an inline error and no run runs; cancelling a long run (e.g. `repeat` of 1000); breakpoint and step; file drop as bytes (a binary file round-trips through hex); bad share fragments show an error and do not throw; save, reload, open; promote a pipeline to a word and use it from the operations pane; console define-and-use; theme persistence across reload; layout persistence (resize by keyboard, reload); splitter keyboard behaviour; compact layout tabs at 390 px.
- Visual spot checks (screenshots) are for humans, not assertions.

## 7. Bundle budget

Core plus UI shell under **250 kB gzip** (PLAN §6): that is the entry chunk plus its static CSS and the shared chunks needed for first paint, **excluding** the run and console workers, op primitive chunks and the catalogue JSON, which are separate lazy assets. WP 3.9 adds a check (`scripts/check-size.mjs`) that reads `dist/assets/*` and fails the build above the budget. Measured at WP 3.1: JS 35.6 kB gzip, CSS 1.5 kB gzip, HTML 0.4 kB (the shell, state, `@forge/recipe` and Lit). Each WP should report the delta it adds; large optional features (hex view, markdown-free help, console) are loaded with dynamic `import()` when first used where practical. Do not add runtime dependencies without the orchestrator's agreement.

## 8. Static site pages

Built as Vite multi-page inputs (the shell's `vite.config.ts` reads `vite.pages.ts`, which the pages WP edits). Pretty URLs are directories with an `index.html`. The sources live in `pages/<name>/index.html`; in `vite dev` they are served at `/pages/<name>/` (e.g. `/pages/about/`), and at build time the `flattenPages` plugin in `vite.config.ts` moves `dist/pages/<name>/index.html` to `dist/<name>/index.html` (and `404` to `dist/404.html`), so they are served at `/<name>/` (`/about/`) (CloudFront rewrites `/about/` to `/about/index.html` with a viewer-request function; the e2e server mimics it).

Pages: `/about/`, `/examples/` (section 8.3), `/packs/` with the pages of each pack and its guides (section 8.4), `/privacy/`, `/terms/`, `/security/`, `/accessibility/`, and `404.html` (the CloudFront error response for 403/404). Files in `public/` (copied verbatim): `robots.txt`, `sitemap.xml` (the app and the six pages under `https://forge.darkcollective.com/`; the operation pages of section 8.2 and the pack and guide pages of section 8.4 are added to the built file), `.well-known/security.txt` (RFC 9116: `Contact`, `Expires` within a year, `Preferred-Languages`, `Canonical: https://forge.darkcollective.com/.well-known/security.txt`; the contact is provided by the owner, leave a clearly marked `TODO` for the orchestrator to fill if unknown), `favicon.svg`.

Rules for pages: static HTML with `<link rel="stylesheet">` to the shared tokens and global CSS (`src/styles/tokens.css`, `global.css`, plus `pages.css`), **no JavaScript required** (a tiny module script is allowed only to apply the stored theme: import the same `data-theme` logic from `src/state/theme.ts`, no inline script), a skip link, one `<h1>`, landmarks (`header`, `main`, `footer`), the same top navigation (Forge home, Operations, Examples, Guides, About, Privacy, Terms, Security, Accessibility) and theme following the system or the stored preference, readable at 320 px and in the contrast theme. Content: plain, accurate statements that match the architecture (Forge runs entirely in your browser; nothing you type or load is sent anywhere; no cookies, no analytics, no third-party requests; what is stored locally (layout, theme, favourites, saved pipelines, user words) and how to clear it; links contain pipeline, optional input and key values in the clear; the security model of PLAN §5 and headers of §10 in user terms and how to report a vulnerability; the accessibility conformance goal (WCAG 2.2 AA), known limitations and a contact; terms: Apache-2.0 software, provided as is, no warranty, do not rely on it for protecting real secrets, acceptable use). Legal wording is a draft for the owner to review. All pages carry a `<meta name="description">` and a canonical link to `https://forge.darkcollective.com/<page>/`.

### 8.2 Operation reference pages (`/ops/`)

Every operation has a static reference page and there is an index of all of them: `/ops/` and `/ops/<vocab>/<name>/` (461 operations, 462 pages). They exist so an operation has a URL to link to and a search can find it. They are **generated at build time** from `@forge/ops/catalogue.json` and `@forge/ops/help.json`; nothing is hand-written or committed per operation.

**Content of an operation page:** the qualified name (the one `<h1>`), category, input and output types, "Use this when", the description, the stack effect, parameters (type, default or required, constraint in words, options with their help where `optionDocs` has it, doc), each example (title, note, parameters, input, expected result or error, source) with an **Open in Forge** link, the inverse and "see also" operations as links to their pages, aliases, and the external links (https only, `rel="noopener noreferrer"`, each labelled as an external site with its host). The description meta is the use-when line; the canonical link is `https://forge.darkcollective.com/ops/<vocab>/<name>/`.

**Pack words (xl1).** The words of the Relix pack have pages too, `/ops/relix/<word>/` (65 words, so 542 pages with the 476 core operations), built the same way: `vite.reference.ts` reads the pack's `dist/catalogue.json` and `dist/help.json` (written by the pack build, which `npm run build` runs first) and `build.ts` merges them into the core catalogue and help as the app does with the pack on (`withPacks`: the core version, as PACKS.md decision PK9 has it, so a share link pins the same catalogue the app uses). The pages are in the index, in categories of their own (`Relix: rows`, `Relix: windows` and so on), and in the sitemap, and an example's **Open in Forge** link opens the pipeline with the pack's words; the app then offers to turn the pack on (`e2e/reference-relix-packs.spec.ts` follows it). Each page of a word that has a page in the Relix reference ends with a **Relix reference** section: one external link for each reference page of the word (`words` in `packs/relix/gen/relix-reference.json`; the label is the page's Name line), `rel="noopener noreferrer"`, https only, each named as an external site with its host, and the version of the reference (relix-core) the pages are from. The address is `relixReferenceUrl(docKey)` in `src/pages/relix-links.ts`: `https://relix.darkcollective.com/reference/` and the key with its trailing `.md` written `.html` (`operators/rolling.md` gives `.../reference/operators/rolling.html`); the help dialog uses the same function. A word with no page in the reference (the hand-written sources and the terminals: 13 of the 65) has no such section. The section is added by `build.ts` after the page is filled in, so the pack's data never reaches `render.ts`. The dialog's **Reference page** link was already shown for every bundled op, the pack's included; for a Relix word whose pages are loaded it now has beside it a **Relix reference** link for each page (a new tab, `rel="noopener noreferrer"`, outside the plain-text section, which still holds no link).

**Open in Forge** is a plain same-origin link to `/#<share fragment>`. The fragment is built at generation time by the app's own `planTryIt` (the pipeline and input that the help dialog's Try it loads, with an example's setup, finish and lanes since ex2; no core example has them, so no reference page's link changed) and `encodeShare` from `@forge/recipe`, pinned against the same catalogue, so the app needs no new code to open it; `e2e/reference.spec.ts` follows the link and checks the output. An example too large to put in a link says so instead of linking. A link carries the input's bytes and encoding exactly but no line-ending setting; opening it infers one from the bytes (`actions.loadDocument`, see Input below), so a CR LF example opened from a page shows CR LF, as Try it does, and an edit keeps the line breaks. `e2e/reference.spec.ts` asserts the Line ending control, and `pages/build.test.ts` pins that the link itself carries no such field.

**URLs.** `slugSegment` (`src/pages/slug.ts`) is applied to the vocabulary and to the name: `a-z`, `0-9` and `-` stay; every other character (upper case, `.`, `/`, `>`, `?`, `+`, `*`, `%`, space, any non-ASCII) becomes `_<hex code point>_`; an empty segment is `_`. It is injective (`_` appears only in escapes, so a slug decodes uniquely; `unslugSegment` is the inverse and the tests round-trip it), produces no dot (CloudFront's directory rewrite treats a last segment with a dot as a file) and nothing that needs percent-encoding. Every real operation name today is already made of `a-z`, `0-9` and `-` (the catalogue has no `>`, `?`, `+`, `*`, `/` or upper case in a name or vocabulary), so every real URL is just `/ops/<vocab>/<name>/`; `Zip>x` would be `_5a_ip_3e_x`. The build fails if two operations would share a URL.

**Index.** One page, `/ops/`, with the operations grouped by category (alphabetical, 34 groups: the 23 of the core operations and the 11 `Relix: …` groups of the pack's words), each with its use-when line, and a jump list of categories at the top. Not a page per category: the whole index is 118 kB (about 20 kB gzip), one line per operation, it can be searched with the browser's find and read straight down, and a category page would add 22 more URLs for little gain.

**Search (WP B, 2026-12-14).** Every reference page, the index and each operation page, has a search box (`role="search"`, a labelled field, "Search operations") above the main content. It finds any operation of the build, core or pack, with the scope control of the app's Operations pane (§2.3): **All packs** (the default here: core and every stable pack), **Turned on** (core and the packs this browser has turned on) and **Specific packs** (Core and packs ticked), a button "Search in: ..." that opens native radios and checkboxes and closes on Escape. `pack:<id>` words work as in the app (`pack:core` too) and override the scope; a query of only `pack:` words lists every operation of those sources. Results are links to the operation pages, each with its qualified name and the line the index shows, and "in the <pack name> pack" for a pack operation (`offPackNote`); they are a list under a live status line ("12 operations found", "No operations match ...", "no pack called x", the app's wording), at most 100 for a text search. Arrow keys move through the results from the field, Enter in the field opens the first, Escape goes back to the field. The scoring, the query parsing and the scope rules are the app's own pure modules (`src/ops/search.ts`, `src/ops/scope.ts`); `src/pages/site-search.ts` (pure, unit tested) puts them over the index, and `pages/shared/site-search.ts` is the page script. The site keeps its last scope in `localStorage` under `forge.siteOpsScope`, separate from the app's `forge.opsScope`.

The data is one file, `/ops/search-index.json`, written by `vite.reference.ts` from `buildSearchIndex` (`src/pages/build.ts`; served from memory in `vite dev`): `{ v: 1, packs: [{ id, name }], ops: [{ qname, name, aliases, category, doc, path, source }] }`, with every operation of the core and of the stable packs in qualified-name order (an internal pack and the internal vocabularies of a pack are not in it), `doc` the line the index page shows, `path` the operation's page and `source` `"core"` or the pack's id. It is fetched on the first focus or keystroke, from the same origin (`connect-src 'self'`), and checked on arrival (`parseIndex`: a link that is not an `/ops/<vocab>/<name>/` path is refused). "Turned on" is read from the app's own per-browser store, never written: the script opens IndexedDB database `forge` without asking for a version, reads key `packs` of store `kv` in a read-only transaction and takes the packs whose record says `enabled` (`enabledFromDoc`, checked like `parseDoc`). A browser that never ran the app has no database, and the open's upgrade is aborted so none is created: no pack is on. A missing store or record or a garbled one means none on too; only when IndexedDB is absent or fails is the answer unknown, and then "Turned on" is not offered (a saved choice of it falls back to All packs). It is read once when the index loads, so a pack turned on in the app after the page opened shows after a reload. The script draws with DOM APIs and `textContent` only (no `innerHTML`, no inline style, no `eval`), so the CSP of §4 is unchanged. The box is hidden until the script shows it: the pages' CSP has `form-action 'none'`, so a plain form could not work, and without JavaScript the index page's full list is the way to look. `e2e/site-search.spec.ts` covers it against the production build; `src/pages/site-search.test.ts` covers the index, the search over it and the store reader.

**Build design.** `pages/ops/template/index.html` is a Vite entry (not served) that holds the shared head (tokens, global, pages and reference CSS, the theme module) and two markers. The build hashes its assets; `flattenPages` then calls `writeReferencePages` (`vite.reference.ts`) in the same `closeBundle`, which fills the built template for every page with `src/pages/build.ts`, writes `dist/ops/**/index.html`, appends the pages to `dist/sitemap.xml` (the entries of `public/sitemap.xml` are kept) and removes the template, so the order is explicit. Why not 462 Vite HTML entries: slower, and each would be processed for nothing. Why not a separate script: it would need the hashed asset names anyway. In `vite dev`, a middleware serves `/ops/...` from memory through `transformIndexHtml`. The pages are not part of the app bundle (`npm run size` reads only `dist/index.html`'s entry; `src/pages/slug.ts` is the only module the app imports, for the help dialog's Reference page link, which is shown for every bundled op and not for a user word, `hasReferencePage`). Output is deterministic: no clock, no randomness, a fixed order. Hosting needs no change: `infra/cf_function.js` rewrites any `/x/y/` to `/x/y/index.html`, and `serve-prod.mjs` does the same.

**Escaping.** All data goes through the `h` template tag (`src/pages/html.ts`), which escapes every interpolated value; markup can only come from another `h`, never from a string. The template is filled by slicing, so `$&` in data is never interpreted. Unit tests push hostile strings through every field.

### 8.3 Examples (`/examples/` and `/examples/<slug>/`)

Static pages with worked examples of Forge, alone and with its packs. `/examples/` is an index with one card per example (the title as a link, a one-line summary, a tag **Forge** or **Forge + Relix**, and the operations it uses). `/examples/<slug>/` is the page of one example: the input (the main input and each named tab, as a few rows, an excerpt of text or a hex dump), the steps, the operations used, the result (a table, or text or a hex dump for byte output), the Relix text when the pipeline has Relix steps, an **Open in Forge** link and a note that the link carries the sample data in the clear. The pages are in the header and footer of every static page and of the reference pages, and in `public/sitemap.xml`.

The examples of a **pack** are not in this directory: they live in the pack, `packs/<id>/examples/<slug>/`, in this same format, with their generated files in `apps/web/pages/packs/<id>/examples/<slug>/` and their pages at `/packs/<id>/examples/<slug>/` (section 8.4, which also generalises the `tags`, the test and the end-to-end spec below to them).

**Design: one directory per example, one template, generated pages.** An example is a directory `pages/examples/<slug>/`; nothing else in the repository names it. Its files:

| File | What it is | Who writes it |
| --- | --- | --- |
| `example.json` | title, summary, optional meta description, `order`, `tags` (`["Forge"]` or `["Forge", "Relix"]`), the main `input` and the named `tabs` (file, `format` of `ndjson`, `csv`, `text` or `hex`, optional `limit` and `caption`), and the `result` (`view` of `table`, `text` or `hex`, and its caption) | the author |
| `recipe.json` | the pipeline | the author |
| the tab files | the sample data named by `example.json` | the author |
| `prose.html` | trusted markup in the sections `intro`, `inputs`, `steps`, `result` and (for Relix) `relix`, each started by a line `<!--prose:NAME-->` | the author |
| `result.json` | what the pipeline runs to: a table (`columns`, `rows`) or bytes (`hex`, `text`) | the refresh (a real run) |
| `relix.txt` | the text of **View as text > Relix** | the refresh (the pack's viewer), only for Relix pipelines |
| `index.html` | the page | the refresh |

`pages/examples/template.html` holds the head, header and footer, with three markers (`<!--forge:head-->`, `<!--forge:main-->` and the value of the `aria-current` attribute). `src/pages/examples-page.ts` (pure: strings in, strings out) makes the `<main>` of an example page and of the index from the files, and `src/pages/examples-fs.ts` (Node only, no imports from the app) reads and checks the directories; the build config, the unit test and the end-to-end specs all use it, so none of them has a list of examples. `vite.pages.ts` makes one Vite entry `examples/<slug>` per directory that has an `example.json`, and the flatten plugin of `vite.config.ts` moves `dist/pages/examples/<slug>/` to `dist/examples/<slug>/` like the other pages.

*Why generate and commit the pages, and not generate them in the build?* The result and the Relix text need a real engine run (the pack's worker and the Relix engine), which the page build must not depend on, and the generated pages must be Vite HTML entries (hashed styles, the theme module) on disk, which a build-time plugin in `vite.config.ts` would have to fake. So the engine runs happen in the refresh, and everything the refresh writes is committed and checked by a test, as the first version of this page did for its five parts. The result is the same as a build-time template: one template, no hand-maintained HTML, a page that needs no script (only the theme module) and holds no inline script or style, so the CSP of section 4 holds. Each generated file is run through the repository's formatter, so `npm run lint` passes on it as written.

**Escaping.** Everything that is data (titles, tab contents, results, operation names, the Relix text) goes through `escapeText`. The only unescaped markup is `prose.html`, which the repository's authors write; the test refuses scripts, styles, event handlers, `javascript:` and form or link elements in it.

**Links to the reference.** Each page lists the operations it uses: the steps of the pipeline, lanes included, and every `fl.<vocab>.<name>` that Relix text calls (an underscore in the call is a hyphen in the name, as in RELIX.md section 6.2: `fl.datetime.from_unix` is `datetime:from-unix`). Each is linked to its reference page `/ops/<vocab>/<name>/` (`slugSegment` of `src/pages/slug.ts`). Each `relix:` word that has an entry in `words` of `packs/relix/gen/relix-reference.json` is also linked to the Relix website, `https://relix.darkcollective.com/reference/` plus the doc key with `.md` changed to `.html`, as an external link: `rel="noopener noreferrer"`, followed by "(external site: relix.darkcollective.com)". A Relix word without an entry (`relix:input`) has only its Forge page. A name that is not in the catalogue fails the test.

**The link.** `encodeShare` of `@forge/recipe` with the main input, the tabs and the pipeline, against the core catalogue for a Forge-only example and the core catalogue merged with the Relix pack's fragment for an example with Relix steps (what the app uses with the pack on, `src/pages/examples.ts`). A Forge-only example never makes the app offer a pack.

**Kept current by a test.** `src/pages/examples.test.ts` finds every example directory, runs each pipeline in Node (with the Relix pack's worker only for a pipeline that has Relix steps), asks the pack's viewer for the Relix text, and checks that `result.json`, `relix.txt`, `index.html` and the index page are what the files and these runs give, that the tags agree with the pipeline, that every operation and Relix word is linked as above, that the page has one `h1`, its canonical link and no script of its own, that the link opens the same pipeline, input and tabs (compared by what it opens, not byte by byte, because compressed bytes depend on the zlib version), and that the build has an entry and the sitemap a line for each page. To write what a change needs (after `npm run build`, which the pack's worker and the catalogues come from): `FORGE_EXAMPLES_WRITE=1 npx vitest run --project web examples`, then run the test again without the variable. The refresh also writes the index and the sitemap lines. It keeps a link that still opens the same thing, so a refresh does not change bytes for no reason. The tests need Node 22 or later (the repository's engines), as the Relix engine does not run in Node 20.

**End to end.** `e2e/examples-packs.spec.ts` (project `packs`) has no list of examples. It checks that the index has a card for each directory, and for each example: the page from its card, **Open in Forge**, the offer to turn the pack on (only for an example with Relix steps; a Forge-only one must not get an offer), the tabs, the cards (one per step, lanes included), the run and the result (the grid cells of a table, the text of the output otherwise). It runs axe on the index and on every example in the three themes and checks 320 px. `e2e/pages.spec.ts`, `e2e/a11y.spec.ts` and `e2e/reference.spec.ts` (the sitemap count) take the pages from the same directories.

**Adding an example.** Checklist, with no code change:

1. Make `pages/examples/<slug>/` (the slug is `a-z`, `0-9` and `-`).
2. Write `recipe.json`. For Relix steps use the Relix pack's words; call Forge words from Relix as `fl.<vocab>.<name>`.
3. Add the sample data: one file per tab (made-up data only: the link carries it in the clear), and a main input if the pipeline reads it. Keep each file small enough for a share link.
4. Write `example.json`: `title` (a question or a task), a one-line `summary`, `order` (the index sorts by it, then by slug; the first two are 10 and 20), `tags` (`["Forge"]`, or `["Forge", "Relix"]` exactly when the pipeline has `relix:` steps), `tabs` and `input` with their `format` (a table format for ndjson or csv, `text` for an excerpt, `hex` for binary), and `result.view` with its caption. The pipeline ends on whatever value it ends on, with no step added to make bytes: a Relix table is `table`; a str, int, number or bool is `text` (the output pane shows its text); bytes are `text` when they are UTF-8 and you want to show them as text, and `hex` when you want the hex view. The test writes a str, int, number or bool to `result.json` as the UTF-8 bytes of its text, and the end-to-end spec compares what the pane shows for the type (the grid, the text, or the hex view after switching to **Hex**).
5. Write `prose.html`: `intro` (the question), `inputs` (what each tab is), `steps` (an ordered list, one item per step, in `<ol class="steps">`), `result` (what to see in the result) and, for a Relix pipeline, `relix` (what the Relix text shows). Plain markup, no scripts, styles or handlers, no links to operations (the page lists them for you). Data files must not have an extension that `.gitignore` drops (`*.log`): name them `.txt`.
6. Run `npm run build`, then `FORGE_EXAMPLES_WRITE=1 npx vitest run --project web examples`, then `npx vitest run --project web examples` again. Read the generated `index.html` (open it with `npm run dev -w @forge/web`, at `/pages/examples/<slug>/`).
7. Run `npm run lint && npm run typecheck && npm test && npm run build && npm run size && npm run e2e && npm run e2e:packs` (after `npm run build:internal -w @forge/web` for the last one). Nothing else needs a change: the index, the build entry, the sitemap and the specs follow from the directory.
8. Commit the whole directory, `result.json`, `relix.txt` and `index.html` included, and `pages/examples/index.html` and `public/sitemap.xml`, which the refresh rewrote.

### 8.4 Pack pages and Guides (`/packs/`)

Status: specification (WP G0, 2026-12-14). Nothing here is built yet; the work packages are G1 to G5 in PLAN.md section 7.

A **pack page** says what a pack is and what it holds. A **Guide** teaches a method for a task, such as "How do I break a repeating-key cipher?": not one operation (the reference pages of section 8.2 do that) and not one pipeline (the examples of section 8.3 do that), but the order in which to look at a piece of data and what to do with what you see. Guides are built on the machinery of section 8.3, generalised: one directory per guide, committed results from a real run, a test that keeps them true, a generated page, an **Open in Forge** link. The owner decided on 2026-12-14 (and see the decisions at the end of this section): the feature is called **Guides** (the page heading and the nav label say "Guides"), and guides and the examples of a pack **live in the pack**, in `forge-packs/packs/<id>/guides/<slug>/` and `packs/<id>/examples/<slug>/`, versioned and shipped with it (PACKS.md section 3.7). Core examples stay in `pages/examples/`.

#### What a guide is

A guide follows **one running sample** through ordered **stages**. Each stage has four parts, in this order on the page:

1. **Question**: what we want to learn now ("How long is the key?").
2. **Look**: a small pipeline (`recipe.json`) over the stage's input, with an **Open in Forge** link. The link goes through the enable offer of PACKS.md section 7.4, so it works in a fresh browser and offers every pack the pipeline needs (and nothing when the pipeline needs none).
3. **Read**: the result, as run and checked by the test (the same `result.json` rules and views as section 8.3), and prose on how to read it.
4. **Decide**: where to go next, to a later stage of the guide or to another guide of the pack (by slug), depending on what the result shows.

**Stages do not chain at run time.** A stage's input is a file, and its pipeline reads that file and nothing else, so every stage is self-contained and runnable from its own link. Why: a share link carries one pipeline and its inputs (RECIPES.md section 7), so a stage that read the output of an earlier stage could not be opened on its own; the test would have to run the guide in order and a change to stage 2 would silently change stage 3; and a reader who arrives from a search result at stage 5 would see nothing. The cost is that an author who wants stage 3 to work on the cut-down output of stage 2 pastes that output into stage 3's input file by hand (the prose says so: "the input here is the first column from the last stage"). The test cannot check where an input came from, only what it gives.

#### Files of a guide

A guide is a directory `packs/<id>/guides/<slug>/` of the pack (the slug is `a-z`, `0-9` and `-`, as for examples). Its stages are subdirectories `stage-1/`, `stage-2/` and so on, numbered from 1 with no gap.

| File | What it is | Who writes it |
| --- | --- | --- |
| `guide.json` | see below | the author |
| `prose.html` | trusted markup in the sections below, each started by a line `<!--prose:NAME-->` | the author |
| `stage-N/recipe.json` | the pipeline of the stage | the author |
| `stage-N/<input files>` | the stage's input data, named by `guide.json` (a main input and optional named tabs, as in section 8.3) | the author |
| `result.json` per stage | what the stage's pipeline runs to: a table (`columns`, `rows`) or bytes (`hex`, `text`), exactly the file of section 8.3 | the refresh (a real run) |
| `index.html` | the page of the guide | the refresh |

The first four rows are in the pack (and so in forge-packs). The last two are **generated in Forge**, not in the pack (see "Where generated files live" below): `apps/web/pages/packs/<id>/guides/<slug>/stage-N/result.json` and `apps/web/pages/packs/<id>/guides/<slug>/index.html`. The refresh never writes into `packs/<id>/`.

**`guide.json`** has these keys; an unknown key fails, as in `example.json`:

- `title`: a question or a task ("How do I break a repeating-key cipher?"), the `<h1>` and the card title.
- `summary`: one line, shown on the pack page and as the lead of the page. `description`: optional meta description (the summary when absent).
- `order`: position among the pack's guides, smallest first, ties by slug.
- `packs`: the ids of the packs that the stages' pipelines need, in id order. **Derived and checked**, as `tags` are for examples: the test works the list out from the operations of every stage (each operation's vocabulary maps to a pack through the manifests, as `packsUsed` does in the app) and fails when the file differs. A guide of a pack must use at least one operation of its own pack, and may use only operations of core, of its own pack and of that pack's `requires.packs` closure: another pack would be a dependency the guide's pack does not declare (cross-pack guides are deferred, decision 2 below). Since a guide must use an operation of its own pack, the list always holds the pack's own id.
- `stages`: a list of one to ten objects (the style rule asks for at most about 8, below). Each has:
  - `question`: one plain-text line, the stage's heading and what site search indexes. It is plain text, escaped like any data.
  - `input`: `{ file, format, limit?, caption? }` and `tabs`: `[{ name, file, format, limit?, caption? }]`, exactly the shapes of `input` and `tabs` in `example.json`; `file` is a name inside the stage directory. A stage has an input or tabs, as an example does.
  - `pipeline`: the path of the pipeline file, `stage-N/recipe.json` (the file must be inside the stage's own directory).
  - `result`: `{ view, caption }` with `view` one of `table`, `text`, `hex`, as in section 8.3.
  - `next`: optional list of `{ when, to }`. `when` is one plain-text line ("Several factors share a high count"). `to` is `stage-M` for a **later** stage of this guide (M greater than N: a guide never loops) or `guide:<slug>` for another guide of the same pack. A stage with no `next` continues to the next stage (the page shows "Continue to stage N+1"), and the last stage with no `next` ends the guide. An explicit empty list `[]` ends the guide at any stage.

**`prose.html`** sections, with markers written like section 8.3's, a line `<!--prose:NAME-->` by itself. `NAME` is `a-z`, `0-9`, `-` and `:`: `intro` (the sample, what the guide teaches, in a short paragraph or two) and for each stage N: `stage-N:question` (why we ask, in a paragraph; the heading is `question` from `guide.json`), `stage-N:read` (how to read the result) and `stage-N:decide` (what each outcome means, in words; the links themselves are made from `next`). All of these are required; a missing or unknown section, a section twice, or text before the first marker fails. `parseProse` of `src/pages/examples-fs.ts` takes the section names from a list and is generalised for this (its pattern `[a-z]+` becomes `[a-z0-9:-]+`, and the allowed names are `intro` and the three names above for each of the guide's stages).

#### Rules the test applies to the prose

The same escaping and refusals as section 8.3 for everything: titles, summaries, questions, captions, `when` lines, input and result data and operation names go through `escapeText` (`h`); only `prose.html` is trusted markup, and the test refuses `script`, `style`, event handler attributes, `javascript:`, and form elements in it. A guide's prose also has **no links of any kind** (`a` and `link` are refused): the page lists the operations for the reader (each linked to its reference page, as in section 8.3) and makes the decide links from `next`, so prose has no reason to link, and an external link written by hand is a thing the site would have to vouch for. Further:

- **Numbers.** A number in the prose (and in a `when` line, a caption or a `question`) of more than one digit, or with a decimal point, must appear in what the stage shows: in the cells or the text of its `result.json`, in the stage's pipeline parameters, or as the size of the input (its bytes, characters or lines, as the page states them). A single digit is not checked (it is usually a stage number or a count of things on the page), and neither are numbers written as words; the reviewer reads those. The test lists each offender with its stage. This is the rule that keeps "the index of coincidence is near 0.066" from standing on a page whose result says something else after an op changes.
- **No invented facts.** No claim about a real cipher, machine, standard or event that the author cannot point to (a link in the pack's README, a test vector with its `ref`, or a source in the op's own `link` META). The test cannot check this; review does. When in doubt, say what the data shows and not where the method came from.
- **Deterministic.** A stage's pipeline runs the same each time: the test refuses any operation whose effects include `+random` or `+time`.

#### Where the pipeline of a stage starts

At the stage's own input file, and nowhere else. The test and the refresh load the stage's input and tabs into the pipeline exactly as the link does (`input:tab` and `relix:input` steps read named tabs). There is no "previous stage" value, no shared state between stages, and no link between a stage's result and the next stage's input. A guide page shows the input of each stage in its own block.

#### The page of a guide

`/packs/<id>/guides/<slug>/` is one static page. It has: one `<h1>` (the title), the summary, the pack it belongs to and the other packs it uses ("Uses the Cryptanalysis pack, which Forge asks to turn on when you open a link"), the intro, an outline of the stages (a list of the questions, each a link to `#stage-N`), and then one `<section id="stage-N">` per stage with an `<h2>` ("Stage N: <question>"), the question prose, the input (a few rows, an excerpt or a hex dump, as in section 8.3, with its caption), the steps (an ordered list, one item per step, lanes included) and the operations used (each linked to `/ops/<vocab>/<name>/`), the **Open in Forge** link and a note that the link carries the sample data in the clear, the result (a table, text or a hex dump, with its caption), the read prose, and the decide prose followed by the links of `next` (a link to `#stage-M`, or to `/packs/<id>/guides/<slug>/`, labelled with the `when` line and the target's question or title). Landmarks, skip link, theme and the CSP are those of section 8's rules for pages: no script of its own, no inline style.

#### Open in Forge

The link is `/#<share fragment>`, made by `encodeShare` of `@forge/recipe` with the stage's input, its tabs and its pipeline, against the catalogue that the app has with **the packs of the pipeline** on: the core catalogue merged with the fragments of the packs the pipeline's operations belong to and of their `requires` closure, carrying the core version (PACKS.md decision PK9). Today `catalogueWithPack` (`src/pages/examples.ts`) takes one fragment, and the test builds it for Relix only; G1 generalises it to a list of fragments. A stage whose pipeline uses only core operations is encoded against the core catalogue alone and never makes the app offer a pack; a stage that uses a pack's operation opens through the offer (PACKS.md section 7.4: `packs-needed`, then Turn on and open), which names the packs by the build's registry, never from the link. A link has a hard limit in the code: the fragment is at most `SHARE_LIMITS.maxFragmentChars` = 65,536 characters (without the `#`), the inflated input at most 1,048,576 bytes (`maxInputBytes`) and at most 16 tabs (`maxTabs`) (`packages/recipe/src/types.ts`). The style rule below is tighter, so a link stays short enough to paste.

#### Discovery and the build

**No hand-kept list.** The build reads the packs of the build: the directories `packs/*` that hold a `manifest.json`, exactly the set that `vite.reference.ts` reads for the reference pages (`readPackFacts` of `@forge/packs/vite` and `pagePackIds`: the **stable** packs; an internal pack such as `demo` gets no pages). These include the packs that `scripts/fetch-packs.mjs` copied from forge-packs (it copies a whole `packs/<id>` directory, `guides/` and `examples/` included, and skips only `node_modules`, `dist`, `dist-scripts` and `.git`) and the packs that live in the repository (`relix`). For each stable pack the build lists `packs/<id>/guides/*/guide.json` and `packs/<id>/examples/*/example.json` in slug order. A new module `src/pages/content-fs.ts` (Node only, no imports from the app, like `examples-fs.ts`) does the listing and reading for the config, the tests and the specs, so none of them has a list. `examples-fs.ts` keeps reading one example directory; `readExample` and `listExamples` take a root and a slug already, and are reused for pack examples with a second root (`packs/<id>/examples`) and the generated directory beside it.

**What is built, and how.**

| Page | URL | Made by |
| --- | --- | --- |
| Pack index | `/packs/` | filled at build, like the reference pages of section 8.2 (`vite.packs.ts`, a new sibling of `vite.reference.ts`, from `src/pages/packs-page.ts`) |
| Pack page | `/packs/<id>/` | the same |
| Guide | `/packs/<id>/guides/<slug>/` | generated by the refresh, committed, a Vite entry `packs/<id>/guides/<slug>` (as the examples) |
| Pack example | `/packs/<id>/examples/<slug>/` | generated by the refresh, committed, a Vite entry `packs/<id>/examples/<slug>` |
| Core example | `/examples/<slug>/` | unchanged (section 8.3) |

Why the guide and example pages are generated and committed, and the pack pages are not: the pack index and pack pages need no engine run (they read the manifest, the catalogue, the help document and the list of directories), so they are filled at build from a template, as the reference pages are, and not committed. A guide page needs the result of a real run, which the page build must not depend on (section 8.3 gives the reasons), so it is generated by the refresh from the files of the guide and committed, and `vite.pages.ts` makes a Vite entry for each such directory so that its styles are hashed and the theme module is the same one the other pages load. `vite.pages.ts` finds these entries from the generated directories under `apps/web/pages/packs/` whose pack is in the build; a generated directory of a pack that is not in the build is skipped by the build with a warning, and the test fails on it as an orphan. `pages/packs/_template/` holds the templates (the leading underscore cannot collide with a pack id, which starts with `a-z` or `0-9`): `index.html` (a Vite entry, built and removed like `pages/ops/template/index.html`, for the pack index and pack pages) and `guide.html` (the head, header and footer of a generated guide page, with the same three markers as `pages/examples/template.html`). The flatten plugin moves `dist/pages/packs/...` to `dist/packs/...`. In `vite dev` a middleware serves `/packs/<id>/` and the index from memory, as it does `/ops/`.

**The sitemap.** The pages of packs are not written into `public/sitemap.xml`, which would then list pages of packs that a given checkout may not have fetched. The packs plugin appends to `dist/sitemap.xml`, as `addToSitemap` does for the operation pages: `/packs/`, `/packs/<id>/` for each stable pack, and every guide and pack example. The entries of `public/sitemap.xml` are kept. The core examples stay in `public/sitemap.xml`, written by the refresh as today.

**Canonical links and the head.** Each page has `<meta name="description">` and `<link rel="canonical" href="https://forge.darkcollective.com/packs/...">` with its own path. The nav of every static page, the reference pages' template and the examples' template gains **Guides** (`/packs/`) between Examples and About; in the footer too (G2).

#### Where generated files live

Two places were weighed for the committed results (`result.json` per stage, the page, and a pack example's `result.json`, `relix.txt` and page).

*In the pack directory* (`forge-packs/packs/<id>/guides/<slug>/...`): everything about a guide would be in one place, and a reader of the pack repository would see what a stage gives. But the refresh needs the whole engine, the catalogue of core and the built pack, so it can only run in Forge, against a **copy** of the pack in `packs/<id>` that is git-ignored there (`packs/.gitignore`). The refresh would write into a directory that Forge does not track, the author would copy the files by hand into forge-packs, commit there, then bump the pin in Forge; between the two the test in Forge fails on stale files in a way that the Forge commit cannot fix. The pages must be Vite entries inside `apps/web` anyway, so the page would be in Forge and the result in another repository.

*In Forge* (`apps/web/pages/packs/<id>/...`, next to the examples): the refresh writes into tracked directories; the page, its results and the pin that they were made from change in **one** Forge commit, which is where the existing pin bumps (`Pin forge-packs at ...`) already happen, so a pack change that changes a result (an operation's output moves, a quadgram table is regenerated) is caught by the test on that bump and fixed there; the pack repository holds only what the author wrote, which is what a pack repository should hold.

**Recommendation: generate and commit them in Forge**, under `apps/web/pages/packs/<id>/{guides,examples}/<slug>/`, for these reasons: (1) the refresh runs where the engine is, and writes only tracked files; (2) a result is the result of a pin, and the pin lives in Forge, so the staleness test and its fix are in one repository and one commit; (3) forge-packs needs no build of its own and gets none (its `CLAUDE.md` says so); (4) the page, which has to be in Forge, and its results are never split across repositories; (5) a dropped or renamed guide leaves orphans in Forge that the test names, rather than stale files in a pack that was pinned earlier. The price: a guide author has no results until the guide is in a Forge checkout (`npm run packs:fetch -- --local ../forge-packs`, then the refresh), and the repository carries generated files for packs that forge-packs owns. The price is small because that checkout is how a pack is developed already (forge-packs `CLAUDE.md`: a pack is "developed and tested in a Forge checkout").

#### The test (`guides.test.ts`, and `examples.test.ts` generalised)

`src/pages/examples.test.ts` today finds the examples of one directory, sets up the Relix worker by hand (`makeBaker`: the pack's manifest, the vocabularies `relix`, the kinds `relation` and `relix-expr`, `@forge/pack-relix/worker`), reads `relix-reference.json` and merges the Relix fragment (`catalogueWithPack`). G1 splits it: a shared harness, `src/pages/content-harness.ts` (Node only), with `catalogueFor(packs)`, `runnerFor(packs)` and `runPipeline(...)`, and two test files, `examples.test.ts` (core and pack examples) and `guides.test.ts`. The harness takes the pack entries from the generated worker registry (`WORKER_PACKS` of `src/bake/worker-packs.generated.ts`: `requires`, `vocabularies`, `kinds`, `effects`, `conversions`, `load`) and the catalogue fragments from the generator that the test already calls (`generate` of `@forge/packs`), so it knows every stable pack and not Relix only. **The unit is a stage** (and, for examples, one example).

For every stage of every guide of every stable pack, the test:

1. runs the stage's pipeline in Node on the stage's input and tabs, with the workers of the packs the pipeline needs and their closure (`createBakerCore` with a loader over exactly those entries, `init({ packs })` closed under `requires`), and checks that `result.json` is what the run gives;
2. checks that every operation named in the pipeline, lanes included, exists in the merged catalogue, and that its pack is in the guide's `packs`;
3. checks that `packs` in `guide.json` is the derived list, and that the guide uses an operation of its own pack and of no pack outside the closure;
4. checks the `next` links: every `stage-M` is later than the stage and exists, every `guide:<slug>` is a guide of the same pack, and **every stage after the first is reachable from stage 1** through `next` and the implicit continuation (no orphan stage);
5. checks that **no guide is unreachable from the pack page**: the page of the pack, made from the same listing, links to every guide of the pack (and to every example), and every `guide:<slug>` named anywhere resolves;
6. checks the prose rules above, the link (it opens this pipeline, input and tabs, compared by what it opens as in section 8.3, and is at most 8,000 characters long), the size of each input (at most 4 KiB, no `.log` extension), that the page is what the template and the files give, that it has one `h1`, its canonical link, the note about the link and no script of its own, and that every operation links to its reference page.

Across the tree it checks that each source directory has its generated directory and each generated directory its source (no orphan), that the stage numbers have no gap, that slugs are unique per pack, that the build has an entry and the build's sitemap source a line for each page, and that `examples.test.ts` still gives the committed core examples byte for byte. A stage run has a deadline of 30 seconds; a stage that needs longer is a stage too heavy for a link, and the author cuts the sample.

**The refresh** follows the pattern of section 8.3: `FORGE_EXAMPLES_WRITE=1 npx vitest run --project web examples guides` writes what the tests expect (each stage's `result.json`, the guide's `index.html`, a pack example's `result.json`, `relix.txt` where the pipeline has Relix steps and `index.html`, and the generated index of the examples and the sitemap lines it already writes), keeps a link that still opens the same thing, and then the tests are run again without the variable. It never writes a file of the pack. Both need `npm run build` first (the pack workers and the catalogues), and Node 22 or later.

#### The end-to-end specs

`e2e/examples-packs.spec.ts` (project `packs`) is generalised to examples of packs: it takes the examples from `content-fs.ts` (core and pack), the pack the offer must name comes from the example's derived packs, and the offer step (Turn on and open) is taken **only** when the pipeline needs a pack and names exactly those packs. `e2e/guides-packs.spec.ts` is new and has no list of guides. It starts at `/packs/`, follows each pack's card to the pack page and each guide's card to the guide page (so an unreachable guide fails here too), and for **each stage**: checks the outline link and the heading, follows **Open in Forge** (the offer when the stage needs a pack, never an offer when it does not), checks that the cards of the pipeline are there (one per step, lanes included), the run and the result (the cells of the grid for a table, the text of the output otherwise, the hex view for bytes), and follows each `next` link to its target. It runs axe on the index of guides, each pack page and every guide in the three themes and checks 320 px. `e2e/pages.spec.ts`, `e2e/a11y.spec.ts` and `e2e/reference.spec.ts` (the sitemap count) take the pack pages, guides and pack examples from `content-fs.ts` and `packs-page.ts`; they are owned by G2. A new `e2e/packs-index.spec.ts` (G2) covers the pack index, the pack page and the search.

#### The pages `/packs/` and `/packs/<id>/`

`/packs/` is the index of the **stable** packs, headed **Guides**: a short lead ("Packs are optional parts of Forge. Each has a page, with guides that teach a method and examples you can open."), then one card per pack in id order (the name as a link, the summary, the number of operations, the titles of its guides as a list). `/packs/<id>/` has one `<h1>` (the pack's name), and these sections:

- **About** the pack: the manifest's `summary` and `description`, the version, and an external link to `homepage` when the manifest has one (https only, `rel="noopener noreferrer"`, named as an external site with its host, as in section 8.2).
- **What it needs**: the packs it requires (`requires.packs`), each linked to its page, or "Nothing else."
- **What it can do**: the capability sentences, from the app's **fixed table** `src/packs/capabilities.ts` (`capabilitySentences`, `NO_CAPABILITIES`). This is usable at build time: the module is pure (it imports only a type from `state/types.js`), so `vite.packs.ts` imports it as the app does; the manifest's `capabilities` is normalised (`csp` defaults to `{}`) before the call. No sentence comes from the manifest; the page says "No extra capabilities." as the dialog does.
- **Operations**, grouped by public vocabulary (an internal vocabulary is not listed): each operation as a link to `/ops/<vocab>/<name>/` with its use-when line (the line the index of section 8.2 shows), taken from the pack's `dist/catalogue.json` and `dist/help.json`, which the build reads as it does for the reference pages.
- **Guides**: a card for each, in `order`: title as a link, summary, number of stages, the other packs it uses.
- **Examples**: each pack example, as on the examples index.

`/examples/` lists the pack examples too, in the same cards, tagged **Forge + <pack name>**; its card links to `/packs/<id>/examples/<slug>/`. The `tags` of an example generalise: `["Forge"]` or `["Forge", <name of each pack the pipeline needs, in id order>]` (so the Relix examples keep `["Forge", "Relix"]`), derived and checked as before.

#### In-app surfaces

**(a) The pack dialog** (`src/packs/forge-packs-dialog.ts`, UI-TOOLKIT.md section 6.2). Each row gets one more line in the detail: a link **About this pack and its guides** to `/packs/<id>/`, `target="_blank"` and `rel="noopener"`, as the **Reference page** link of the help dialog has. The link text is fixed by the app and the address is built from the pack's id (`/packs/${id}/`), which is already validated as a pack id by the registry; **nothing is read from the manifest** for it (compare section 2.8 of PACKS.md: no author text reaches the enable prompt or the dialog). It is shown for every row, including packs that have no guides yet (the page exists for every stable pack).

**(b) "Used in" in the operation help dialog** (`src/ops/forge-op-help.ts`, UI-TOOLKIT.md section 9.1). Under "Reference page", a section **Used in guides** lists up to five guides and stages that use the operation, each a link ("Repeating-key ciphers, stage 4: How long is the key?") to `/packs/<id>/guides/<slug>/#stage-N`, opening in a new tab. The data is **one file**, `/packs/used-in.json`, written by the packs plugin at build (served from memory in `vite dev`): `{ v: 1, ops: { "<qname>": [ { pack, guide, title, stage, question } ] } }`, made from the pipelines of the guides of the stable packs with `opNames`, so it needs no engine run and holds only ops that really occur. It is **not imported**: the dialog fetches it with `fetch` (`connect-src 'self'`) the first time any op's help opens, once per page, with the same pattern as the search index (a module `src/ops/used-in.ts` with `parseUsedIn`, which refuses any entry whose path is not `/packs/<id>/guides/<slug>/` with a slug-shaped id, slug and `#stage-N`, and a test that pins it). Until it arrives, or when it fails, the section is not shown, and nothing else changes. The file is small (a few hundred bytes per guide stage) and is never in the entry chunk or the catalogue, so the start-up budget of section 7 is untouched; the only start-up code is the few lines that call the loader when the dialog first opens, and G3 reports the delta (expected under 1 kB gzip) in `npm run size`. A guide of a pack that is off is listed too, and the link opens its page.

**(c) The site search** (`src/pages/site-search.ts`, section 8.2). The index file gains guides: `{ v: 2, packs, ops, guides: [ { path, pack, title, summary, stages: [ { n, question } ] } ] }`, written from the same listing by `buildSearchIndex`. `parseIndex` accepts `v` 1 (no guides) and 2, and checks each guide path as `/packs/<id>/guides/<slug>/`. The search runs the same query over the title, summary and each stage's question (every word of the query must occur, case folded; the scope control and `pack:` words filter by `pack`, as for operations) and shows a second list, **Guides**, under the operations, each result the title as a link with "in the <pack name> pack" and, where a question matched, the question as a link to `#stage-N`. The status line counts both. The box is still hidden until the script shows it, and the script uses `textContent` only.

#### Authoring rules for guides

A short style guide, in the voice of the existing docs (plain words, short sentences, no hype):

- A guide has **at most about 8 stages** (the test fails above 10). A stage asks one question. If a guide wants more, it is two guides, and the first points to the second in a `next`.
- The **title is a question or a task** ("How do I break a repeating-key cipher?", "What kind of ciphertext do I have?"). A stage's `question` is a question.
- **Samples are made up**, or taken from the public-domain corpus already allowed (the Project Gutenberg books of PM8: PM6/PM8 decision, 2026-12-14). A passage from a book names the book and its Gutenberg number in the input's `caption`. No personal data, no real keys, nothing from a real incident. A made-up ciphertext is made with the pack's or core's own operations, and the prose says how it was made.
- **Each input is small enough for a share link.** The link of a stage is at most 8,000 characters (the test), which for text is an input of about 4 KiB (the test refuses a larger file). The code's own limit is 65,536 characters of fragment and 1,048,576 bytes of input (`SHARE_LIMITS`), far above this.
- **Data files are not named `.log`** (`.gitignore` drops `*.log`; name them `.txt`, `.hex` or `.bin`).
- **Numbers quoted in prose are ones the checked result shows** (the rule above). Say "the largest count is at 7" only for a result that shows a 7.
- **No links to operations in prose**; the page lists them. Name an operation by its plain description ("the Kasiski look") and let the list show the qualified name.
- **No invented facts** about real ciphers or machines: describe what the data shows. Write only what a vector, the pack README or an operation's own `link` supports.
- **Terminology**: say "pipeline" and "run"; file names such as `recipe.json` stay as they are.
- Prose is trusted markup but plain: `p`, `ul`, `ol`, `li`, `code`, `strong`, `em`, `pre` and, for steps, `<ol class="steps">`. No script, style, handler, link, image or form.

#### The pilot: the cryptanalysis pack (WP G4)

Six guides in `forge-packs/packs/cryptanalysis/guides/`, the first pack to get guides. Operation names below were read from the vocabularies (`packs/cryptanalysis/vocab/*.fth` and `packages/ops/vocab/*.fth`); the parameters shown are the ones the pipeline sets. All the operation names were confirmed in those files. What is not yet known (how a record result is shown, the input layout of `crcsearch:search`) is listed under "Open points for G1 and G4" at the end.

1. **What kind of ciphertext do I have?** (`what-kind-of-ciphertext`). Triage; ends by pointing to the others.
   1. Is it text or bytes, and what does Forge think it is? (`magic:identify`)
   2. How random does it look? (`analysis:entropy`, then `analysis:index-of-coincidence`)
   3. Which letters does it use, and how often? (`analysis:frequency`, `analysis:chi-squared` with the `english` reference)
   4. What would Forge's own search try? (`magic:magic`.) The decide of this stage sends the reader on: flat letter counts and a low index of coincidence point to `guide:repeating-key-ciphers`; letter counts like English with a high index point to `guide:substitution`; bytes with high entropy to `guide:xor-and-known-plaintext`; a stream of numbers or bits to `guide:generators`; a text that decodes at once, or ends in a check value, to `guide:not-a-cipher`.
2. **How do I break a repeating-key cipher?** (`repeating-key-ciphers`; Vigenere and repeating XOR.)
   1. Is the key repeating at all? (`analysis:index-of-coincidence` over the letters; a low value means several alphabets.)
   2. Which pieces of the ciphertext repeat? (`keylength:kasiski`, `letters-only` set.)
   3. At which shifts does it agree with itself? (`keylength:autocorrelation`.)
   4. Which key lengths are likeliest? (`keylength:estimate`.)
   5. What does one column look like? (`bytes-slice:take-nth` with `n` the length and a `start`, so the stage shows the bytes of one alphabet.)
   6. Which letter is the commonest in the column, so which shift? (`bytes-slice:take-nth` then `analysis:frequency`.)
   7. Does the key give text? (`classical:vigenere-decrypt` with the key found; a decide to `guide:xor-and-known-plaintext` if the data was bytes and not letters.)
3. **How do I break a substitution cipher?** (`substitution`)
   1. Does it look like one? (`analysis:index-of-coincidence`, `analysis:frequency`: English-like index, shuffled letters.)
   2. How do its letter counts compare with English? (`analysis:chi-squared` with `english`, `analysis:frequency`.)
   3. Is it only a shift or an affine map? (`classical:rot-brute`, `classical:affine-decrypt`.)
   4. Let the hill climb solve it. (`subsolve:solve`.)
   5. Is the answer good? (`subsolve:score` of the proposed text; the decide says what to do about a low score: more restarts, a longer sample.)
   6. Fix the last letters by hand. (`classical:substitute` with the key from stage 4, edited.)
4. **How do I break XOR when I know part of the plaintext?** (`xor-and-known-plaintext`)
   1. Does a single byte explain it? (`bits:xor-brute` with `key-length` 1.)
   2. Does a two-byte key? (`bits:xor-brute` with `key-length` 2 and a `crib`.)
   3. A longer key and a crib: where does the crib stand? (`crib:xor-key` with `crib` and `offset`.)
   4. No crib: what do English byte frequencies say? (`crib:repeating-xor-solve`.)
   5. Does the key give the plaintext? (`bits:xor` with the key.)
   6. Is it not XOR but a byte map? (`crib:affine-byte` from known pairs.)
5. **Can I predict the numbers? (LCG and LFSR)** (`generators`)
   1. What is the stream: whole numbers or bits? (`analysis:entropy`; the decide goes to stage 2 for numbers or to stage 3 for bits.)
   2. Which linear congruential generator made these numbers? (`crib:lcg`, with and without `modulus`.)
   3. How long is the shortest shift register that makes these bits? (`lfsr:berlekamp-massey`.)
   4. Which register and state? (`lfsr:recover`.)
   5. Does it reproduce the bits? (`lfsr:keystream` with the recovered polynomial and state.)
6. **Is it really a cipher? (checksums, error-correcting codes, shuffled Base-N)** (`not-a-cipher`)
   1. Does it simply decode? (`magic:identify`, `magic:magic`.)
   2. Is it Base64 with a shuffled alphabet? (`basen:infer` with a `crib`.)
   3. Decode with the alphabet found. (`basen:apply`.)
   4. Is the tail a CRC from a known list? (`crc:checksum` with `algorithm`.)
   5. Which CRC is it? (`crcsearch:search`.)
   6. Is the data a code word with errors? (`reedsolomon:syndromes`, then `reedsolomon:decode`.)
   7. Or a BCH code word? (`bch:decode`.)

The first guide points to the other five with `guide:` links, and each of them points back or on where a result sends the reader elsewhere. No operation name is marked as unconfirmed.

#### Adding a guide

A checklist, with no code change. Work in a Forge checkout beside forge-packs.

1. Make `packs/<id>/guides/<slug>/` in the pack (in forge-packs; the slug is `a-z`, `0-9` and `-`), with a directory `stage-N/` for each stage.
2. Write each stage's `recipe.json`. Use only operations of core, the pack and the packs it requires.
3. Add the stage's input: one small file (made-up data, or a passage of the Gutenberg corpus; the link carries it in the clear), named `.txt`, `.hex` or `.bin`, never `.log`. Make each stage's file the input that stage's question needs, not the output of a run.
4. Write `guide.json`: `title`, `summary`, `order`, `packs` (the derived list), and for each stage `question`, `input` (and `tabs`) with `format`, `pipeline`, `result.view` and caption, and `next`.
5. Write `prose.html`: `intro` and for each stage the three sections. Plain markup; numbers only from results; no links.
6. In the Forge checkout: `npm run packs:fetch -- --local ../forge-packs` (this copies the pack, guides included), then `npm run build`.
7. `FORGE_EXAMPLES_WRITE=1 npx vitest run --project web guides`, then `npx vitest run --project web guides` again. Read the generated `index.html` (`npm run dev -w @forge/web`, at `/packs/<id>/guides/<slug>/`) and the numbers in your prose against each stage's `result.json`.
8. `npm run lint && npm run typecheck && npm test && npm run build && npm run size && npm run e2e && npm run e2e:packs` (after `npm run build:internal -w @forge/web` for the last one).
9. Commit the guide in forge-packs. After the owner approves the push there, bump `forge-packs.lock.json` in Forge to that commit and commit the Forge side: the lock file and everything the refresh wrote under `apps/web/pages/packs/<id>/` (results, pages). The two commits are separate repositories; the test of the Forge commit passes only with the pin and the generated files together.

#### Work packages

G1 to G5 are in PLAN.md section 7 ("Pack pages and Guides"), with their file ownership.

#### Open points for G1 and G4 (not for the owner)

- A stage that ends on a record (`keylength:kasiski` returns a record with `repeats` and `factors`) is not a table, text or bytes. `ResultFile` of `examples-fs.ts` has the first and the last only. G1 decides whether a stage ends with a step that makes a list or text, or whether `result.json` gains a third kind; the pilot is written for the first.
- The input of `crcsearch:search` is messages with their CRCs in one `data` value; G4 confirms the layout from `packs/cryptanalysis/vocab/crcsearch.fth` before writing the stage.

#### Decisions of the owner (2026-12-14)

1. **Static pages first.** The first cut is static pages plus Open in Forge share links. An in-app guide panel is later, not planned, and is out of scope for G1 to G5.
2. **Guides inside one pack.** G1 to G5 cover guides inside a single pack only. A guide may use core operations and the packs its own pack requires (the check above). A core `/guides/` for guides that span several packs is deferred; nothing here rules it out, and it needs no design now.
