import { Volume2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type { Assistant, Snapshot } from "../assistant/controller";

const GROQ_VOICES = ["daniel", "troy", "austin", "autumn", "diana", "hannah"];

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="grid gap-2 border-b border-white/5 py-3 sm:grid-cols-[1fr_1fr] sm:items-center">
      <span>
        <span className="text-sm">{label}</span>
        {hint && <span className="block text-xs text-slate-400">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

export function Settings({ assistant, snapshot }: { assistant: Assistant; snapshot: Snapshot }) {
  const s = snapshot.settings;
  const set = assistant.updateSettings.bind(assistant);
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);

  useEffect(() => {
    const load = async () => {
      const devices = (await navigator.mediaDevices?.enumerateDevices()) ?? [];
      setMics(devices.filter((d) => d.kind === "audioinput" && d.deviceId));
      if ("speechSynthesis" in window) setVoices(speechSynthesis.getVoices().filter((v) => v.lang.startsWith("en")));
    };
    void load();
    navigator.mediaDevices?.addEventListener("devicechange", load);
    window.speechSynthesis?.addEventListener("voiceschanged", load);
    return () => {
      navigator.mediaDevices?.removeEventListener("devicechange", load);
      window.speechSynthesis?.removeEventListener("voiceschanged", load);
    };
  }, [snapshot.micOn]);

  return (
    <section className="glass h-full overflow-y-auto p-5">
      <h2 className="font-medium">Voice</h2>
      <Row label="Microphone" hint={mics.length ? undefined : "Start listening once to list your devices."}>
        <select className="field" value={s.micId} onChange={(e) => set({ micId: e.target.value })}>
          <option value="">System default</option>
          {mics.map((m, i) => <option key={m.deviceId} value={m.deviceId}>{m.label || `Microphone ${i + 1}`}</option>)}
        </select>
      </Row>
      <Row label="Speech engine" hint="Groq: core follows the real waveform, limited free quota. Windows/browser: unlimited, core pulses per word.">
        <select className="field" value={s.engine} onChange={(e) => set({ engine: e.target.value as "groq" | "browser" })}>
          <option value="groq">Groq (Orpheus)</option>
          <option value="browser">Windows / browser voice</option>
        </select>
      </Row>
      {s.engine === "groq" ? (
        <Row label="Groq voice">
          <select className="field" value={s.groqVoice} onChange={(e) => set({ groqVoice: e.target.value })}>
            {GROQ_VOICES.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
        </Row>
      ) : (
        <Row label="Browser voice" hint="For a British voice pick an “en-GB” entry, such as Ryan in Microsoft Edge.">
          <select className="field" value={s.browserVoice} onChange={(e) => set({ browserVoice: e.target.value })}>
            <option value="">Best British voice available</option>
            {voices.map((v) => <option key={v.name} value={v.name}>{v.name} ({v.lang})</option>)}
          </select>
        </Row>
      )}
      <button className="control my-2" onClick={() => void assistant.activate()}><Volume2 size={15} /> Test voice</button>

      <h2 className="mt-6 font-medium">Listening</h2>
      <Row label="Require the wake word" hint="Off: ARCON answers everything it hears.">
        <input type="checkbox" className="size-4 accent-cyan-400" checked={s.requireWake} onChange={(e) => set({ requireWake: e.target.checked })} />
      </Row>
      <Row label="Interrupt by voice" hint="Headphones work best. Turn off if ARCON interrupts itself on speakers.">
        <input type="checkbox" className="size-4 accent-cyan-400" checked={s.bargeIn} onChange={(e) => set({ bargeIn: e.target.checked })} />
      </Row>
      <Row label={`Microphone sensitivity: ${Math.round(s.sensitivity * 100)}%`}>
        <input type="range" min={0} max={1} step={0.05} value={s.sensitivity} onChange={(e) => set({ sensitivity: Number(e.target.value) })} className="accent-cyan-400" />
      </Row>
      <Row label={`Pause before replying: ${(s.silenceMs / 1000).toFixed(1)} s`} hint="Shorter replies sooner; longer tolerates pauses.">
        <input type="range" min={400} max={2000} step={100} value={s.silenceMs} onChange={(e) => set({ silenceMs: Number(e.target.value) })} className="accent-cyan-400" />
      </Row>
      <Row label={`Follow-up window: ${s.followUpSeconds} s`} hint="How long you can continue without saying “ARCON”.">
        <input type="range" min={0} max={60} step={5} value={s.followUpSeconds} onChange={(e) => set({ followUpSeconds: Number(e.target.value) })} className="accent-cyan-400" />
      </Row>
      <p className="mt-5 text-xs text-slate-400">
        While the microphone is on, each phrase detected near you is sent to GroqCloud for transcription so the wake word can be found.
        Switch the mic off when you don't want that.
      </p>
    </section>
  );
}
