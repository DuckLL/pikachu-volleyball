import { renderClip } from './replay_video.js';

const get = (id) => document.getElementById(id);

export function setupClipEditor(player, seek, clock) {
  const editor = get('clip-editor');
  const dialog = get('clip-dialog');
  const replay = player.pikaVolley;
  const index = player.index;
  const length = replay.inputs.length;
  const start = get('clip-start');
  const end = get('clip-end');
  const preview = get('clip-preview');
  const download = get('clip-download');
  const save = get('clip-save');
  const bgm = get('clip-bgm');
  const sfx = get('clip-sfx');
  const error = get('clip-error');
  const fast =
    !!window.WebAssembly &&
    !!window.OfflineAudioContext &&
    !!window.WritableStream;
  const supported =
    fast ||
    (!!window.MediaRecorder && !!HTMLCanvasElement.prototype.captureStream);
  const current = () => replay.replayFrameCounter;
  const stamp = (frame) => {
    const milliseconds = Math.round(index.secondsAt(frame) * 1000);
    return (
      clock(milliseconds / 1000) +
      '.' +
      String(milliseconds % 1000).padStart(3, '0')
    );
  };
  const span = get('clip-span');
  let manual = false;
  let selected;
  function update() {
    const a = start.valueAsNumber,
      b = end.valueAsNumber;
    const valid = start.validity.valid && end.validity.valid && a < b;
    span.hidden = !editor.open || !valid;
    if (valid) {
      span.style.left = (100 * a) / length + '%';
      span.style.width = (100 * (b - a)) / length + '%';
    }
    preview.disabled = !valid;
    download.disabled = !valid || !supported;
    error.textContent = !valid
      ? editor.dataset.invalid
      : !supported
      ? editor.dataset.error
      : '';
    get('clip-duration').textContent = valid
      ? (index.secondsAt(b + 1) - index.secondsAt(a)).toFixed(2) +
        ' ' +
        editor.dataset.seconds
      : '';
    for (const input of [start, end]) {
      const jump = get(input === start ? 'jump-start' : 'jump-end');
      jump.disabled = !input.validity.valid;
      jump.textContent = jump.disabled ? '—' : stamp(input.valueAsNumber);
    }
    if (save.hasAttribute('href')) {
      URL.revokeObjectURL(save.href);
      save.removeAttribute('href');
      save.hidden = true;
    }
  }
  function setRange(a, b) {
    start.value = String(a);
    end.value = String(b);
    update();
  }
  function usePoint(whole) {
    const point = index.currentPoint(current());
    if (!point) return;
    manual = false;
    selected = point;
    setRange(whole ? point.start : point.clip, point.frame);
  }
  for (const input of [start, end]) {
    input.max = String(length);
    input.required = true;
    const side = input === start ? 'start' : 'end';
    const change = () => {
      manual = true;
      update();
    };
    input.oninput = change;
    get('mark-' + side).onclick = () => {
      editor.open = true;
      input.value = String(current());
      change();
    };
    get('jump-' + side).onclick = () => seek(input.valueAsNumber, false);
  }
  get('clip-point').onclick = () => usePoint(true);
  get('clip-moment').onclick = () => usePoint(false);
  editor.ontoggle = () => {
    if (editor.open && !manual && !selected && !save.hasAttribute('href')) {
      const frame = current();
      const point = index.currentPoint(frame);
      if (point) setRange(point.clip, point.frame);
      else {
        const from = index.frameAt(index.secondsAt(frame) - 7);
        setRange(
          from,
          Math.min(length, index.frameAt(index.secondsAt(from) + 7))
        );
      }
    }
    span.hidden = !editor.open || preview.disabled;
  };
  editor.hidden = length < 2;
  if (!editor.hidden) setRange(0, Math.min(length, index.frameAt(7)));
  bgm.disabled =
    !window.AudioContext || !replay.audio.sounds.bgm.center.media.buffer;
  bgm.checked = !bgm.disabled && get('turn-on-bgm-checkbox').checked;
  sfx.disabled =
    !window.AudioContext || !replay.audio.sounds.powerHit.center.media.buffer;
  sfx.checked = !sfx.disabled && get('turn-on-sfx-checkbox').checked;
  editor.onchange = update;
  async function run(recording) {
    error.textContent = '';
    const canvas = get('clip-canvas');
    const progress = get('clip-progress');
    const status = get('clip-status');
    const scale = Number(get('clip-scale').value);
    const a = start.valueAsNumber,
      b = end.valueAsNumber;
    const controller = new AbortController();
    get('clip-cancel').onclick = () => controller.abort();
    dialog.oncancel = (event) => {
      event.preventDefault();
      controller.abort();
    };
    status.textContent = recording
      ? fast
        ? status.dataset.encoding
        : status.dataset.recording
      : preview.textContent;
    canvas.width = 432 * scale;
    canvas.height = 304 * scale;
    progress.value = 0;
    dialog.classList.toggle('exporting', recording);
    dialog.showModal();
    try {
      seek(current(), false);
      const blob = await renderClip(player, canvas, {
        start: a,
        end: b,
        download: recording,
        fast,
        overlay: get('clip-overlay').checked,
        names: get('clip-names').checked,
        ips: get('clip-ips').checked,
        scores: get('clip-scores').checked,
        bgm: bgm.checked,
        sfx: sfx.checked,
        signal: controller.signal,
        progress: (value) => {
          progress.value = value;
        },
      });
      if (!blob || controller.signal.aborted) return;
      update();
      save.download =
        'volleyball-' +
        a +
        '-' +
        b +
        (blob.type.includes('mp4') ? '.mp4' : '.webm');
      save.href = URL.createObjectURL(blob);
      save.hidden = false;
      save.click();
    } catch (e) {
      if (!controller.signal.aborted) {
        console.error(e);
        error.textContent =
          e?.name === 'ChunkLoadError' || /clip-(worker|h264)/.test(e?.message)
            ? editor.dataset.encoderError
            : editor.dataset.error;
      }
    } finally {
      dialog.close();
    }
  }
  preview.onclick = () => run(false);
  download.onclick = () => run(true);
  return (event) => {
    if (manual) return;
    selected = event;
    setRange(event.clip, Math.min(length, index.frameAt(event.time + 1)));
  };
}
