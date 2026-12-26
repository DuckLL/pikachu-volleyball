import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ReplayNames,
  restoreLayout,
} from '../src/resources/js/replay/replay_display.js';

test('aliases stay with the original player and never modify the replay', () => {
  const original = ['AI', 'AI'];
  const names = new ReplayNames(original);
  names.edit(0, '  Ace  ');
  assert.deepEqual(names.label(0, false), { text: 'Ace', mark: ' *' });
  assert.deepEqual(names.label(0, true), { text: 'AI', mark: '' });
  assert.deepEqual(names.label(1, true), { text: 'Ace', mark: ' *' });
  assert.deepEqual(original, ['AI', 'AI']);
  names.edit(0, 'AI');
  assert.deepEqual(names.label(0, false), { text: 'AI', mark: '' });
  names.edit(1, 'Beta');
  names.edit(1, '  ');
  assert.deepEqual(names.label(1, false), { text: 'AI', mark: '' });
});

test('missing names remain blank after a side switch', () => {
  const names = new ReplayNames();
  assert.deepEqual(names.label(0, true), { text: '', mark: '' });
  names.edit(1, '客隊');
  assert.deepEqual(names.label(0, true), { text: '客隊', mark: ' *' });
});

test('layout restores valid unique blocks and appends new ones', () => {
  const ids = ['court', 'keyboard', 'timeline'];
  assert.deepEqual(restoreLayout('bad', ids), {
    order: ids,
    hidden: [],
    pinned: true,
  });
  assert.deepEqual(
    restoreLayout(
      '{"order":["timeline","gone","timeline","court"],"pinned":false}',
      ids
    ),
    { order: ['timeline', 'court', 'keyboard'], hidden: [], pinned: false }
  );
});

test('a literal asterisk stays part of the original name, separate from the edit mark', () => {
  const names = new ReplayNames(['小白*', '小白*']);
  names.edit(1, '小黑');
  assert.deepEqual(names.label(0, false), { text: '小白*', mark: '' });
  assert.deepEqual(names.label(1, false), { text: '小黑', mark: ' *' });
  names.edit(1, '小白*');
  assert.deepEqual(names.label(1, false), { text: '小白*', mark: '' });
});

test('hidden sections survive reordering without hiding new sections', () => {
  const ids = ['court', 'keyboard', 'timeline'];
  const raw = JSON.stringify({
    order: ['keyboard', 'court'],
    hidden: ['keyboard', 'deleted', 'keyboard'],
  });
  assert.deepEqual(restoreLayout(raw, ids), {
    order: ['keyboard', 'court', 'timeline'],
    hidden: ['keyboard'],
    pinned: true,
  });
  assert.deepEqual(restoreLayout('{"hidden":"court"}', ids).hidden, []);
});
