/** Energy-based voice activity detection with an adaptive noise floor. */
export interface VadOptions {
  sensitivity: number; // 0 (needs a loud voice) .. 1 (picks up quiet speech)
  silenceMs: number; // silence that ends an utterance
  maxMs: number;
}

export type VadEvent = "start" | "end" | "discard" | null;

export class Vad {
  speaking = false;
  private noise = 0.004;
  private loudMs = 0;
  private quietMs = 0;
  private voicedMs = 0;
  private totalMs = 0;

  constructor(public options: VadOptions) {}

  /** @param guarded true while ARCON is talking, to resist hearing itself */
  push(rms: number, frameMs: number, guarded = false): VadEvent {
    const base = 0.035 - 0.028 * this.options.sensitivity;
    const threshold = Math.max(base, this.noise * 3) * (guarded ? 2.5 : 1);
    const loud = rms > (this.speaking ? threshold * 0.6 : threshold);

    if (!this.speaking) {
      if (!loud && !guarded) this.noise = this.noise * 0.95 + rms * 0.05;
      // Decay rather than reset: speech dips between syllables.
      this.loudMs = loud ? this.loudMs + frameMs : Math.max(0, this.loudMs - frameMs / 2);
      if (this.loudMs < (guarded ? 250 : 100)) return null;
      this.speaking = true;
      this.quietMs = 0;
      this.voicedMs = this.totalMs = this.loudMs;
      return "start";
    }

    this.totalMs += frameMs;
    if (loud) {
      this.voicedMs += frameMs;
      this.quietMs = 0;
    } else this.quietMs += frameMs;

    if (this.quietMs < this.options.silenceMs && this.totalMs < this.options.maxMs) return null;
    const enough = this.voicedMs >= 250;
    this.reset();
    return enough ? "end" : "discard";
  }

  reset() {
    this.speaking = false;
    this.loudMs = this.quietMs = this.voicedMs = this.totalMs = 0;
  }
}

export function rmsOf(samples: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return samples.length ? Math.sqrt(sum / samples.length) : 0;
}
