/*
 * Application Bootstrap: loads data/themes.json (with automatic file:// fallback),
 * manages Sports Themes (All Sports, NBA, NFL, MLB) with localStorage persistence,
 * generates fresh random seeds while keeping ?theme=<id>&seed=<n> reproducible,
 * and wires controls & progress-guarded theme switching.
 */
(function (root) {
  'use strict';

  const STORAGE_THEME_KEY = 'crossword_theme';
  const VALID_THEMES = ['all', 'nba', 'nfl', 'mlb'];
  const THEME_LABELS = {
    all: 'All Sports',
    nba: 'NBA',
    nfl: 'NFL',
    mlb: 'MLB'
  };

  async function loadThemeCatalog() {
    try {
      const response = await fetch('./data/themes.json', { cache: 'no-store' });
      if (!response.ok) {
        throw new Error('HTTP ' + response.status);
      }
      const data = await response.json();
      if (data && data.nba && data.nfl && data.mlb) {
        return { themes: data, source: 'themes.json' };
      }
    } catch (_err) {
      // Expected when opened directly via file:// due to browser CORS policy
    }

    if (root.Crossword && root.Crossword.FALLBACK_THEMES) {
      return { themes: root.Crossword.FALLBACK_THEMES, source: 'embedded fallback' };
    }

    throw new Error('Could not load theme datasets from data/themes.json or fallback.');
  }

  /**
   * Interleaves NBA, NFL, and MLB word lists so "All Sports" blends all three leagues evenly.
   */
  function buildAllSportsPool(catalog) {
    const lists = [catalog.nba.words, catalog.nfl.words, catalog.mlb.words];
    const maxLen = Math.max(lists[0].length, lists[1].length, lists[2].length);
    const merged = [];
    for (let i = 0; i < maxLen; i++) {
      for (let j = 0; j < lists.length; j++) {
        if (i < lists[j].length) merged.push(lists[j][i]);
      }
    }
    return merged;
  }

  function getWordsForTheme(catalog, themeId) {
    if (themeId === 'all') return buildAllSportsPool(catalog);
    return catalog[themeId] ? catalog[themeId].words : buildAllSportsPool(catalog);
  }

  function generateFreshSeed(excludeSeed) {
    let seed = 0;
    for (let attempt = 0; attempt < 5; attempt++) {
      if (root.crypto && typeof root.crypto.getRandomValues === 'function') {
        const arr = new Uint32Array(1);
        root.crypto.getRandomValues(arr);
        seed = 10000 + (arr[0] % 90000);
      } else {
        seed = 10000 + ((Date.now() + attempt * 7919) % 90000);
      }
      if (seed !== excludeSeed) break;
    }
    return seed;
  }

  function readSavedTheme() {
    try {
      const saved = root.localStorage.getItem(STORAGE_THEME_KEY);
      if (saved && VALID_THEMES.includes(saved)) return saved;
    } catch (_err) {
      // Ignore storage access errors
    }
    return null;
  }

  function saveTheme(themeId) {
    try {
      root.localStorage.setItem(STORAGE_THEME_KEY, themeId);
    } catch (_err) {
      // Ignore storage access errors
    }
  }

  function getInitialParams() {
    let urlTheme = null;
    let urlSeed = null;
    try {
      const params = new URLSearchParams(window.location.search);
      const rawTheme = params.get('theme');
      if (rawTheme) {
        const lower = rawTheme.trim().toLowerCase();
        if (VALID_THEMES.includes(lower)) urlTheme = lower;
      }
      const rawSeed = params.get('seed');
      if (rawSeed !== null && rawSeed.trim() !== '') {
        const parsed = Number(rawSeed);
        if (Number.isFinite(parsed) && parsed > 0) {
          urlSeed = Math.floor(parsed);
        } else {
          urlSeed = root.Crossword.prng.normalizeSeed(rawSeed);
        }
      }
    } catch (_err) {
      // Ignore URL parsing issues
    }

    return {
      themeId: urlTheme || readSavedTheme() || 'all',
      seed: urlSeed !== null ? urlSeed : generateFreshSeed(null)
    };
  }

  async function init() {
    const elements = {
      grid: document.getElementById('crossword-grid'),
      acrossList: document.getElementById('across-clues'),
      downList: document.getElementById('down-clues'),
      activeClueTag: document.getElementById('active-clue-tag'),
      activeClueText: document.getElementById('active-clue-text'),
      statusBanner: document.getElementById('status-banner'),
      confirmBanner: document.getElementById('confirm-banner'),
      confirmMessage: document.getElementById('confirm-message'),
      confirmSwitchBtn: document.getElementById('btn-confirm-switch'),
      cancelSwitchBtn: document.getElementById('btn-cancel-switch'),
      themeTabs: document.querySelectorAll('.theme-tab'),
      seedLabel: document.getElementById('seed-label'),
      metaLabel: document.getElementById('meta-label'),
      checkBtn: document.getElementById('btn-check'),
      newBtn: document.getElementById('btn-new')
    };

    const ui = root.Crossword.ui.createUI(elements);
    let catalog = null;
    let currentGameState = null;

    const initial = getInitialParams();
    let currentTheme = initial.themeId;
    let currentSeed = initial.seed;

    function applyThemeAppearance(themeId) {
      document.body.dataset.theme = themeId;
      ui.setActiveThemeTab(themeId);
    }

    function startPuzzle(themeId, seed) {
      currentTheme = themeId;
      currentSeed = seed;
      applyThemeAppearance(themeId);

      const pool = getWordsForTheme(catalog, themeId);
      const puzzle = root.Crossword.generator.generatePuzzle(pool, {
        seed,
        minWords: 8,
        maxWords: 12,
        maxGridSize: 11
      });

      if (!puzzle.ok) {
        ui.setBanner(puzzle.error || 'Failed to generate crossword puzzle.', 'error');
        return;
      }

      currentGameState = root.Crossword.state.createGameState(puzzle);
      ui.render(currentGameState, THEME_LABELS[themeId]);
    }

    function requestThemeSwitch(nextTheme) {
      if (!catalog || !VALID_THEMES.includes(nextTheme)) return;
      if (nextTheme === currentTheme) {
        ui.hideConfirmBanner();
        return;
      }

      const performSwitch = function () {
        saveTheme(nextTheme);
        startPuzzle(nextTheme, generateFreshSeed(currentSeed));
      };

      if (currentGameState && currentGameState.hasUserEntries()) {
        const label = THEME_LABELS[nextTheme];
        ui.showConfirmBanner(
          'You have progress in this puzzle. Switch to ' + label + ' and generate a new puzzle?',
          'Switch to ' + label,
          performSwitch
        );
      } else {
        performSwitch();
      }
    }

    for (let i = 0; i < elements.themeTabs.length; i++) {
      elements.themeTabs[i].addEventListener('click', function () {
        requestThemeSwitch(this.dataset.themeId);
      });
    }

    elements.checkBtn.addEventListener('click', function () {
      ui.runCheck();
    });

    elements.newBtn.addEventListener('click', function () {
      if (!catalog) return;
      startPuzzle(currentTheme, generateFreshSeed(currentSeed));
    });

    try {
      const loaded = await loadThemeCatalog();
      catalog = loaded.themes;
      startPuzzle(currentTheme, currentSeed);
    } catch (err) {
      ui.setBanner(err.message || 'Unable to load theme datasets.', 'error');
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})(window);
