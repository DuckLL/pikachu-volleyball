// Runs ai_version.js on a stand-in page: which AI a returning player gets.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs
  .readFileSync(
    path.join(__dirname, '../src/resources/js/ai_version.js'),
    'utf8'
  )
  .replace(/^import .*$/gm, '')
  .replaceAll('export function', 'function');

/** Open the page with the given releases, newest first. */
function openPage(stored, releases, search = '', levels = null) {
  let onChange;
  const select = {
    value: '',
    appendChild() {},
    blur() {},
    addEventListener: (type, listener) => (onChange = listener),
  };
  const engines = releases.map((id) => ({
    id,
    date: '',
    options: id === 'dev' ? ['unbeaten'] : [],
  }));
  const attach = vm.runInNewContext(
    `${source}\nsetUpAIVersionSelect();setUpAIVersion`,
    {
      AI_ENGINES: engines,
      capability: { unbeaten: levels?.value === '999' },
      Event,
      DEFAULT_AI_ENGINE: engines[0],
      URLSearchParams,
      location: { search },
      document: {
        getElementById: (id) =>
          id === 'ai-version' ? select : id === 'ai-level' ? levels : null,
        createElement: () => ({}),
      },
      localStorageWrapper: {
        get: (key) => stored[key] ?? null,
        set: (key, value) => (stored[key] = value),
      },
    }
  );
  return {
    version: () => select.value,
    attach,
    engines,
    choose(id) {
      select.value = id;
      onChange();
    },
  };
}

test('without a choice, the newest AI is played', () => {
  assert.equal(openPage({}, ['9.0', '8.0']).version(), '9.0');
});

test('a choice is kept until a newer AI is released', () => {
  for (const choice of ['8.0', '9.0']) {
    const stored = {};
    openPage(stored, ['9.0', '8.0']).choose(choice);
    assert.equal(openPage(stored, ['9.0', '8.0']).version(), choice);
    assert.equal(openPage(stored, ['10.0', '9.0', '8.0']).version(), '10.0');
  }
});

test('an old AI can be chosen again after a release', () => {
  const stored = {};
  openPage(stored, ['9.0', '8.0']).choose('8.0');
  openPage(stored, ['10.0', '9.0', '8.0']).choose('8.0');
  assert.equal(openPage(stored, ['10.0', '9.0', '8.0']).version(), '8.0');
});

test('a choice stored without the newest AI lapses', () => {
  const stored = { 'pv-offline-aiVersion': '8.0' };
  assert.equal(openPage(stored, ['9.0', '8.0']).version(), '9.0');
});

test('?ai= wins and does not change the choice', () => {
  const stored = {};
  openPage(stored, ['9.0', '8.0', '7.0']).choose('7.0');
  const page = openPage(stored, ['9.0', '8.0', '7.0'], '?ai=8.0');
  assert.equal(page.version(), '8.0');
  assert.equal(openPage(stored, ['9.0', '8.0', '7.0']).version(), '7.0');
});

test('visiting an older AI temporarily displays 10 without saving over 999', () => {
  const option = {};
  const levels = {
    options: { namedItem: () => option },
    value: '999',
    dispatchEvent: () => assert.fail('saved temporary downgrade'),
  };
  const page = openPage({}, ['dev', '8.0'], '?ai=8.0', levels);
  assert.equal(levels.value, '10');
  assert.ok(option.disabled);
  page.choose('dev');
  assert.equal(levels.value, '999');
  assert.ok(!option.disabled);
});

test('failed engine loading restores the active level 999 preset', async () => {
  const option = {};
  const levels = { options: { namedItem: () => option }, value: '999' };
  const page = openPage({}, ['dev', '8.0'], '?ai=8.0', levels);
  page.engines[1].load = async () => {
    throw new Error('offline');
  };
  page.attach({ aiVersion: 'dev' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(page.version(), 'dev');
  assert.equal(levels.value, '999');
  assert.equal(option.disabled, false);
});
