import { describe, expect, it } from "vitest";
import { Chunker } from "./chunker";
import { Vad, rmsOf } from "./vad";
import { isEcho, isStopCommand, parseWake } from "./wake";
import { encodeWav } from "./wav";

describe("wake word", () => {
  it.each([
    ["ARCON, what time is it?", "what time is it?"],
    ["Hey Arkon open the pod bay doors", "open the pod bay doors"],
    ["Okay, R-con. Tell me a joke.", "Tell me a joke."],
    ["What's the capital of France, Archon?", "What's the capital of France"],
    ["Arcon.", ""],
  ])("%s", (heard, command) => expect(parseWake(heard)).toEqual({ woke: true, command }));

  it("ignores ordinary talk", () => {
    for (const t of ["I bought an arcade machine", "We discussed argon gas yesterday at length", "Hello there"])
      expect(parseWake(t).woke).toBe(false);
  });
  it("recognises stop, but not sentences that merely contain it", () => {
    expect(isStopCommand("Stop.")).toBe(true);
    expect(isStopCommand("be quiet please")).toBe(true);
    expect(isStopCommand("how do I stop a docker container")).toBe(false);
  });
  it("recognises its own echo", () => {
    expect(isEcho("the capital of France", "Certainly. The capital of France is Paris.")).toBe(true);
    expect(isEcho("no, Germany please", "The capital of France is Paris.")).toBe(false);
  });
});

describe("voice activity detection", () => {
  const make = () => new Vad({ sensitivity: 0.6, silenceMs: 800, maxMs: 20000 });
  const run = (vad: Vad, rms: number, ms: number, guarded = false) =>
    Array.from({ length: ms / 20 }, () => vad.push(rms, 20, guarded)).filter(Boolean);

  it("starts on speech and ends after silence", () => {
    const vad = make();
    expect(run(vad, 0.001, 500)).toEqual([]);
    expect(run(vad, 0.2, 600)).toEqual(["start"]);
    expect(run(vad, 0.001, 400)).toEqual([]);
    expect(run(vad, 0.001, 600)).toEqual(["end"]);
  });
  it("discards clicks", () => expect([...run(make(), 0.2, 120), ...run(make(), 0.001, 100)]).toEqual(["start"]));
  it("needs a louder voice while ARCON is speaking", () => {
    expect(run(make(), 0.03, 600)).toEqual(["start"]);
    expect(run(make(), 0.03, 600, true)).toEqual([]);
    expect(run(make(), 0.2, 600, true)).toEqual(["start"]);
  });
  it("hears syllabic speech over its own voice", () => {
    const vad = make();
    const events = Array.from({ length: 60 }, (_, i) => vad.push(i % 8 < 6 ? 0.12 : 0.005, 20, true));
    expect(events).toContain("start");
  });
  it("measures RMS", () => expect(rmsOf([0.5, -0.5])).toBeCloseTo(0.5));
});

describe("audio and text", () => {
  it("writes 16 kHz mono WAV", () => {
    const view = new DataView(encodeWav([new Float32Array(4800)], 48000));
    expect(view.getUint32(24, true)).toBe(16000);
    expect(view.byteLength).toBe(44 + 1600 * 2);
  });
  it("chunks a stream: first sentence early, later ones packed, none over 200", () => {
    const chunker = new Chunker();
    const reply = "Certainly, sir. " + "This is one more sentence of the reply. ".repeat(12) + "x".repeat(450);
    const pieces: string[] = [];
    for (const ch of reply) pieces.push(...chunker.push(ch));
    pieces.push(...chunker.flush());
    expect(pieces[0]).toBe("Certainly, sir.");
    expect(pieces.every((p) => p.length <= 200)).toBe(true);
    expect(pieces[1].length).toBeGreaterThan(150);
    expect(pieces.join("").replace(/\s/g, "")).toBe(reply.replace(/\s/g, ""));
  });
});
