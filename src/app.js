/*
 * Application Bootstrap: loads local words.json (with automatic file:// fallback),
 * initializes deterministic puzzle generation, and wires top-level controls.
 */
(function (root) {
  'use strict';

  const DEFAULT_INITIAL_SEED = 1001;

  async function loadWordList() {
    try {
      const response = await fetch('./data/words.json', { cache: 'no-store' });
      if (!response.ok) {
        throw new Error('HTTP ' + response.status);
      }
      const data = await response.json();
      if (Array.isArray(data) && data.length >= 2) {
        return { words: data, source: 'words.json' };
      }
    } catch (_err) {
      // Expected when opened directly via file:// due to browser CORS policy
    }

    if (root.Crossword && Array.isArray(root.Crossword.FALLBACK_WORDS)) {
      return { words: root.Crossword.FALLBACK_WORDS, source: 'embedded fallback' };
    }

    throw new Error('Could not load word list from data/words.json or fallback dataset.');
  }

  function getInitialSeed() {
    try {
      const params = new URLSearchParams(window.location.search);
      const raw = params.get('seed');
      if (raw !== null && raw.trim() !== '') {
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed > 0) {
          return Math.floor(parsed);
        }
        return root.Crossword.prng.normalizeSeed(raw);
      }
    } catch (_err) {
      // Ignore URL parsing issues
    }
    return DEFAULT_INITIAL_SEED;
  }

  async function init() {
    const elements = {
      grid: document.getElementById('crossword-grid'),
      acrossList: document.getElementById('across-clues'),
      downList: document.getElementById('down-clues'),
      activeClueTag: document.getElementById('active-clue-tag'),
      activeClueText: document.getElementById('active-clue-text'),
      statusBanner: document.getElementById('status-banner'),
      seedLabel: document.getElementById('seed-label'),
      metaLabel: document.getElementById('meta-label'),
      checkBtn: document.getElementById('btn-check'),
      newBtn: document.getElementById('btn-new')
    };

    const ui = root.Crossword.ui.createUI(elements);
    let wordPool = [];
    let currentSeed = getInitialSeed();

    function startPuzzle(seed) {
      const puzzle = root.Crossword.generator.generatePuzzle(wordPool, {
        seed,
        minWords: 10,
        maxWords: 15,
        maxGridSize: 17
      });

      if (!puzzle.ok) {
        ui.setBanner(puzzle.error || 'Failed to generate crossword puzzle.', 'error');
        return;
      }

      const gameState = root.Crossword.state.createGameState(puzzle);
      ui.render(gameState);
    }

    elements.checkBtn.addEventListener('click', function () {
      ui.runCheck();
    });

    elements.newBtn.addEventListener('click', function () {
      currentSeed += 1;
      startPuzzle(currentSeed);
    });

    try {
      const loaded = await loadWordList();
      wordPool = loaded.words;
      startPuzzle(currentSeed);
    } catch (err) {
      ui.setBanner(err.message || 'Unable to load words.', 'error');
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})(window);
