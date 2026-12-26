// Keep the reference frames across transfers. Only finish the MP4 when
// the entire group of pictures (or the end of the clip) has arrived.
let encoder;
let queue = Promise.resolve();
self.onmessage = ({ data }) => {
  queue = queue
    .then(() => encode(data))
    .catch((error) => {
      encoder?.delete();
      encoder = null;
      self.postMessage({ error: String(error) });
    });
};

async function encode({ width, height, frames, bitrate, groupFrames, last }) {
  if (!encoder) {
    if (!self.HME) self.importScripts('clip-h264.js');
    encoder = await self.HME.createH264MP4Encoder();
    encoder.width = width;
    encoder.height = height;
    encoder.frameRate = 30;
    encoder.speed = 10;
    encoder.groupOfPictures = groupFrames;
    encoder.kbps = Math.round(bitrate / 1000);
    encoder.initialize();
  }
  for (const frame of frames) encoder.addFrameRgba(frame);
  if (!last) {
    self.postMessage({});
    return;
  }
  encoder.finalize();
  const bytes = encoder.FS.readFile(encoder.outputFilename);
  encoder.FS.unlink(encoder.outputFilename);
  encoder.delete();
  encoder = null;
  self.postMessage({ bytes }, [bytes.buffer]);
}
