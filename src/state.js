/*
 * Game State Store for the Playable Crossword UI.
 * Manages user entries, active selection, NYT-style Backspace/typing navigation, and puzzle checking.
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.Crossword = root.Crossword || {};
    root.Crossword.state = factory();
  }
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  function createGameState(puzzle) {
    const clueMap = new Map();
    const allClues = [];

    puzzle.clues.across.forEach((c) => {
      clueMap.set(c.id, c);
      allClues.push(c);
    });
    puzzle.clues.down.forEach((c) => {
      clueMap.set(c.id, c);
      allClues.push(c);
    });

    const entries = Array.from({ length: puzzle.rows }, () => Array(puzzle.cols).fill(''));
    const checkStatus = Array.from({ length: puzzle.rows }, () => Array(puzzle.cols).fill(null));

    let direction = puzzle.clues.across.length > 0 ? 'across' : 'down';
    let activeCell = null;

    if (allClues.length > 0) {
      const first = allClues[0];
      direction = first.direction;
      activeCell = { row: first.row, col: first.col };
    }

    function getCell(row, col) {
      if (row < 0 || row >= puzzle.rows || col < 0 || col >= puzzle.cols) return null;
      return puzzle.grid[row][col];
    }

    function getClueById(id) {
      return id ? clueMap.get(id) || null : null;
    }

    function getClueCells(clue) {
      if (!clue) return [];
      const dr = clue.direction === 'down' ? 1 : 0;
      const dc = clue.direction === 'across' ? 1 : 0;
      const result = [];
      for (let i = 0; i < clue.length; i++) {
        result.push({ row: clue.row + i * dr, col: clue.col + i * dc });
      }
      return result;
    }

    function getActiveClue() {
      if (!activeCell) return null;
      const cell = getCell(activeCell.row, activeCell.col);
      if (!cell) return null;
      const preferredId = direction === 'across' ? cell.acrossId : cell.downId;
      if (preferredId) return getClueById(preferredId);
      const fallbackId = cell.acrossId || cell.downId;
      return getClueById(fallbackId);
    }

    function getCrossingClue() {
      if (!activeCell) return null;
      const cell = getCell(activeCell.row, activeCell.col);
      if (!cell) return null;
      const oppositeId = direction === 'across' ? cell.downId : cell.acrossId;
      return getClueById(oppositeId);
    }

    function selectCell(row, col, options) {
      const opts = options || {};
      const cell = getCell(row, col);
      if (!cell) return false;

      const isSameCell = activeCell && activeCell.row === row && activeCell.col === col;

      if (opts.toggleIfSame && isSameCell) {
        toggleDirection();
        return true;
      }

      activeCell = { row, col };

      if (opts.preferredDirection) {
        if (opts.preferredDirection === 'across' && cell.acrossId) {
          direction = 'across';
        } else if (opts.preferredDirection === 'down' && cell.downId) {
          direction = 'down';
        } else if (cell.acrossId && !cell.downId) {
          direction = 'across';
        } else if (cell.downId && !cell.acrossId) {
          direction = 'down';
        }
      } else {
        if (direction === 'across' && !cell.acrossId && cell.downId) {
          direction = 'down';
        } else if (direction === 'down' && !cell.downId && cell.acrossId) {
          direction = 'across';
        }
      }

      return true;
    }

    function toggleDirection() {
      if (!activeCell) return false;
      const cell = getCell(activeCell.row, activeCell.col);
      if (!cell) return false;
      if (cell.acrossId && cell.downId) {
        direction = direction === 'across' ? 'down' : 'across';
        return true;
      }
      if (cell.acrossId) direction = 'across';
      else if (cell.downId) direction = 'down';
      return false;
    }

    function selectClue(clueId) {
      const clue = getClueById(clueId);
      if (!clue) return false;
      direction = clue.direction;
      const cells = getClueCells(clue);
      // Focus the first empty cell in the clue, or the first cell if all are filled
      const firstEmpty = cells.find((pos) => !entries[pos.row][pos.col]);
      const target = firstEmpty || cells[0];
      activeCell = { row: target.row, col: target.col };
      return true;
    }

    function cycleClue(step) {
      if (allClues.length === 0) return false;
      const current = getActiveClue();
      const idx = current ? allClues.findIndex((c) => c.id === current.id) : -1;
      const nextIdx = (idx + step + allClues.length) % allClues.length;
      return selectClue(allClues[nextIdx].id);
    }

    function getPositionInActiveClue() {
      const clue = getActiveClue();
      if (!clue || !activeCell) return { clue: null, cells: [], index: -1 };
      const cells = getClueCells(clue);
      const index = cells.findIndex((c) => c.row === activeCell.row && c.col === activeCell.col);
      return { clue, cells, index };
    }

    function inputLetter(letter) {
      if (!activeCell) return false;
      const ch = String(letter || '').toUpperCase();
      if (!/^[A-Z]$/.test(ch)) return false;

      entries[activeCell.row][activeCell.col] = ch;
      checkStatus[activeCell.row][activeCell.col] = null;

      // Advance to the next cell in the active word
      const { cells, index } = getPositionInActiveClue();
      if (index >= 0 && index < cells.length - 1) {
        activeCell = { row: cells[index + 1].row, col: cells[index + 1].col };
      }
      return true;
    }

    /**
     * NYT-style Backspace:
     *  - If current cell has a letter: clear it in place (stay on cell so user can immediately retype).
     *  - If current cell is empty: move back to previous cell in the active word and clear it.
     */
    function handleBackspace() {
      if (!activeCell) return false;
      const { row, col } = activeCell;

      if (entries[row][col] !== '') {
        entries[row][col] = '';
        checkStatus[row][col] = null;
        return true;
      }

      const { cells, index } = getPositionInActiveClue();
      if (index > 0) {
        const prev = cells[index - 1];
        activeCell = { row: prev.row, col: prev.col };
        entries[prev.row][prev.col] = '';
        checkStatus[prev.row][prev.col] = null;
        return true;
      }

      return false;
    }

    function handleDelete() {
      if (!activeCell) return false;
      const { row, col } = activeCell;
      if (entries[row][col] !== '' || checkStatus[row][col] !== null) {
        entries[row][col] = '';
        checkStatus[row][col] = null;
        return true;
      }
      return false;
    }

    function moveByArrow(dr, dc) {
      if (!activeCell) return false;
      const preferredDirection = dc !== 0 ? 'across' : 'down';
      let r = activeCell.row + dr;
      let c = activeCell.col + dc;

      while (r >= 0 && r < puzzle.rows && c >= 0 && c < puzzle.cols) {
        if (puzzle.grid[r][c]) {
          return selectCell(r, c, { preferredDirection });
        }
        r += dr;
        c += dc;
      }

      // If at the edge of the grid/word along that axis, still align direction if valid on current cell
      const current = getCell(activeCell.row, activeCell.col);
      if (current) {
        if (preferredDirection === 'across' && current.acrossId) {
          direction = 'across';
          return true;
        }
        if (preferredDirection === 'down' && current.downId) {
          direction = 'down';
          return true;
        }
      }
      return false;
    }

    function isClueFilled(clue) {
      const cells = getClueCells(clue);
      return cells.length > 0 && cells.every((pos) => entries[pos.row][pos.col] !== '');
    }

    function hasUserEntries() {
      for (let r = 0; r < puzzle.rows; r++) {
        for (let c = 0; c < puzzle.cols; c++) {
          if (entries[r][c] !== '') return true;
        }
      }
      return false;
    }

    function checkPuzzle() {
      let correct = 0;
      let incorrect = 0;
      let empty = 0;
      let total = 0;

      for (let r = 0; r < puzzle.rows; r++) {
        for (let c = 0; c < puzzle.cols; c++) {
          const cell = puzzle.grid[r][c];
          if (!cell) continue;
          total++;
          const val = entries[r][c];
          if (!val) {
            checkStatus[r][c] = null;
            empty++;
          } else if (val === cell.solution) {
            checkStatus[r][c] = 'correct';
            correct++;
          } else {
            checkStatus[r][c] = 'incorrect';
            incorrect++;
          }
        }
      }

      return {
        correct,
        incorrect,
        empty,
        total,
        isSolved: total > 0 && correct === total && incorrect === 0 && empty === 0
      };
    }

    return {
      puzzle,
      entries,
      checkStatus,
      getDirection: () => direction,
      getActiveCell: () => activeCell,
      getActiveClue,
      getCrossingClue,
      getClueCells,
      isClueFilled,
      hasUserEntries,
      selectCell,
      toggleDirection,
      selectClue,
      cycleClue,
      inputLetter,
      handleBackspace,
      handleDelete,
      moveByArrow,
      checkPuzzle
    };
  }

  return {
    createGameState
  };
});
