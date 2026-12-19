'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const generator = require('../src/generator');
const stateMod = require('../src/state');

const wordsJsonPath = path.join(__dirname, '..', 'data', 'words.json');
const fallbackJsPath = path.join(__dirname, '..', 'data', 'words-fallback.js');
const words = JSON.parse(fs.readFileSync(wordsJsonPath, 'utf8'));

let passed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  PASS  ' + name);
  } catch (err) {
    console.error('  FAIL  ' + name);
    console.error('        ' + (err && err.stack ? err.stack : err));
    process.exitCode = 1;
  }
}

console.log('\nRunning Crossword Generator & State Verification Suite...\n');

test('Dataset has ~40 unique valid words and fallback matches words.json exactly', () => {
  assert(words.length >= 40 && words.length <= 50, 'Expected ~40 words, got ' + words.length);
  const normalized = generator.normalizeEntries(words);
  assert.strictEqual(normalized.length, words.length, 'Found invalid or duplicate entries in words.json');

  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(fallbackJsPath, 'utf8'), sandbox);
  assert.deepStrictEqual(
    sandbox.window.Crossword.FALLBACK_WORDS,
    words,
    'data/words-fallback.js drifted from data/words.json'
  );
});

test('Determinism: same seed always produces byte-identical puzzles', () => {
  const p1 = generator.generatePuzzle(words, { seed: 1001 });
  const p2 = generator.generatePuzzle(words, { seed: 1001 });
  assert.strictEqual(p1.ok, true);
  assert.deepStrictEqual(p1, p2);
});

test('Diversity: consecutive seeds produce distinct layouts', () => {
  const signatures = new Set();
  for (let seed = 1001; seed <= 1020; seed++) {
    const p = generator.generatePuzzle(words, { seed });
    assert.strictEqual(p.ok, true);
    const sig = p.clues.across
      .concat(p.clues.down)
      .map((c) => c.word + '@' + c.row + ',' + c.col + c.direction[0])
      .join('|');
    signatures.add(sig);
  }
  assert.strictEqual(signatures.size, 20, 'Expected 20 distinct puzzles across 20 consecutive seeds');
});

test('Stress test: 100 consecutive seeds all produce valid, connected, collision-free 10-15 word grids', () => {
  let minPlaced = Infinity;
  let maxPlaced = -Infinity;
  let totalIntersections = 0;

  for (let seed = 1001; seed < 1101; seed++) {
    const puzzle = generator.generatePuzzle(words, { seed, minWords: 10, maxWords: 15 });
    assert.strictEqual(puzzle.ok, true, 'Seed ' + seed + ' failed to generate');
    assert(
      puzzle.stats.wordCount >= 10 && puzzle.stats.wordCount <= 15,
      'Seed ' + seed + ' placed ' + puzzle.stats.wordCount + ' words (expected 10-15)'
    );
    assert.strictEqual(puzzle.stats.warning, null, 'Seed ' + seed + ' returned unexpected warning');

    const validation = generator.validatePuzzle(puzzle);
    assert.strictEqual(
      validation.valid,
      true,
      'Seed ' + seed + ' failed validation: ' + validation.errors.join('; ')
    );

    minPlaced = Math.min(minPlaced, puzzle.stats.wordCount);
    maxPlaced = Math.max(maxPlaced, puzzle.stats.wordCount);
    totalIntersections += puzzle.stats.intersectionCount;
  }

  console.log(
    '        [100 seeds verified: wordCount range ' +
      minPlaced +
      '-' +
      maxPlaced +
      ', avg intersections ' +
      (totalIntersections / 100).toFixed(1) +
      ']'
  );
});

test('Standard crossword numbering: reading order & shared start numbers', () => {
  const puzzle = generator.generatePuzzle(words, { seed: 1007 });
  assert.strictEqual(puzzle.ok, true);

  let expectedNum = 1;
  for (let r = 0; r < puzzle.rows; r++) {
    for (let c = 0; c < puzzle.cols; c++) {
      const cell = puzzle.grid[r][c];
      if (!cell) continue;
      const startsAcross = puzzle.clues.across.find((w) => w.row === r && w.col === c);
      const startsDown = puzzle.clues.down.find((w) => w.row === r && w.col === c);
      if (startsAcross || startsDown) {
        assert.strictEqual(cell.number, expectedNum);
        if (startsAcross) assert.strictEqual(startsAcross.number, expectedNum);
        if (startsDown) assert.strictEqual(startsDown.number, expectedNum);
        expectedNum++;
      } else {
        assert.strictEqual(cell.number, null);
      }
    }
  }
});

test('Failure recovery: sparse dataset triggers graceful partial fallback with warning instead of crashing', () => {
  const sparse = [
    { word: 'APPLE', clue: 'Fruit' },
    { word: 'PEAR', clue: 'Another fruit' },
    { word: 'PLUM', clue: 'Purple fruit' },
    { word: 'QZXJ', clue: 'Unconnectable nonsense' },
    { word: 'VWKY', clue: 'More unconnectable letters' }
  ];
  const puzzle = generator.generatePuzzle(sparse, { seed: 42, minWords: 5, maxWords: 5 });
  assert.strictEqual(puzzle.ok, true);
  assert(puzzle.stats.wordCount >= 2 && puzzle.stats.wordCount < 5);
  assert(typeof puzzle.stats.warning === 'string' && puzzle.stats.warning.length > 0);
  assert.strictEqual(generator.validatePuzzle(puzzle).valid, true);
});

test('Failure recovery: completely disjoint word list returns structured error cleanly', () => {
  const disjoint = [
    { word: 'ABC', clue: 'First three' },
    { word: 'DEF', clue: 'Next three' },
    { word: 'GHI', clue: 'Third three' }
  ];
  const result = generator.generatePuzzle(disjoint, { seed: 99, minWords: 2, maxWords: 3 });
  assert.strictEqual(result.ok, false);
  assert(typeof result.error === 'string' && result.error.length > 0);
});

test('Game state: NYT-style Backspace, typing advance, Space toggle, and Check Puzzle', () => {
  const puzzle = generator.generatePuzzle(words, { seed: 1001 });
  const game = stateMod.createGameState(puzzle);
  const firstClue = game.getActiveClue();
  const cells = game.getClueCells(firstClue);

  // Type first two letters -> advances to 3rd cell
  game.inputLetter('a');
  assert.strictEqual(game.entries[cells[0].row][cells[0].col], 'A');
  assert.deepStrictEqual(game.getActiveCell(), cells[1]);

  game.inputLetter('z');
  assert.strictEqual(game.entries[cells[1].row][cells[1].col], 'Z');
  assert.deepStrictEqual(game.getActiveCell(), cells[2]);

  // NYT Backspace on EMPTY cell (cells[2]) -> moves back to cells[1] and clears it
  game.handleBackspace();
  assert.deepStrictEqual(game.getActiveCell(), cells[1]);
  assert.strictEqual(game.entries[cells[1].row][cells[1].col], '');

  // Type on cells[1], then navigate back to filled cells[0]
  game.selectCell(cells[0].row, cells[0].col);
  assert.strictEqual(game.entries[cells[0].row][cells[0].col], 'A');

  // NYT Backspace on FILLED cell (cells[0]) -> clears in place and STAYS on cells[0]
  game.handleBackspace();
  assert.strictEqual(game.entries[cells[0].row][cells[0].col], '');
  assert.deepStrictEqual(game.getActiveCell(), cells[0]);

  // Space / click toggle on an intersection cell
  let intersection = null;
  for (let r = 0; r < puzzle.rows; r++) {
    for (let c = 0; c < puzzle.cols; c++) {
      const cell = puzzle.grid[r][c];
      if (cell && cell.acrossId && cell.downId) {
        intersection = { row: r, col: c };
        break;
      }
    }
    if (intersection) break;
  }
  assert(intersection, 'Expected at least one intersection cell');
  game.selectCell(intersection.row, intersection.col, { preferredDirection: 'across' });
  assert.strictEqual(game.getDirection(), 'across');
  game.toggleDirection();
  assert.strictEqual(game.getDirection(), 'down');
  game.selectCell(intersection.row, intersection.col, { toggleIfSame: true });
  assert.strictEqual(game.getDirection(), 'across');

  // Fill entire grid with solution -> Check Puzzle reports solved
  for (let r = 0; r < puzzle.rows; r++) {
    for (let c = 0; c < puzzle.cols; c++) {
      if (puzzle.grid[r][c]) {
        game.entries[r][c] = puzzle.grid[r][c].solution;
      }
    }
  }
  const solvedResult = game.checkPuzzle();
  assert.strictEqual(solvedResult.isSolved, true);
  assert.strictEqual(solvedResult.incorrect, 0);
  assert.strictEqual(solvedResult.empty, 0);

  // Introduce 1 mistake -> Check Puzzle catches it
  game.entries[cells[0].row][cells[0].col] =
    puzzle.grid[cells[0].row][cells[0].col].solution === 'X' ? 'Y' : 'X';
  const mistakeResult = game.checkPuzzle();
  assert.strictEqual(mistakeResult.isSolved, false);
  assert.strictEqual(mistakeResult.incorrect, 1);
  assert.strictEqual(game.checkStatus[cells[0].row][cells[0].col], 'incorrect');
});

console.log('\n' + passed + ' tests passed.\n');
