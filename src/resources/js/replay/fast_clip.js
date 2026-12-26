import {
  AudioBufferSource,
  BufferSource,
  StreamTarget,
  CanvasSource,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Input,
  MP4,
  Mp4OutputFormat,
  Output,
  canEncodeAudio,
  canEncodeVideo,
} from 'mediabunny';
import { AudioWindows, ClipFile } from './clip_output.js';
import { Sprite } from '@pixi/sprite';
import {
  AUDIO_BITRATE,
  clipBitrate,
  createClipSounds,
} from './replay_video.js';

const GROUP_FRAMES = 90;

// Plain HTTP on the LAN doesn't expose WebCodecs. Bound queued RGBA data
// independently of the keyframe interval, including at 4x resolution.
class SoftwareEncoder {
  constructor(canvas, video, index, start, signal) {
    this.canvas = canvas;
    this.video = video;
    this.index = index;
    this.start = start;
    this.signal = signal;
    this.workers = [];
    this.pending = [];
    this.frames = [];
    this.batchSize = Math.max(
      1,
      Math.floor((12 * 1024 * 1024) / (4 * canvas.width * canvas.height))
    );
    this.maxPending = Math.min(16, 4 * (navigator.hardwareConcurrency || 2));
  }

  async add(ctx, frame, last) {
    const { width, height } = this.canvas;
    this.frames.push(ctx.getImageData(0, 0, width, height).data);
    const offset = frame - this.start;
    const endGroup = last || (offset + 1) % GROUP_FRAMES === 0;
    if (this.frames.length < this.batchSize && !endGroup) return;
    if (this.pending.length >= this.maxPending) await this.drain();

    // Alternate groups so the next worker can start before the previous
    // one finishes. Replies from each worker arrive in submission order.
    const slot = Math.floor(offset / GROUP_FRAMES) % 2;
    if (!this.workers[slot]) {
      const worker = new Worker(
        new URL(
          /* webpackChunkName: "clip-worker" */ './clip_worker.js',
          import.meta.url
        )
      );
      const replies = [];
      worker.onmessage = ({ data }) => replies.shift()?.(data);
      worker.onerror = (event) => {
        this.error = new Error(event.message || 'clip-worker failed to load');
        for (const resolve of replies.splice(0)) resolve({});
      };
      this.workers.push({ worker, replies });
    }
    if (this.error) throw this.error;
    const { worker, replies } = this.workers[slot];
    this.pending.push({
      result: new Promise((resolve) => replies.push(resolve)),
      first: frame - (offset % GROUP_FRAMES),
    });
    worker.postMessage(
      {
        width,
        height,
        frames: this.frames,
        bitrate: clipBitrate(this.canvas),
        groupFrames: GROUP_FRAMES,
        last: endGroup,
      },
      this.frames.map((f) => f.buffer)
    );
    this.frames = [];
    if (last)
      while (this.pending.length && !this.signal.aborted) await this.drain();
  }

  async drain() {
    const { result, first } = this.pending.shift();
    const { bytes, error } = await result;
    if (this.error) throw this.error;
    if (error) throw new Error(error);
    if (!bytes) return;
    await copyPackets(
      bytes,
      this.video,
      this.index,
      this.start,
      first,
      this.signal
    );
  }

  close() {
    for (const { worker } of this.workers) worker.terminate();
  }
}

// HME produces constant-rate AVC. Preserve each recorded frame's duration
// across speed changes by remuxing its packets without decoding the picture.
async function copyPackets(bytes, video, index, start, first, signal) {
  const input = new Input({
    formats: [MP4],
    source: new BufferSource(bytes),
  });
  try {
    const track = await input.getPrimaryVideoTrack();
    const decoderConfig = await track.getDecoderConfig();
    const sink = new EncodedPacketSink(track);
    let frame = first;
    // HME marks even inter frames as seekable. Verify the AVC payload
    // before writing the MP4 sync sample table or seeking can show black.
    const packets = sink.packets(undefined, undefined, {
      verifyKeyPackets: true,
    });
    for await (const packet of packets) {
      if (signal.aborted) return;
      const time = index.secondsAt(frame);
      await video.add(
        packet.clone({
          timestamp: time - index.secondsAt(start),
          duration: index.secondsAt(frame + 1) - time,
        }),
        frame === start ? { decoderConfig } : undefined
      );
      frame++;
    }
  } finally {
    input.dispose();
  }
}

export async function encodeClip(
  player,
  canvas,
  { start, end, overlay, bgm, sfx, signal, progress }
) {
  const replay = player.pikaVolley;
  const index = player.index;
  const first = index.secondsAt(start);
  const duration = index.secondsAt(end + 1) - first;
  const { width, height } = canvas;
  const bitrate = clipBitrate(canvas);
  const native =
    window.VideoEncoder &&
    (await canEncodeVideo('avc', { width, height, bitrate }));
  const ctx = canvas.getContext('2d');
  const view = player.renderer.view;
  const direct = width === view.width && height === view.height;
  const source = direct ? view : canvas;
  const pixels = source.getContext('2d');
  const file = new ClipFile();
  const target = new StreamTarget(new WritableStream(file), {
    chunked: true,
    chunkSize: 4 * 1024 * 1024,
  });
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: false }),
    target,
  });
  const video = native
    ? new CanvasSource(source, { codec: 'avc', bitrate, keyFrameInterval: 3 })
    : new EncodedVideoPacketSource('avc');
  output.addVideoTrack(video);
  let encoder, mix, backdrop;
  let time = 0;
  if (bgm || sfx) {
    if (
      !(await canEncodeAudio('aac', {
        sampleRate: 48000,
        numberOfChannels: 2,
        bitrate: AUDIO_BITRATE,
      }))
    ) {
      const { registerAacEncoder } = await import(
        /* webpackChunkName: "clip-aac" */ '@mediabunny/aac-encoder'
      );
      registerAacEncoder();
    }
    const audio = new AudioBufferSource({
      codec: 'aac',
      bitrate: AUDIO_BITRATE,
    });
    output.addAudioTrack(audio);
    mix = new AudioWindows(audio, () => time);
    replay.audio = createClipSounds(replay, { bgm, sfx }, mix.play.bind(mix));
  } else replay.audio = replay.fakeAudio;
  const background = replay.view.game.bgContainer;
  const parent = background.parent;
  const wasVisible = background.visible;
  try {
    // The court has hundreds of static tiles. Render once at the same
    // resolution, behind the moving waves, clouds and players.
    if (wasVisible) {
      backdrop = new Sprite(
        player.renderer.generateTexture(background, {
          resolution: player.renderer.resolution,
        })
      );
      parent.addChildAt(backdrop, parent.getChildIndex(background));
      background.visible = false;
    }
    if (!native)
      encoder = new SoftwareEncoder(canvas, video, index, start, signal);
    await output.start();
    let lastYield = performance.now();
    for (let frame = start; frame <= end; frame++) {
      if (signal.aborted) return;
      time = index.secondsAt(frame) - first;
      if (frame > start) replay.gameLoop();
      if (overlay) replay.overlay.update(replay.physics);
      player.renderer.render(player.stage);
      if (!direct) ctx.drawImage(view, 0, 0, width, height);
      if (native)
        await video.add(time, index.secondsAt(frame + 1) - first - time);
      else await encoder.add(pixels, frame, frame === end);
      if (mix)
        await mix.flush(index.secondsAt(frame + 1) - first, frame === end);
      if (performance.now() - lastYield > 55) {
        if (direct) ctx.drawImage(view, 0, 0);
        progress((0.9 * time) / duration);
        await new Promise((resolve) => setTimeout(resolve, 0));
        lastYield = performance.now();
      }
    }

    if (signal.aborted) return;
    video.close();
    progress(0.93);
    await output.finalize();
    progress(1);
    return file.blob();
  } finally {
    background.visible = wasVisible;
    backdrop?.destroy({ texture: true, baseTexture: true });
    encoder?.close();
    if (output.state === 'started') await output.cancel();
  }
}
