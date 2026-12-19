# Crossword Studio (`crossword-game`)

Playable web-based deterministic sports crossword mini generator built with plain HTML, CSS, and vanilla JavaScript — zero build tools, frameworks, or servers required to play.

## Project Setup & File Structure

```text
crossword-game/
├── index.html               # App shell, header theme tabs & controls, inline switch confirm, grid, Across/Down clues
├── styles.css               # Editorial crossword styling, league accent tokens, NYT-inspired focus & check states
├── data/
│   ├── themes.json          # Primary sports datasets: NBA, NFL, and MLB (~62 curated words & clues each)
│   └── themes-fallback.js   # Exact mirror of themes.json for seamless file:// playback without CORS errors
├── src/
│   ├── prng.js              # Deterministic Mulberry32 seeded PRNG, sub-seed derivation, Fisher-Yates shuffle
│   ├── generator.js         # Dense NYT Mini crossing-first generator (8–12 words, <=11x11), 4-tier recovery, validatePuzzle()
│   ├── state.js             # Gameplay state store (entries, hasUserEntries, NYT-style Backspace, direction, Check Puzzle)
│   ├── ui.js                # DOM grid/clue renderer, theme tabs, inline confirm bar, mouse & keyboard handlers
│   └── app.js               # Bootstrap, themes JSON + fallback loader, localStorage theme persistence, fresh random seeds
├── tests/
│   ├── test-runner.html     # Zero-dependency browser test runner (115+ seed stress test across all themes)
│   └── generator.test.js    # Equivalent Node.js test suite (optional if Node is installed)
├── .gitignore               # Ignores OS metadata, editor folders, logs, and node_modules
└── GEMINI.md                # Project context and agent rules
```

### Key Technical Details
- **Zero-Setup Execution**: Opening `index.html` directly via `file://` works out of the box using plain `<script defer>` tags (`window.Crossword` namespace) and `data/themes-fallback.js`. Serving over HTTP (`python -m http.server`) loads `data/themes.json` directly via `fetch()`.
- **Sports Themes**: Players can switch between **All Sports** (default on first visit), **NBA**, **NFL**, and **MLB** via segmented header pills. Selected themes persist in `localStorage` (`crossword_theme`), apply subtle league accent colors to header controls (keeping the NYT-style board unchanged), and prompt via an inline confirmation banner before discarding typed letters.
- **Dense NYT Mini Generation**: Generates fresh random 5-digit seeds on each visit (and supports `?theme=<id>&seed=<n>` for exact replay/sharing). The crossing-first engine packs 8–12 words into compact ≤ 11×11 grids using Best-of-15 density ranking, strict end-cap & perpendicular neighbor clearance (zero invalid adjacent-letter collisions), single-component connectivity, standard reading-order clue numbering, and graceful fallback recovery.
- **NYT-Style Interaction**:
  - Typing `A–Z` fills the active cell and advances to the next cell in the active word.
  - `Backspace` clears a filled cell in place; on an empty cell, it moves back to the previous cell in the word and clears it.
  - `Space` or clicking the active intersection cell toggles between Across and Down.
  - `Arrow` keys navigate playable cells; `Tab` / `Shift+Tab` cycles clues.
- **Git & GitHub**: Local branch `master` tracks `origin` (`https://github.com/cryptic-otter/crossword-game`).

---

## Development Rules

1. **Stay Vanilla (HTML, CSS, JS Only)**
   - Do **not** introduce frameworks (React, Vue, Svelte, etc.), build tools, bundlers (Vite, Webpack), TypeScript compilation, CSS preprocessors, or runtime npm dependencies.
   - Keep `index.html` directly playable when double-clicked from disk (`file://`) — avoid ES module `<script type="module">` tags or external CDN dependencies that break offline/local usage.

2. **Keep Code Clean & Modular**
   - Preserve clear separation of concerns across `data/`, `src/prng.js`, `src/generator.js`, `src/state.js`, `src/ui.js`, and `src/app.js`.
   - Keep functions focused, readable, and deterministic — never introduce `Math.random()` into `src/prng.js` or `src/generator.js`.
   - Keep `data/themes.json` and `data/themes-fallback.js` strictly in sync whenever words or clues change.
   - Preserve the `validatePuzzle()` integrity invariant (no invalid adjacent-letter collisions, single connected component).

3. **Always Test Changes in the Browser Before Finishing**
   - Before marking any task complete, verify changes live in a real browser (e.g., via `python -m http.server` and opening the app and test runner):
     - Run `tests/test-runner.html` and confirm **all assertions pass** (including the multi-theme dense NYT Mini stress test) with zero console errors.
     - Visually and interactively test `index.html`: verify theme switching (`All Sports`, `NBA`, `NFL`, `MLB`), subtle league accents, unsaved-progress confirmation, `localStorage` persistence, dense compact grid layout, clicking cells and clues, typing advancement, NYT-style `Backspace`, `Space`/click Across–Down toggling, **Check Puzzle** feedback, **Generate New Puzzle** reset, and zero console/network errors.
