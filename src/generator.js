/*
 * Deterministic Crossword Grid Generator & Integrity Validator.
 *
 * Placement Failure Recovery Pipeline:
 *   Tier 1: Deferred retry passes (words without valid placements are retried after other words add new letters)
 *   Tier 2: Dictionary spillover (draws additional unused candidates from the shuffled word pool)
 *   Tier 3: Deterministic multi-attempt restarts with rotated anchor words & sub-seeds (Best-of-K selection)
 *   Tier 4: Graceful bounding-box relaxation (17x17 -> 25x25) and structured warning/error fallback
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    const prng = require('./prng');
    module.exports = factory(prng);
  } else {
    root.Crossword = root.Crossword || {};
    root.Crossword.generator = factory(root.Crossword.prng);
  }
})(typeof window !== 'undefined' ? window : globalThis, function (prng) {
  'use strict';

  const DEFAULT_OPTIONS = {
    seed: 1001,
    minWords: 10,
    maxWords: 15,
    maxGridSize: 17,
    relaxedGridSize: 25,
    maxAttempts: 25,
    relaxedAttempts: 10,
    sampleValidLayouts: 5
  };

  /**
   * Cleans, validates, and deduplicates raw word/clue entries.
   * @param {Array<{word: string, clue: string}>} rawEntries
   */
  function normalizeEntries(rawEntries) {
    if (!Array.isArray(rawEntries)) return [];
    const seen = new Set();
    const cleaned = [];

    for (let i = 0; i < rawEntries.length; i++) {
      const item = rawEntries[i];
      if (!item || typeof item.word !== 'string') continue;
      const word = item.word.trim().toUpperCase();
      if (!/^[A-Z]{2,}$/.test(word)) continue;
      if (seen.has(word)) continue;
      seen.add(word);
      cleaned.push({
        word,
        clue: typeof item.clue === 'string' && item.clue.trim() ? item.clue.trim() : 'No clue provided'
      });
    }

    return cleaned;
  }

  /**
   * Sparse board structure used while placing words during an attempt.
   */
  function createBoard(maxGridSize) {
    const cells = new Map();
    const letterIndex = new Map();
    const placedWords = [];

    let minRow = Infinity;
    let maxRow = -Infinity;
    let minCol = Infinity;
    let maxCol = -Infinity;
    let acrossCount = 0;
    let downCount = 0;
    let totalIntersections = 0;

    function key(r, c) {
      return r + ',' + c;
    }

    /**
     * Checks whether placing `word` at (row, col) in `direction` is valid with
     * zero adjacent-letter collisions, and computes its deterministic score.
     */
    function evaluatePlacement(word, row, col, direction) {
      const dr = direction === 'down' ? 1 : 0;
      const dc = direction === 'across' ? 1 : 0;
      const len = word.length;
      const endRow = row + (len - 1) * dr;
      const endCol = col + (len - 1) * dc;

      // Bounding box guard
      const nextMinRow = placedWords.length === 0 ? row : Math.min(minRow, row);
      const nextMaxRow = placedWords.length === 0 ? endRow : Math.max(maxRow, endRow);
      const nextMinCol = placedWords.length === 0 ? col : Math.min(minCol, col);
      const nextMaxCol = placedWords.length === 0 ? endCol : Math.max(maxCol, endCol);
      const nextHeight = nextMaxRow - nextMinRow + 1;
      const nextWidth = nextMaxCol - nextMinCol + 1;

      if (nextHeight > maxGridSize || nextWidth > maxGridSize) {
        return null;
      }

      // End-cap clearance: cell immediately before start and after end must be empty
      if (cells.has(key(row - dr, col - dc))) return null;
      if (cells.has(key(row + len * dr, col + len * dc))) return null;

      let intersections = 0;

      for (let i = 0; i < len; i++) {
        const r = row + i * dr;
        const c = col + i * dc;
        const existing = cells.get(key(r, c));

        if (existing) {
          // Letter must match and must not already belong to a word in the same direction
          if (existing.char !== word[i]) return null;
          if (direction === 'across' && existing.acrossId !== null) return null;
          if (direction === 'down' && existing.downId !== null) return null;
          intersections++;
        } else {
          // Perpendicular neighbor clearance: prevents touching parallel words
          if (direction === 'across') {
            if (cells.has(key(r - 1, c)) || cells.has(key(r + 1, c))) return null;
          } else {
            if (cells.has(key(r, c - 1)) || cells.has(key(r, c + 1))) return null;
          }
        }
      }

      // Every word after the anchor must cross at least one existing word
      if (placedWords.length > 0 && intersections === 0) {
        return null;
      }

      const area = nextHeight * nextWidth;
      const aspectPenalty = Math.abs(nextWidth - nextHeight);
      const balanceBonus =
        (direction === 'across' && acrossCount < downCount) ||
        (direction === 'down' && downCount < acrossCount)
          ? 3
          : 0;

      const score = intersections * 12 - area * 0.5 - aspectPenalty * 2 + balanceBonus;

      return {
        row,
        col,
        direction,
        intersections,
        score
      };
    }

    /**
     * Finds the highest-scoring valid placement for a candidate word.
     * Uses deterministic tie-breaking on (row, col, direction).
     */
    function findBestPlacement(word) {
      const seenPositions = new Set();
      let best = null;

      for (let i = 0; i < word.length; i++) {
        const ch = word[i];
        const coords = letterIndex.get(ch);
        if (!coords) continue;

        for (let j = 0; j < coords.length; j++) {
          const anchor = coords[j];
          const candidates = [
            { row: anchor.row, col: anchor.col - i, direction: 'across' },
            { row: anchor.row - i, col: anchor.col, direction: 'down' }
          ];

          for (let d = 0; d < candidates.length; d++) {
            const cand = candidates[d];
            const posKey = cand.row + ',' + cand.col + ',' + cand.direction;
            if (seenPositions.has(posKey)) continue;
            seenPositions.add(posKey);

            const result = evaluatePlacement(word, cand.row, cand.col, cand.direction);
            if (!result) continue;

            if (isBetterPlacement(result, best)) {
              best = result;
            }
          }
        }
      }

      return best;
    }

    function isBetterPlacement(candidate, currentBest) {
      if (!currentBest) return true;
      if (candidate.score !== currentBest.score) {
        return candidate.score > currentBest.score;
      }
      if (candidate.row !== currentBest.row) return candidate.row < currentBest.row;
      if (candidate.col !== currentBest.col) return candidate.col < currentBest.col;
      return candidate.direction < currentBest.direction;
    }

    /**
     * Commits a validated placement onto the sparse board.
     */
    function commitPlacement(entry, placement) {
      const id = placedWords.length;
      const { row, col, direction, intersections } = placement;
      const dr = direction === 'down' ? 1 : 0;
      const dc = direction === 'across' ? 1 : 0;

      for (let i = 0; i < entry.word.length; i++) {
        const r = row + i * dr;
        const c = col + i * dc;
        const k = key(r, c);
        let cell = cells.get(k);

        if (!cell) {
          cell = {
            char: entry.word[i],
            acrossId: null,
            downId: null
          };
          cells.set(k, cell);

          if (!letterIndex.has(cell.char)) {
            letterIndex.set(cell.char, []);
          }
          letterIndex.get(cell.char).push({ row: r, col: c });
        }

        if (direction === 'across') {
          cell.acrossId = id;
        } else {
          cell.downId = id;
        }

        if (r < minRow) minRow = r;
        if (r > maxRow) maxRow = r;
        if (c < minCol) minCol = c;
        if (c > maxCol) maxCol = c;
      }

      if (direction === 'across') acrossCount++;
      else downCount++;
      totalIntersections += intersections;

      placedWords.push({
        internalId: id,
        word: entry.word,
        clue: entry.clue,
        row,
        col,
        length: entry.word.length,
        direction
      });
    }

    function getMetrics() {
      const rows = placedWords.length === 0 ? 0 : maxRow - minRow + 1;
      const cols = placedWords.length === 0 ? 0 : maxCol - minCol + 1;
      return {
        rows,
        cols,
        minRow,
        minCol,
        wordCount: placedWords.length,
        acrossCount,
        downCount,
        intersectionCount: totalIntersections
      };
    }

    /**
     * Converts the sparse board into a trimmed 2D grid with standard reading-order clue numbers.
     */
    function finalize(seed, attempts, warning) {
      const metrics = getMetrics();
      const { rows, cols } = metrics;
      const grid = Array.from({ length: rows }, () => Array(cols).fill(null));

      // Shift placed words into 0-based coordinates and index start cells
      const shiftedWords = placedWords.map((pw) => ({
        internalId: pw.internalId,
        word: pw.word,
        clue: pw.clue,
        row: pw.row - minRow,
        col: pw.col - minCol,
        length: pw.length,
        direction: pw.direction,
        number: null,
        id: null
      }));

      const acrossByStart = new Map();
      const downByStart = new Map();

      for (let i = 0; i < shiftedWords.length; i++) {
        const w = shiftedWords[i];
        const sk = key(w.row, w.col);
        if (w.direction === 'across') acrossByStart.set(sk, w);
        else downByStart.set(sk, w);
      }

      // Populate grid cells
      for (const [k, cell] of cells.entries()) {
        const parts = k.split(',');
        const r = Number(parts[0]) - minRow;
        const c = Number(parts[1]) - minCol;
        grid[r][c] = {
          row: r,
          col: c,
          solution: cell.char,
          number: null,
          acrossId: null,
          downId: null
        };
      }

      // Assign standard crossword clue numbers in top-to-bottom, left-to-right reading order
      let nextNumber = 1;
      const acrossClues = [];
      const downClues = [];

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          if (!grid[r][c]) continue;
          const sk = key(r, c);
          const aWord = acrossByStart.get(sk);
          const dWord = downByStart.get(sk);
          if (!aWord && !dWord) continue;

          const num = nextNumber++;
          grid[r][c].number = num;

          if (aWord) {
            aWord.number = num;
            aWord.id = num + '-across';
            acrossClues.push({
              id: aWord.id,
              number: aWord.number,
              word: aWord.word,
              clue: aWord.clue,
              row: aWord.row,
              col: aWord.col,
              length: aWord.length,
              direction: 'across'
            });
            for (let i = 0; i < aWord.length; i++) {
              grid[aWord.row][aWord.col + i].acrossId = aWord.id;
            }
          }

          if (dWord) {
            dWord.number = num;
            dWord.id = num + '-down';
            downClues.push({
              id: dWord.id,
              number: dWord.number,
              word: dWord.word,
              clue: dWord.clue,
              row: dWord.row,
              col: dWord.col,
              length: dWord.length,
              direction: 'down'
            });
            for (let i = 0; i < dWord.length; i++) {
              grid[dWord.row + i][dWord.col].downId = dWord.id;
            }
          }
        }
      }

      return {
        ok: true,
        seed,
        rows,
        cols,
        grid,
        clues: {
          across: acrossClues,
          down: downClues
        },
        stats: {
          wordCount: shiftedWords.length,
          acrossCount: acrossClues.length,
          downCount: downClues.length,
          intersectionCount: totalIntersections,
          attempts,
          warning: warning || null
        }
      };
    }

    return {
      evaluatePlacement,
      findBestPlacement,
      commitPlacement,
      getMetrics,
      finalize
    };
  }

  /**
   * Runs one deterministic layout attempt using Tier 1 (deferred retry passes)
   * and Tier 2 (full dictionary spillover).
   */
  function runSingleAttempt(entries, attemptIndex, attemptSeed, targetCount, maxGridSize) {
    const rng = prng.createRng(attemptSeed);
    const shuffled = rng.shuffle(entries);

    // Prefer anchors of length >= 5 (more intersection hooks) rotated deterministically per attempt
    const anchorCandidates = shuffled.filter((e) => e.word.length >= 5);
    const anchorPool = anchorCandidates.length > 0 ? anchorCandidates : shuffled;
    const anchor = anchorPool[attemptIndex % anchorPool.length];

    // Remaining words sorted slightly longer-first within deterministic shuffled buckets
    const remaining = shuffled.filter((e) => e.word !== anchor.word);

    const board = createBoard(maxGridSize);
    board.commitPlacement(anchor, {
      row: 0,
      col: 0,
      direction: 'across',
      intersections: 0,
      score: 0
    });

    // Split remaining pool into initial slice + spillover reserve (Tier 2)
    const initialSliceSize = Math.min(remaining.length, Math.max(targetCount * 2, 20));
    let activeQueue = remaining.slice(0, initialSliceSize);
    const spillover = remaining.slice(initialSliceSize);
    let spilloverCursor = 0;

    function runDeferredPasses(initialCandidates) {
      let queue = initialCandidates.slice();

      while (queue.length > 0 && board.getMetrics().wordCount < targetCount) {
        let placedThisPass = 0;
        const deferred = [];

        for (let i = 0; i < queue.length; i++) {
          if (board.getMetrics().wordCount >= targetCount) break;
          const entry = queue[i];
          const placement = board.findBestPlacement(entry.word);
          if (placement) {
            board.commitPlacement(entry, placement);
            placedThisPass++;
          } else {
            // Tier 1: Defer word to retry after subsequent words open new letters
            deferred.push(entry);
          }
        }

        // Fixed point reached: a full pass made zero progress
        if (placedThisPass === 0) {
          return deferred;
        }
        queue = deferred;
      }

      return [];
    }

    // Run Tier 1 passes on the initial candidate slice
    let leftoverDeferred = runDeferredPasses(activeQueue);

    // Tier 2: Spillover — if below targetCount and unused dictionary words remain, draw more
    while (board.getMetrics().wordCount < targetCount && spilloverCursor < spillover.length) {
      const batch = spillover.slice(spilloverCursor, spilloverCursor + 10);
      spilloverCursor += batch.length;
      const combined = batch.concat(leftoverDeferred);
      const beforeCount = board.getMetrics().wordCount;
      leftoverDeferred = runDeferredPasses(combined);
      if (board.getMetrics().wordCount === beforeCount && spilloverCursor >= spillover.length) {
        break;
      }
    }

    return board;
  }

  /**
   * Scores a finalized layout so Best-of-K picks compact, interconnected, balanced grids.
   */
  function scoreLayout(puzzle) {
    const area = puzzle.rows * puzzle.cols;
    const aspectDiff = Math.abs(puzzle.rows - puzzle.cols);
    const dirDiff = Math.abs(puzzle.stats.acrossCount - puzzle.stats.downCount);
    return (
      puzzle.stats.wordCount * 20 +
      puzzle.stats.intersectionCount * 15 -
      area * 0.4 -
      aspectDiff * 4 -
      dirDiff * 3
    );
  }

  /**
   * Independent integrity validator:
   *  1. Every maximal contiguous horizontal/vertical run of length >= 2 must match a placed clue exactly.
   *  2. Every placed clue must match the letters on the grid and have empty end-caps.
   *  3. All non-null grid cells must form a single connected component.
   */
  function validatePuzzle(puzzle) {
    const errors = [];
    if (!puzzle || !puzzle.ok || !Array.isArray(puzzle.grid) || puzzle.rows === 0 || puzzle.cols === 0) {
      return { valid: false, errors: ['Puzzle grid is empty or invalid.'] };
    }

    const { rows, cols, grid, clues } = puzzle;
    const expectedAcross = new Map();
    const expectedDown = new Map();

    for (let i = 0; i < clues.across.length; i++) {
      const c = clues.across[i];
      expectedAcross.set(c.row + ',' + c.col + ':' + c.length, c.word);
    }
    for (let i = 0; i < clues.down.length; i++) {
      const c = clues.down[i];
      expectedDown.set(c.row + ',' + c.col + ':' + c.length, c.word);
    }

    // Extract every contiguous horizontal run of length >= 2
    const foundAcross = new Map();
    for (let r = 0; r < rows; r++) {
      let c = 0;
      while (c < cols) {
        if (!grid[r][c]) {
          c++;
          continue;
        }
        const start = c;
        let letters = '';
        while (c < cols && grid[r][c]) {
          letters += grid[r][c].solution;
          c++;
        }
        if (letters.length >= 2) {
          const runKey = r + ',' + start + ':' + letters.length;
          foundAcross.set(runKey, letters);
          if (expectedAcross.get(runKey) !== letters) {
            errors.push('Unexpected horizontal run "' + letters + '" at (' + r + ',' + start + ').');
          }
        }
      }
    }

    if (foundAcross.size !== expectedAcross.size) {
      errors.push(
        'Across clue count mismatch: expected ' + expectedAcross.size + ', found ' + foundAcross.size + '.'
      );
    }

    // Extract every contiguous vertical run of length >= 2
    const foundDown = new Map();
    for (let c = 0; c < cols; c++) {
      let r = 0;
      while (r < rows) {
        if (!grid[r][c]) {
          r++;
          continue;
        }
        const start = r;
        let letters = '';
        while (r < rows && grid[r][c]) {
          letters += grid[r][c].solution;
          r++;
        }
        if (letters.length >= 2) {
          const runKey = start + ',' + c + ':' + letters.length;
          foundDown.set(runKey, letters);
          if (expectedDown.get(runKey) !== letters) {
            errors.push('Unexpected vertical run "' + letters + '" at (' + start + ',' + c + ').');
          }
        }
      }
    }

    if (foundDown.size !== expectedDown.size) {
      errors.push(
        'Down clue count mismatch: expected ' + expectedDown.size + ', found ' + foundDown.size + '.'
      );
    }

    // Connectivity check (BFS over all non-null cells)
    let firstCell = null;
    let totalCells = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (grid[r][c]) {
          totalCells++;
          if (!firstCell) firstCell = [r, c];
        }
      }
    }

    if (firstCell) {
      const visited = new Set([firstCell[0] + ',' + firstCell[1]]);
      const bfs = [firstCell];
      const dirs = [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1]
      ];
      while (bfs.length > 0) {
        const [cr, cc] = bfs.shift();
        for (let d = 0; d < dirs.length; d++) {
          const nr = cr + dirs[d][0];
          const nc = cc + dirs[d][1];
          if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
          if (!grid[nr][nc]) continue;
          const vk = nr + ',' + nc;
          if (!visited.has(vk)) {
            visited.add(vk);
            bfs.push([nr, nc]);
          }
        }
      }
      if (visited.size !== totalCells) {
        errors.push('Grid is disconnected: visited ' + visited.size + ' of ' + totalCells + ' cells.');
      }
    }

    return {
      valid: errors.length === 0,
      errors
    };
  }

  /**
   * Main deterministic crossword generator entry point.
   */
  function generatePuzzle(rawEntries, userOptions) {
    const opts = Object.assign({}, DEFAULT_OPTIONS, userOptions || {});
    const baseSeed = prng.normalizeSeed(opts.seed);
    const entries = normalizeEntries(rawEntries);

    if (entries.length < 2) {
      return {
        ok: false,
        seed: baseSeed,
        error: 'At least 2 valid words are required to build a crossword puzzle.'
      };
    }

    const effectiveMaxWords = Math.min(opts.maxWords, entries.length);
    const effectiveMinWords = Math.min(opts.minWords, effectiveMaxWords);
    const rootRng = prng.createRng(baseSeed);
    const targetCount =
      effectiveMinWords < effectiveMaxWords
        ? rootRng.nextInt(Math.min(effectiveMinWords + 1, effectiveMaxWords), effectiveMaxWords)
        : effectiveMaxWords;

    let bestValid = null;
    let bestValidScore = -Infinity;
    let validCount = 0;

    let bestFallback = null;
    let bestFallbackScore = -Infinity;
    let totalAttempts = 0;

    function executeSearchPhase(attemptLimit, gridSizeLimit, attemptOffset) {
      for (let k = 0; k < attemptLimit; k++) {
        totalAttempts++;
        const attemptIndex = attemptOffset + k;
        const subSeed = prng.deriveSeed(baseSeed, attemptIndex);
        const board = runSingleAttempt(entries, attemptIndex, subSeed, targetCount, gridSizeLimit);
        const puzzle = board.finalize(baseSeed, totalAttempts, null);
        const check = validatePuzzle(puzzle);

        if (!check.valid) continue;

        const score = scoreLayout(puzzle);

        if (puzzle.stats.wordCount >= effectiveMinWords) {
          validCount++;
          if (score > bestValidScore) {
            bestValid = puzzle;
            bestValidScore = score;
          }
          if (validCount >= opts.sampleValidLayouts) {
            return true;
          }
        } else if (
          !bestFallback ||
          puzzle.stats.wordCount > bestFallback.stats.wordCount ||
          (puzzle.stats.wordCount === bestFallback.stats.wordCount && score > bestFallbackScore)
        ) {
          bestFallback = puzzle;
          bestFallbackScore = score;
        }
      }
      return bestValid !== null;
    }

    // Tier 3: Deterministic multi-attempt search within strict grid bounds
    executeSearchPhase(opts.maxAttempts, opts.maxGridSize, 0);

    // Tier 4: Graceful bounding-box relaxation if strict bounds couldn't reach minWords
    if (!bestValid && opts.relaxedGridSize > opts.maxGridSize) {
      executeSearchPhase(opts.relaxedAttempts, opts.relaxedGridSize, opts.maxAttempts);
    }

    if (bestValid) {
      bestValid.stats.attempts = totalAttempts;
      return bestValid;
    }

    if (bestFallback && bestFallback.stats.wordCount >= 2) {
      bestFallback.stats.attempts = totalAttempts;
      bestFallback.stats.warning =
        'Placed ' +
        bestFallback.stats.wordCount +
        ' of ' +
        effectiveMinWords +
        ' minimum requested words due to limited intersections.';
      return bestFallback;
    }

    return {
      ok: false,
      seed: baseSeed,
      error: 'Could not find intersecting words to form a crossword puzzle from this word list.'
    };
  }

  return {
    normalizeEntries,
    generatePuzzle,
    validatePuzzle
  };
});
