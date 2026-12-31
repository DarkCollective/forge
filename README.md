# Forge

Forge is a browser-only toolkit for codes, ciphers, exact maths and tables, live at
[forge.darkcollective.com](https://forge.darkcollective.com/). You build a pipeline from operations, or work line by
line in a console that is also a stack calculator. Nothing you type or open is sent anywhere.

Its core is FL, a Forth-like language with an interpreter in TypeScript. Every operation is a word in FL, and so is
every pipeline.

## Layout

- `packages/lang` (`@forge/lang`) - the language: reader, compiler, interpreter and core vocabularies.
- `packages/ops` (`@forge/ops`) - the core operations, as `.fth` files in `vocab/` over small TypeScript primitives, each
  with test vectors, and the store of named variables that a run sees.
- `packages/recipe` (`@forge/recipe`) - the pipeline format: schema, validation, compiler to FL, and share links.
- `packages/packs` (`@forge/packs`) - pack manifests and loading.
- `packages/worker` (`@forge/worker`) - runs pipelines in a Web Worker, with limits and cancellation.
- `packs/` - optional packs, off by default. `math`, `qty`, `symbolic` and `relix` live here. The others are copied from
  [forge-packs](https://github.com/DarkCollective/forge-packs) at the commit in `forge-packs.lock.json`.
- `apps/web` (`@forge/web`) - the Vite and Lit app and the static pages; builds to `dist/`.
- `infra` - the hosting. A push to `main` that passes CI is deployed.

## Scripts

- `npm run packs:fetch` - copy the packs of forge-packs; run it before `npm ci`.
- `npm run dev` - start the web app dev server.
- `npm run build` - build all workspaces.
- `npm test` - run all unit tests (Vitest).
- `npm run e2e` - run the browser tests (Playwright) against the build.
- `npm run lint` - ESLint and Prettier check.
- `npm run format` - format with Prettier.
- `npm run typecheck` - type-check all workspaces.

## Documentation

- For users: the [calculator page](https://forge.darkcollective.com/calculator/), the
  [operation reference](https://forge.darkcollective.com/ops/), the
  [examples](https://forge.darkcollective.com/examples/) and the
  [packs and their guides](https://forge.darkcollective.com/packs/).
- For contributors: [CONTRIBUTING.md](CONTRIBUTING.md), the plan and its decisions ([PLAN.md](docs/PLAN.md)), the language
  ([LANGUAGE.md](docs/LANGUAGE.md)), the pipeline format ([RECIPES.md](docs/RECIPES.md)), the app ([UI.md](docs/UI.md)),
  packs ([PACKS.md](docs/PACKS.md)), the maths ([MATH.md](docs/MATH.md)) and Relix ([RELIX.md](docs/RELIX.md)).
