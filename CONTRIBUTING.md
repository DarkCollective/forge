# Contributing

- Use Node 22 (`.nvmrc`) and npm workspaces: `npm install`.
- Before opening a PR run `npm run lint`, `npm run typecheck`, `npm test` and `npm run build`.
- Format code with `npm run format`.
- Commits must not include AI/tool attribution trailers (no `Co-Authored-By` lines for bots or assistants).

## Licence headers

- New source files must start with the Apache 2.0 licence header used in the existing files (copyright line and the "Licensed under the Apache License, Version 2.0" block).

## Packs from forge-packs

Some packs live in the separate `DarkCollective/forge-packs` repository. `forge-packs.lock.json` pins the repository, a commit and the pack ids taken from it. `node scripts/fetch-packs.mjs` (`npm run packs:fetch`) copies those packs into `packs/<id>`; the copies are git-ignored (via a generated `packs/.gitignore`) and never overwrite tracked packs such as `demo` and `relix`.

- Run `npm run packs:fetch` before `npm ci` / `npm install` (CI does): `package-lock.json` lists the copies as workspaces. `npm run packs:fetch:check` fails if a copy is missing or stale.
- While the repository is private, set `FORGE_PACKS_TOKEN` (or `GITHUB_TOKEN`) to a token that can read it.
- For development, `node scripts/fetch-packs.mjs --local ../forge-packs` copies from a local working copy instead (skipping `node_modules` and `dist`); re-run it after each change.
- To bump the pin: push to forge-packs, set `commit` (and `packs`, when adding or removing one) in `forge-packs.lock.json`, run `npm run packs:fetch && npm install`, and commit the pin with the regenerated `package-lock.json`.
