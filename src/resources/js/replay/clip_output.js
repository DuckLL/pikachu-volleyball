// Let the browser back completed chunks with disk instead of holding a second
// contiguous copy of a long MP4. The muxer patches the mdat size at the end.
export class ClipFile {
  parts = [];
  length = 0;

  write({ position, data }) {
    if (position === this.length) {
      this.parts.push(new Blob([data]));
    } else {
      const previous = this.blob();
      this.parts = [
        previous.slice(0, position),
        new Blob([data]),
        previous.slice(position + data.length),
      ];
    }
    this.length = Math.max(this.length, position + data.length);
  }

  blob() {
    return new Blob(this.parts, { type: 'video/mp4' });
  }
}

// Use the same left/right separation as PikaStereoSound for both preview
// and offline audio. Centered sounds and music need no extra node.
export function connectClipAudio(context, source, output, volume, side) {
  const gain = context.createGain();
  gain.gain.value = volume;
  source.connect(gain);
  if (side && context.createStereoPanner) {
    const panner = context.createStereoPanner();
    panner.pan.value = side * 0.75;
    gain.connect(panner);
    panner.connect(output);
  } else gain.connect(output);
}

// Start within this buffer, offset into the original sound, and playback time.
export function soundInWindow(event, from, to) {
  const begin = Math.max(event.start, from);
  const end = Math.min(event.end, to);
  if (begin >= end) return null;
  return [begin - from, event.offset + (begin - event.start), end - begin];
}

const RATE = 48000;
export class AudioWindows {
  events = [];
  cursor = 0;
  pending = Promise.resolve();
  constructor(track, now) {
    this.track = track;
    this.now = now;
  }

  play(buffer, volume, loop, offset = 0, side = 0) {
    const start = this.now();
    const event = {
      buffer,
      volume,
      side,
      loop,
      offset,
      start,
      end: loop ? Infinity : start + buffer.duration,
    };
    this.events.push(event);
    return () => {
      event.end = this.now();
    };
  }

  // Limit PCM to a few seconds, and overlap one AAC job with the next
  // group of video frames. Always cut on the same absolute sample clock.
  async flush(time, last) {
    const end = Math.round(time * RATE);
    if (!last && end - this.cursor < 5 * RATE) return;
    await this.pending;
    if (this.error) throw this.error;
    if (end === this.cursor) return;
    const from = this.cursor / RATE,
      to = end / RATE;
    const context = new OfflineAudioContext(2, end - this.cursor, RATE);
    for (const event of this.events) {
      const window = soundInWindow(event, from, to);
      if (!window) continue;
      const [when, offset, duration] = window;
      const source = context.createBufferSource();
      source.buffer = event.buffer;
      source.loop = event.loop;
      connectClipAudio(
        context,
        source,
        context.destination,
        event.volume,
        event.side
      );
      source.start(when, offset % event.buffer.duration, duration);
    }
    this.cursor = end;
    this.events = this.events.filter((event) => event.end > to);
    this.pending = context
      .startRendering()
      .then((buffer) => this.track.add(buffer))
      .catch((error) => {
        this.error = error;
      });
    if (last) {
      await this.pending;
      if (this.error) throw this.error;
    }
  }
}
