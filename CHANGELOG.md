# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.3.0] — 2026-12-11

### Added

- Built-in yeast reference: 60 popular strains for wine, cider and mead with the manufacturer's temperature ranges and alcohol tolerance. Built-in entries are read-only; your own strains stay editable and are never merged with built-in ones. The list lives in a data file that can be extended by a pull request — an automated check validates every record (see CONTRIBUTING.md). On app update, added or corrected built-in entries are applied by id.
- Beverage type for batches and strains — one shared list: white wine, red wine, cider, mead, berry/fruit, other. Every batch must have a type; existing batches open as red wine and the type can be changed in the card. Yeast strain selection is a searchable list with matching-type strains first; any strain can be chosen regardless of type.
- Batch targets: desired ABV (any type) and sweetness profile (wine only: dry, semi-dry, semi-sweet, sweet), with a feasibility check and two progress bars — toward the desired ABV and toward the sweetness profile.
- Fermentation guidance: warnings when the temperature leaves the strains' comfortable range, when ABV approaches the strain tolerance limit (from 90 %, exceeded from 100 %), when the starting pH or starting gravity is outside the recommended range (with the safe maximum density shown), and when mixed strains have no common temperature range. Warnings are computed on the fly — in the measurement form before saving, in a "Needs attention" block on the batch card, and as a badge in the batch list. For each measurement, only strains added on or before its date are considered.
- "Add yeast" as a journal action: a yeast entry with strain, dose and date can be added from the batch timeline, and yeast and addition entries can be edited and deleted (previously dead buttons).
- Batch card editing: title, raw material, volume, beverage type, sweetness profile and desired ABV (starting parameters and the start date are never editable; archived batches are read-only).
- Help: the residual-sugar formula with its accuracy note, the ABV potential and safe starting density, plus glossary entries for alcohol tolerance and sweetness profile.
- AGENTS.md: instructions for coding agents — the audience, the scope boundaries, the architecture rules and the working rules, moved from the removed design notes.
- Batch metric charts: the density chart is joined by ABV (% ABV), sugar (g/L), temperature and acidity (pH), picked with a select above the chart; the choice is remembered between launches. ABV and sugar are derived per measurement point by the same calculations the batch card uses, from corrected values only. Each metric has its own empty state when there is no data yet.

### Changed

- The interface is rebuilt on shadcn/ui (Base UI primitives), Tailwind CSS and Lucide icons. Behavior, layout and the color palette are unchanged: the same screens, dialogs, keyboard paths and themes, now with the standard component set a new developer recognizes. Batch creation and the instrument and strain forms open in dialogs like every other form in the app. The delete and other destructive actions use the standard soft destructive style instead of solid red.
- The density chart is rebuilt on the standard shadcn `Chart` (Recharts): the corrected line with a gradient fill, the raw readings as a muted dashed line, instrument markers by shape, a point tooltip with both density units (the working unit first, following the setting), and keyboard navigation — arrow keys move the active point, Enter opens the measurement card. The chart follows the density unit setting (SG or °Bx).
- **BREAKING**: the free-text "Style" field is removed together with its data; use the beverage type and the sweetness profile instead. The export format version is bumped to 2 (exports no longer contain `style` and carry the new fields).
- **BREAKING**: residual sugar is estimated by a new formula — `(SG − base) × 2600` with a linear dry base depending on the current ABV. Values in the list and the card change; dry wines now correctly read ≈ 0–10 g/L instead of 36–43 g/L. The dry/semi-dry boundary is within the method error; see the in-app help.
- **BREAKING**: the degree of fermentation ("Attenuation") is now sugar-based — `(starting sugar − residual sugar) / starting sugar` — and never exceeds 100 %. 100 % means exactly "dry" (0 g/L). Previously the apparent attenuation by density could read above 100 % for a dry drink (for example 111 % for a dry cider): the batch list showed it unclamped while the card capped it.
- **BREAKING**: on migration, all existing batches and own strains get the type "red wine".
- The current ABV is a single number everywhere — the batch list now matches the batch card: the Novotný model for refractometer measurements, Hall otherwise.

### Removed

- Design notes `docs/vision.md` and `docs/refractometer.md`. The functional requirements and formulas are captured by the OpenSpec specs and the in-app help, and code comments now point to the specs. The audience, the scope boundaries and the architecture rules moved to AGENTS.md; the success criteria of the vision remain in the git history (`git show main:docs/vision.md`).
- The hand-written interface layer: the custom `Modal`, `Select`, `StrainPicker` and `Term` primitives and the hand-rolled stylesheets (`base.css`, `themes.css`). Replaced by shadcn/ui components, Tailwind utilities and the theme tokens in `styles/globals.css`.

## [0.2.0] — 2026-11-27

### Added

- English interface. The language is selected in Settings — "System default", Русский or English — with instant switching and no restart. Until an explicit choice is made, the interface follows the operating system language (Russian systems get Russian, everything else gets English).
- The native application menu is localized too and rebuilds when the language changes.
- Help content — the winemaking glossary and the formula explanations — is available in both languages.
- README in English and Russian, screenshots of the main screen in both languages, the MIT license, and this changelog.

### Changed

- The correction trace stored with every measurement now keeps machine codes with parameters next to the human-readable text, so the trace is always rendered in the current interface language. The saved text stays in exports and keeps them readable without the app; measurements recorded before this change still show their stored text.
- Validation and domain error messages are localized to the interface language.
- Unit labels are part of localization: strength is shown as "% ABV" in English and «% об.» in Russian.
- Primary actions in dialogs and forms are filled with the accent color, destructive buttons are filled red, and the measurement save button simply reads "Save" (Enter still saves).

### Fixed

- "Delete…" on an open batch card did nothing — the confirmation dialog never appeared.
- Inputs inside modal dialogs lost the application styling and rendered with system defaults.

## [0.1.0] — 2026-11-26

First MVP release: a fully local winemaking assistant for Windows, macOS and Linux. Your data never leaves your machine.

### Added

**Batch management**

- Batches with a status lifecycle: Fermenting → Finishing fermentation → Aging → Bottling → Archived, with a full status history.
- Starting parameters: raw gravity reading, OG always computed and stored in SG (dual-unit display, SG + °Bx), pH, must temperature, volume, start date.
- Yeast and starting additions come only from your own catalogs — a strain is picked from the list or created on the spot ("exactly one way"); renaming a strain in the catalog updates existing batches, and records keep a snapshot in case the strain is deleted.
- Archiving with final characteristics (final gravity, ABV, tasting notes); batch deletion with cascade and confirmation.

**Reference catalogs**

- User-owned instruments: refractometers with ATC and a personal WCF, hydrometers with a °Bx calibration offset and calibration temperature (T_cal). All hydrometer quantities are in °Bx — the scale the instruments actually show.
- One-shot calibration pair (refractometer + hydrometer, both readings in °Bx) computes a personal WCF applied to later readings of that refractometer.
- Yeast strains: producer, optimal temperature range, alcohol tolerance.
- A short first-instrument hint explains why must temperature and the calibration pair matter.

**Measurements and correction**

- Density, temperature and pH measurements with a full correction trace stored next to every measurement: raw reading → instrument → corrections → canonical value in SG, shown in both units.
- Hydrometer temperature correction to T_cal with honest warnings outside the 10–35 °C approximation zone; calibration offset applied additively in the Brix scale.
- Refractometer correction during fermentation: the two-component Novotný model by default (true extract, ABV and apparent SG across the whole fermentation), with the Terrill cubic formula (raw readings, domain guard) and the linear Balling model as manual overrides.
- Honest messaging: warnings and informational notes are separated; a refractometer without a personal WCF says its reading is used without correction.
- Delete-only measurement lifecycle with double confirmation and a revision audit (snapshots survive deletion).

**Analytics**

- Current and final ABV (Novotný / Hall), apparent attenuation, residual sugar (Balling RE) — always computed from corrected values.
- Fermentation completion forecast presented as an honest date range derived from the density trend.

**Journal and chart**

- A unified batch timeline: measurements, technological operations (racking, transfer, sugar, acid, nutrient, fining, bottling) and status changes in one place, with full operation editing.
- A density chart showing corrected values (main line) against raw readings (dashed), with per-instrument markers; every point opens the measurement card.

**Your data**

- Per-batch export to a human-readable JSON file that reads without the app.
- Automatic database backups with rotation — on startup, on a schedule and before quitting.

**Platform**

- Fully local: no network, no accounts, no telemetry; every screen works offline.
- Light and dark themes, keyboard-first operation (tab hotkeys, quick measurement entry in three actions), WCAG AA text contrast, 100/125/150 % scaling.
- Cross-platform builds from CI: macOS (Apple Silicon + Intel zips), Windows (NSIS setup) and Linux (deb, tar.gz).

### Known limitations in 0.1.0

- macOS builds are not Developer-ID signed: Gatekeeper shows a warning on first launch (right-click → Open, or allow in System Settings → Privacy & Security).
- The completion forecast is a linear estimate over the accumulated density trend; the target density is fixed at "dry" (0.999 SG).

[0.2.0]: https://github.com/shamanis/winemaker/releases/tag/v0.2.0
[0.1.0]: https://github.com/shamanis/winemaker/releases/tag/v0.1.0
