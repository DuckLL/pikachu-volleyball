/* global globalThis */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AudioWindows,
  ClipFile,
  soundInWindow,
} from '../src/resources/js/replay/clip_output.js';

test('MP4 header rewrites preserve the data between the header and final index', async () => {
  const file = new ClipFile();
  const write = (position, text) =>
    file.write({ position, data: new TextEncoder().encode(text) });
  write(0, 'size????');
  write(8, 'abcd');
  write(12, 'efgh');
  write(4, '0008');
  write(16, 'moov');
  assert.equal(await file.blob().text(), 'size0008abcdefghmoov');
  assert.equal(file.blob().type, 'video/mp4');
});

test('audio at a segment boundary continues at the right offset without double hits', () => {
  const effect = { start: 4.75, end: 5.4, offset: 0 };
  assert.deepEqual(soundInWindow(effect, 0, 5), [4.75, 0, 0.25]);
  assert.deepEqual(soundInWindow(effect, 5, 10), [0, 0.25, 5.4 - 5]);
  assert.equal(soundInWindow(effect, 10, 15), null);
  assert.equal(soundInWindow({ start: 5, end: 6, offset: 0 }, 0, 5), null);
  assert.deepEqual(
    soundInWindow({ start: 0, end: Infinity, offset: 81 }, 5, 10),
    [0, 86, 5]
  );
});

test('offline mix keeps a directional effect panned across windows', async (t) => {
  const pans = [];
  const original = globalThis.OfflineAudioContext;
  t.after(() => {
    if (original) globalThis.OfflineAudioContext = original;
    else delete globalThis.OfflineAudioContext;
  });
  globalThis.OfflineAudioContext = class {
    createGain() {
      return { gain: {}, connect() {} };
    }
    createStereoPanner() {
      const pan = {};
      pans.push(pan);
      return { pan, connect() {} };
    }
    createBufferSource() {
      return { connect() {}, start() {} };
    }
    async startRendering() {}
  };
  const audio = new AudioWindows({ add() {} }, () => 4.9);
  audio.play({ duration: 1 }, 0.35, false, undefined, -1);
  await audio.flush(5, false);
  await audio.flush(6, true);
  assert.deepEqual(
    pans.map((pan) => pan.value),
    [-0.75, -0.75]
  );
});
