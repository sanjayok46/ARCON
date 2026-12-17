/**
 * Speech output. Groq audio is played through an AnalyserNode so the core follows the real
 * waveform. The browser/Windows voice exposes no audio stream, only word-boundary events.
 */
import { fetchSpeech } from "../lib/api";

export interface VoiceOptions {
  engine: "groq" | "browser";
  groqVoice: string;
  browserVoice: string;
}

export interface SpeakerLike {
  unlock(): void;
  say(text: string): void;
  /** Resolves when everything queued has finished (or been stopped). */
  drain(): Promise<void>;
  stop(): void;
  level(): number;
  wave(): Float32Array | null;
}

export class Speaker implements SpeakerLike {
  private context?: AudioContext;
  private analyser?: AnalyserNode;
  private samples = new Float32Array(1024);
  private source?: AudioBufferSourceNode;
  private queue: Promise<void> = Promise.resolve();
  private generation = 0;
  private abort = new AbortController();
  private groqDown = false;
  private pulse = 0;
  private cache = new Map<string, ArrayBuffer>(); // short acknowledgements only

  constructor(
    private options: () => VoiceOptions,
    private onStart: () => void,
    private onNotice: (message: string) => void,
  ) {}

  /** Must be called from a click or key press, per browser autoplay rules. */
  unlock() {
    if (!this.context) {
      this.context = new AudioContext();
      this.analyser = this.context.createAnalyser();
      this.analyser.fftSize = 1024;
      this.analyser.connect(this.context.destination);
    }
    void this.context.resume();
  }

  say(text: string) {
    const generation = this.generation;
    const signal = this.abort.signal;
    const { engine, groqVoice } = this.options();
    // Start downloading straight away; playback stays in order.
    const audio = engine === "groq" && !this.groqDown ? this.fetch(text, groqVoice, signal) : null;
    this.queue = this.queue.then(async () => {
      if (generation !== this.generation) return;
      const data = audio ? await audio : null;
      if (generation !== this.generation) return;
      if (data) {
        try {
          await this.playBuffer(data, generation);
          return;
        } catch {
          this.onNotice("Could not play Groq audio; using the browser voice.");
        }
      }
      await this.playBrowser(text, generation);
    });
  }

  private async fetch(text: string, voice: string, signal: AbortSignal): Promise<ArrayBuffer | null> {
    const key = `${voice}:${text}`;
    const cached = this.cache.get(key);
    if (cached) return cached.slice(0);
    try {
      const data = await fetchSpeech(text, voice, signal);
      if (text.length < 20) this.cache.set(key, data.slice(0));
      return data;
    } catch (error) {
      if (!signal.aborted) {
        // Stay on the fallback for a minute so a rate limit isn't hammered.
        this.groqDown = true;
        setTimeout(() => (this.groqDown = false), 60_000);
        this.onNotice(`Groq voice unavailable, using the browser voice. ${(error as Error).message}`);
      }
      return null;
    }
  }

  private async playBuffer(data: ArrayBuffer, generation: number) {
    this.unlock();
    const buffer = await this.context!.decodeAudioData(data);
    if (generation !== this.generation) return;
    const source = this.context!.createBufferSource();
    source.buffer = buffer;
    source.connect(this.analyser!);
    this.source = source;
    await new Promise<void>((resolve) => {
      source.onended = () => resolve();
      source.start();
      this.onStart();
    });
    if (this.source === source) this.source = undefined;
  }

  private playBrowser(text: string, generation: number): Promise<void> {
    if (!("speechSynthesis" in window)) {
      this.onNotice("No speech output is available in this browser.");
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const utterance = new SpeechSynthesisUtterance(text);
      const voices = speechSynthesis.getVoices();
      const voice =
        voices.find((v) => v.name === this.options().browserVoice) ??
        voices.find((v) => v.lang === "en-GB" && /ryan|george|male/i.test(v.name) && !/female/i.test(v.name)) ??
        voices.find((v) => v.lang === "en-GB");
      if (voice) utterance.voice = voice;
      utterance.lang = voice?.lang ?? "en-GB";
      // Some browsers never fire "end"; don't let that freeze the assistant.
      const watchdog = setTimeout(done, 4000 + text.length * 120);
      function done() {
        clearTimeout(watchdog);
        resolve();
      }
      utterance.onstart = () => generation === this.generation && this.onStart();
      utterance.onboundary = () => (this.pulse = performance.now());
      utterance.onend = utterance.onerror = done;
      speechSynthesis.speak(utterance);
    });
  }

  drain() {
    return this.queue;
  }

  stop() {
    this.generation++;
    this.abort.abort();
    this.abort = new AbortController();
    this.source?.stop();
    this.source = undefined;
    if (typeof window !== "undefined" && "speechSynthesis" in window) speechSynthesis.cancel();
    this.queue = Promise.resolve();
  }

  level() {
    if (this.source && this.analyser) {
      this.analyser.getFloatTimeDomainData(this.samples);
      let sum = 0;
      for (const s of this.samples) sum += s * s;
      return Math.sqrt(sum / this.samples.length);
    }
    const age = performance.now() - this.pulse;
    return age < 250 ? 0.12 * (1 - age / 250) : 0;
  }

  wave() {
    return this.source ? this.samples : null;
  }
}
