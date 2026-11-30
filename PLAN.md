# Sankhya: a lightweight offline spreadsheet for macOS

## Context
The user wants a much lighter alternative to MS Excel that has only the features they need. It should be simple, modern, classic and aesthetic, with proper sheet management. We designed it as a product, one stage at a time, and every stage below was approved by the user (2026-11-25/26). This was a greenfield build. Usage: **offline, single user, on their MacBook only**. No accounts, no server, no cloud.

## Decisions (approved)
| Stage | Decision |
|---|---|
| 1. Name | **Sankhya** (संख्या, "number") |
| 2. Logo | **Sutra** (final, 2026-11-26; replaced Grid S). Sūtra = thread: one line weaves an S through a 3×3 field of cells, starting at a dot and ending in the spreadsheet *fill-handle* square (the brand motif). Geometry: `src/brand/geometry.ts`. |
| 3. Philosophy | **Soft Modern, calm, on Swiss precision.** *"Soft outside, precise inside."* Chrome: airy, 8px radius, floating compact toolbar, pill sheet tabs, soft shadows only on floating layers, 120–160ms fades, no gradients. Grid: sharp, dense, hairline lines, tabular right-aligned numbers, 4px spacing system, Inter. One accent colour, used only for selection and actions. |
| 4. Palette | **Slate Teal** (final, 2026-11-26). Light: canvas #F5F7F8, surface #FFFFFF, ink #1B2328, grid #E1E6E9, accent #2A8A8F. Dark: #101517 / #182023 / #E4EAED / #283236 / #5CC2C7. Mode: Auto (follows macOS) / Light / Dark. |
| 5. Functionality | Uses: trackers & lists, calculations & analysis. Includes sort & filter, charts (bar/line/pie), conditional formatting, dropdowns & validation, a workbook home screen, version history. **Out:** cell notes, collaboration, macros, pivots, ribbon. |
| 6. Properties | Cell: text styling, fill & borders, alignment/wrap/merge, number formats (number, ₹/$, %, date, time, decimals). Fonts: Inter, a serif (Source Serif 4) and a mono (JetBrains Mono). Sheet: rename/colour/hide/duplicate/reorder tabs, resize + autofit, gridlines toggle, zoom per sheet. **No freeze panes.** |
| 7. Features | ~50 essential formulas plus cross-sheet refs. Files: native `.Sankhya`, XLSX import/export, PDF/print (**no CSV**). Sheet overview, search/replace across all sheets, move/copy sheets between workbooks (**no sheet groups**). Excel-familiar shortcuts plus a ⌘K command palette. |
| 8b. Locale & defaults | Indian digit grouping (1,24,580.00), currency **₹ (INR)**, dates **DD/MM/YYYY**. App opens to the **home screen**. Default cell font: **Inter**. |
| 8. Stack | **Tauri 2 + React + TypeScript.** Workbooks live in **~/Documents/Sankhya**. Versions: **auto snapshot every 10 min (keep 50) + manual named "Save version"**. |

Environment: macOS 26.6 arm64, Node 25.9, Rust 1.94, Command Line Tools only (no Xcode; Tauri doesn't need it).

## Architecture
- **Shell:** Tauri 2, overlay title bar (traffic lights blended into the toolbar). Uses `tauri-plugin-fs` and `tauri-plugin-dialog`, plus a small Rust command for **atomic save** (write temp file → rename) and version snapshot pruning.
- **Frontend:** Vite + React 18 + TypeScript, with Zustand + Immer for state. Undo/redo uses a command stack of patches.
- **Grid:** a custom **canvas renderer**. It is virtualized and draws only the visible cells at pixel precision. A DOM overlay handles the in-cell editor, the selection border and the fill handle. Limits: 10,000 rows × 702 columns (A–ZZ), which keeps it light.
- **Formula engine:** **HyperFormula** (GPL-v3 licence key, fine for personal use). It handles the dependency graph and cross-sheet refs. Autocomplete and help expose only the ~50 essential functions.
- **XLSX:** **ExcelJS**, which reads and writes values, formulas and basic styles.
- **Charts:** **Chart.js**, styled with the theme tokens, as floating chart objects on a sheet.
- **PDF/print:** a print stylesheet renders the sheet as an HTML table, then `window.print()` opens the macOS dialog, which has "Save as PDF" built in. Includes fit-to-width.
- **Fonts:** bundled locally via `@fontsource` (Inter, Source Serif 4, JetBrains Mono). Fully offline.
- **Native file `.Sankhya`:** gzipped JSON (via fflate) containing workbook metadata, sheets, a style table, sparse cells, merges, column/row sizes, conditional-formatting rules, validations, filters, charts.
- **Versions:** stored in `~/Documents/Sankhya/.versions/<workbookId>/<timestamp>[-name].sankhya.gz`.

### Project layout
```
codec_sankhya/
  src-tauri/            Rust: main.rs, commands (atomic_save, list_workbooks, snapshot, prune)
  src/
    brand/              Sutra logo component + svg assets (icon, wordmark, favicon)
    theme/              tokens.css (4 palettes × light/dark), ThemeProvider (Auto/Light/Dark)
    model/              types, workbookStore (zustand), history (undo/redo)
    engine/             hyperformula adapter, numberFormat, conditionalFormat, validation, sortFilter
    grid/               CanvasGrid, selection, keyboard, editor overlay, fill handle, resize/autofit
    ui/                 Toolbar, FormulaBar, SheetTabs, SheetOverview, CommandPalette,
                        FindReplace, FormatMenus, ChartDialog, VersionHistory, Settings, Home
    io/                 sankhyaFile, xlsx (ExcelJS), print
```

## Build milestones (each one ends with a demo for the user)
1. **Brand & theme:** Grid-S logo SVGs (icon, wordmark, light/dark, favicon), app icon via `tauri icon`, tokens for all 4 palettes, theme switcher, plus a **palette preview screen** so the user can make the Step 4 choice.
2. **Scaffold:** Tauri + Vite + React + TS, app shell (overlay title bar, floating toolbar, formula bar, grid area, sheet tab bar).
3. **Grid core:** canvas grid, selection/ranges, keyboard navigation, editing (F2/typing/⏎/⇥), copy/cut/paste (TSV, so it works with Excel/Numbers), undo/redo, resize + double-click autofit, fill-handle drag.
4. **Formulas:** HyperFormula integration, formula bar, function autocomplete with signature hints, cross-sheet refs, error display.
5. **Formatting:** text styling, fill/borders, alignment/wrap/merge, number formats, font trio.
6. **Sheets:** tabs (add/rename/colour/hide/duplicate/drag-reorder), gridlines/zoom per sheet, sheet overview, move/copy to another workbook.
7. **Files & home:** Sankhya folder, home screen (list, search, recent, new), autosave (debounced, atomic), version history (auto + named, preview, restore).
8. **Data tools:** sort & filter (header dropdowns), conditional formatting rules, dropdown lists & validation.
9. **Charts:** bar/line/pie from a selection; movable/resizable; theme-aware.
10. **Power features:** find & replace across all sheets, ⌘K command palette, full shortcut map, XLSX import/export, print/PDF.
11. **Package:** `npm run tauri build` → `Sankhya.app` (ad-hoc signed, for personal use), installed to /Applications.

## Verification
- **Unit tests (Vitest):** number formats, formula adapter (essentials + cross-sheet), sort/filter, conditional-format evaluation, validation, `.Sankhya` round-trip, XLSX round-trip, undo/redo.
- **Rust:** `cargo test` covering atomic save and snapshot pruning.
- **UI:** run the Vite dev server in browser mode (with a Tauri API shim) and check each milestone through Claude in Chrome with screenshots: themes in both light and dark, grid precision, tab management.
- **App:** `npm run tauri dev` for each milestone demo. At the end, `tauri build`, launch `Sankhya.app`, then create a workbook, edit it, quit, reopen, restore a version, import and export an XLSX, and print to PDF.

## Progress
- **M1 Brand & theme — done (2026-11-26).** Grid-S logo (`src/brand/`, assets exported by `node scripts/export-brand.ts`), 4 palettes × light/dark with derived tokens (`src/theme/palettes.ts`, 50 contrast tests), ThemeProvider (Auto/Light/Dark, persisted), bundled fonts, Brand & Palette Studio (`src/studio/`). App icon (.icns) is generated in M2 once Tauri is added.
- **Palette finalised: Slate Teal** (2026-11-26); other three retired from code.
- **Logo round 2:** six concepts explored (Tally, Abacus, Shunya, Sheaf, Sigma, Sutra); **Sutra chosen** and applied everywhere; exploration code removed.
- **Locale decided:** Indian grouping, ₹, DD/MM/YYYY.
- **M2 Scaffold — done (2026-11-26).** Tauri 2 (`src-tauri/`, identifier `app.sankhya.desktop`, overlay title bar, 1360×860, min 960×620, CSP set), macOS icon set generated from the Sutra logo (`scripts/render-svg.swift` → `npx tauri icon`). App shell in `src/ui/`: draggable title bar (home, workbook name, appearance toggle), floating toolbar (lucide icons, not yet wired), formula bar, grid placeholder, pill sheet tabs (add/switch), status bar. (The Brand Studio was removed before the first git commit.) Release build: `npm run tauri build` → `Sankhya.app` (8.7 MB).
- **M3 Grid core — done (2026-11-26).** Canvas grid (`src/grid/`): virtualised 10,000 × 702, DPR-crisp hairlines, tabular-figure Inter ("Inter Grid" FontFace with tnum), text spill-over, header highlights. Store (`src/model/store.ts`, zustand + immer patches) with one-step undo/redo. Selection (click/drag/shift, row/column/all), keyboard nav (arrows, ⌘-arrow edge jumps, Tab/Enter, Page, Home), in-cell editor (type-to-edit, F2/double-click, ⌥↩ newline, Esc), formula bar editing, Delete clears, TSV copy/cut/paste via native clipboard events (Excel/Numbers compatible, cut = move), fill handle (series/copy/increment), column/row resize with live guide + double-click autofit, status bar Sum/Average/Count (en-IN). Native macOS menu (Undo/Redo/Select All bridged to the grid). 34 unit tests + 18 scripted WebKit interaction checks.
- **M4 Formulas — done (2026-11-27).** HyperFormula 3.5 (GPL-v3) behind `src/engine/engine.ts`: incremental sync from the store (Immer structural sharing), DD/MM/YYYY dates, ₹ currency, %, Indian-grouped input, General display, errors in the danger colour, TRUE/FALSE centred, `###` when numbers don't fit. 61-function catalogue (`functions.ts`) — CONCAT added as a plugin, AVERAGEIFS rewritten to SUMIFS/COUNTIFS. Autocomplete (↑↓/Tab/Esc) + signature hints in cell editor and formula bar; point mode (click/drag cells to insert refs); coloured reference boxes while editing; relative-reference shifting on fill and copy/paste (`$` pins; `#REF!` off-sheet); cross-sheet refs ('Sheet 2'!A1). Status bar uses computed values. Known for M6: renaming a sheet must also rewrite stored formulas that reference it.
- **M5 Formatting — done (2026-11-27).** Cell styles (`src/model/types.ts` CellStyle; helpers in `style.ts`; commands in `commands.ts`): bold/italic/underline/strike, font trio (Inter/Source Serif/JetBrains Mono), sizes 10–32, theme-aware text & fill swatches (light/dark tints), H/V alignment, wrap (auto row height), borders (all/outline/bottom/none), merge & centre (selection/navigation merge-aware), number formats (General/Number/₹ Currency/Percent/Date/Time/Text, en-IN grouping, ± decimals). Clearing content keeps formatting; whole-column formatting clamps to used rows. Copy shows displayed values to other apps; internal paste restores formulas + formatting; fill copies formatting. AutoSum (Σ). Renderer centres every font on its cap height. 68 unit tests; 35 scripted WebKit checks (grid 18, formulas 10, formatting 7).
- **M6 Sheets — done (2026-11-27).** Tabs (`src/ui/SheetTabs.tsx`): click, double-click inline rename (Excel name rules; formulas everywhere rewritten), **quick × delete with Undo toast**, drag to reorder, right-click menu (rename, duplicate, tab colour, move, hide/unhide, delete). All-sheets overview with live thumbnails (`SheetOverview.tsx`, ⌘⇧O). **Insert/delete rows & columns** (added at the user's request): header/cell right-click menus + ⇧⌘= / ⇧⌘−; cells, formatting, sizes, merges move and formulas on every sheet re-point (#REF! when deleted) — `src/model/structure.ts`. Deleting a sheet turns references into #REF!. Per-sheet zoom 50–200% (⌘= ⌘− ⌘0, status bar menu, View menu) and gridlines toggle. Engine sync ordered (remove → rename → add → cells). Context-menu + toast system (`overlays.tsx`). 83 unit tests; 50 scripted WebKit checks. **Moved to M7:** move/copy sheets between workbooks (needs multiple workbook files).
- **M7 Files & home — done (2026-11-27).** Rust storage (`src-tauri/src/files.rs`, 5 cargo tests): ~/Documents/Sankhya/*.sankhya, atomic writes, name validation (no paths outside the folder), rename without overwrite, macOS Trash + restore, versions in .versions/<id>/ (named kept, autos pruned to 50). Quit/close waits for the final save (3 s fallback). `.Sankhya` = gzipped JSON + preview (`src/io/format.ts`). Session (`src/io/session.ts`): home ↔ workbook, autosave 500 ms debounce with Saved/Edited/Saving status, rename from title bar, duplicate, Trash with Undo, auto snapshot every 10 min while editing + on close, ⌘S named versions, History panel (restore keeps "Before restore"; open as copy), move/copy sheets to another or a new workbook. Home screen (`src/ui/Home.tsx`): cards with live previews, search, ⌘N, right-click menu, empty state. File menu (New ⌘N, All Workbooks ⇧⌘H, Save Version ⌘S, Version History ⌥⌘S, Show in Finder, Close ⌘W). Browser fallback storage for dev/tests. 92 unit tests; 67 scripted WebKit checks.
- **M8 Data tools — done (2026-11-27).** Sort & filter (`src/model/data.ts`): Sort A→Z / Z→A by the active column (toolbar, right-click, Data menu, header menu) — finds the table around the cell, keeps a header row, numbers before text, blanks last, formulas re-pointed, refuses merged ranges. Filter (⇧⌘F): header buttons (chevron / funnel when filtered / arrow when sorted), menu with sort, value search, tick list with counts, (Blanks), Clear filter; rows appended below join the table; hidden rows recomputed only on apply/sort (Excel-like); filtered row numbers turn accent, arrows skip hidden rows. Conditional formatting (`src/model/cf.ts`, side panel): greater/less/between/equal/not equal, text contains, date before today / today / next 7 days, empty / not empty, duplicates, data bars, colour scales; 8 theme-aware highlight presets; priority order (first match wins per property). Validation (`src/model/validation.ts`, side panel): dropdown lists (typed items or from cells, incl. other sheets) with in-cell chevron + picker (⌥↓, type to filter), checkboxes (click / Space, stored TRUE/FALSE, `=COUNTIF(range,TRUE)`), number / whole number / date / text-length limits; strict rules refuse typed entries with a toast, lenient ones flag cells with a red corner. Rules, validation and filters follow inserted/deleted rows & columns and sheet renames. Bare TRUE/FALSE in formulas. Axis now uses prefix sums (fast with thousands of hidden rows). Native Data menu. 116 unit tests; 92 scripted WebKit checks (m8: 25).
- **M9 Charts — done (2026-11-27).** Chart.js 4.5 (bundled, tree-shaken) behind `src/grid/ChartLayer.tsx`; model in `src/model/chart.ts` (`Sheet.charts`). Bar (vertical/horizontal, stacked), line (smooth, area, stacked area), pie (doughnut). Data: text first column → labels, text header row → series names, formulas computed, blanks as gaps, whole columns clamp to data. Insert from toolbar / Data menu (selection or the table around the cell), placed beside the data. Charts float in sheet coordinates: scroll with cells, scale with zoom, drag to move, corner handles to resize, ⌫ delete, arrows nudge, ⌘D duplicate, right-click menu, ⌘Z. Chart panel: type, title, data range, options, legend, colour palette (theme-aware swatches), duplicate/delete. Redraw on every data change; en-IN compact axis labels; tooltips in the ink colour. Charts follow inserted/deleted rows & columns (removed when all their data goes). 125 unit tests; 106 scripted WebKit checks (m9: 14).
- **M10 Power features — done (2026-11-27).** Find & replace (`src/model/find.ts`, `src/ui/FindBar.tsx`): ⌘F / ⌥⌘F, all sheets or this sheet, match case, whole cell, matches shown or typed values, ↩/⇧↩ across sheets (store `goTo` + grid reveal), Replace / Replace all (one undo step; edits formulas, not results). Command palette ⌘K (`src/ui/commands.ts` registry → `Palette.tsx`): ~90 commands incl. Go to sheet, formats, data, charts, appearance; keyword search. Keyboard shortcut sheet ⌘/ built from the same registry + grid keys. Excel (`src/io/xlsx.ts`, ExcelJS 4.4 lazy-loaded): export/import values, formulas (+cached results), dates, number formats, fonts/colours (nearest theme swatch on import), fills, alignment, borders, widths/heights, merges, tab colours, hidden sheets, gridlines, auto-filter, conditional formatting (cellIs/text/dates/blank/duplicates/bars/scales), validation (lists, checkboxes, number/date/length); charts stay in Sankhya (noted on export); >10,000 rows / >702 cols clipped with a note. Files outside the folder (`src/io/external.ts` + Rust `pick_import`/`read_picked`/`save_export`, tauri-plugin-dialog 2.8): Rust shows the native Open/Save panel and touches only the picked file. File menu: Import… ⌘O (.xlsx/.sankhya → new workbook), Export as Excel… ⇧⌘E, Save a Copy… ⇧⌘S, Print… ⌘P. Home has Import… too. Print/PDF (`src/io/print.ts`): dialog (this sheet / all sheets / selection, portrait/landscape, fit to width, gridlines) → light HTML table layout with formatting, CF fills/bars, checkboxes, merges, filtered rows skipped, charts as 2× images, each sheet on a new page → Tauri `print()` (macOS panel with Save as PDF). Native menus: Edit › Find / Find and Replace, View › Command Palette, Help › Keyboard Shortcuts. 138 unit tests; 134 scripted WebKit checks (m10: 27). Note: npm audit reports 2 moderate advisories in `uuid` (ExcelJS dependency) — irrelevant offline.
- **M11 Package — done (2026-11-27).** Version 1.0.0 (package.json, Cargo.toml, tauri.conf.json). Ad-hoc signed bundle (`bundle.macOS.signingIdentity: "-"`, identifier app.sankhya.desktop, hardened runtime; `codesign --verify --deep --strict` passes). Production CSP verified with a dev-hooks build carrying the same CSP: Excel import/export, printing (chart images), charts and data tools all pass (m8/m9/m10). Installed to **/Applications/Sankhya.app** (9.9 MB) and launched from there. All milestones complete: 138 unit tests, 5 Rust tests, 134 scripted WebKit checks.

## Rebuild & reinstall
```
npm test                    # unit tests (vitest)
(cd src-tauri && cargo test)
npx tauri build             # → src-tauri/target/release/bundle/macos/Sankhya.app
ditto src-tauri/target/release/bundle/macos/Sankhya.app /Applications/Sankhya.app
```
Quit Sankhya before copying over it. Workbooks live in ~/Documents/Sankhya and are untouched by reinstalling.

## Deferred ideas
- Claude chat inside Sankhya (build sheets by conversation).
- Git for the project (the user will decide later).
- **Name capitalisation (2026-11-27).** "Sankhya" always with a capital S wherever it shows: logo wordmark, the app's process/executable (`mainBinaryName: "Sankhya"`, so Activity Monitor and Force Quit show "Sankhya"), and the workbook extension **.Sankhya** (older `.sankhya` files and snapshots are renamed automatically when listed; both spellings import). Internal identifiers (bundle id `app.sankhya.desktop`, npm/cargo package names, storage keys) stay lowercase by convention.

## After 1.0 (2026-11-30)
- **Choose the workbooks folder.** Home shows the folder (Documents › Sankhya by default) with **Change…**; the macOS folder panel picks a new one, remembered in `~/Library/Application Support/app.sankhya.desktop/workbook-folder.txt`. Existing workbooks and their history can be moved across (never overwriting; anything left behind keeps a copy of its history). A missing folder (e.g. a disconnected drive) shows a clear message. Development builds use `Documents/Sankhya-dev` and their own setting, so they never touch real workbooks.
- **Fill handle.** A single number now counts up (1 → 2, 3 …); ⌥-drag copies instead. Dates step by day (they used to step the year); ₹ / $ / % values keep their symbol.
- **Copy formatting** (format painter): toolbar paintbrush (double-click keeps it on, Esc stops), ⌥⌘C / ⌥⌘V, right-click and ⌘K entries. Copies styles and merges, never content; merges that would hide text are skipped.
- **Multi-block selection:** ⌘-click / ⌘-drag adds blocks. Formatting, copy formatting, Clear contents, delete rows/columns (one undo step) and status bar totals work across all blocks; copy joins blocks that line up, as values.
- **Fix:** clicking any part of a merged cell selects the merged cell (it used to select the hidden cell under it, which opened empty).
- 152 unit tests, 10 Rust tests.
