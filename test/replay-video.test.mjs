import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createClipAudio,
  withDuration,
} from '../src/resources/js/replay/replay_video.js';

test('streaming WebM receives a duration without rewriting the encoded media', async () => {
  const header = Buffer.from(
    '1a45dfa3801853806701ffffffffffffff1549a966872ad7b1830f42401654ae6b80',
    'hex'
  );
  const blob = new Blob([header], { type: 'video/webm' });
  const fixed = await withDuration(blob, 2300);
  const data = Buffer.from(await fixed.arrayBuffer());
  assert.equal(data[21], 0x92);
  assert.equal(data.readDoubleBE(32), 2300);
  assert.deepEqual(data.subarray(40), header.subarray(29));
  assert.equal(await withDuration(fixed, 2300), fixed);
});

test('other video containers and unfamiliar headers are untouched', async () => {
  for (const type of ['video/mp4', 'video/webm']) {
    const blob = new Blob(['unknown'], { type });
    assert.equal(await withDuration(blob, 1000), blob);
  }
});

test('clip music follows the seek offset and match boundaries independently of effects', () => {
  const sources = [];
  const pans = [];
  const context = {
    createStereoPanner() {
      const pan = {};
      pans.push(pan);
      return { pan, connect() {} };
    },
    createGain: () => ({ gain: {}, connect() {} }),
    createBufferSource() {
      const node = {
        connect() {},
        start(at, offset) {
          this.offset = offset;
        },
        stop() {
          this.stopped = true;
        },
      };
      sources.push(node);
      return node;
    },
  };
  const sound = (name) => ({
    center: { media: { buffer: { name, duration: 83 } } },
  });
  const replay = {
    timeBGM: 12.5,
    audio: {
      properBGMVolume: 0.2,
      properSFXVolume: 0.35,
      sounds: { bgm: sound('bgm'), pi: sound('pi') },
    },
    fakeAudio: {
      sounds: { bgm: { center: { isPlaying: true } }, pi: { play() {} } },
    },
  };
  const music = createClipAudio(
    replay,
    context,
    {},
    { bgm: true, sfx: false }
  ).sounds;
  music.pi.play();
  assert.equal(sources.length, 1);
  assert.equal(sources[0].offset, 12.5);
  assert.equal(sources[0].loop, true);
  music.bgm.stop();
  assert.equal(sources[0].stopped, true);
  assert.equal(music.bgm.center.isPlaying, false);
  music.bgm.play();
  assert.equal(sources[1].offset, 0);
  assert.equal(music.bgm.center.isPlaying, true);
  music.bgm.stop();
  const effects = createClipAudio(
    replay,
    context,
    {},
    { bgm: false, sfx: true }
  ).sounds;
  effects.pi.play(-1);
  assert.deepEqual(
    sources.map((s) => s.buffer.name),
    ['bgm', 'bgm', 'pi']
  );
  replay.fakeAudio.sounds.bgm.center.isPlaying = false;
  const both = createClipAudio(
    replay,
    context,
    {},
    { bgm: true, sfx: true }
  ).sounds;
  assert.equal(sources.length, 3);
  both.bgm.play();
  both.pi.play(1);
  assert.deepEqual(
    pans.map((p) => p.value),
    [-0.75, 0.75]
  );
  assert.deepEqual(
    sources.slice(-2).map((s) => s.buffer.name),
    ['bgm', 'pi']
  );
});

test('offline audio schedules effects and music changes on the recorded timeline', () => {
  const events = [];
  const context = {
    createGain: () => ({ gain: {}, connect() {} }),
    createBufferSource: () => ({
      connect() {},
      start(time, offset) {
        events.push(['start', time, offset]);
      },
      stop(time) {
        events.push(['stop', time]);
      },
    }),
  };
  const sound = { center: { media: { buffer: { duration: 83 } } } };
  const replay = {
    timeBGM: 15,
    audio: { sounds: { bgm: sound, pi: sound } },
    fakeAudio: { sounds: { bgm: { center: { isPlaying: true } } } },
  };
  let time = 0;
  const { sounds } = createClipAudio(
    replay,
    context,
    {},
    { bgm: true, sfx: true },
    () => time
  );
  time = 1.25;
  sounds.pi.play();
  time = 2.5;
  sounds.bgm.stop();
  time = 4;
  sounds.bgm.play();
  assert.deepEqual(events, [
    ['start', 0, 15],
    ['start', 1.25, undefined],
    ['stop', 2.5],
    ['start', 4, 0],
  ]);
});
