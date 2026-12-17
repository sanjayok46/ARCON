/** Microphone capture through an AudioWorklet: fixed-size frames of raw samples. */
const WORKLET = `
registerProcessor("arcon-capture", class extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(1024); this.n = 0; }
  process(inputs) {
    const ch = inputs[0][0];
    if (ch) for (let i = 0; i < ch.length; i++) {
      this.buf[this.n++] = ch[i];
      if (this.n === 1024) { this.port.postMessage(this.buf.slice()); this.n = 0; }
    }
    return true;
  }
});`;

export class Mic {
  private stream?: MediaStream;
  private context?: AudioContext;
  sampleRate = 48000;

  async start(deviceId: string, onFrame: (frame: Float32Array) => void, onLost: () => void) {
    this.stop();
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser cannot capture audio here. Use HTTPS or localhost.");
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    this.stream.getAudioTracks()[0].onended = onLost;
    this.context = new AudioContext();
    this.sampleRate = this.context.sampleRate;
    const url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
    try {
      await this.context.audioWorklet.addModule(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    const node = new AudioWorkletNode(this.context, "arcon-capture");
    node.port.onmessage = (event) => onFrame(event.data);
    this.context.createMediaStreamSource(this.stream).connect(node);
    node.connect(this.context.destination); // the node writes no output, so this is silent
    await this.context.resume();
  }

  stop() {
    this.stream?.getTracks().forEach((track) => track.stop());
    void this.context?.close();
    this.stream = undefined;
    this.context = undefined;
  }
}
