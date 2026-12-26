import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import HME from 'h264-mp4-encoder';
import { BufferSource, EncodedPacketSink, Input, MP4 } from 'mediabunny';
import { clipBitrate } from '../src/resources/js/replay/replay_video.js';

test('2x replay video targets 1.5–2 Mbps and scales with export size', () => {
  const rates = [1, 2, 3, 4].map((scale) =>
    clipBitrate({ width: 432 * scale, height: 304 * scale })
  );
  assert.ok(rates[1] >= 1500000 && rates[1] <= 2000000);
  assert.ok(rates.every((rate, i) => rate > (rates[i - 1] ?? 0)));
});

test('WASM preserves a group across messages and flushes the short final group', async () => {
  const script = new URL(
    '../src/resources/js/replay/clip_worker.js',
    import.meta.url
  );
  const replies = [];
  const self = { HME, postMessage: (data) => replies.shift()(data) };
  runInNewContext(await readFile(script, 'utf8'), { self });
  function send(count, last) {
    const frames = Array.from(
      { length: count },
      () => new Uint8Array(64 * 64 * 4)
    );
    const reply = new Promise((resolve) => replies.push(resolve));
    self.onmessage({
      data: {
        width: 64,
        height: 64,
        bitrate: 800000,
        groupFrames: 8,
        frames,
        last,
      },
    });
    return reply;
  }
  const [partial, complete, tail] = await Promise.all([
    send(3, false),
    send(5, true),
    send(1, true),
  ]);
  assert.equal(partial.error, undefined);
  assert.equal(partial.bytes, undefined);
  for (const [message, count] of [
    [complete, 8],
    [tail, 1],
  ]) {
    assert.equal(message.error, undefined);
    const input = new Input({
      formats: [MP4],
      source: new BufferSource(message.bytes),
    });
    try {
      const sink = new EncodedPacketSink(await input.getPrimaryVideoTrack());
      const types = [];
      for await (const packet of sink.packets(undefined, undefined, {
        verifyKeyPackets: true,
      }))
        types.push(packet.type);
      assert.equal(types.length, count);
      assert.equal(types[0], 'key');
      assert.ok(types.slice(1).every((type) => type === 'delta'));
    } finally {
      input.dispose();
    }
  }
});
