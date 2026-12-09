# Contributing

Thanks for improving Winemaker! The most community-friendly contribution is
adding or correcting a strain in the built-in yeast reference. This document
explains how to do that with a single pull request, without touching code.

## Adding or fixing a strain in the built-in reference

The built-in list of yeast strains lives in one data file:

```
src/main/catalogs/data/yeast-strains.json
```

Each record looks like this:

```json
{
  "id": "lalvin-ec-1118",
  "name": "EC-1118",
  "producer": "Lalvin",
  "type": "wine-red",
  "tempMinC": 10,
  "tempMaxC": 30,
  "alcoholTolerancePct": 18
}
```

Rules:

- `id` — a slug of lowercase latin letters, digits and hyphens. Convention:
  `producer-name` (`lalvin-ec-1118`, `wyeast-4766-cider`). It is the primary
  key used to update existing entries on app update — never renumber or
  rename ids of existing records.
- `type` — one of `wine-white`, `wine-red`, `cider`, `mead`, `berry-fruit`,
  `other`. Take values from the manufacturer's technical data sheet.
- `tempMinC` / `tempMaxC` — the manufacturer's recommended fermentation
  range in °C; `tempMinC` must not exceed `tempMaxC`.
- `alcoholTolerancePct` — the manufacturer's alcohol tolerance in % ABV.
- Take values from the producer's tech cards and cite the source in the pull
  request description when it is not an obvious official page.

What the automated check validates (it runs in CI on every pull request, and
locally as part of `npm test`):

- every record passes the schema; unexpected extra fields are rejected;
- ids are unique, and producer+name pairs are unique;
- `tempMinC <= tempMaxC`;
- values are within plausible physical ranges;
- the list contains exactly 60 records (47 red-wine, 2 white-wine, 7 cider,
  4 mead) — when you add a strain, update this count expectation in
  `tests/yeast-strains-data.test.ts` in the same pull request.

### Workflow

1. Fork the repository / create a branch.
2. Edit `src/main/catalogs/data/yeast-strains.json`.
3. If you added or removed records, adjust the count assertion in
   `tests/yeast-strains-data.test.ts`.
4. Run the checks locally (see below) and commit.
5. Open a pull request. CI runs `npm test` and `npm run typecheck`; the data
   test rejects invalid records, so no reviewer needs to check them by hand.

Fixing an existing entry (for example, a corrected temperature range) is the
same workflow — just edit the record in place, keeping its `id`.

## Running tests locally

```sh
npm ci
npm test          # unit tests (vitest), including the strain data check
npm run typecheck # TypeScript, both processes
```

Nothing else is required to validate a data-file change.

## Contributions that are not the strain list

Everything else — features, refactoring, UI — goes through the OpenSpec
planning workflow of this repository. Please open an issue first to discuss
the change before writing code for it.
