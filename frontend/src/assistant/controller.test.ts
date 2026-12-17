import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SpeakerLike } from "../voice/speaker";
import { Assistant, type Deps } from "./controller";

const loud = new Float32Array(1024).fill(0.3);
const quiet = new Float32Array(1024);
const tick = () => vi.advanceTimersByTimeAsync(1);

function rig(overrides: Partial<Deps> = {}) {
  const said: string[] = [];
  let finishSpeech: () => void = () => {};
  let start: () => void = () => {};
  const speaker: SpeakerLike = {
    unlock() {},
    say(text) {
      said.push(text);
      start();
    },
    drain: () => new Promise<void>((r) => (finishSpeech = r)),
    stop: vi.fn(),
    level: () => 0,
    wave: () => null,
  };
  const mic = { sampleRate: 48000, start: vi.fn(async () => {}), stop: vi.fn() };
  const deps: Deps = {
    chat: vi.fn(async (_h, _s, onDelta) => onDelta("Certainly, sir. Paris.")),
    transcribe: vi.fn(async () => "ARCON, capital of France?"),
    mic,
    speaker: (onStart) => ((start = onStart), speaker),
    ...overrides,
  };
  const assistant = new Assistant(deps);
  const frames = (f: Float32Array, n: number) => Array.from({ length: n }, () => assistant.onFrame(f));
  const utter = async () => {
    frames(loud, 30);
    frames(quiet, 45);
    await tick();
  };
  const state = () => assistant.getSnapshot().state;
  return { assistant, deps, mic, said, speaker, frames, utter, state, done: async () => (finishSpeech(), await tick()) };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("assistant", () => {
  it("goes listening → speaking → idle and opens a follow-up window", async () => {
    const r = rig();
    await r.assistant.startMic();
    r.frames(loud, 10);
    expect(r.state()).toBe("listening");
    r.frames(loud, 20);
    r.frames(quiet, 45);
    await tick();
    expect(r.state()).toBe("speaking");
    expect(r.said).toEqual(["Certainly, sir.", "Paris."]);
    await r.done();
    expect(r.state()).toBe("idle");
    expect(r.assistant.getSnapshot().following).toBe(true);

    vi.mocked(r.deps.transcribe).mockResolvedValue("and of Spain?");
    await r.utter();
    expect(r.assistant.getSnapshot().pendingTranscript).toBe("and of Spain?");
    r.assistant.confirmTranscript();
    await tick();
    expect(r.deps.chat).toHaveBeenCalledTimes(2);
  });

  it("ignores speech without the wake word", async () => {
    const r = rig({ transcribe: vi.fn(async () => "pass the salt") });
    await r.assistant.startMic();
    await r.utter();
    expect(r.deps.chat).not.toHaveBeenCalled();
    expect(r.state()).toBe("idle");
  });

  it('answers the bare wake word with "Yes, sir?" without calling the model', async () => {
    const r = rig({ transcribe: vi.fn(async () => "Arcon.") });
    await r.assistant.startMic();
    await r.utter();
    expect(r.said).toEqual(["Yes, sir?"]);
    expect(r.deps.chat).not.toHaveBeenCalled();
  });

  it("can be interrupted by voice", async () => {
    const r = rig();
    await r.assistant.startMic();
    await r.utter();
    r.assistant.confirmTranscript();
    await tick();
    expect(r.state()).toBe("speaking");
    r.frames(loud, 20);
    expect(r.speaker.stop).toHaveBeenCalled();
    expect(r.state()).toBe("interrupted");
    await vi.advanceTimersByTimeAsync(500);
    expect(r.state()).toBe("listening");
    expect(r.assistant.getSnapshot().turns.at(-1)?.interrupted).toBe(true);
  });

  it("reports failure honestly", async () => {
    const r = rig({ chat: vi.fn(async () => Promise.reject(new Error("GroqCloud rate limit reached."))) });
    void r.assistant.send("hello");
    await tick();
    const s = r.assistant.getSnapshot();
    expect(s.error).toContain("rate limit");
    expect(s.turns.at(-1)?.failed).toBe(true);
    expect(r.said).toEqual(["I'm afraid that request failed, sir."]);
  });

  it("push-to-talk needs no wake word and closes the mic it opened", async () => {
    const r = rig({ transcribe: vi.fn(async () => "what's two plus two") });
    await r.assistant.holdStart();
    r.frames(loud, 30);
    r.assistant.holdEnd();
    await tick();
    r.assistant.confirmTranscript();
    await tick();
    expect(r.deps.chat).toHaveBeenCalledOnce();
    expect(r.mic.stop).toHaveBeenCalled();
    expect(r.assistant.getSnapshot().micOn).toBe(false);
  });

  it("drops a late reply after Stop", async () => {
    let emit: (t: string) => void = () => {};
    const r = rig({ chat: vi.fn((_h, _s, onDelta) => ((emit = onDelta), new Promise<void>(() => {}))) });
    void r.assistant.send("hello");
    r.assistant.cancel();
    emit("too late. ");
    expect(r.said).toEqual([]);
    expect(r.state()).toBe("idle");
  });
});
