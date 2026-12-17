/** Down-sample captured frames to 16 kHz mono PCM16 WAV (what Whisper wants). */
export function encodeWav(frames: Float32Array[], inputRate: number, outputRate = 16000): ArrayBuffer {
  const length = frames.reduce((n, f) => n + f.length, 0);
  const input = new Float32Array(length);
  let at = 0;
  for (const frame of frames) {
    input.set(frame, at);
    at += frame.length;
  }

  const rate = Math.min(outputRate, inputRate);
  const ratio = inputRate / rate;
  const count = Math.floor(length / ratio);
  const buffer = new ArrayBuffer(44 + count * 2);
  const view = new DataView(buffer);
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + count * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, count * 2, true);

  for (let i = 0; i < count; i++) {
    // Average each window so high frequencies don't alias into the speech band.
    const start = Math.floor(i * ratio);
    const end = Math.max(start + 1, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    const sample = Math.max(-1, Math.min(1, sum / (end - start)));
    view.setInt16(44 + i * 2, sample * 0x7fff, true);
  }
  return buffer;
}
