/*
 * DOM Renderer & Interaction Controller for the Crossword Game.
 */
(function (root, factory) {
  'use strict';
  root.Crossword = root.Crossword || {};
  root.Crossword.ui = factory();
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  function createUI(elements) {
    let state = null;
    let cellButtons = [];
    let clueItems = new Map();
    let pendingConfirmHandler = null;
    let pendingCancelHandler = null;

    function setBanner(message, tone) {
      const el = elements.statusBanner;
      if (!message) {
        el.textContent = '';
        el.className = 'status-banner is-hidden';
        return;
      }
      el.textContent = message;
      el.className = 'status-banner ' + (tone ? 'tone-' + tone : 'tone-info');
    }

    function showConfirmBanner(message, confirmLabel, onConfirm, onCancel) {
      elements.confirmMessage.textContent = message;
      elements.confirmSwitchBtn.textContent = confirmLabel || 'Switch Theme';
      pendingConfirmHandler = onConfirm || null;
      pendingCancelHandler = onCancel || null;
      elements.confirmBanner.classList.remove('is-hidden');
    }

    function hideConfirmBanner() {
      pendingConfirmHandler = null;
      pendingCancelHandler = null;
      elements.confirmBanner.classList.add('is-hidden');
    }

    if (elements.confirmSwitchBtn) {
      elements.confirmSwitchBtn.addEventListener('click', function () {
        const handler = pendingConfirmHandler;
        hideConfirmBanner();
        if (handler) handler();
      });
    }

    if (elements.cancelSwitchBtn) {
      elements.cancelSwitchBtn.addEventListener('click', function () {
        const handler = pendingCancelHandler;
        hideConfirmBanner();
        if (handler) handler();
        focusGrid();
      });
    }

    function setActiveThemeTab(themeId) {
      if (!elements.themeTabs) return;
      for (let i = 0; i < elements.themeTabs.length; i++) {
        const tab = elements.themeTabs[i];
        const selected = tab.dataset.themeId === themeId;
        tab.classList.toggle('is-selected', selected);
        tab.setAttribute('aria-selected', selected ? 'true' : 'false');
      }
    }

    function render(gameState, themeLabel) {
      state = gameState;
      const { puzzle } = state;

      hideConfirmBanner();

      // Update header metadata
      elements.seedLabel.textContent = 'Seed #' + puzzle.seed;
      const prefix = themeLabel ? themeLabel + ' · ' : '';
      elements.metaLabel.textContent =
        prefix +
        puzzle.stats.wordCount +
        ' words · ' +
        puzzle.rows +
        '×' +
        puzzle.cols +
        ' · ' +
        puzzle.stats.intersectionCount +
        ' crossings';

      if (puzzle.stats.warning) {
        setBanner(puzzle.stats.warning, 'warning');
      } else {
        setBanner('', null);
      }

      clueItems = new Map();
      buildGrid(puzzle);
      buildClueList(elements.acrossList, puzzle.clues.across);
      buildClueList(elements.downList, puzzle.clues.down);
      syncView({ scrollClue: false });
      focusGrid();
    }

    function buildGrid(puzzle) {
      const gridEl = elements.grid;
      gridEl.innerHTML = '';
      gridEl.style.setProperty('--grid-cols', String(puzzle.cols));
      gridEl.style.setProperty('--grid-rows', String(puzzle.rows));

      cellButtons = Array.from({ length: puzzle.rows }, () => Array(puzzle.cols).fill(null));

      const frag = document.createDocumentFragment();

      for (let r = 0; r < puzzle.rows; r++) {
        for (let c = 0; c < puzzle.cols; c++) {
          const cell = puzzle.grid[r][c];
          if (!cell) {
            const voidEl = document.createElement('div');
            voidEl.className = 'cell cell-void';
            voidEl.setAttribute('aria-hidden', 'true');
            frag.appendChild(voidEl);
            continue;
          }

          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'cell cell-playable';
          btn.dataset.row = String(r);
          btn.dataset.col = String(c);
          btn.tabIndex = -1;
          btn.setAttribute(
            'aria-label',
            'Row ' + (r + 1) + ', Column ' + (c + 1) + (cell.number ? ', Clue ' + cell.number : '')
          );

          if (cell.number !== null) {
            const numSpan = document.createElement('span');
            numSpan.className = 'cell-number';
            numSpan.textContent = String(cell.number);
            btn.appendChild(numSpan);
          }

          const letterSpan = document.createElement('span');
          letterSpan.className = 'cell-letter';
          btn.appendChild(letterSpan);

          btn.addEventListener('click', function () {
            if (!state) return;
            state.selectCell(r, c, { toggleIfSame: true });
            syncView({ scrollClue: true });
            focusGrid();
          });

          cellButtons[r][c] = btn;
          frag.appendChild(btn);
        }
      }

      gridEl.appendChild(frag);
    }

    function buildClueList(container, clues) {
      container.innerHTML = '';
      const frag = document.createDocumentFragment();

      for (let i = 0; i < clues.length; i++) {
        const clue = clues[i];
        const li = document.createElement('li');
        li.className = 'clue-item';
        li.dataset.clueId = clue.id;

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'clue-button';

        const numEl = document.createElement('span');
        numEl.className = 'clue-num';
        numEl.textContent = String(clue.number);

        const textEl = document.createElement('span');
        textEl.className = 'clue-text';
        textEl.textContent = clue.clue;

        const lenEl = document.createElement('span');
        lenEl.className = 'clue-len';
        lenEl.textContent = '(' + clue.length + ')';

        btn.appendChild(numEl);
        btn.appendChild(textEl);
        btn.appendChild(lenEl);

        btn.addEventListener('click', function () {
          if (!state) return;
          state.selectClue(clue.id);
          syncView({ scrollClue: false });
          focusGrid();
        });

        li.appendChild(btn);
        clueItems.set(clue.id, li);
        frag.appendChild(li);
      }

      container.appendChild(frag);
    }

    function syncView(options) {
      if (!state) return;
      const opts = options || {};
      const { puzzle, entries, checkStatus } = state;
      const activeCell = state.getActiveCell();
      const activeClue = state.getActiveClue();
      const crossingClue = state.getCrossingClue();

      const activeWordKeys = new Set();
      if (activeClue) {
        const cells = state.getClueCells(activeClue);
        for (let i = 0; i < cells.length; i++) {
          activeWordKeys.add(cells[i].row + ',' + cells[i].col);
        }
      }

      for (let r = 0; r < puzzle.rows; r++) {
        for (let c = 0; c < puzzle.cols; c++) {
          const btn = cellButtons[r][c];
          if (!btn) continue;

          const letterEl = btn.querySelector('.cell-letter');
          const val = entries[r][c];
          if (letterEl.textContent !== val) {
            letterEl.textContent = val;
          }

          const isActive = Boolean(activeCell && activeCell.row === r && activeCell.col === c);
          const isInWord = activeWordKeys.has(r + ',' + c);
          const status = checkStatus[r][c];

          btn.classList.toggle('is-active', isActive);
          btn.classList.toggle('is-in-word', !isActive && isInWord);
          btn.classList.toggle('is-correct', status === 'correct');
          btn.classList.toggle('is-incorrect', status === 'incorrect');
        }
      }

      if (activeClue) {
        const dirLabel = activeClue.direction === 'across' ? 'Across' : 'Down';
        elements.activeClueTag.textContent = activeClue.number + ' ' + dirLabel;
        elements.activeClueText.textContent = activeClue.clue + ' (' + activeClue.length + ')';
      } else {
        elements.activeClueTag.textContent = '';
        elements.activeClueText.textContent = 'Click any square to begin solving.';
      }

      const allClues = puzzle.clues.across.concat(puzzle.clues.down);
      for (let i = 0; i < allClues.length; i++) {
        const clue = allClues[i];
        const li = clueItems.get(clue.id);
        if (!li) continue;
        const isCurrent = Boolean(activeClue && activeClue.id === clue.id);
        const isCross = Boolean(crossingClue && crossingClue.id === clue.id);
        li.classList.toggle('is-active', isCurrent);
        li.classList.toggle('is-crossing', !isCurrent && isCross);
        li.classList.toggle('is-filled', state.isClueFilled(clue));

        if (isCurrent && opts.scrollClue) {
          li.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
      }
    }

    function focusGrid() {
      elements.grid.focus({ preventScroll: true });
    }

    function handleKeyDown(event) {
      if (!state) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;

      const tag = event.target && event.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      const key = event.key;

      // Letters A-Z
      if (/^[a-zA-Z]$/.test(key)) {
        event.preventDefault();
        hideConfirmBanner();
        if (state.inputLetter(key)) {
          syncView({ scrollClue: true });
        }
        return;
      }

      // NYT-style Backspace
      if (key === 'Backspace') {
        event.preventDefault();
        if (state.handleBackspace()) {
          syncView({ scrollClue: true });
        }
        return;
      }

      if (key === 'Delete') {
        event.preventDefault();
        if (state.handleDelete()) {
          syncView({ scrollClue: false });
        }
        return;
      }

      // Space toggles Across / Down (unless focused on header controls, tabs, or confirmation buttons)
      if (key === ' ' || event.code === 'Space') {
        if (
          event.target &&
          event.target.closest &&
          event.target.closest('.controls, .theme-switcher, .confirm-banner')
        ) {
          return;
        }
        event.preventDefault();
        state.toggleDirection();
        syncView({ scrollClue: true });
        focusGrid();
        return;
      }

      if (key === 'ArrowRight') {
        event.preventDefault();
        if (state.moveByArrow(0, 1)) syncView({ scrollClue: true });
        return;
      }
      if (key === 'ArrowLeft') {
        event.preventDefault();
        if (state.moveByArrow(0, -1)) syncView({ scrollClue: true });
        return;
      }
      if (key === 'ArrowDown') {
        event.preventDefault();
        if (state.moveByArrow(1, 0)) syncView({ scrollClue: true });
        return;
      }
      if (key === 'ArrowUp') {
        event.preventDefault();
        if (state.moveByArrow(-1, 0)) syncView({ scrollClue: true });
        return;
      }

      if (key === 'Tab') {
        event.preventDefault();
        if (state.cycleClue(event.shiftKey ? -1 : 1)) {
          syncView({ scrollClue: true });
          focusGrid();
        }
      }
    }

    function runCheck() {
      if (!state) return;
      hideConfirmBanner();
      const result = state.checkPuzzle();
      syncView({ scrollClue: false });

      if (result.isSolved) {
        setBanner(
          'Puzzle complete! All ' +
            state.puzzle.stats.wordCount +
            ' words (' +
            result.total +
            ' letters) are correct.',
          'success'
        );
      } else if (result.correct === 0 && result.incorrect === 0) {
        setBanner('No letters entered yet — click any cell and start typing!', 'info');
      } else {
        const parts = [];
        parts.push(result.correct + ' correct');
        if (result.incorrect > 0) parts.push(result.incorrect + ' incorrect');
        if (result.empty > 0) parts.push(result.empty + ' remaining');
        setBanner(parts.join(' · '), result.incorrect > 0 ? 'error' : 'info');
      }

      focusGrid();
    }

    document.addEventListener('keydown', handleKeyDown);

    return {
      render,
      runCheck,
      setBanner,
      showConfirmBanner,
      hideConfirmBanner,
      setActiveThemeTab,
      focusGrid
    };
  }

  return {
    createUI
  };
});
