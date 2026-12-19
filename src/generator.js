/*
 * Deterministic Crossword Grid Generator & Integrity Validator (v2 — Dense NYT Mini Engine).
 *
 * Dense Crossing-First Pipeline & Failure Recovery:
 *   - Global Crossing-First Step Selection: at each step, scans remaining candidate words to
 *     prioritize 2+ word intersections and zero bounding-box expansion (tight interlocking webs).
 *   - Tier 1 (Implicit Deferred Retries): unplaceable words remain in the pool and are
 *     re-evaluated on every subsequent step as new letters open up.
 *   - Tier 2 (Pool Spillover): for large pools (e.g. All Sports), spills over to reserve words
 *     if the active working slice reaches a fixed point below targetCount.
 *   - Tier 3 (Best-of-K Restarts): runs up to maxAttempts deterministic sub-seeds with rotated
 *     anchors and keeps the highest-density layout among up to sampleValidLayouts valid grids.
 *   - Tier 4 (Graceful Relaxation & Fallback): relaxes maxGridSize (11 -> 13) if needed, and
 *     returns the best valid partial layout with a warning (or structured error if < 2 words).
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
    minWords: 8,
    maxWords: 12,
    maxGridSize: 11,
    relaxedGridSize: 13,
    maxAttempts: 35,
    relaxedAttempts: 12,
    sampleValidLayouts: 18,
    workingPoolSize: 105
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
     * zero adjacent-letter collisions, and computes its dense-packing score.
     */
    function evaluatePlacement(word, row, col, direction) {
      const dr = direction === 'down' ? 1 : 0;
      const dc = direction === 'across' ? 1 : 0;
      const len = word.length;
      const endRow = row + (len - 1) * dr;
      const endCol = col + (len - 1) * dc;

      const currentHeight = placedWords.length === 0 ? 0 : maxRow - minRow + 1;
      const currentWidth = placedWords.length === 0 ? 0 : maxCol - minCol + 1;
      const currentArea = currentHeight * currentWidth;

      const nextMinRow = placedWords.length === 0 ? row : Math.min(minRow, row);
      const nextMaxRow = placedWords.length === 0 ? endRow : Math.max(maxRow, endRow);
      const nextMinCol = placedWords.length === 0 ? col : Math.min(minCol, col);
      const nextMaxCol = placedWords.length === 0 ? endCol : Math.max(maxCol, endCol);
      const nextHeight = nextMaxRow - nextMinRow + 1;
      const nextWidth = nextMaxCol - nextMinCol + 1;

      if (nextHeight > maxGridSize || nextWidth > maxGridSize) {
        return null;
      }

      // End-cap clearance: cells immediately before start and after end must be empty
      if (cells.has(key(row - dr, col - dc))) return null;
      if (cells.has(key(row + len * dr, col + len * dc))) return null;

      let intersections = 0;

      for (let i = 0; i < len; i++) {
        const r = row + i * dr;
        const c = col + i * dc;
        const existing = cells.get(key(r, c));

        if (existing) {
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

      // Connectivity: every word after the anchor must cross at least one existing word
      if (placedWords.length > 0 && intersections === 0) {
        return null;
      }

      const nextArea = nextHeight * nextWidth;
      const areaDelta = placedWords.length === 0 ? 0 : nextArea - currentArea;
      const aspectPenalty = Math.abs(nextWidth - nextHeight);

      // Strongly reward multi-word crossings (2+ intersections), zero box growth, and 5-7 letter early scaffolding
      const crossingScore = intersections === 1 ? 10 : intersections * 46 + 34;
      const noGrowthBonus = areaDelta === 0 ? 24 : 0;
      const earlyScaffoldBonus = placedWords.length < 4 ? Math.min(len, 7) * 3.5 : 0;
      const balanceBonus =
        (direction === 'across' && acrossCount < downCount) ||
        (direction === 'down' && downCount < acrossCount)
          ? 4
          : 0;

      const score =
        crossingScore +
        noGrowthBonus +
        earlyScaffoldBonus +
        balanceBonus -
        nextArea * 0.85 -
        areaDelta * 1.35 -
        aspectPenalty * 3.2;

      return {
        row,
        col,
        direction,
        intersections,
        areaDelta,
        score
      };
    }

    function isBetterPlacement(candidate, currentBest) {
      if (!currentBest) return true;
      if (candidate.score !== currentBest.score) {
        return candidate.score > currentBest.score;
      }
      if (candidate.intersections !== currentBest.intersections) {
        return candidate.intersections > currentBest.intersections;
      }
      if (candidate.row !== currentBest.row) return candidate.row < currentBest.row;
      if (candidate.col !== currentBest.col) return candidate.col < currentBest.col;
      return candidate.direction < currentBest.direction;
    }

    /**
     * Finds the highest-scoring valid placement for a candidate word.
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
        filledCells: cells.size,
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
      const { rows, cols, filledCells } = metrics;
      const grid = Array.from({ length: rows }, () => Array(cols).fill(null));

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

      const area = rows * cols;
      const wordCount = shiftedWords.length;
      const fillRatio = area > 0 ? filledCells / area : 0;
      const crossingsPerWord = wordCount > 0 ? (2 * totalIntersections) / wordCount : 0;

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
          wordCount,
          acrossCount: acrossClues.length,
          downCount: downClues.length,
          filledCells,
          fillRatio: Number(fillRatio.toFixed(3)),
          intersectionCount: totalIntersections,
          crossingsPerWord: Number(crossingsPerWord.toFixed(2)),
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
   * Runs one deterministic crossing-first attempt:
   *  - Anchors with a compact 5-7 letter word.
   *  - On every step, evaluates ALL remaining candidates in the working slice and strongly
   *    prioritizes 2+ word intersections while preserving seeded variety across puzzles.
   *  - Automatically spills over into reserve words (Tier 2) if needed.
   */
  function runSingleAttempt(entries, attemptIndex, attemptSeed, targetCount, maxWords, maxGridSize, workingPoolSize) {
    const rng = prng.createRng(attemptSeed);
    const shuffled = rng.shuffle(entries);

    // Prefer 5-7 letter anchors that fit comfortably inside compact grids and expose rich vowels/consonants
    const idealAnchors = shuffled.filter((e) => e.word.length >= 5 && e.word.length <= 7);
    const fallbackAnchors = shuffled.filter((e) => e.word.length <= maxGridSize);
    const anchorPool =
      idealAnchors.length > 0 ? idealAnchors : fallbackAnchors.length > 0 ? fallbackAnchors : shuffled;
    const anchor = anchorPool[attemptIndex % anchorPool.length];

    const allRemaining = shuffled.filter((e) => e.word !== anchor.word && e.word.length <= maxGridSize);
    const activePool = allRemaining.slice(0, workingPoolSize);
    const spillover = allRemaining.slice(workingPoolSize);
    let spilloverLoaded = false;

    const board = createBoard(maxGridSize);
    board.commitPlacement(anchor, {
      row: 0,
      col: 0,
      direction: attemptIndex % 2 === 0 ? 'across' : 'down',
      intersections: 0,
      areaDelta: 0,
      score: 0
    });

    while (board.getMetrics().wordCount < targetCount && activePool.length > 0) {
      const candidates = [];

      for (let i = 0; i < activePool.length; i++) {
        const entry = activePool[i];
        const placement = board.findBestPlacement(entry.word);
        if (placement) {
          candidates.push({
            poolIndex: i,
            entry,
            placement
          });
        }
      }

      if (candidates.length === 0) {
        // Tier 2: Spill over into remaining reserve pool if working slice stalled
        if (!spilloverLoaded && spillover.length > 0) {
          spilloverLoaded = true;
          for (let s = 0; s < spillover.length; s++) {
            activePool.push(spillover[s]);
          }
          continue;
        }
        break;
      }

      candidates.sort(function (a, b) {
        if (b.placement.score !== a.placement.score) {
          return b.placement.score - a.placement.score;
        }
        if (b.placement.intersections !== a.placement.intersections) {
          return b.placement.intersections - a.placement.intersections;
        }
        return a.entry.word < b.entry.word ? -1 : a.entry.word > b.entry.word ? 1 : 0;
      });

      // Multi-crossing moves take strong priority; sample deterministically among top near-tied moves for variety
      const bestMove = candidates[0];
      let chosen = bestMove;

      if (bestMove.placement.intersections >= 2) {
        const multiTop = candidates.filter(
          (c) =>
            c.placement.intersections === bestMove.placement.intersections &&
            c.placement.score >= bestMove.placement.score - 10
        );
        const pickLimit = Math.min(multiTop.length, 2);
        if (pickLimit > 1 && rng.nextFloat() < 0.25) {
          chosen = multiTop[1];
        }
      } else {
        const nearTop = candidates.filter(
          (c) => c.placement.score >= bestMove.placement.score - 10
        );
        const pickLimit = Math.min(nearTop.length, 4);
        if (pickLimit > 1) {
          chosen = nearTop[rng.nextInt(0, pickLimit - 1)];
        }
      }

      board.commitPlacement(chosen.entry, chosen.placement);
      activePool.splice(chosen.poolIndex, 1);
    }

    // Bonus loop-closer pass: while under maxWords, tuck in any 2+-crossing word that adds zero grid area
    while (board.getMetrics().wordCount < maxWords && activePool.length > 0) {
      let bestBonus = null;
      for (let i = 0; i < activePool.length; i++) {
        const entry = activePool[i];
        const placement = board.findBestPlacement(entry.word);
        if (!placement || placement.intersections < 2 || placement.areaDelta > 0) continue;
        if (
          !bestBonus ||
          placement.score > bestBonus.placement.score ||
          (placement.score === bestBonus.placement.score && entry.word < bestBonus.entry.word)
        ) {
          bestBonus = { poolIndex: i, entry, placement };
        }
      }
      if (!bestBonus) break;
      board.commitPlacement(bestBonus.entry, bestBonus.placement);
      activePool.splice(bestBonus.poolIndex, 1);
    }

    return board;
  }

  /**
   * Scores a finalized layout so Best-of-K selects heavily interlocked, compact NYT Mini grids.
   */
  function scoreLayout(puzzle) {
    const area = puzzle.rows * puzzle.cols;
    const fillRatio = puzzle.stats.fillRatio;
    const crossingsRatio = puzzle.stats.intersectionCount / puzzle.stats.wordCount;
    const aspectDiff = Math.abs(puzzle.rows - puzzle.cols);
    const dirDiff = Math.abs(puzzle.stats.acrossCount - puzzle.stats.downCount);
    return (
      crossingsRatio * 200 +
      fillRatio * 120 +
      puzzle.stats.wordCount * 8 -
      area * 0.35 -
      aspectDiff * 6 -
      dirDiff * 3
    );
  }

  /**
   * Independent integrity validator:
   *  1. Every maximal contiguous horizontal/vertical run of length >= 2 must match a placed clue exactly.
   *  2. Every placed clue must match the letters on the grid.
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
        const board = runSingleAttempt(
          entries,
          attemptIndex,
          subSeed,
          targetCount,
          effectiveMaxWords,
          gridSizeLimit,
          opts.workingPoolSize
        );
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

    // Tier 3: Deterministic multi-attempt search within tight NYT Mini grid bounds (<= 11x11)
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
