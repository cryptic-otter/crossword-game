/*
 * Deterministic Seeded PRNG (Mulberry32) and Shuffle Utilities.
 * Works both in the browser (window.Crossword.prng) and in Node.js (module.exports).
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.Crossword = root.Crossword || {};
    root.Crossword.prng = factory();
  }
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  /**
   * Normalizes a number or string seed into an unsigned 32-bit integer.
   * @param {number|string} seed
   * @returns {number}
   */
  function normalizeSeed(seed) {
    if (typeof seed === 'number' && Number.isFinite(seed)) {
      return (seed >>> 0) || 1;
    }
    const str = String(seed ?? 'crossword');
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0) || 1;
  }

  /**
   * Creates a deterministic Mulberry32 PRNG instance.
   * @param {number|string} seed
   */
  function createRng(seed) {
    let state = normalizeSeed(seed);

    function nextFloat() {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }

    function nextInt(min, max) {
      if (max <= min) return min;
      return min + Math.floor(nextFloat() * (max - min + 1));
    }

    function shuffle(items) {
      const copy = items.slice();
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(nextFloat() * (i + 1));
        const tmp = copy[i];
        copy[i] = copy[j];
        copy[j] = tmp;
      }
      return copy;
    }

    return {
      seed: normalizeSeed(seed),
      nextFloat,
      nextInt,
      shuffle
    };
  }

  /**
   * Deterministically derives a sub-seed for retry attempts.
   * @param {number} baseSeed
   * @param {number} index
   * @returns {number}
   */
  function deriveSeed(baseSeed, index) {
    const base = normalizeSeed(baseSeed);
    return ((base + Math.imul(index + 1, 0x9e3779b9)) >>> 0) || 1;
  }

  return {
    normalizeSeed,
    createRng,
    deriveSeed
  };
});
