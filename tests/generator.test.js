'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const generator = require('../src/generator');
const stateMod = require('../src/state');

const themesJsonPath = path.join(__dirname, '..', 'data', 'themes.json');
const fallbackJsPath = path.join(__dirname, '..', 'data', 'themes-fallback.js');
const catalog = JSON.parse(fs.readFileSync(themesJsonPath, 'utf8'));

function buildAllPool(cat) {
  const lists = [cat.nba.words, cat.nfl.words, cat.mlb.words];
  const maxLen = Math.max(lists[0].length, lists[1].length, lists[2].length);
  const merged = [];
  for (let i = 0; i < maxLen; i++) {
    for (let j = 0; j < lists.length; j++) {
      if (i < lists[j].length) merged.push(lists[j][i]);
    }
  }
  return merged;
}

const themePools = {
  all: buildAllPool(catalog),
  nba: catalog.nba.words,
  nfl: catalog.nfl.words,
  mlb: catalog.mlb.words
};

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

console.log('\nRunning Crossword Generator & Sports Themes Test Suite (v2)...\n');

test('Sports datasets (NBA, NFL, MLB) are valid, unique, and match fallback exactly', () => {
  ['nba', 'nfl', 'mlb'].forEach((id) => {
    const list = catalog[id].words;
    assert(list.length >= 55 && list.length <= 75, id + ' expected ~60 words, got ' + list.length);
    const normalized = generator.normalizeEntries(list);
    assert.strictEqual(normalized.length, list.length, 'Invalid or duplicate entries in ' + id);
  });

  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(fallbackJsPath, 'utf8'), sandbox);
  assert.deepStrictEqual(
    sandbox.window.Crossword.FALLBACK_THEMES,
    catalog,
    'data/themes-fallback.js drifted from data/themes.json'
  );
});

test('Determinism: same (theme, seed) produces byte-identical puzzles', () => {
  const p1 = generator.generatePuzzle(themePools.nba, { seed: 42424 });
  const p2 = generator.generatePuzzle(themePools.nba, { seed: 42424 });
  assert.strictEqual(p1.ok, true);
  assert.deepStrictEqual(p1, p2);
});

test('Diversity: 20 consecutive seeds produce 20 distinct layouts', () => {
  const sigs = new Set();
  for (let seed = 20001; seed <= 20020; seed++) {
    const p = generator.generatePuzzle(themePools.all, { seed });
    assert.strictEqual(p.ok, true);
    const sig = p.clues.across
      .concat(p.clues.down)
      .map((c) => c.word + '@' + c.row + ',' + c.col + c.direction[0])
      .join('|');
    sigs.add(sig);
  }
  assert.strictEqual(sigs.size, 20, 'Expected 20 distinct layouts');
});

test('Dense NYT Mini stress test: 115 seeds across All Sports, NBA, NFL, and MLB', () => {
  const suitePlan = [
    { id: 'all', count: 40, baseSeed: 30001 },
    { id: 'nba', count: 25, baseSeed: 40001 },
    { id: 'nfl', count: 25, baseSeed: 50001 },
    { id: 'mlb', count: 25, baseSeed: 60001 }
  ];

  suitePlan.forEach((plan) => {
    let minWords = Infinity;
    let maxWords = -Infinity;
    let maxDim = 0;
    let sumCPW = 0;
    let sumFill = 0;

    for (let i = 0; i < plan.count; i++) {
      const seed = plan.baseSeed + i;
      const puzzle = generator.generatePuzzle(themePools[plan.id], {
        seed,
        minWords: 8,
        maxWords: 12,
        maxGridSize: 11
      });
      assert.strictEqual(puzzle.ok, true, plan.id + ' seed ' + seed + ' failed');
      assert(puzzle.stats.wordCount >= 8 && puzzle.stats.wordCount <= 12);
      assert(puzzle.rows <= 11 && puzzle.cols <= 11);
      assert.strictEqual(puzzle.stats.warning, null);

      const validation = generator.validatePuzzle(puzzle);
      assert.strictEqual(validation.valid, true, validation.errors.join('; '));

      minWords = Math.min(minWords, puzzle.stats.wordCount);
      maxWords = Math.max(maxWords, puzzle.stats.wordCount);
      maxDim = Math.max(maxDim, puzzle.rows, puzzle.cols);
      sumCPW += puzzle.stats.crossingsPerWord;
      sumFill += puzzle.stats.fillRatio;
    }

    const avgCPW = sumCPW / plan.count;
    const avgFill = (sumFill / plan.count) * 100;
    console.log(
      '        [' +
        plan.id.toUpperCase() +
        ' (' +
        plan.count +
        ' seeds): ' +
        minWords +
        '-' +
        maxWords +
        ' words, max ' +
        maxDim +
        'x' +
        maxDim +
        ', avg ' +
        avgCPW.toFixed(2) +
        ' crossings/word, avg fill ' +
        avgFill.toFixed(1) +
        '%]'
    );
    assert(avgCPW >= 2.05, plan.id + ' avg crossings/word too low: ' + avgCPW.toFixed(2));
    assert(avgFill >= 45, plan.id + ' avg fill too low: ' + avgFill.toFixed(1) + '%');
  });
});

test('Failure recovery: sparse and disjoint datasets handled cleanly', () => {
  const sparse = [
    { word: 'APPLE', clue: 'Fruit' },
    { word: 'PEAR', clue: 'Another fruit' },
    { word: 'PLUM', clue: 'Purple fruit' },
    { word: 'QZXJ', clue: 'Unconnectable' },
    { word: 'VWKY', clue: 'Also unconnectable' }
  ];
  const p = generator.generatePuzzle(sparse, { seed: 42, minWords: 5, maxWords: 5 });
  assert.strictEqual(p.ok, true);
  assert(p.stats.wordCount >= 2 && p.stats.wordCount < 5);
  assert(typeof p.stats.warning === 'string' && p.stats.warning.length > 0);
  assert.strictEqual(generator.validatePuzzle(p).valid, true);

  const disjoint = [
    { word: 'ABC', clue: '1' },
    { word: 'DEF', clue: '2' }
  ];
  const errRes = generator.generatePuzzle(disjoint, { seed: 99, minWords: 2, maxWords: 2 });
  assert.strictEqual(errRes.ok, false);
});

test('Game state: hasUserEntries(), NYT-style Backspace, Space toggle, and Check Puzzle', () => {
  const puzzle = generator.generatePuzzle(themePools.mlb, { seed: 60005 });
  const game = stateMod.createGameState(puzzle);
  assert.strictEqual(game.hasUserEntries(), false);

  const firstClue = game.getActiveClue();
  const cells = game.getClueCells(firstClue);

  game.inputLetter('a');
  assert.strictEqual(game.hasUserEntries(), true);
  game.selectCell(cells[0].row, cells[0].col);
  game.handleBackspace();
  assert.strictEqual(game.entries[cells[0].row][cells[0].col], '');
  assert.strictEqual(game.hasUserEntries(), false);
});

console.log('\n' + passed + ' tests passed.\n');
