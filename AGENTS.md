# AGENTS.md

Instructions for coding agents working in this repository.

Requirements live in `openspec/specs/` — one spec per capability — and are the single source of truth. This file does not repeat them. It holds what the specs do not: who the product is for, where its boundaries lie, the architectural rules, and how to work in the repo. Read the spec of every capability you are about to change.

## What Winemaker is

A local-first desktop assistant for home winemakers and mead makers. Home fermentation is a long process of measurements and timely decisions: when to rack off the lees, whether to add nutrients, whether fermentation is done. The information behind those decisions is scattered and lost. Readings go into a notebook or a spreadsheet without structure. Instrument readings are used as they are, although both the refractometer and the hydrometer drift once fermentation starts. Notes are not linked to numbers. Existing tools are built for brewing or push the user into a cloud account. Seasons of experience therefore bring no compound value: mistakes repeat and good batches cannot be reproduced.

Winemaker answers this with one batch journal:

- **Structure.** Measurements, operations and notes share a single timeline per batch.
- **Accuracy.** Instrument readings are corrected — hydrometer temperature and calibration offset, the must correction factor, the refractometer model — before anything is calculated.
- **Reproducibility.** An archive of complete batch histories lets the user repeat a good result or explain a failure next season.
- **Guidance for beginners.** A glossary and hints explain why each parameter matters.

### Audience

- **Primary: the advanced home winemaker.** Runs 2–10 batches a season, owns a refractometer and/or a hydrometer, understands OG, FG and pH. They know that readings drift and expect the app to account for it, not to draw a pretty chart.
- **Secondary: the beginner.** First or second batch, does not know the terms and will not read theory first. Needs the glossary, clear hints and a step-by-step path, and must not be scared off before the second batch.

Both value privacy and owning their data: the app works fully offline, with no account and no cloud.

## Boundaries

### Out of scope

Never add these as a side effect of other work. Each needs an explicit decision by the maintainer.

- Cloud synchronisation, accounts, telemetry. Data stays on the user's computer; moving between machines is export and import of a file.
- Mobile or web versions. Desktop only, cross-platform.
- Recipes and must calculation. The app records what has been started; it does not plan a must.
- Inventory and purchasing: vessels, equipment, fruit, sugar.
- Process automation: sensors, pumps, thermostats, "smart" vessels. Measurements are entered by hand.
- Commercial accounting: cost, batches for sale, taxes, regulation.
- Integrations with external services: importing from other apps, publishing results, sharing between users.

### Deferred candidates

Not part of the current version:

- Importing data from other diaries (spreadsheets, CSV); there is export only.
- Batch reports as a PDF summary; the UI models a loading state, report generation is not included.
- Comparing several batches on one chart.
- Several beverage types on one strain; universal strains belong to one group for now, classification is refined in the data file.

### How to decide

- Check every new capability against the core: **accurate measurements, honest calculations, reproducible batches**. Whatever does not serve these three goes to the deferred list.
- Any deviation from the out-of-scope list is a separate, conscious decision, never something that "just happened" while implementing something else.
- Domain formulas and calculation rules — sugar, ABV, correction models, category boundaries — are the maintainer's decisions recorded in the specs. Do not change or "improve" them on your own; raise the question instead.

## Architecture

Electron with electron-vite, TypeScript throughout, a React renderer, SQLite.

**Processes**

- The renderer is thin: React plus a small zustand store. It has no access to Node APIs (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`). Never introduce `remote`-style access.
- Services, database access and all work on user data live in the Main process.
- Renderer and Main talk only through the typed IPC bridge: `invoke`/`handle` for requests, `send`/`on` only for push events from the backend.
- Request and response contracts with their zod schemas are declared once in `src/shared/ipc/contracts.ts` and validated at both ends. The client (`src/shared/ipc/client.ts`) and the Main handlers (`src/main/ipc/register.ts`) derive from them. A new channel is a new contract, never an ad-hoc `ipcRenderer` call. Every `invoke` returns a normalized envelope; pass `timeoutMs` for slow operations.
- Push events are typed contracts in `src/shared/events/events.ts`. No raw `ipcRenderer.on` elsewhere.
- Heavy computation belongs in a utility process, with its MessagePort protocol declared in `src/shared/utility/` (the process itself in `src/utility/`).

**Calculations**

- Pure functions in `src/shared/calculations/`. They stay free of Electron and I/O so they are unit-tested without Electron.

**Data**

- SQLite through better-sqlite3 and Drizzle, repository modules under `src/main/`, schema in `src/main/db/schema.ts`.
- Schema changes are hand-written SQL migrations in `drizzle/` with an entry in `drizzle/meta/_journal.json` and a snapshot. Data-only migrations need the journal entry and the snapshot too.
- WAL mode, foreign keys on, timestamps in UTC.
- The database is backed up automatically; a backup is taken before migrations run.
- A `SingleInstance` lock. The app never needs network access.

**Builds**

- CI (`.github/workflows/ci.yml`) runs tests and typechecks and builds Windows NSIS, macOS zips (arm64 and x64), Linux deb and tar.gz. On `v*` tags the artifacts are attached to a GitHub Release.

## Where things live

| Path | Contents |
|---|---|
| `openspec/specs/` | Requirements, 14 capabilities, Russian |
| `openspec/changes/` | Active changes; `archive/` holds finished ones with design and tasks |
| `src/shared/` | Code shared by processes: calculations, IPC contracts, events, i18n catalogs, time |
| `src/main/`, `src/preload/`, `src/renderer/`, `src/utility/` | Main process, context bridge, UI, utility process |
| `src/shared/i18n/locales/ru/`, `en/` | UI strings and in-app help texts |
| `src/main/catalogs/data/yeast-strains.json` | Built-in yeast strains (see CONTRIBUTING.md) |
| `tests/` | vitest suites, run without Electron |
| `drizzle/` | SQL migrations and metadata |

## Working rules

- **Language.** Specs, code comments and test names are Russian; normative sentences use «Система ДОЛЖНА (SHALL)». Contributor-facing documents — README, CONTRIBUTING, CHANGELOG, release notes, this file — are English. Every UI string exists in both the `ru` and the `en` catalog; the i18n test checks parity.
- **Spec-driven changes.** A change in behaviour goes through an OpenSpec change in `openspec/changes/<name>/`: proposal, design, spec deltas, tasks. Create the feature branch before the first OpenSpec write. There are no separate design documents — `docs/` holds only README screenshots — so do not recreate them: requirements go to the specs, contributor guidance to this file or to CONTRIBUTING.md.
- **Deltas.** A MODIFIED block replaces the whole requirement and must carry every existing scenario. Requirement text stays under 500 characters. Before finishing run `openspec validate <change> --strict`; after syncing deltas into `openspec/specs/` run `openspec validate --specs --strict`. Sync and archive travel in the same pull request as the implementation.
- **Branches.** `main` is the released state. `rc` is the integration branch for the upcoming release: cut feature branches from `rc` and open pull requests against it. Never push to `main` or `rc` directly, and never merge `rc` into `main` unless the maintainer asks. Pull requests are squash-merged and the branch deleted once CI is green.
- **Checks.** `npm test` and `npm run typecheck` (two tsconfigs, node and web) must pass. There is no linter; match the surrounding style. `npm run dev` starts the app; `npm run dist:mac`, `dist:win` and `dist:linux` package it.
- **UI.** The interface is shadcn/ui on Base UI primitives with Tailwind CSS utilities and Lucide icons (see CONTRIBUTING.md → "UI components"). Generic components (dialogs, selects, menus, tooltips, tabs) come from `src/renderer/src/components/ui/` — CLI-generated, never edited by hand. Application components live in `src/renderer/src/components/`. Styles are Tailwind utilities only; `styles/globals.css` holds the theme tokens and the base layer and nothing else. Every icon-only button carries an accessible name from the translation catalogs. Base UI selects position their popup in a portal, so it opens on the correct monitor. Density is always shown in both units and strength always with its unit.
- **Data safety.** The user's database is their real journal. Never open or modify a live database from tooling; diagnose on a copy. A migration that drops data gets a note in the CHANGELOG.
