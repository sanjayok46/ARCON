/** The assistant's brain: owns the mic, the turn lifecycle and the visible state. */
import { streamChat, transcribe, type Message } from "../lib/api";
import { Chunker } from "../voice/chunker";
import { Mic } from "../voice/mic";
import { Speaker, type SpeakerLike } from "../voice/speaker";
import { Vad, rmsOf } from "../voice/vad";
import { isEcho, isStopCommand, parseWake } from "../voice/wake";
import { encodeWav } from "../voice/wav";
import { loadSettings, saveSettings, type Settings } from "./settings";

export type CoreState = "idle" | "listening" | "processing" | "speaking" | "interrupted";

export interface Turn extends Message {
  id: number;
  at: number;
  interrupted?: boolean;
  failed?: boolean;
}

export interface Snapshot {
  state: CoreState;
  micOn: boolean;
  following: boolean;
  holding: boolean;
  turns: Turn[];
  error: string;
  notice: string;
  pendingTranscript: string;
  settings: Settings;
}

export interface Deps {
  chat: typeof streamChat;
  transcribe: typeof transcribe;
  mic: Pick<Mic, "start" | "stop" | "sampleRate">;
  speaker: (onStart: () => void, onNotice: (m: string) => void, options: () => Settings) => SpeakerLike;
}

const PRE_ROLL_FRAMES = 24; // about half a second, so first syllables survive

export class Assistant {
  private snapshot: Snapshot = {
    state: "idle",
    micOn: false,
    following: false,
    holding: false,
    turns: [],
    error: "",
    notice: "",
    pendingTranscript: "",
    settings: loadSettings(),
  };
  private listeners = new Set<() => void>();
  private speaker: SpeakerLike;
  private vad: Vad;
  private preRoll: Float32Array[] = [];
  private recording: Float32Array[] | null = null;
  private overSpeech = false;
  private micLevel = 0;
  private micWave: Float32Array | null = null;
  private turn = 0; // bumps whenever the current reply is superseded
  private heard = 0; // bumps per utterance, so a stale transcript is ignored
  private chatAbort?: AbortController;
  private replying?: Turn;
  private lastSpoken = "";
  private followTimer?: ReturnType<typeof setTimeout>;
  private nextId = 1;
  private openedForHold = false;

  constructor(
    private deps: Deps = {
      chat: streamChat,
      transcribe,
      mic: new Mic(),
      speaker: (onStart, onNotice, options) => new Speaker(options, onStart, onNotice),
    },
  ) {
    this.speaker = deps.speaker(
      () => this.set({ state: "speaking" }),
      (notice) => this.set({ notice }),
      () => this.snapshot.settings,
    );
    const { sensitivity, silenceMs } = this.snapshot.settings;
    this.vad = new Vad({ sensitivity, silenceMs, maxMs: 20_000 });
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  getSnapshot = () => this.snapshot;

  private set(patch: Partial<Snapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((l) => l());
  }

  /** Real audio level for the visualiser: ARCON's voice while speaking, else the mic. */
  level() {
    return this.snapshot.state === "speaking" ? this.speaker.level() : this.snapshot.micOn ? this.micLevel : 0;
  }
  wave() {
    return this.snapshot.state === "speaking" ? this.speaker.wave() : this.micWave;
  }

  updateSettings(patch: Partial<Settings>) {
    const settings = { ...this.snapshot.settings, ...patch };
    saveSettings(settings);
    this.vad.options = { ...this.vad.options, sensitivity: settings.sensitivity, silenceMs: settings.silenceMs };
    this.set({ settings });
    if ("micId" in patch && this.snapshot.micOn) void this.startMic();
  }

  async startMic() {
    this.speaker.unlock();
    this.set({ error: "" });
    try {
      await this.deps.mic.start(this.snapshot.settings.micId, this.onFrame, () => {
        this.stopMic();
        this.set({ error: "The microphone was disconnected." });
      });
      this.set({ micOn: true });
    } catch (error) {
      const name = (error as Error).name;
      this.set({
        micOn: false,
        error:
          name === "NotAllowedError"
            ? "Microphone permission was refused. Allow it from the address bar and try again."
            : name === "OverconstrainedError" || name === "NotFoundError"
              ? "That microphone was not found. Choose another in Settings."
              : `Microphone error: ${(error as Error).message}`,
      });
    }
  }

  stopMic() {
    this.deps.mic.stop();
    this.vad.reset();
    this.recording = null;
    this.preRoll = [];
    this.micLevel = 0;
    this.micWave = null;
    this.set({ micOn: false, holding: false, state: this.snapshot.state === "listening" ? "idle" : this.snapshot.state });
  }

  onFrame = (frame: Float32Array) => {
    const rms = rmsOf(frame);
    this.micLevel = rms;
    this.micWave = frame;
    if (this.snapshot.holding) {
      if (this.recording && this.recording.length < 3000) this.recording.push(frame); // about a minute
      return;
    }
    const speaking = this.snapshot.state === "speaking";
    if (speaking && !this.snapshot.settings.bargeIn) {
      this.vad.reset();
      this.recording = null;
      return;
    }
    const event = this.vad.push(rms, (frame.length / this.deps.mic.sampleRate) * 1000, speaking);
    if (this.recording) this.recording.push(frame);
    else {
      this.preRoll.push(frame);
      if (this.preRoll.length > PRE_ROLL_FRAMES) this.preRoll.shift();
    }

    if (event === "start") {
      this.recording = [...this.preRoll];
      this.preRoll = [];
      this.overSpeech = speaking;
      if (speaking) this.interrupt();
      else if (this.snapshot.state === "idle") this.set({ state: "listening" });
    } else if (event === "end") {
      const audio = this.recording!;
      this.recording = null;
      void this.handleAudio(audio, false, this.overSpeech);
    } else if (event === "discard") {
      this.recording = null;
      if (this.snapshot.state === "listening") this.set({ state: "idle" });
    }
  };

  /** Push-to-talk: no wake word, no silence detection. */
  async holdStart() {
    if (this.snapshot.holding) return;
    this.speaker.unlock();
    this.interrupt();
    this.vad.reset();
    this.recording = [];
    this.set({ holding: true, state: "listening" });
    if (this.snapshot.micOn) return;
    this.openedForHold = true;
    await this.startMic();
    if (!this.snapshot.micOn) this.set({ holding: false, state: "idle" });
    else if (!this.snapshot.holding) this.closeHoldMic(); // released before the mic was ready
  }

  holdEnd() {
    if (!this.snapshot.holding) return;
    const audio = this.recording ?? [];
    this.recording = null;
    this.set({ holding: false, state: "idle" });
    if (audio.length > 8) void this.handleAudio(audio, true, false);
    this.closeHoldMic();
  }

  /** Push-to-talk must not leave a previously closed microphone open. */
  private closeHoldMic() {
    if (!this.openedForHold || !this.snapshot.micOn) return;
    this.openedForHold = false;
    this.stopMic();
  }

  private async handleAudio(frames: Float32Array[], direct: boolean, overSpeech: boolean) {
    const id = ++this.heard;
    const turn = this.turn;
    if (this.snapshot.state !== "speaking") this.set({ state: "processing" });
    let text: string;
    try {
      text = await this.deps.transcribe(encodeWav(frames, this.deps.mic.sampleRate));
    } catch (error) {
      if (id === this.heard) this.set({ state: this.replying ? this.snapshot.state : "idle", error: (error as Error).message });
      return;
    }
    if (id !== this.heard || turn !== this.turn) return;

    const { woke, command } = parseWake(text);
    const addressed = direct || woke || this.snapshot.following || !this.snapshot.settings.requireWake;
    const ignore = !text || !addressed || (overSpeech && !woke && isEcho(text, this.lastSpoken));
    if (ignore) {
      // Noise or talk not meant for ARCON must not kill a reply already being prepared.
      if (this.snapshot.state === "processing" && !this.replying) this.set({ state: "idle" });
      return;
    }
    if (woke && !command) return this.activate();
    if (isStopCommand(command)) {
      this.interrupt();
      this.set({ state: "idle" });
      return;
    }
    this.set({ pendingTranscript: command });
  }

  confirmTranscript() {
    const text = this.snapshot.pendingTranscript;
    if (!text) return;
    this.set({ pendingTranscript: "" });
    void this.send(text);
  }

  rejectTranscript() {
    this.set({ pendingTranscript: "", state: this.snapshot.micOn ? "listening" : "idle" });
  }

  /** The wake word on its own. */
  async activate() {
    this.speaker.unlock();
    this.interrupt();
    const turn = this.turn;
    this.lastSpoken = "Yes, sir?";
    this.set({ state: "processing", turns: [...this.snapshot.turns, this.newTurn("assistant", "Yes, sir?")] });
    this.speaker.say("Yes, sir?");
    await this.speaker.drain();
    if (turn === this.turn) this.finish();
  }

  async send(input: string) {
    const content = input.trim().slice(0, 8000);
    if (!content) return;
    this.speaker.unlock();
    this.interrupt();
    const turn = this.turn;
    const user = this.newTurn("user", content);
    const reply = this.newTurn("assistant", "");
    this.replying = reply;
    this.lastSpoken = "";
    this.set({ state: "processing", error: "", notice: "", pendingTranscript: "", turns: [...this.snapshot.turns, user, reply] });

    const history: Message[] = this.snapshot.turns
      .filter((t) => t.content && !t.failed)
      .slice(-20)
      .map((t) => ({ role: t.role, content: t.content.slice(0, 8000) }));
    const chunker = new Chunker();
    const abort = (this.chatAbort = new AbortController());
    let text = "";
    try {
      await this.deps.chat(history, abort.signal, (delta) => {
        if (turn !== this.turn) return;
        text += delta;
        this.lastSpoken = text;
        this.patch(reply.id, { content: text });
        chunker.push(delta).forEach((piece) => this.speaker.say(piece));
      });
      if (turn !== this.turn) return;
      if (!text.trim()) throw new Error("The model returned an empty reply.");
      chunker.flush().forEach((piece) => this.speaker.say(piece));
    } catch (error) {
      if (turn !== this.turn) return;
      const message = (error as Error).message;
      this.patch(reply.id, { failed: true, content: text || "I'm afraid that request failed, sir." });
      this.set({ error: message });
      this.speaker.say("I'm afraid that request failed, sir.");
    }
    await this.speaker.drain();
    if (turn === this.turn) this.finish();
  }

  /** Stop talking and abandon the current reply. */
  interrupt() {
    const busy = this.snapshot.state === "speaking" || this.replying !== undefined;
    this.turn++;
    this.chatAbort?.abort();
    this.speaker.stop();
    if (this.replying) {
      const reply = this.replying;
      this.replying = undefined;
      const current = this.snapshot.turns.find((t) => t.id === reply.id);
      if (current?.content) this.patch(reply.id, { interrupted: true });
      else this.set({ turns: this.snapshot.turns.filter((t) => t.id !== reply.id) });
    }
    if (busy) {
      const turn = this.turn;
      this.set({ state: "interrupted" });
      setTimeout(() => {
        if (turn === this.turn && this.snapshot.state === "interrupted")
          this.set({ state: this.snapshot.micOn ? "listening" : "idle" });
      }, 400);
    }
  }

  cancel() {
    this.heard++;
    this.interrupt();
    this.vad.reset();
    this.recording = null;
    this.set({ state: "idle", following: false });
  }

  dismissNotice() {
    this.set({ notice: "" });
  }

  clear() {
    this.cancel();
    this.set({ turns: [], error: "", notice: "" });
  }

  private finish() {
    this.replying = undefined;
    clearTimeout(this.followTimer);
    const seconds = this.snapshot.settings.followUpSeconds;
    const following = this.snapshot.micOn && seconds > 0;
    this.set({ state: this.recording ? "listening" : "idle", following });
    if (following) this.followTimer = setTimeout(() => this.set({ following: false }), seconds * 1000);
  }

  private newTurn(role: Message["role"], content: string): Turn {
    return { id: this.nextId++, role, content, at: Date.now() };
  }

  private patch(id: number, patch: Partial<Turn>) {
    this.set({ turns: this.snapshot.turns.map((t) => (t.id === id ? { ...t, ...patch } : t)) });
  }
}
