# Forge UI specification (Phase 3)

Status: v1, written with WP 3.1 (2026-11-10). This is the authoritative spec for `apps/web`. It sits beside [PLAN.md](PLAN.md) (§4 UI, §5 security, §6 testing, §10 hosting), [RECIPES.md](RECIPES.md) (catalogue §2.3, recipe JSON §3, share URL §7, bake API §8) and [LANGUAGE.md](LANGUAGE.md). Where the three disagree about the UI, this document wins.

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

Forge's layout is its own. It is a **workbench with a pipeline in the middle**, not a three-column copy of any other tool: the recipe is a vertical pipeline of step cards, flanked on the left by a drawer of operations and on the right by the data (input over output).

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
| Top bar | `forge-topbar` | Brand (`<h1>`), editable recipe name, unsaved dot, **Share / Save / Open / View FL / Console** buttons, a theme menu (System, Light, Dark, High contrast) and a **More** menu (View recipe as FL, Show/Hide console, Keyboard shortcuts, then links to About, Privacy, Terms, Security, Accessibility at `/about/`, `/privacy/`, ...). The left button toggles the operations drawer. Below 1100 px the button labels are hidden (the accessible names stay); below 560 px View FL and Console move into the More menu only. |
| Operations drawer | `forge-operations` | Left. Search, favourites, categories, help. Collapsible. |
| Recipe pipeline | `forge-recipe` | Centre. Vertical step cards joined by a connector line; nested blocks for containers. Collapsible. |
| Data column | `forge-input` over `forge-output` | Right, takes the remaining width. The two panes share a horizontal splitter. |
| Console | `forge-console` | Bottom, full width, hidden until toggled. Own splitter above it. |
| Status bar | `forge-statusbar` | Left: `forge-bake-controls` (WP 3.6). Right: catalogue state (`N operations · catalogue <version>`, a retry button on failure). |
| Dialogs | `forge-share-dialog`, `forge-save-dialog`, `forge-open-dialog`, `forge-fl-dialog`, `forge-shortcuts-dialog`, `forge-op-help` | Native `<dialog>` via the `ForgeDialog` base class; opened with `actions.openDialog(id)`, except the operation help, which needs an operation and is opened with `actions.openOpHelp(qname)` (both set `ui.dialog`). |

Landmarks: `<header>` (top bar), `<main>` (workbench, console, compact tab bar), `<footer>` (status bar), each pane a labelled region (`Operations` is an `<aside>` with `role="region"`). A skip link ("Skip to recipe") is the first focusable element. One shared polite live region (`role="status"`) carries `actions.announce(text)`.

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
- Splitters: operations width (px), recipe width (px), input share of the data column (percent, 10 to 90), console height (px). The data column never shrinks below 320 px; maxima follow the window. Operations and recipe panes collapse to zero width and become `inert`; the console collapses by closing it.
- Sizes and collapsed flags are **layout state** in `localStorage["forge.layout.v1"]` (versioned, sanitised on load by `sanitizeLayout`, errors swallowed). Data (recipes, favourites, user words, options) goes to IndexedDB (§3.7), never to localStorage. Theme preference is the one other localStorage key (it must be readable synchronously before first paint).
- Sizes are applied as CSS custom properties on the host through the CSSOM (`style.setProperty`), never as `style="..."` attributes.

### 1.4 Responsive behaviour

- At 900 px and above: the four-pane workbench of §1.1.
- **Below 900 px** (`COMPACT_BREAKPOINT_PX`; `matchMedia` sets `ui.compact`, host attribute `compact`): one pane at a time (the Recipe pane is shown first), chosen by a bottom tab bar (`role="tablist"`: Operations, Recipe, Input, Output, plus Console when open; Arrow keys, Home and End move between tabs, roving tabindex). Panes stay in the DOM (hidden ones are `display: none`), so state is kept. Splitters are not shown. `actions.setCompactTab` switches; adding an op from the operations tab does not switch automatically (it announces "Added <op> to the recipe" instead).
- Touch: all targets at least 36 px; drag and drop has a non-drag alternative everywhere (§2.3).

### 1.5 Keyboard map (global)

| Keys | Action |
|---|---|
| `Alt+1` .. `Alt+4` | Focus operations, recipe, input, output (uncollapses, or switches tab when compact). Uses `event.code` so it works on every layout. |
| `Alt+5` | Open the console and focus it. |
| `Tab` / `Shift+Tab` | Normal document order: top bar, operations, recipe, input, output, console, status bar. |
| `Esc` | Closes a menu or dialog, cancels a drag. |

Each pane element may implement `focusPrimary(): void` (search box, first step card, text area, ...); the shell calls it for the shortcuts, and falls back to focusing the pane's region. Panes may add their own keys (listed in their own sections); a pane must document them in its header comment and in the shortcuts dialog list (`forge-shortcuts-dialog.ts`, grouped by pane; the code is the authority). `F10` (step) and `F8` (continue) work anywhere while a bake is paused and focus is not in a text field. `Esc` also cancels a pointer drag (`state/dnd.ts` listens on `window` in the capture phase).

### 1.6 Accessibility baseline (part of "done" for every WP)

- Everything works with the keyboard alone; focus order follows visual order; focus is never lost (after deleting a step focus goes to the next step, or the previous, or the list).
- Every control has an accessible name; icon-only buttons have `aria-label`; state is exposed (`aria-pressed`, `aria-expanded`, `aria-selected`, `aria-checked`, `aria-invalid`, `aria-describedby` for errors and help).
- Dynamic results are announced through `actions.announce` or a pane-local `role="status"` / `aria-live="polite"` region (not `assertive`, except for a failed bake error summary, which uses `role="alert"` once per failure).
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
| **3.1 shell** | `index.html`, `vite.config.ts`, `vitest.config.ts`, `tsconfig.json`, `package.json` (dependencies: only the orchestrator adds more), `src/main.ts`, `src/boot.ts`, `src/modules.ts`, `src/catalogue.ts`, `src/shell/**`, `src/styles/**`, `src/state/**` (the contracts), `public/favicon.svg` (handed to the pages WP once it exists) | tokens, themes, layout, splitters, menus, dialog base, top and status bar, store, actions, events, DnD service, recipe tree operations, catalogue loader |
| **3.2 operations** | `src/ops/**` | `forge-operations` and everything it needs (search index, help popover, favourites UI) |
| **3.3 recipe** | `src/recipe/**` | `forge-recipe`, step cards, drag and drop, nested blocks, step controls, `forge-fl-dialog` ("View FL") |
| **3.4 params** | `src/params/**` | `forge-param-form` and field components, issue-path mapping |
| **3.5 input/output** | `src/io/**` | `forge-input`, `forge-output`, encoding, entropy, hex view, error panel |
| **3.6 bake** | `src/bake/**` | bake controller, `forge-bake-controls`, `forge-share-dialog`, URL sync |
| **3.7 persistence** | `src/persist/**` | IndexedDB wrapper, repositories, `forge-save-dialog`, `forge-open-dialog`, promote-to-word |
| **3.8 console** | `src/console/**`, `src/fl/**` | `forge-console`, the console worker, the console client |
| **3.9 e2e** | `e2e/**`, `playwright.config.ts`, `scripts/**`, `devDependencies` and `scripts` entries for them in `package.json`, root `.github/workflows` additions | Playwright, axe, production-header server |
| **pages** | `pages/**` (HTML sources, one directory per page), `public/**` except `favicon.svg`'s initial version (which it may replace), `vite.pages.ts`, `src/styles/pages.css` | static site pages, `robots.txt`, `sitemap.xml`, `.well-known/security.txt` |
| **6.17 reference pages** | `pages/ops/template/index.html`, `pages/shared/reference.css`, `src/pages/**` (pure generator modules and their tests, never imported by the app except `slug.ts`), `vite.reference.ts`, `e2e/reference.spec.ts` | the generated operation reference pages (§8.2) |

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
- Each op row: name, vocab qualifier (muted), star. Activate with Enter or double click or an explicit **Add** button: `actions.addOp(qname)` and `actions.announce("Added …")`. Drag with the pointer via `beginPointerDrag` (`{ type: "op", op }`); drop targets are the recipe pane's. Keyboard: Arrow Up/Down move through rows (roving tabindex in a `role="listbox"` or `role="tree"` with documented keys), `F` toggles favourite, `Enter` adds. In compact mode adding does not switch tabs.
- Help, two levels (WP 6.13). **Quick help**: hover and keyboard focus show a text-only popover (`popover="manual"`, `role="tooltip"`) with the op's `effect` (monospace), `doc`, `aliases`, `seeAlso`, parameters with types, constraints and defaults, and, once the help document has been loaded, its "use when" line. **Full help**: `?` on a row (and the row's `?` button, for touch) opens the modal help dialog (`forge-op-help`, `help-data.ts`, `help-view.ts`, `help-loader.ts`). A dialog, not the popover, because the popover vanishes with pointer and focus and so cannot hold buttons or links, and not a side panel, because that would take room from the working panes and does not exist in the compact layout; it is a `ForgeDialog` like the others (WP 6.13b), so the frame, title, close button, focus trap, Escape, backdrop and focus return are the shared ones in every theme and in the compact layout, and it is a little wider (44 rem) than the others. **State**: `DialogId` has `"op-help"` and `ui.helpOp: string | null` holds the qualified name of the operation shown. `actions.openOpHelp(qname)` sets both (and, while the dialog is open, switches it to another operation, which is how the inverse's help is reached); it ignores a name that is not in the ready catalogue; `closeDialog()` and `openDialog(other)` clear `helpOp`; `openDialog("op-help")` does nothing (no operation). `helpOp` is transient UI state: it is not persisted and not part of a share link. The one-step **Back** target is local to the element and forgotten when the dialog closes. **What the shared base changed**: it gained two additive options, `closeLabel` (the close button is still named "Close help") and `headingFocusable` (the heading takes focus after following the inverse or Back, as before). **Announcements** ("Added ... to the recipe", "Loaded the example ...") are now made after the native dialog has closed, because the live region is inert while a modal is open; the dialog closing and the announcement are a moment apart instead of in one step. Everything else is unchanged: the in-dialog "Replace the recipe?" step, Back, focus placement and the failed-load notice. It shows, when the lazily loaded help document has them: **Use this when**; the **inverse** (buttons to add it to the recipe or to show its help, with a Back button); **Examples**, each with title, note, parameters, input and result as text (hex and base64 values are labelled and get an "As text" reading when they are readable UTF-8; control and direction characters are shown as escapes; values over 480 characters are cut and say so; an error result shows its code; a list or record shows as JSON; a CR is shown as `\r` and a line under the value names the line breaks, "Line breaks: CR LF"), the `ref` citation and a **Try it** button; and **Read more** links as `<a target="_blank" rel="noopener noreferrer">` for https URLs only (checked again in `viewLink`), each with its host and "opens in a new tab, leaves Forge" in the link text. **All metadata is rendered as text**, never HTML or Markdown (§4).
  - **Lazy data.** `@forge/ops/help.json` is a dynamic import made only when the dialog is first opened (never at start-up; it is its own chunk). The load is cached, a failed load is not cached, and a failure leaves the catalogue's own help in place with a notice and **Try again** (a browser may keep a failed module fetch until the page is reloaded; the notice says so). **Catalogue-version rule**: the document is used as is when `help.catalogue` equals the catalogue's `version`. User words change that version without changing any bundled op, so when the versions differ and the catalogue has user words, the bundled catalogue's version is read (the file the app already fetched) and, if it equals `help.catalogue`, the document applies to every op that is not a user word; in every other case it is ignored. A user word never gets help from the document.
  - **Try it** replaces the recipe with the one step (the op and the example's parameters) and puts the example's input, in its own encoding, into the input pane. The bytes are exact (CR LF line breaks are not normalised to LF) and the tab's line-ending setting is set from the plan (`applyTryIt` in `try-it-apply.ts`, `detectEol` as for a loaded file: the most common ending, a tie goes to LF; the bytes stay exact, only the editor's view is normalised). It never destroys work: the input is never overwritten (an empty active tab is filled; otherwise the example opens in its own tab "Example: <title>", or an existing tab with that name and content is selected), and when the recipe has steps the dialog first asks "Replace the recipe?" (naming the number of steps, with **Replace the recipe** focused and **Cancel**); the replacement goes through `actions.setRecipe`, so Undo (Ctrl+Z) brings the old recipe back. The dialog closes, the compact layout switches to Output, and the live region says what was loaded (and whether the recipe has issues). The recipe and the input come from the pure `planTryIt` (`apps/web/src/ops/try-it.ts`), and `try-it.guard.test.ts` runs it over every example of the built `help.json`, requiring no validation issue and the example's expected result, so an example that would not work fails `npm test`; `help-view.real.test.ts` checks the display of every example.
  - **List marker not built.** Knowing which ops have examples needs the help document, which must not be loaded at start-up (bundle budget), so the rows carry no "has examples" marker; the quick help says "Press ? for examples, links and the full help".
- Disabled-state hints: an op whose `input` is not `bytes`/`str` is still shown.
- **Type fit** (pure module `fit.ts`, tested; WP 6.1). The pane header states the type of the data at the end of the recipe ("Data here: text", "bytes", "list"; "any" when it cannot be told). It is the type of the last bake output when there is a finished, successful, non-stale bake; otherwise it is inferred from the last enabled, non-comment step (none: `bytes`; an op: its declared `output`; `fork`, `subsection`, `repeat`: `bytes`; `if`, an unknown op or an output of `any`: unknown), and it updates when the recipe, the bake or the catalogue changes. Since WP 6.21 the fit is a three-level traffic light (`fitLevel`), read from the LANGUAGE.md §4.2 table, and each row carries a mark and `data-fit="yes" | "converts" | "no"`. **Green** (`yes`, a filled disc): the type is unknown, the op's `input` is `any`, the types are equal, or it is `int` or `num` into `number` (the "ok" cells). **Amber** (`converts`, a half-filled disc plus a short visible hint that is part of the accessible name): a conversion has to happen and may fail (the "co" cells: `bytes`→`str`, "text only if valid UTF-8"; `str`→`bytes`, "converts to bytes"; `int`↔`num`, "converts to a number" or "a whole number"). **Red** (`no`, a cross): no coercion exists; the row is dimmed (muted text and a dashed edge) and says why, for example "needs a list", but stays addable. The marks are decorative (`aria-hidden`) and differ in shape, so colour is never the only signal; their colours are the `--fit-yes`, `--fit-converts` and `--fit-no` tokens. The UTF-8 refinement uses what is known about the bytes: for a finished, successful, non-stale bake the output's `text` is non-null exactly when the bytes are well-formed UTF-8 (and within `RENDER_LIMITS.maxTextBytes`), and with an empty recipe the whole active input is tested with a strict decoder. Known-valid bytes make text ops green and the header says "Data here: bytes (valid text)"; known-invalid bytes (not valid and within the limit, so the conversion will certainly fail with `E_COERCE`) make them red with "needs valid text"; over the limit or without a usable bake they stay amber. `str`→`bytes` is always amber (a later work package will refine it with content checks). The **Fits the data** toggle button (`aria-pressed`) hides only the red ops, in the browse view and in search; amber and green stay. Section counts reflect the filter, and when it hides every search match the pane says "N matches hidden because they do not fit the data" instead of an empty list.
- **Content tier** (WP 6.28; `content.ts`, `checks-data.ts`, `checks-loader.ts`, all pure and tested except the loader's two `import()` lines). The type fit cannot tell Gunzip given plain text from Gunzip given gzip (both are `bytes`), so the pane also looks at the content: it says what the data is (`identifyData` of `@forge/ops/checks`, WP 6.23a) and what each op expects (`expectedName`, WP 6.23), and runs the input checks of every op with a clause on the data (`evaluateChecks`, WP 6.23).
  - **Lazy data.** `@forge/ops/checks.json` and the evaluator `@forge/ops/checks` are dynamic imports in their own chunks, never part of the start-up bundle (`npm run size` does not count them). The first load is made after the catalogue is ready and the data has been debounced, at an idle moment. The load is cached, a failed load is not cached (the next change of the data tries again), and until it has loaded, and after a failed load, the pane shows the 6.21 result. **Catalogue-version rule**: exactly that of `help.json` above (`judge` is shared): `checks.catalogue` equal to the catalogue's `version` applies to every op; with user words and another version the bundled catalogue's version decides; otherwise the document is ignored; a user word never gets checks. The pane imports the evaluator from `@forge/ops/checks` only, not the vocabularies.
  - **Which data.** The bytes of the last successful, non-stale bake when its output is `bytes`; otherwise the active input when the recipe has no active step (then the input is the data, as in 6.21). With a stale or failed bake behind a recipe that has steps, or any output that is not `bytes`, the bytes at the end of the recipe are not known, so there is no content tier and the 6.21 result stands. Only the first 4 KiB are looked at (WP 6.23); the whole-data UTF-8 result is the `Utf8State` that 6.21 already has for these bytes, handed to the evaluator's `dataView` (a view whose `utf8Validity` is seeded), so the data is not decoded a second time. The work runs 150 ms after the last change of the data or the catalogue (a new array of bytes, a new UTF-8 state, a different catalogue), on the main thread: measured over the whole catalogue (123 ops with a clause, 85 with input checks) the median is about 0.4 to 1.1 ms for 4 KiB and for 1 MiB alike (0.06 ms for empty data); the first run after the load is up to about 14 ms (warm-up) and a rare outlier of a garbage collection a few ms more, always after the debounce and never on the typing path, so it does not move into the console Worker. If it ever exceeds a frame, the loop moves there and posts back the identification and a map from qname to level; the combination rules below do not change.
  - **Header.** "Data here: bytes (gzip data)" when the data is bytes and `identifyData` names them; otherwise the 6.1 text ("bytes", "bytes (valid text)", "text", ...). **A low-certainty identification (for example "random-looking bytes", or a bare signature that may be chance) is never claimed**: neither the header nor a row says more than the 6.1 text for it. Types other than `bytes` keep the 6.1 text.
  - **Rows.** Each row of an op with a clause says what it expects, in its hint: "Expects gzip data" (the `expects` text, else the name of the first `format` signature, else a plain name from the check: "binary data" for `binary`, "UTF-8 text" for `utf8`). When the input checks fail and the data is identified, both sides: "Expects gzip data; this looks like PNG image"; text is "this is UTF-8 text" or "this is ASCII text"; a failed `binary` check always names what it saw: "Expects binary data; this is UTF-8 text". When the data is not identified, or the op expects something no check can name, only the expected side: "Expects gzip data" (or "Expects other data" when nothing names it). The wording is as specific as the evidence allows and is for the owner to refine. The 6.21 hint, if the row has one, follows after a full stop ("Expects gzip data. Text only if valid UTF-8").
  - **Combination** (`contentLevel`, tested). Red from 6.21 stays red and shows only its own reason; a check never raises a row to red and never changes a red. Checks that fail make a green or amber row amber (`data-fit="converts"`, the half disc). Checks that pass, an `unknown` result (empty data, data over a check's cap, a regex cut by the prefix), an op with an `expects` text and no check, and an op with no clause keep the 6.21 level; a pass never turns an amber conversion green, because the conversion can still fail. The text of the row is part of its accessible name and carries the reason, so colour is never the only signal; the half disc differs in shape from the filled disc. **Fits the data** still hides only red rows: an amber row from a failed check stays visible.
- Done when: search, favourites, categories, add by keyboard and by drag work; unit tests for search ranking and for the fit rules; axe clean.

**WP 3.3: Recipe pane** (`forge-recipe`, `forge-fl-dialog`).
- Renders `state.recipe.steps` as a **vertical pipeline of cards** joined by a connector; containers (`fork`, `subsection`, `if` with `then`/`else`, `repeat`) render their children as an indented nested list inside the card (`role="list"`/`listitem`, or `role="tree"` with `aria-level`; pick one and test it). A comment step is a note card. All edits go through the tree actions of §3.2 (`insertStep`, `removeStep`, `moveStep`, `duplicateStep`, `patchStep`, `addOp`); never mutate state.
- Step card: header with a position badge, the op's name and vocab, status (from `state.bake`: running, done with time from `bake.result.steps`, failed; failing step from `bake.result.error.path` highlighted and `aria-current`/described), issue count badge from `state.issues` whose `path` starts with the step path; body = `<forge-param-form path="<step path>">` (WP 3.4) for op steps, the container's own fields (fork split/join with encoding picker, subsection pattern/flags/encoding, if test, repeat times/until/max) for containers (these use the same validation mapping, see WP 3.4). **Step controls** (buttons with labels and tooltips): disable/enable (`disabled`), breakpoint (`breakpoint`), duplicate, delete, move up, move down, collapse the card. Selecting a card sets `ui.selectedPath`.
- **Drag and drop**: pointer (via `state/dnd.ts`: register the list areas as drop targets, show an insertion indicator at the computed gap; accept `op` payloads from the operations pane and `step` payloads from within, including into container lists; reject dropping a step into its own descendants, which `moveStep` also refuses) and **keyboard**: the card's drag handle is a button; Space or Enter "lifts" the step (announce "Lifted step 2, <op>. Use arrow keys to move, Enter to drop, Escape to cancel"), Up/Down move it among its siblings, Right moves it into the container above (as its last child) or out of its list to the parent list with Left, Enter drops, Escape cancels; every move is announced ("Step 2 of 5"). Also plain `Alt+Up` / `Alt+Down` on a focused card move it directly, and the move up/down buttons exist for touch.
- Empty state explains how to add (search then Add, or drag). A **Clear** and **Undo/Redo** (`actions.undo/redo`; `Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z` when focus is inside the pane and not in a text field) are in the pane header. A "container" menu adds fork, subsection, if, repeat and comment steps with valid defaults (a fork needs `split` and `join`, e.g. `{value:"\n",enc:"utf8"}`; a repeat `times: 2`; an `if` `test: {kind:"regex",pattern:"."}` with an empty `then`).
- **View as FL**: `forge-fl-dialog` shows `compileRecipe(state.recipe, catalogue).text` (monospace, selectable, Copy button, line numbers optional, `lines` map used to highlight the selected step), or the compile issues as a list. Text only.
- Done when: add, reorder, nest, disable, breakpoint, duplicate, delete work with pointer and keyboard alone, with announcements; unit tests for any pure move logic beyond `recipe-ops`; axe clean.

**WP 3.4: Parameter form** (`forge-param-form`, attribute `path` = JSON pointer of an op-like node: an op step `/steps/0`, or an op test `/steps/2/test`).
- Reads the op's `CatalogueOp.params` (`ParamSpec`: `name`, `type`, `required`, `constraint`, `default`, `doc`, options) for `op` from the recipe node, and the current value from `node.params[name]`, falling back to the catalogue default (shown as the placeholder/"default" hint and **not written** to the recipe until the user changes it).
- One field component per type: `int`/`num`/`number` (numeric input with min/max from the constraint, step), `str` (text, or textarea when the constraint allows long text), `bool` (checkbox/switch), `choice` (select or radio group for up to five options), `regex` (text with a note about flags), `charset`, `bytes` (hex text), `toggle`/`key` (value + an encoding select limited to `options`; keys get a visible "stored in the clear in links" hint). A reset-to-default button per parameter (`actions.setParam(path, name, undefined)`). Writes go through `actions.setParam(nodePath, name, value)` (debounced 150 ms for typing, immediate for selects).
- **Validation is `validateRecipe(recipe, catalogue)`** from `@forge/recipe`, already run by the store into `state.issues`. The form does **not** re-implement constraints: it filters `state.issues` for paths `${path}/params/${name}` (and `${path}/params/${name}/value` or `/enc` for encoded values), also `missing-param` at `${path}/params/${name}`, and shows the message text beside the field with `aria-invalid` and `aria-describedby`. Issues at the step level (`unknown-op`, `hash-mismatch`, `alias-used`) are shown by the step card (WP 3.3) through the same helper. Export a pure helper `issuesForPath(issues, pathPrefix)` from `src/params/issues.ts` with tests; the recipe pane may import it.
- For container fields (fork `split`/`join`, subsection `pattern`/`flags`/`encoding`, if `test`, repeat `times`/`until`/`max`, step `note`) provide `forge-field-*` building blocks that WP 3.3 uses; the same issue mapping applies (paths like `/steps/1/split/value`).
- Parameter doc text is shown as text (help `aria-describedby`).
- Done when: every `ParamType` in the seed catalogue renders, edits flow to the store and revalidate, issues appear on the right field; unit tests for value conversion (JSON shape of RECIPES §3.4) and issue mapping.

**WP 3.5: Input and Output panes** (`forge-input`, `forge-output`).
- **Input**: tabs for `state.inputs` (add, close, rename; WAI-ARIA tabs pattern: the `role="tablist"` holds only `role="tab"` buttons with roving tabindex, and Arrow keys, Home and End move between them, F2 renames, Delete closes; the **New input tab** button, the **Close <active tab name>** button and the rename field sit beside the tablist, never inside it, because axe `aria-required-children` fails otherwise; `actions.addInput/closeInput/selectInput/setInputName`), text area bound to the active tab's bytes shown through its `encoding` (utf8, hex, latin1, base64: invalid text in a non-utf8 encoding keeps the previous bytes and shows an inline error) and `eol` (lf, crlf, cr: converts line endings when decoding/encoding the *text view*; bytes stay canonical), a file drop zone and an "Open file" button (reads the file as **bytes**, sets the tab's line ending with `detectEol`; input that arrives with its bytes any other way, such as a share link, a reference-page link or an opened saved recipe, gets it from `inferEol`, capped at the `SHARE_LIMITS`-independent working limit of 64 MiB with a clear message), length (bytes and, for utf8, characters) and Shannon entropy (bits per byte, pure module `entropy.ts`, tested) readouts. Large inputs: show only the first N KB in the text area with a notice, keep all bytes.
- **Output**: renders `state.bake.result` (stale results are dimmed with a "Out of date" note while a bake is queued/running). For `OutputValue`: `bytes` (text view when `text !== null`, hex dump view, selectable view toggle; remembered per session), `str`, `int`, `num`, `bool`, `list`, `record` (expandable tree, `total` vs shown), `other` (repr). Toolbar: **Copy** (text or hex), **Download** (`Blob` + `URL.createObjectURL` + `<a download>`; bytes as `application/octet-stream`, text as `text/plain;charset=utf-8`), **Move to input** (`actions.addInput(name, bytes)` or replace the active tab; announce), output length and time.
- **Error panel** on a failed result (`result.ok === false`): `error.code`, `error.message`, `error.word`, the failing step (`error.path` as "Step 3: <op name>", with a button that selects it: `actions.selectStep(path)` and the `forge-focus-pane` event for the recipe), `error.detail` as a key/value list (text only), `issues` list for `E_RECIPE_INVALID`, the `partial` output if any, and the `terminated` note. Role `alert` once per new failure.
- Progress/status for long bakes comes from `state.bake.progress`.
- Done when: all four encodings and EOLs round-trip, file drop yields bytes, copy/download/move work, errors render; unit tests for encoding/EOL conversion, entropy, hex dump formatting.

**WP 3.6: Bake controller** (`src/bake/**`).
- `controller.ts` exports `feature` whose `start(ctx)` creates the baker once: `createBakerClient({ host: () => createWebWorkerHost(() => new WebWorker()), cancelGraceMs: 1000, deadlineGraceMs: 1000 })` with `import WebWorker from "@forge/worker/worker-web?worker"` (always `?worker`, never `?worker&inline`), `await baker.init({ vocabs: "all", units })` where `units = user.source === "" ? [] : [{ name: "user", source: user.source }]`. When `state.user.source` changes, re-run `init` (it may be called again to reload) and report a failure with `actions.setUserError(message)`. Compare `InitInfo.catalogueVersion` with the build-time catalogue's `version`; on a difference, log a console warning (the two agree because the browser has a single `@forge/ops` module instance, so a warning means a real mismatch; the console worker provides the authoritative catalogue including user ops, §5).
- **Auto-bake**: subscribe to `recipe`, the active input's `bytes`, `user.source` and `settings.autoBake`. On change (and when auto-bake is on) set `bake.status = "queued"`, debounce `settings.debounceMs`, then `baker.bake(recipe, bytes, { trust: "untrusted", onEvent })`. A new bake **cancels the previous** automatically (the baker does it); ignore results whose bake id is stale. Skip baking while `state.issues` has errors, and show the issues instead (status `failed` with a synthetic message; the output pane shows the recipe issues). With auto-bake off, the **Bake** button runs it. Write progress and results with `actions.setBake` (`status`, `result`, `runningPath`, `progress`, `paused`, `elapsedMs`, `stale`).
- **Step/continue/breakpoints**: a "Debug" toggle or button in `forge-bake-controls` starts `bake(..., { debug: { startPaused?: boolean } })`; breakpoints are the recipe's `breakpoint: true` steps. On a `paused` event set `bake.status = "paused"`, `bake.paused = { path, reason, data }`, `selectStep(path)`. **Step**, **Continue** and **Cancel/Stop** buttons call `baker.step()`, `baker.continue()`, `baker.cancel()`. Keyboard shortcuts `F10` step, `F8` continue only while paused and not in a text field.
- **Timing**: per-step ms from `BakeResult.steps` is read by the recipe pane; `forge-bake-controls` shows the status text (`Baked in 12 ms`, `Baking...`, `Paused at step 3`, `Cancelled`, `Failed: E_...`), the whole-call time, and an auto-bake checkbox. Status text is in a `role="status"` region.
- **URL sync** (the only router): `url.ts` encodes `{ recipe, input, inputEncoding }` with `encodeShare` into the `#` fragment **on explicit Share only**, never automatically for the input bytes: on every recipe change the fragment is updated with the recipe alone (`#v=1&r=...`) using `history.replaceState` (debounced 500 ms). **Deviation (accepted):** when the encoded recipe has `secret-in-url` warnings (key parameters are set), the automatic sync does not write the fragment at all: it clears it, and the recipe is linked only through the Share dialog, which asks for explicit confirmation. The input is added only when the user shares with "include input". On load, `decodeShare(location.hash, { catalogue })` (after the catalogue is ready) and `actions.loadDocument(...)`; on `hashchange` do the same. Decode failures are shown in a dismissible banner/dialog with the `ShareError` code and message, never thrown. Warnings (`hash-mismatch`, `alias-used`, `catalogue-mismatch`) are shown in the share/open flow. Decoded recipes are **untrusted data** and are baked with `trust: "untrusted"` (the default).
- **`forge-share-dialog`**: shows the full URL (`location.origin + location.pathname + "#" + fragment`), Copy button, checkboxes "Include the input" (default off) and a **prominent warning** (RECIPES §3.4, §7.4): *the recipe, the input and any key values are stored in clear text in the link and anyone who has the link can read them; do not share secrets this way*. If `encodeShare` returns `secret-in-url` warnings, list the affected parameters and require an explicit confirmation before showing the link. Show `fragment-too-long` / `input-too-large` errors as text.
- Done when: typing in the input or editing a step re-bakes after the debounce; a long bake is cancelled by the next edit; breakpoints pause and step; reload of a `#` URL reproduces recipe and result; unit tests for the debouncer and URL helpers (pure modules); the controller is tested with an in-process baker (`createInProcessBaker` with `loadBundleNode` from `@forge/ops/node`) injected through a factory parameter.

**WP 3.7: Persistence** (`src/persist/**`).
- `db.ts`: a tiny promise wrapper over IndexedDB (`indexedDB.open("forge", 1)`; object stores `recipes` (key `id`) and `kv` (key `key`)) with a pluggable factory so tests can use an in-memory fake. Every call tolerates IndexedDB being unavailable (private windows): the feature then works in memory and tells the user once through `actions.announce`.
- Stores: `recipes: { id, name, description, recipe (JSON), input?: bytes, inputEncoding?, createdAt, updatedAt }`; `kv: { key, value }` for `favourites` (string[]), `options` (`{ autoBake, debounceMs }`), `user-source` (string). Recipes loaded from storage are **untrusted**: pass them through `validateRecipe` before use; invalid ones are listed as "damaged" and can be deleted.
- `feature.start`: load favourites, options and user source into the store (`setFavourites`, `setSetting`, `setUserSource`), then subscribe and write back on change (debounced 300 ms). This feature starts **first** (§3.4).
- `forge-save-dialog`: name, description, "Include the input" checkbox (default off), Save (new) or Save as copy / Overwrite when `doc.savedId` is set; `actions.markSaved(id)`. `forge-open-dialog`: list (newest first, search), Open (`actions.loadDocument`), Rename, Delete (with confirmation), Export/Import as a JSON file (download via blob URL; import through `<input type="file">`, validated), and **Promote to word** (below).
- **Promote recipe to user word**: choose a word name (`^[a-z][a-z0-9-]{0,63}$`, not already defined in vocab `user`), a doc string and optionally a category (default "User recipes"). Compile: `compileRecipe(recipe, catalogue, { word: name, vocab: "user" })`; on `ok`, take `text` (it starts with `\ forge-recipe 1` and `: <name> ( bytes -- any )`); insert `  "<doc>" doc` and `  "<category>" category` as two lines **right after the header line** (a user word without both `doc` and `category` is skipped from the catalogue; escape `"` and `\` in the strings the way the FL reader requires, and refuse control characters); append the result to the user source (which starts `IN: user`; create `IN: user\n` when empty) and call `actions.setUserSource(newSource)`. The console worker and the baker reload from it, and `buildCatalogue` then lists `user:<name>` as an op with input `bytes` and output `any`. Pure module `promote.ts` with tests (including: name clash, quotes in the doc, empty source, the compiled recipe containing parameters). The user can also edit the whole user source in the open dialog's "My words" tab (a textarea, Save applies `setUserSource`; load errors come back through `state.user.error` and are shown there).
- Done when: saved recipes, favourites, options and user words survive reload; promote works end to end (op appears in the operations pane and bakes); unit tests with the fake IndexedDB.

**WP 3.8: FL console** (`forge-console`, `src/fl/**`): see §5 for the design. Pane: scrollback (`role="log"`, `aria-live="off"`; new results are announced by a separate polite status line "Result: ..." limited to the last line), input line with history (Up/Down), multi-line definitions, a vocabulary indicator (`current-vocab`) and picker, a "Stack" strip that shows `.s`, buttons Clear and Reset session. Help integration: typing `help word` or `see word` works through the language's own words; the pane additionally offers a "Word inspector" (search a qualified name, show `meta` and source text as text).
- Done when: REPL semantics match `packages/lang/scripts/repl.ts`; a definition typed in the console is usable next line; persistent user words load; the catalogue with user ops reaches the store; worker is terminated on hard failure and restarts; unit tests for the line-assembly logic (`openDefinitions`, history) and for the worker protocol using an in-process transport.

**WP 3.9: End to end and accessibility** (`e2e/**`): see §6.

**Pages WP** (`pages/**`, `public/**`, `vite.pages.ts`): see §8.

**Magic** (WP 6.30; `src/magic/**`; the engine is `@forge/worker/magic`, RECIPES.md §8.9).
- **Entry**: a **Magic** button in the Input pane's header (next to Open file and Clear; `aria-haspopup="dialog"`) opens the `forge-magic-dialog` (`DialogId` `"magic"`, a `ForgeDialog`, so frame, focus trap, Escape and focus return are the shared ones, in every theme and in the compact layout). Pressing the button is the request: the dialog runs Magic on the active input tab when it opens, and nothing runs before that (no automatic run, no run on typing). The input is a snapshot taken at that moment; "Run again" takes the tab as it is then.
- **Dialog**: a sentence saying that Magic only suggests; the input's name and size; a **Depth** select (1 to 6, default 3) and an optional **Crib** field (a regular expression the wanted output matches, at most 1024 characters), both with the engine's other defaults; and **Run again**. An empty input says "The input is empty" and does not run. An input over 4 MiB (the engine's per-run value limit) carries a note that Magic will probably find nothing. Everything else is the engine's own limits (deadline 10 s, 400 operation runs, results 5), so a large input cannot hang the page; when the deadline or the run limit ends the search, the dialog says so.
- **Running**: "Starting Magic..." and then "Searching: N operation runs, M candidates so far, S s." (from `onProgress`, not a live region) with a **Cancel** button; the options are disabled. Cancel aborts an `AbortController` whose signal is the engine's `signal`; the run in progress is cancelled by the baker's watchdog and the candidates found so far are shown ("Magic was cancelled. These candidates were found so far."). Closing the dialog (Escape, Close) cancels the run too. When a run ends focus moves to the result heading, because the Cancel button has gone.
- **Result**: a heading "N candidates, best first." or, with none, "No candidate. Magic found nothing that makes this input easier to read." plus a hint about a crib. Each candidate is a list item with: its steps (qualified names, in order), "Output:" the first 80 characters of the output as text on one line (control and direction characters as escapes, line feeds as `\n`, "..." when cut) or, for bytes that are not text, the first 24 bytes in hex; the score and the output length; the reasons (a list); and two buttons, **Add to recipe** and **Add first step** (named "..., candidate N" for assistive technology, so each name is unique and still contains the visible label). **Add to recipe** puts the whole candidate in the recipe with `actions.setRecipe` (the engine's `recipe` is ready for it); when the recipe has steps it first shows the in-dialog "Replace the recipe?" group (as Try it does: "Replace the recipe" and "Cancel"); it never touches the input; one Undo (the recipe pane's Undo button or Ctrl+Z in the recipe pane) restores the old recipe. **Add first step** appends the candidate's first operation with `actions.addOp` and needs no prompt. Both close the dialog.
- **Announcements**: the live region of the page is inert while a modal dialog is open, so the dialog has its own `role="status"` region: "Magic started", "Magic found N candidates" (or "no candidate", with the reason the search stopped early), "Magic cancelled" and "Magic failed: ...". The announcements made after an add ("Replaced the recipe with the N steps Magic found. Undo ... brings the old recipe back.", "Added X to the recipe") use `actions.announce` once the dialog has closed. Closing the dialog during a run says "Magic cancelled" through the page's region.
- **A baker of its own**: `controller.ts` (pure, tested with a fake baker and a fake engine) creates a second `BakerClient` (`createWebBaker`, a Web Worker, so a hard kill is available) on the first run, initialised with all vocabularies and the user words, and again only when the user words change or after a cancelled or killed run. A normal bake is never blocked by Magic, one bake runs at a time per baker, and a page that never uses Magic starts no second worker. The engine (`import("@forge/worker/magic")`, its own chunk) and the checks (`checksLoader`, the lazy `checks.json` of the Operations pane) are loaded on the first run. The budget count only grows by the dialog element and the button (`npm run size`); the engine, the checks and the second worker are lazy.
- **Tests**: `controller.test.ts` and the view helpers (`magic-view.ts`) are unit tested in the node environment; `e2e/magic.spec.ts` runs a layered input (Base64 of gzip of Base64) and checks the top candidate, Add to recipe, the replace prompt and Undo, Add first step, Cancel, the empty and no-candidate messages, depth and crib, and axe in the three themes and in the compact layout.

**Registers and return** (WP 6.39 and 6.40; RECIPES.md §3.2, §3.4, §8.4; Recipe JSON v1.1).

- **Recipe pane.** The block menu gains **Register** and **Return** (`BlockKind`, `BLOCK_LABELS`, `defaultBlock`). A new
  register takes the first free name of `value`, `value-2`, `value-3` and so on (`uniqueRegisterName`). A register card is
  titled "Register" followed by its name, holds its children in a list captioned "Computed from a copy of the data", and has an
  editable **Register name** field checked by the pattern of RECIPES.md §3.2. Renaming a register re-points the references to
  it that are in scope, in one undo step, and the announcement gives the count ("Register renamed to <name>. Updated 2
  references to it."). When the new name is already visible, the references are not changed and the announcement says so. A
  return is a one-line card, "Return", with "stop here and output" beside it.
- **Placement.** A Return may go only at the top of the recipe or inside the branches of an `if`. A drop or a move anywhere
  else is refused, and the announcement is `BAD_POSITION_TEXT`. `actions.insertStep` refuses the same placement by throwing a
  `RangeError`, with no change and no history entry. A register may go wherever a step may go.
- **Warnings and errors.** A step after an enabled Return in the same list shows "This step never runs: the Return at step N
  ends the recipe first. Move it above the Return, or remove it." `duplicate-register` and `bad-position` show on the step card
  through the usual step-level issue helper. The texts are those of the issue list in RECIPES.md §3.7 and the placement message above.
- **Parameter form, Value / Register.** Each parameter of an op step and of an op test has a two-button switch, **Value** and
  **Register** (`aria-pressed`, grouped as "Source of <parameter>"). In Register mode the field is a select of the registers in
  scope at the step (`registersInScope`), the value written is `{ "ref": name }`, and the typed field is replaced by the
  select. The help line says the value is checked when the recipe runs. With no register in scope the Register button is
  unavailable and the hint "No register defined before this step." is shown. A reference to a name that is not in scope
  shows "There is no register named "<name>". Add a Register block above this step, or switch this parameter back to a
  value." A `key` parameter that a register feeds keeps its key hint. The switch is offered on op and op-test parameters only.
  The other fields of RECIPES.md §3.4 (fork separators, a subsection pattern, the regex test of an `if`, repeat counts) take
  no reference.
- **Debug panel.** While a bake is paused, the output pane shows the section "Registers at this pause" (`forge-output`). Each
  register that has a value at the pause is a line with its name, its value in the text view that the data uses, and a
  **Show step** button that selects the step that defines it. A secret register (one that feeds a `key` parameter) shows
  `<redacted>` and a note says that it is hidden. The section is absent when the bake is not paused or no register has a
  value. The paused output is not dimmed while paused.
- **Errors.** A parameter error whose value came from a register says "The parameter `<p>` was supplied by register `<r>`."
  The error keeps its code, word and step as before.
- **Share dialog.** When the recipe uses v1.1 (`recipeUsesV11`), the dialog shows one plain-text note above the link: "This
  recipe needs Forge 1.1 or later; older versions show an error." When a register is secret, the same note adds "A register
  takes its key from the input, so a link that includes the input includes the key." No `secret-in-url` warning is raised for
  a reference (RECIPES.md §7.4); the key sentence above is the warning instead.
- **Tests.** The pure helpers are unit tested (`apps/web/src/recipe/registers.ts`, `apps/web/src/params/registers.ts`,
  `apps/web/src/state/recipe-ops.ts`). `apps/web/e2e/register-return.spec.ts` covers keyboard-only add, rename, reorder and
  placement of a return, with axe. `apps/web/e2e/register-recipe-m.spec.ts` runs recipe M (CR131), a pause with the registers
  listed and redacted (CR137), a register error (CR133), the share-dialog notes and the FL dialog, and checks axe at the pause.

**Slots, named tabs and packs** (Recipe JSON v1.2; RECIPES.md §3.2, §3.7, §7, §8.2, §12.9 and Appendix B; the editor design is RELIX-LANES.md, the pack design PACKS.md, the pane designs UI-TOOLKIT.md).

- **Where the work is.** The gestures for slot steps (Lanes view, Tree view, Swap sides, Main line, the operations drawer's Tables group, `fit` through the catalogue's conversions) belong to the work packages of RELIX-LANES.md (RL2 to RL7), and the editor's normal form for slots is `apps/web/src/state/slot-normal.ts` (RECIPES.md §3.2). This section lists only what the format asks of the page.
- **Bake controller.** The controller passes the tabs that the recipe reads **by name**: every tab that `inputNames(recipe)` lists (`input:tab` and `relix:input` steps) goes to `baker.bake(…, { inputs })` under its tab name (`namedInputsOf`, `bake/controller.ts`), and a change to such a tab re-bakes. The main input is not named implicitly (RECIPES.md §8.2). A recipe whose step names a tab that does not exist gets the error of the baker's early check; the output pane and the step card say "This recipe reads the tab "<name>". There is no such tab. Add one with that name, or change the step." (`bakeErrorText`, `bake/format.ts`).
- **Issue texts.** `describeIssue` (`params/issues.ts`) gives plain text for `bad-slot` and `missing-slot` by reason, for `unused-pipe` ("This step has its own lane for every input, so the data from the step above is not used…"), for `pack-not-enabled` ("…belongs to the <pack> pack, which is turned off. Turn the pack on in Packs to use it."), for `relix:recur` outside a `step` lane ("Recur can be used only inside the step lane of Fix or Iterate…") and for a Return in a lane. It is used by the output pane, the share dialog, the link notice and the FL dialog; the validator's own message is the fallback.
- **Share dialog.** When the recipe uses v1.2 (`recipeUsesV12`), the dialog shows one plain-text note above the link: "This recipe needs Forge 1.2 or later; older versions show an error." (for a recipe that uses only v1.1 the note keeps its v1.1 sentence), and a line for each pack that the recipe needs (`packsUsed`). It lists **every tab that the recipe reads** (`inputNames`), each with its name and size and a check box, selected by default, to leave it out (RECIPES.md §7.2: only tabs that a step names are ever carried, and they are in the clear in the link, as the input is), and says when a tab that a step reads is missing. The link carries `n` and `t` accordingly.
- **Opening a link.** A link that carries tabs opens them (`loadDocument` takes `inputName` and `tabs`). A link whose only errors are `pack-not-enabled` is `packs-needed`: the page shows the pack notice, enables the pack on the owner's say-so, re-initialises the baker with the new pack ids and validates again (RECIPES.md §7.3).
- **Per-step schema.** `StepReport.out` and the paused `dataInfo` (RECIPES.md §8.2) give the type badges, the schema column count of a node and the column buttons of an ext field; `StepReport.implicit` shows the lift and the run that the compiler inserted ("table → relation"). A step with no `out` (one that never started or failed) has none.
- **Help dialog.** An example that carries `setup`, `finish` or slot fields shows the steps around the op in plain text (UI-TOOLKIT.md §9.1): **Start with** (the setup steps, each a word with its parameters as text), the op's **Parameters**, one entry for each lane (**Left side**, **Right side**, **Base**, **Loop step**, with a line when the data above enters it), **Input**, **Then** (the finish steps) and **Result**. **Built 2026-12-07 (ex2).** An example with none of these fields shows and behaves as before. **Try it** loads the whole recipe: `exampleSteps` (`help-view.ts`) chains the setup, the op with its lanes and the finish exactly as the vector runner (`runOpVectors`) does, and `planTryIt` puts that in the recipe; the input pane gets the vector's `input` as before. The announcement says "the recipe is now its N steps" for a multi-step example (a one-step example still says "is now the only step"), and the "Replace the recipe?" step names the N steps. **Not built:** an example with `inputs` (named input tabs) is refused by `planTryIt` with a message; no example has them yet. `try-it.guard.test.ts` bakes the recipe Try it builds, for every example of the core `help.json` and of the Relix pack's help fragment, and compares it with the example's expected value.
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

`BakeState`: `status` (`idle | queued | baking | paused | done | failed | cancelled`), `result: BakeResult | null` (the last finished result, kept while the next bake runs), `runningPath`, `paused { path, reason, data } | null`, `progress { done, total } | null`, `elapsedMs`, `stale` (set by the actions when the recipe, input or user words change after a result exists).

Actions (all synchronous; the *only* way to change state):

| Group | Actions |
|---|---|
| catalogue | `setCatalogueLoading()`, `setCatalogue(catalogue)` (revalidates; also used by the console worker to publish a catalogue with user ops), `setCatalogueError(message)` |
| recipe | `setRecipe(recipe)`, `setRecipeName(name)`, `addOp(qname, { listPath?, index? }) → stepPath`, `insertStep(listPath, index, step) → stepPath`, `removeStep(path)`, `moveStep(fromPath, toListPath, toIndexGap)`, `duplicateStep(path)`, `patchStep(path, patch)` (a key set to `undefined` is deleted), `setParam(nodePath, name, value)` (`undefined` clears; works on op steps and on `/steps/n/test`), `undo()`, `redo()`, `loadDocument({ recipe, input?, inputEncoding?, savedId? })` (resets history and `dirty`; when an input is given it also sets the active tab's line ending from the bytes with `inferEol` in `io/codec.ts`, the rule a loaded file gets: the most common ending, a tie or none goes to LF, and utf8 bytes that are not well formed, hex and base64 get LF; without an input the tab's bytes, encoding and line ending are left alone. Nothing new is stored in a link or a saved recipe), `markSaved(id)` |
| inputs | `setInputBytes(id, bytes)`, `setInputEncoding`, `setInputEol`, `setInputName`, `addInput(name?, bytes?) → id`, `closeInput(id)`, `selectInput(id)` |
| bake | `setBake(patch)` |
| settings/theme/layout | `setSetting(key, value)`, `setTheme(pref)` (persists), `setLayout(patch)` (persists), `resetLayout()` |
| ui | `openDialog(id)`, `openOpHelp(qname)`, `closeDialog()`, `setConsoleOpen(bool)`, `setCompact(bool)`, `setCompactTab(pane)`, `selectStep(path \| null)`, `setResolvedTheme(theme)`, `announce(text)` |
| data | `setFavourites(list)`, `toggleFavourite(qname)`, `setUserSource(source)` (clears `user.error`), `setUserError(message \| null)` |

Every recipe-changing action goes through one `commit` that revalidates (`validateRecipe` is the **single source of truth** for validity), records history, marks `doc.dirty` and `bake.stale`.

**Recipe tree paths** (`state/recipe-ops.ts`, pure and tested): a *step path* is an RFC 6901 pointer such as `/steps/1`, `/steps/1/steps/0` (child of a fork/subsection/repeat), `/steps/2/then/0` or `/steps/2/else/1` (branches of an `if`); a *list path* is the array that holds steps (`/steps`, `/steps/1/steps`, `/steps/2/then`, `/steps/2/else`). These are the same pointers that `RecipeIssue.path` and `BakeResult.steps[].path` / `BakeError.path` use, so issues, timings and failing-step highlights map to cards by plain string comparison and prefix. `moveStep`'s `toIndexGap` is the gap index in the target list *before* the move (what an insertion indicator shows); the function fixes up shifted indexes itself. Helpers: `getStep`, `getList`, `splitStepPath`, `childLists(step, path)`, `childPath`, `isWithin`, `countSteps`.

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

Startup (`boot.ts`): theme watcher → `forge-app` → catalogue fetch started in parallel with every `feature.start(ctx)` in the order of `modules.ts` (persist, ops, params, recipe, io, bake, console), failures logged and isolated. **Catalogue ordering rule:** `loadCatalogue(actions, store)` publishes the build-time catalogue only while the store's catalogue is not yet `ready`; a catalogue already published by the console worker (which includes `user:` ops) always wins, and a failed fetch never replaces a ready catalogue with an error. The console worker's `setCatalogue` always replaces whatever is shown (unless its version is identical).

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
6. **Metadata, help, error messages, issue messages, op docs, recipe names, user words and everything from a share URL or storage is rendered as text** (`${text}` bindings, `.textContent`), never through `unsafeHTML`, `innerHTML` or a Markdown renderer. Links the app creates are `href` to same-origin pages only. Untrusted strings never reach `href` (no `javascript:` risk), `src` or `import`.
7. **Downloads and previews** use `blob:` URLs (`img-src ... blob:` is allowed; `<a download href="blob:...">` is navigation of the user's own bytes and is fine). Revoke object URLs after use. Never navigate to or embed user content.
8. **Only same-origin requests** (`connect-src 'self'`): the catalogue, lazy op chunks and workers. There is no analytics, no font, no CDN, no third-party anything. `fetch` is used for the catalogue only; no other app code calls it.
9. **Cross-origin isolation** (`COOP same-origin` + `COEP require-corp`): every subresource must be same-origin or send CORP; there are none. The page is `crossOriginIsolated`, so the bake client uses the shared abort flag (RECIPES §8.5). Do not add `<iframe>`s or third-party images.
10. Storage: `localStorage` for layout and theme only, IndexedDB for data; both wrapped in try/catch. No cookies.
11. `Referrer-Policy: no-referrer`, HSTS and `frame-ancestors 'none'` are set by the host; nothing in the app depends on a referrer or framing.
12. Share links contain the recipe, optionally the input, and any key values **in the clear** (RECIPES §3.4, §7.4). The UI must say so wherever it creates a link or a text form (WP 3.6 dialog, WP 3.3 FL dialog note, WP 3.7 export).

`vite dev` has no CSP (HMR needs inline code) but sends COOP/COEP; the e2e suite is the CSP gate.

---

## 5. User words and the console

### 5.1 Model

- **Console definitions are session-only.** A definition needs a stack-effect header, e.g. `: sq ( n:int -- int ) n n * ;` (a bare `: sq dup * ;` without the header is rejected). The console is an FL REPL (semantics of `packages/lang/scripts/repl.ts`): the session keeps `stack` and `vars`; multi-line `:` definitions are collected until balanced (`openDefinitions`); after a successful line the stack is shown with `.s`.
- **Persistent user words are ONE editable source unit**: `IN: user` followed by definitions, stored as a string in IndexedDB (kv key `user-source`, §3.7 WP) and mirrored in `state.user.source`. It is the only persistent FL source. `user` is the only vocabulary a user unit may define into (the loaders refuse bundled and internal vocabularies with `E_READONLY`).
- Both consumers load the same unit: the **baker** with `baker.init({ vocabs: "all", units: [{ name: "user", source }] })` and the **console worker** with `assembleRuntime(bundle, { units: [{ name: "user", source }] })`. Neither changes the frozen packages.
- **The catalogue including user ops comes from the console worker.** `InitInfo` of the baker carries only `catalogueVersion`, not the catalogue, and its protocol must not be changed. So the console worker builds `buildCatalogue(runtime, { bundleVocabs, warn })` over the assembled runtime and posts it to the page, which calls `actions.setCatalogue(catalogue)`. The operations pane, parameter forms and validation then all see `user:<name>` ops. (A catalogue `version` that differs from the baker's `catalogueVersion` is expected only when the user unit is being reloaded; the controller re-inits the baker on `user.source` changes so they converge.)
- **Promote recipe to word** (verified by experiment): `compileRecipe(recipe, catalogue, { word: "<name>", vocab: "user" })` yields text of the form

  ```
  \ forge-recipe 1
  : <name> ( bytes -- any )
    ...;
  ```

  Insert two lines right after the header line, `  "<doc>" doc` and `  "User recipes" category` (a user word with neither `doc` nor `category` is skipped from the catalogue and a `warn` is issued), append the text to the user unit (which starts with `IN: user`), and `buildCatalogue` then lists `user:<name>` as an op with input `bytes` and output `any`. WP 3.7 owns this (`promote.ts`).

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
- **End to end** (WP 3.9): `@playwright/test` (or the installed `playwright` package with its own runner; chromium only, plus a webkit/firefox smoke if the CI image has them) in `apps/web/e2e/`. The server for e2e is `scripts/serve-prod.mjs`: it serves `apps/web/dist` after `vite build` with **exactly** the production headers of §4 (CSP, COOP, COEP, CORP, `Cache-Control` split) and the CloudFront-style rewrite of `/dir/` to `/dir/index.html`; the Playwright config starts it on port 4783, or on the port in the environment variable `FORGE_E2E_PORT` (set it to a free port when several worktrees run `npm run e2e` at once, because outside CI an already running server on the port is reused, whatever build it serves; CI always starts its own). Where the pinned Playwright browser is not installed, `FORGE_E2E_CHROMIUM` names a Chromium executable to launch instead (the chromium project's `launchOptions.executablePath`); unset, Playwright's own browser is used. Every test fails on any console error, any `securitypolicyviolation` event and any failed request. A dedicated test asserts `crossOriginIsolated === true`.
- **Accessibility**: `@axe-core/playwright` runs on the main page in light, dark and contrast themes, in the wide and compact layouts, with a recipe loaded, with the console open, with a dialog open, with a menu open, and on every static page; zero violations of WCAG 2.2 A/AA rules (`wcag2a`, `wcag2aa`, `wcag21aa`, `wcag22aa` tags). Colour-contrast is checked by axe in all three themes.
- **Gate 3 test** (must exist and pass, keyboard only, no `click()` and no mouse): focus the search (`Alt+1`), type "base64", arrow to an op and press Enter to add it, add `hex:encode`; move to the first step and its parameter fields (`Alt+2`, Tab) and set one; focus the input (`Alt+3`) and type text; the output (`Alt+4`) shows the expected result (assert the exact value from a known vector); open Share (via the top bar buttons with Tab/Enter), copy the link text, close; reload the page at that URL; the same recipe and input are restored and the same output appears.
- **Further e2e cases**: add/reorder/nest/disable/delete a step by keyboard; drag an op with the pointer; an invalid parameter shows an inline error and no bake runs; cancelling a long bake (e.g. `repeat` of 1000); breakpoint and step; file drop as bytes (a binary file round-trips through hex); bad share fragments show an error and do not throw; save, reload, open; promote a recipe to a word and use it from the operations pane; console define-and-use; theme persistence across reload; layout persistence (resize by keyboard, reload); splitter keyboard behaviour; compact layout tabs at 390 px.
- Visual spot checks (screenshots) are for humans, not assertions.

## 7. Bundle budget

Core plus UI shell under **250 kB gzip** (PLAN §6): that is the entry chunk plus its static CSS and the shared chunks needed for first paint, **excluding** the bake and console workers, op primitive chunks and the catalogue JSON, which are separate lazy assets. WP 3.9 adds a check (`scripts/check-size.mjs`) that reads `dist/assets/*` and fails the build above the budget. Measured at WP 3.1: JS 35.6 kB gzip, CSS 1.5 kB gzip, HTML 0.4 kB (the shell, state, `@forge/recipe` and Lit). Each WP should report the delta it adds; large optional features (hex view, markdown-free help, console) are loaded with dynamic `import()` when first used where practical. Do not add runtime dependencies without the orchestrator's agreement.

## 8. Static site pages

Built as Vite multi-page inputs (the shell's `vite.config.ts` reads `vite.pages.ts`, which the pages WP edits). Pretty URLs are directories with an `index.html`. The sources live in `pages/<name>/index.html`; in `vite dev` they are served at `/pages/<name>/` (e.g. `/pages/about/`), and at build time the `flattenPages` plugin in `vite.config.ts` moves `dist/pages/<name>/index.html` to `dist/<name>/index.html` (and `404` to `dist/404.html`), so they are served at `/<name>/` (`/about/`) (CloudFront rewrites `/about/` to `/about/index.html` with a viewer-request function; the e2e server mimics it).

Pages: `/about/`, `/examples/` (section 8.3), `/privacy/`, `/terms/`, `/security/`, `/accessibility/`, and `404.html` (the CloudFront error response for 403/404). Files in `public/` (copied verbatim): `robots.txt`, `sitemap.xml` (the app and the six pages under `https://forge.darkcollective.com/`), `.well-known/security.txt` (RFC 9116: `Contact`, `Expires` within a year, `Preferred-Languages`, `Canonical: https://forge.darkcollective.com/.well-known/security.txt`; the contact is provided by the owner, leave a clearly marked `TODO` for the orchestrator to fill if unknown), `favicon.svg`.

Rules for pages: static HTML with `<link rel="stylesheet">` to the shared tokens and global CSS (`src/styles/tokens.css`, `global.css`, plus `pages.css`), **no JavaScript required** (a tiny module script is allowed only to apply the stored theme: import the same `data-theme` logic from `src/state/theme.ts`, no inline script), a skip link, one `<h1>`, landmarks (`header`, `main`, `footer`), the same top navigation (Forge home, Operations, About, Privacy, Terms, Security, Accessibility) and theme following the system or the stored preference, readable at 320 px and in the contrast theme. Content: plain, accurate statements that match the architecture (Forge runs entirely in your browser; nothing you type or load is sent anywhere; no cookies, no analytics, no third-party requests; what is stored locally (layout, theme, favourites, saved recipes, user words) and how to clear it; links contain recipe, optional input and key values in the clear; the security model of PLAN §5 and headers of §10 in user terms and how to report a vulnerability; the accessibility conformance goal (WCAG 2.2 AA), known limitations and a contact; terms: Apache-2.0 software, provided as is, no warranty, do not rely on it for protecting real secrets, acceptable use). Legal wording is a draft for the owner to review. All pages carry a `<meta name="description">` and a canonical link to `https://forge.darkcollective.com/<page>/`.

### 8.2 Operation reference pages (`/ops/`)

Every operation has a static reference page and there is an index of all of them: `/ops/` and `/ops/<vocab>/<name>/` (461 operations, 462 pages). They exist so an operation has a URL to link to and a search can find it. They are **generated at build time** from `@forge/ops/catalogue.json` and `@forge/ops/help.json`; nothing is hand-written or committed per operation.

**Content of an operation page:** the qualified name (the one `<h1>`), category, input and output types, "Use this when", the description, the stack effect, parameters (type, default or required, constraint in words, options with their help where `optionDocs` has it, doc), each example (title, note, parameters, input, expected result or error, source) with an **Open in Forge** link, the inverse and "see also" operations as links to their pages, aliases, and the external links (https only, `rel="noopener noreferrer"`, each labelled as an external site with its host). The description meta is the use-when line; the canonical link is `https://forge.darkcollective.com/ops/<vocab>/<name>/`.

**Pack words (xl1).** The words of the Relix pack have pages too, `/ops/relix/<word>/` (65 words, so 542 pages with the 476 core operations), built the same way: `vite.reference.ts` reads the pack's `dist/catalogue.json` and `dist/help.json` (written by the pack build, which `npm run build` runs first) and `build.ts` merges them into the core catalogue and help as the app does with the pack on (`withPacks`: the core version, as PACKS.md decision PK9 has it, so a share link pins the same catalogue the app uses). The pages are in the index, in categories of their own (`Relix: rows`, `Relix: windows` and so on), and in the sitemap, and an example's **Open in Forge** link opens the recipe with the pack's words; the app then offers to turn the pack on (`e2e/reference-relix-packs.spec.ts` follows it). Each page of a word that has a page in the Relix reference ends with a **Relix reference** section: one external link for each reference page of the word (`words` in `packs/relix/gen/relix-reference.json`; the label is the page's Name line), `rel="noopener noreferrer"`, https only, each named as an external site with its host, and the version of the reference (relix-core) the pages are from. The address is `relixReferenceUrl(docKey)` in `src/pages/relix-links.ts`: `https://relix.darkcollective.com/reference/` and the key with its trailing `.md` written `.html` (`operators/rolling.md` gives `.../reference/operators/rolling.html`); the help dialog uses the same function. A word with no page in the reference (the hand-written sources and the terminals: 13 of the 65) has no such section. The section is added by `build.ts` after the page is filled in, so the pack's data never reaches `render.ts`. The dialog's **Reference page** link was already shown for every bundled op, the pack's included; for a Relix word whose pages are loaded it now has beside it a **Relix reference** link for each page (a new tab, `rel="noopener noreferrer"`, outside the plain-text section, which still holds no link).

**Open in Forge** is a plain same-origin link to `/#<share fragment>`. The fragment is built at generation time by the app's own `planTryIt` (the recipe and input that the help dialog's Try it loads, with an example's setup, finish and lanes since ex2; no core example has them, so no reference page's link changed) and `encodeShare` from `@forge/recipe`, pinned against the same catalogue, so the app needs no new code to open it; `e2e/reference.spec.ts` follows the link and checks the output. An example too large to put in a link says so instead of linking. A link carries the input's bytes and encoding exactly but no line-ending setting; opening it infers one from the bytes (`actions.loadDocument`, see Input below), so a CR LF example opened from a page shows CR LF, as Try it does, and an edit keeps the line breaks. `e2e/reference.spec.ts` asserts the Line ending control, and `pages/build.test.ts` pins that the link itself carries no such field.

**URLs.** `slugSegment` (`src/pages/slug.ts`) is applied to the vocabulary and to the name: `a-z`, `0-9` and `-` stay; every other character (upper case, `.`, `/`, `>`, `?`, `+`, `*`, `%`, space, any non-ASCII) becomes `_<hex code point>_`; an empty segment is `_`. It is injective (`_` appears only in escapes, so a slug decodes uniquely; `unslugSegment` is the inverse and the tests round-trip it), produces no dot (CloudFront's directory rewrite treats a last segment with a dot as a file) and nothing that needs percent-encoding. Every real operation name today is already made of `a-z`, `0-9` and `-` (the catalogue has no `>`, `?`, `+`, `*`, `/` or upper case in a name or vocabulary), so every real URL is just `/ops/<vocab>/<name>/`; `Zip>x` would be `_5a_ip_3e_x`. The build fails if two operations would share a URL.

**Index.** One page, `/ops/`, with the operations grouped by category (alphabetical, 34 groups: the 23 of the core operations and the 11 `Relix: …` groups of the pack's words), each with its use-when line, and a jump list of categories at the top. Not a page per category: the whole index is 118 kB (about 20 kB gzip), one line per operation, it can be searched with the browser's find and read straight down, and a category page would add 22 more URLs for little gain.

**Build design.** `pages/ops/template/index.html` is a Vite entry (not served) that holds the shared head (tokens, global, pages and reference CSS, the theme module) and two markers. The build hashes its assets; `flattenPages` then calls `writeReferencePages` (`vite.reference.ts`) in the same `closeBundle`, which fills the built template for every page with `src/pages/build.ts`, writes `dist/ops/**/index.html`, appends the pages to `dist/sitemap.xml` (the entries of `public/sitemap.xml` are kept) and removes the template, so the order is explicit. Why not 462 Vite HTML entries: slower, and each would be processed for nothing. Why not a separate script: it would need the hashed asset names anyway. In `vite dev`, a middleware serves `/ops/...` from memory through `transformIndexHtml`. The pages are not part of the app bundle (`npm run size` reads only `dist/index.html`'s entry; `src/pages/slug.ts` is the only module the app imports, for the help dialog's Reference page link, which is shown for every bundled op and not for a user word, `hasReferencePage`). Output is deterministic: no clock, no randomness, a fixed order. Hosting needs no change: `infra/cf_function.js` rewrites any `/x/y/` to `/x/y/index.html`, and `serve-prod.mjs` does the same.

**Escaping.** All data goes through the `h` template tag (`src/pages/html.ts`), which escapes every interpolated value; markup can only come from another `h`, never from a string. The template is filled by slicing, so `$&` in data is never interpreted. Unit tests push hostile strings through every field.

### 8.3 Examples (`/examples/` and `/examples/<slug>/`)

Static pages with worked examples of Forge, alone and with its packs. `/examples/` is an index with one card per example (the title as a link, a one-line summary, a tag **Forge** or **Forge + Relix**, and the operations it uses). `/examples/<slug>/` is the page of one example: the input (the main input and each named tab, as a few rows, an excerpt of text or a hex dump), the steps, the operations used, the result (a table, or text or a hex dump for byte output), the Relix text when the recipe has Relix steps, an **Open in Forge** link and a note that the link carries the sample data in the clear. The pages are in the header and footer of every static page and of the reference pages, and in `public/sitemap.xml`.

**Design: one directory per example, one template, generated pages.** An example is a directory `pages/examples/<slug>/`; nothing else in the repository names it. Its files:

| File | What it is | Who writes it |
| --- | --- | --- |
| `example.json` | title, summary, optional meta description, `order`, `tags` (`["Forge"]` or `["Forge", "Relix"]`), the main `input` and the named `tabs` (file, `format` of `ndjson`, `csv`, `text` or `hex`, optional `limit` and `caption`), and the `result` (`view` of `table`, `text` or `hex`, and its caption) | the author |
| `recipe.json` | the recipe | the author |
| the tab files | the sample data named by `example.json` | the author |
| `prose.html` | trusted markup in the sections `intro`, `inputs`, `steps`, `result` and (for Relix) `relix`, each started by a line `<!--prose:NAME-->` | the author |
| `result.json` | what the recipe bakes to: a table (`columns`, `rows`) or bytes (`hex`, `text`) | the refresh (a real bake) |
| `relix.txt` | the text of **View as text > Relix** | the refresh (the pack's viewer), only for Relix recipes |
| `index.html` | the page | the refresh |

`pages/examples/template.html` holds the head, header and footer, with three markers (`<!--forge:head-->`, `<!--forge:main-->` and the value of the `aria-current` attribute). `src/pages/examples-page.ts` (pure: strings in, strings out) makes the `<main>` of an example page and of the index from the files, and `src/pages/examples-fs.ts` (Node only, no imports from the app) reads and checks the directories; the build config, the unit test and the end-to-end specs all use it, so none of them has a list of examples. `vite.pages.ts` makes one Vite entry `examples/<slug>` per directory that has an `example.json`, and the flatten plugin of `vite.config.ts` moves `dist/pages/examples/<slug>/` to `dist/examples/<slug>/` like the other pages.

*Why generate and commit the pages, and not generate them in the build?* The result and the Relix text need a real engine run (the pack's worker and the Relix engine), which the page build must not depend on, and the generated pages must be Vite HTML entries (hashed styles, the theme module) on disk, which a build-time plugin in `vite.config.ts` would have to fake. So the engine runs happen in the refresh, and everything the refresh writes is committed and checked by a test, as the first version of this page did for its five parts. The result is the same as a build-time template: one template, no hand-maintained HTML, a page that needs no script (only the theme module) and holds no inline script or style, so the CSP of section 4 holds. Each generated file is run through the repository's formatter, so `npm run lint` passes on it as written.

**Escaping.** Everything that is data (titles, tab contents, results, operation names, the Relix text) goes through `escapeText`. The only unescaped markup is `prose.html`, which the repository's authors write; the test refuses scripts, styles, event handlers, `javascript:` and form or link elements in it.

**Links to the reference.** Each page lists the operations it uses: the steps of the recipe, lanes included, and every `fl.<vocab>.<name>` that Relix text calls (an underscore in the call is a hyphen in the name, as in RELIX.md section 6.2: `fl.datetime.from_unix` is `datetime:from-unix`). Each is linked to its reference page `/ops/<vocab>/<name>/` (`slugSegment` of `src/pages/slug.ts`). Each `relix:` word that has an entry in `words` of `packs/relix/gen/relix-reference.json` is also linked to the Relix website, `https://relix.darkcollective.com/reference/` plus the doc key with `.md` changed to `.html`, as an external link: `rel="noopener noreferrer"`, followed by "(external site: relix.darkcollective.com)". A Relix word without an entry (`relix:input`) has only its Forge page. A name that is not in the catalogue fails the test.

**The link.** `encodeShare` of `@forge/recipe` with the main input, the tabs and the recipe, against the core catalogue for a Forge-only example and the core catalogue merged with the Relix pack's fragment for an example with Relix steps (what the app uses with the pack on, `src/pages/examples.ts`). A Forge-only example never makes the app offer a pack.

**Kept current by a test.** `src/pages/examples.test.ts` finds every example directory, bakes each recipe in Node (with the Relix pack's worker only for a recipe that has Relix steps), asks the pack's viewer for the Relix text, and checks that `result.json`, `relix.txt`, `index.html` and the index page are what the files and these runs give, that the tags agree with the recipe, that every operation and Relix word is linked as above, that the page has one `h1`, its canonical link and no script of its own, that the link opens the same recipe, input and tabs (compared by what it opens, not byte by byte, because compressed bytes depend on the zlib version), and that the build has an entry and the sitemap a line for each page. To write what a change needs (after `npm run build`, which the pack's worker and the catalogues come from): `FORGE_EXAMPLES_WRITE=1 npx vitest run --project web examples`, then run the test again without the variable. The refresh also writes the index and the sitemap lines. It keeps a link that still opens the same thing, so a refresh does not change bytes for no reason. The tests need Node 22 or later (the repository's engines), as the Relix engine does not run in Node 20.

**End to end.** `e2e/examples-packs.spec.ts` (project `packs`) has no list of examples. It checks that the index has a card for each directory, and for each example: the page from its card, **Open in Forge**, the offer to turn the pack on (only for an example with Relix steps; a Forge-only one must not get an offer), the tabs, the cards (one per step, lanes included), the bake and the result (the grid cells of a table, the text of the output otherwise). It runs axe on the index and on every example in the three themes and checks 320 px. `e2e/pages.spec.ts`, `e2e/a11y.spec.ts` and `e2e/reference.spec.ts` (the sitemap count) take the pages from the same directories.

**Adding an example.** Checklist, with no code change:

1. Make `pages/examples/<slug>/` (the slug is `a-z`, `0-9` and `-`).
2. Write `recipe.json`. For Relix steps use the Relix pack's words; call Forge words from Relix as `fl.<vocab>.<name>`.
3. Add the sample data: one file per tab (made-up data only: the link carries it in the clear), and a main input if the recipe reads it. Keep each file small enough for a share link.
4. Write `example.json`: `title` (a question or a task), a one-line `summary`, `order` (the index sorts by it, then by slug; the first two are 10 and 20), `tags` (`["Forge"]`, or `["Forge", "Relix"]` exactly when the recipe has `relix:` steps), `tabs` and `input` with their `format` (a table format for ndjson or csv, `text` for an excerpt, `hex` for binary), and `result.view` with its caption. The recipe ends on whatever value it ends on, with no step added to make bytes: a Relix table is `table`; a str, int, number or bool is `text` (the output pane shows its text); bytes are `text` when they are UTF-8 and you want to show them as text, and `hex` when you want the hex view. The test writes a str, int, number or bool to `result.json` as the UTF-8 bytes of its text, and the end-to-end spec compares what the pane shows for the type (the grid, the text, or the hex view after switching to **Hex**).
5. Write `prose.html`: `intro` (the question), `inputs` (what each tab is), `steps` (an ordered list, one item per step, in `<ol class="steps">`), `result` (what to see in the result) and, for a Relix recipe, `relix` (what the Relix text shows). Plain markup, no scripts, styles or handlers, no links to operations (the page lists them for you). Data files must not have an extension that `.gitignore` drops (`*.log`): name them `.txt`.
6. Run `npm run build`, then `FORGE_EXAMPLES_WRITE=1 npx vitest run --project web examples`, then `npx vitest run --project web examples` again. Read the generated `index.html` (open it with `npm run dev -w @forge/web`, at `/pages/examples/<slug>/`).
7. Run `npm run lint && npm run typecheck && npm test && npm run build && npm run size && npm run e2e && npm run e2e:packs` (after `npm run build:internal -w @forge/web` for the last one). Nothing else needs a change: the index, the build entry, the sitemap and the specs follow from the directory.
8. Commit the whole directory, `result.json`, `relix.txt` and `index.html` included, and `pages/examples/index.html` and `public/sitemap.xml`, which the refresh rewrote.

