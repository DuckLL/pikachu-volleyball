const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(
  path.join(__dirname, '../src/resources/js/touch_layout.js'),
  'utf8'
);
const place = vm.runInNewContext(
  source
    .slice(
      source.indexOf('const gap'),
      source.indexOf('export function setUpLayout')
    )
    .replace('export function', 'function') + '\nplace;'
);
const area = { width: 544, height: 238 };
const pad = { x: 316, y: 10, width: 228, height: 228 };
const button = { x: 0, y: 138, width: 100, height: 100, scale: 1 };

test('dragging to an edge stays clear of the toolbar and phone insets', () => {
  const result = place({ ...button, x: 500, y: -80 }, area, []);
  assert.equal(result.x, 444);
  assert.equal(result.y, 0);
  assert.equal(place({ ...button, height: 239 }, area, []), null);
});

test('a dragged button stops six pixels from the direction pad', () => {
  const result = place({ ...button, x: 280 }, area, [pad]);
  assert.equal(result.x, 210);
  assert.equal(result.y, 138);
  assert.equal(place({ ...button, x: 210 }, area, [pad]).x, 210);
});

test('buttons can stack diagonally but cannot overlap or escape a small viewport', () => {
  const a = { width: 296, height: 170 };
  const obstacle = { x: 106, y: 0, width: 190, height: 170 };
  assert.equal(place(button, a, [obstacle]).x, 0);
  assert.equal(place(button, a, [obstacle, { ...button, y: 0 }]), null);
  const next = place({ ...button, x: 12, y: 90 }, area, [button, pad]);
  assert.equal(next.x, 12);
  assert.equal(next.y, 32);
});
