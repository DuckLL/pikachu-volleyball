// Every language must fill in everything the shared pages ask for.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (file) =>
  fs.readFileSync(path.join(__dirname, '../src', file), 'utf8');

for (const page of ['game', 'replay']) {
  const used = new Set(
    [...read(`templates/${page}.html`).matchAll(/\bt\.(\w+)/g)].map((m) => m[1])
  );
  for (const lang of ['en', 'ko', 'zh']) {
    test(`${lang} translates the ${page} page, with nothing left over`, () => {
      const texts = JSON.parse(read(`i18n/${lang}.json`))[page];
      assert.deepEqual(Object.keys(texts).sort(), [...used].sort());
      for (const [key, text] of Object.entries(texts)) {
        assert.ok(text.trim(), key);
      }
    });
  }
}
