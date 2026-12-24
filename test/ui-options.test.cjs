// Runs ui.js on a stand-in page: options restored, saved, reset and recorded.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs
  .readFileSync(path.join(__dirname, '../src/resources/js/ui.js'), 'utf8')
  .replace(/^import .*$/gm, '')
  .replace(/^export \{[^}]*\} from .*$/gm, '')
  .replaceAll('export function', 'function');

class FakeElement {
  constructor(id) {
    this.id = id;
    this.listeners = [];
    const classes = new Set();
    this.classList = {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      contains: (name) => classes.has(name),
      toggle: (name, force = !classes.has(name)) => {
        if (force) classes.add(name);
        else classes.delete(name);
        return force;
      },
    };
  }

  addEventListener(type, listener) {
    if (type === 'click') this.listeners.push(listener);
  }

  click() {
    for (const listener of this.listeners) listener({ target: this });
  }
}

function openGame(stored) {
  const elements = new Map();
  const get = (id) => {
    if (id === 'touch-settings') return null;
    if (!elements.has(id)) elements.set(id, new FakeElement(id));
    return elements.get(id);
  };
  const recorded = [];
  const game = {
    audio: { turnBGMVolume() {}, turnSFXVolume() {} },
    scores: [0, 0],
    get optionsForReplay() {
      return { fps: this.normalFPS, winningScore: this.winningScore };
    },
  };
  const ticker = {};
  vm.runInNewContext(`${source}\nsetUpUI(game, ticker);`, {
    game,
    ticker,
    document: { getElementById: get, getElementsByClassName: () => [] },
    window: { addEventListener() {} },
    localStorageWrapper: {
      get: (key) => stored[key] ?? null,
      set: (key, value) => (stored[key] = value),
    },
    replaySaver: { recordOptions: (options) => recorded.push({ ...options }) },
    confirmRestart: () => true,
  });
  return { get, game, ticker, recorded };
}

test('stored options are in effect, shown and recorded from the start', () => {
  const { get, ticker, recorded } = openGame({
    'pv-offline-graphic': 'sharp',
    'pv-offline-speed': 'slow',
    'pv-offline-winningScore': '5',
  });
  assert.equal(get('game-canvas').classList.contains('graphic-soft'), false);
  assert.equal(get('graphic-sharp-btn').classList.contains('selected'), true);
  assert.equal(ticker.maxFPS, 20);
  assert.deepEqual(recorded, [{ fps: 20, winningScore: 5 }]);
});

test('a stored value that is not an option falls back to the default', () => {
  const { game } = openGame({ 'pv-offline-speed': 'warp' });
  assert.equal(game.normalFPS, 30);
});

test('reset puts back, stores and records the defaults', () => {
  const stored = {
    'pv-offline-graphic': 'sharp',
    'pv-offline-winningScore': '5',
  };
  const { get, recorded } = openGame(stored);
  get('reset-to-default-btn').click();
  assert.equal(get('game-canvas').classList.contains('graphic-soft'), true);
  assert.equal(stored['pv-offline-graphic'], 'soft');
  assert.equal(stored['pv-offline-winningScore'], '15');
  assert.deepEqual(recorded.at(-1), { fps: 30, winningScore: 15 });
});

test('a score already reached cannot become the winning score', () => {
  const { get, game } = openGame({});
  game.state = game.round = () => {};
  game.scores = [6, 2];
  get('winning-score-5-btn').click();
  assert.equal(game.winningScore, 15);
  assert.equal(game.paused, true);
  get('notice-ok-btn-1').click();
  assert.equal(game.paused, false);
  get('winning-score-10-btn').click();
  assert.equal(game.winningScore, 10);
});
