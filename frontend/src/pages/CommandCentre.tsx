import { Check, Mic, MicOff, Radio, Send, Square, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Assistant, Snapshot } from "../assistant/controller";
import { AICore } from "../components/AICore";
import { Transcript } from "../components/Transcript";

function caption(s: Snapshot) {
  if (s.state === "listening") return s.holding ? "Listening — release to send" : "Listening";
  if (s.state === "processing") return "Thinking";
  if (s.state === "speaking") return "Speaking";
  if (s.state === "interrupted") return "Interrupted";
  if (!s.micOn) return "Microphone off";
  if (s.following) return "Go on, sir — no wake word needed";
  return s.settings.requireWake ? "Say “ARCON”" : "Ready";
}

export function CommandCentre({ assistant, snapshot }: { assistant: Assistant; snapshot: Snapshot }) {
  const [draft, setDraft] = useState("");
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [snapshot.turns]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void assistant.send(draft);
    setDraft("");
  };
  const busy = snapshot.state === "speaking" || snapshot.state === "processing";

  return (
    <div className="grid gap-4 lg:h-full lg:grid-cols-[1.3fr_1fr]">
      <section className="glass flex min-h-0 flex-col items-center justify-center gap-4 p-5">
        <button
          onClick={() => (busy ? assistant.cancel() : void assistant.activate())}
          aria-label={busy ? "Stop ARCON" : "Activate ARCON"}
          className="w-full max-w-[min(440px,52vh)] cursor-pointer rounded-full"
        >
          <AICore assistant={assistant} />
        </button>
        <p role="status" data-state={snapshot.state} className="text-sm tracking-[0.25em] text-cyan-200 uppercase">
          {caption(snapshot)}
        </p>
        <div className="flex flex-wrap justify-center gap-3">
          <button className="control" aria-pressed={snapshot.micOn} onClick={() => (snapshot.micOn ? assistant.stopMic() : void assistant.startMic())}>
            {snapshot.micOn ? <Mic size={16} /> : <MicOff size={16} />}
            {snapshot.micOn ? "Mic on" : "Start listening"}
          </button>
          <button
            className="control touch-none select-none"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              void assistant.holdStart();
            }}
            onPointerUp={() => assistant.holdEnd()}
            onPointerCancel={() => assistant.holdEnd()}
          >
            <Radio size={16} /> Hold to talk <kbd className="text-xs text-slate-500">Space</kbd>
          </button>
          <button className="control" disabled={!busy} onClick={() => assistant.cancel()}>
            <Square size={14} /> Stop <kbd className="text-xs text-slate-500">Esc</kbd>
          </button>
        </div>
      </section>

      {snapshot.pendingTranscript && (
        <section className="glass flex flex-col gap-3 p-4 lg:col-span-2" aria-live="assertive">
          <div>
            <p className="text-xs uppercase tracking-widest text-amber-300">Please verify what ARCON heard</p>
            <p className="mt-2 text-base text-slate-100">“{snapshot.pendingTranscript}”</p>
            <p className="mt-1 text-xs text-slate-400">ARCON will not execute this voice command until you confirm it.</p>
          </div>
          <div className="flex gap-2">
            <button className="control" onClick={() => assistant.confirmTranscript()}><Check size={15}/> Confirm &amp; send</button>
            <button className="control" onClick={() => assistant.rejectTranscript()}><X size={15}/> Discard</button>
          </div>
        </section>
      )}
      <section className="glass flex h-96 flex-col lg:h-auto lg:min-h-0">
        <div ref={log} aria-live="polite" className="min-h-0 flex-1 overflow-y-auto p-5">
          {snapshot.turns.length ? (
            <Transcript turns={snapshot.turns} />
          ) : (
            <p className="text-sm text-slate-400">Start listening and say “ARCON”, hold Space to talk, or type below.</p>
          )}
        </div>
        <form onSubmit={submit} className="flex gap-2 border-t border-white/10 p-3">
          <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Type a message" aria-label="Message" maxLength={8000} className="field flex-1" />
          <button className="control" disabled={!draft.trim()} aria-label="Send">
            <Send size={16} />
          </button>
        </form>
      </section>
    </div>
  );
}
