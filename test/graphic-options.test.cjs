const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const zhIndexPath = path.join(__dirname, '..', 'src', 'zh', 'index.html');
const enIndexPath = path.join(__dirname, '..', 'src', 'en', 'index.html');
const koIndexPath = path.join(__dirname, '..', 'src', 'ko', 'index.html');
const zhIndexSource = fs.readFileSync(zhIndexPath, 'utf8');
const enIndexSource = fs.readFileSync(enIndexPath, 'utf8');
const koIndexSource = fs.readFileSync(koIndexPath, 'utf8');

test('zh index includes restored graphic option controls', () => {
  assert.match(zhIndexSource, /id="graphic-submenu-btn"/);
  assert.match(zhIndexSource, /id="graphic-sharp-btn"/);
  assert.match(zhIndexSource, /id="graphic-soft-btn"/);
  assert.match(zhIndexSource, /id="reset-to-default-btn"/);
});

test('en index includes restored graphic option controls', () => {
  assert.match(enIndexSource, /id="graphic-submenu-btn"/);
  assert.match(enIndexSource, /id="graphic-sharp-btn"/);
  assert.match(enIndexSource, /id="graphic-soft-btn"/);
  assert.match(enIndexSource, /id="reset-to-default-btn"/);
});

test('ko index includes restored graphic option controls', () => {
  assert.match(koIndexSource, /id="graphic-submenu-btn"/);
  assert.match(koIndexSource, /id="graphic-sharp-btn"/);
  assert.match(koIndexSource, /id="graphic-soft-btn"/);
  assert.match(koIndexSource, /id="reset-to-default-btn"/);
});
