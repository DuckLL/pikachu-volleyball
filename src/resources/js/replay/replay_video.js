import { connectClipAudio } from './clip_output.js';

export const AUDIO_BITRATE = 96000;

// Scale the video budget with the exported pixel count, with a floor at 1x.
export function clipBitrate({ width, height }) {
  return Math.max(800000, width * height * 3);
}

// Capture only the Pixi canvas. P2P labels, IP addresses and chat are DOM
// elements and never enter this stream. No microphone or screen permissions.
export function createClipAudio(
  replay,
  context,
  output,
  { bgm, sfx },
  now = () => 0
) {
  return createClipSounds(
    replay,
    { bgm, sfx },
    (buffer, volume, loop, offset, side) => {
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = loop;
      connectClipAudio(context, source, output, volume, side);
      source.start(now(), offset);
      return () => source.stop(now());
    }
  );
}

// Real-time and offline exports use the same sound events and seek position.
export function createClipSounds(replay, { bgm, sfx }, play) {
  const sounds = { ...replay.fakeAudio.sounds };
  const audio = replay.audio;
  if (bgm) {
    const buffer = audio.sounds.bgm.center.media.buffer;
    let stop;
    const music = {
      center: { isPlaying: false },
      play(offset = 0) {
        music.stop();
        stop = play(
          buffer,
          audio.properBGMVolume,
          true,
          offset % buffer.duration
        );
        music.center.isPlaying = true;
      },
      stop() {
        stop?.();
        stop = null;
        music.center.isPlaying = false;
      },
    };
    if (sounds.bgm.center.isPlaying) music.play(replay.timeBGM);
    sounds.bgm = music;
  }
  if (sfx) {
    for (const [name, sound] of Object.entries(audio.sounds)) {
      const buffer = sound.center.media.buffer;
      if (name === 'bgm' || !buffer) continue;
      sounds[name] = {
        play: (side = 0) =>
          play(buffer, audio.properSFXVolume, false, undefined, side),
        stop() {},
      };
    }
  }
  return { sounds };
}

// Chromium MediaRecorder uses a live WebM segment with no duration.
// Only extend its small, unindexed Info header with a millisecond timebase.
// Keep the encoded clusters as a Blob slice, even for long recordings.
export async function withDuration(blob, milliseconds) {
  if (!blob.type.startsWith('video/webm')) return blob;
  const bytes = new Uint8Array(await blob.slice(0, 256).arrayBuffer());
  const matches = (at, pattern) =>
    pattern.every((byte, i) => bytes[at + i] === byte);
  if (!matches(0, [0x1a, 0x45, 0xdf, 0xa3]) || !(bytes[4] & 0x80)) return blob;
  const segment = 5 + (bytes[4] & 0x7f);
  const prefix = [
    0x18, 0x53, 0x80, 0x67, 1, 255, 255, 255, 255, 255, 255, 255, 0x15, 0x49,
    0xa9, 0x66,
  ];
  if (!matches(segment, prefix)) return blob;
  const size = segment + prefix.length;
  const end = size + 1 + (bytes[size] & 0x7f);
  if (
    !(bytes[size] & 0x80) ||
    bytes[size] + 11 >= 255 ||
    !matches(size + 1, [0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40]) ||
    !matches(end, [0x16, 0x54, 0xae, 0x6b])
  )
    return blob;
  for (let i = size + 1; i < end; i++)
    if (matches(i, [0x44, 0x89])) return blob;
  const duration = new Uint8Array(11);
  duration.set([0x44, 0x89, 0x88]);
  new DataView(duration.buffer).setFloat64(3, milliseconds);
  bytes[size] += duration.length;
  return new Blob([bytes.subarray(0, end), duration, blob.slice(end)], {
    type: blob.type,
  });
}

function record(canvas, stream) {
  const audio = stream.getAudioTracks().length > 0;
  const mimeType = [
    'video/mp4;codecs=avc1.42E028' + (audio ? ',mp4a.40.2' : ''),
    'video/webm;codecs=vp8' + (audio ? ',opus' : ''),
    'video/mp4',
    'video/webm',
  ].find((type) => MediaRecorder.isTypeSupported(type));
  const recorder = new MediaRecorder(stream, {
    ...(mimeType && { mimeType }),
    videoBitsPerSecond: clipBitrate(canvas),
    audioBitsPerSecond: AUDIO_BITRATE,
  });
  const chunks = [];
  let failed = false;
  const done = new Promise((resolve) => {
    recorder.ondataavailable = (event) => {
      if (event.data.size) chunks.push(event.data);
    };
    recorder.onerror = () => {
      failed = true;
    };
    recorder.onstop = resolve;
  });
  recorder.start(1000);
  return async () => {
    if (recorder.state !== 'inactive') recorder.stop();
    await done;
    if (failed || !chunks.length) throw new Error('Video capture failed');
    return new Blob(chunks, { type: chunks[0].type || recorder.mimeType });
  };
}

export async function renderClip(
  player,
  canvas,
  { start, end, overlay, bgm, sfx, download, fast, signal, progress }
) {
  const replay = player.pikaVolley;
  const saved = replay.replayFrameCounter;
  const audio = replay.audio;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  let context, finish, stream;
  try {
    player.seekFrame(start);
    replay.seeking = true;
    if (!overlay) replay.overlay.hide();
    if (download && fast) {
      const { encodeClip } = await import(
        /* webpackChunkName: "clip-encoder" */ './fast_clip.js'
      );
      return await encodeClip(player, canvas, {
        start,
        end,
        overlay,
        bgm,
        sfx,
        signal,
        progress,
      });
    }
    let output;
    if (bgm || sfx) {
      context = new AudioContext();
      await context.resume();
      if (download) output = context.createMediaStreamDestination();
      replay.audio = createClipAudio(
        replay,
        context,
        output ?? context.destination,
        { bgm, sfx }
      );
    } else replay.audio = replay.fakeAudio;
    if (download) {
      player.renderer.render(player.stage);
      ctx.drawImage(player.renderer.view, 0, 0, canvas.width, canvas.height);
      stream = canvas.captureStream(60);
      if (output) stream.addTrack(output.stream.getAudioTracks()[0]);
      finish = record(canvas, stream);
    }
    const origin = performance.now();
    const startTime = player.index.secondsAt(start);
    // Include both marked frames, at the speeds in the file, independent
    // of the preview ticker and the user's slow-motion settings.
    for (let frame = start; frame <= end; frame++) {
      if (signal.aborted) break;
      if (document.hidden) throw new Error('Tab hidden');
      if (frame > start) replay.gameLoop();
      if (overlay) replay.overlay.update(replay.physics);
      player.renderer.render(player.stage);
      ctx.drawImage(player.renderer.view, 0, 0, canvas.width, canvas.height);
      progress((frame - start) / (end - start));
      const deadline =
        origin + (player.index.secondsAt(frame + 1) - startTime) * 1000;
      await new Promise((resolve) =>
        setTimeout(resolve, Math.max(0, deadline - performance.now()))
      );
    }
    if (!finish || signal.aborted) return;
    const stop = finish;
    finish = null;
    const blob = await stop();
    return withDuration(
      blob,
      (player.index.secondsAt(end + 1) - startTime) * 1000
    );
  } finally {
    if (finish) await finish().catch(() => {});
    stream?.getTracks().forEach((track) => track.stop());
    context?.close();
    replay.audio = audio;
    replay.seeking = false;
    player.seekFrame(saved);
  }
}
