import { Download, Trash2 } from "lucide-react";
import type { Assistant, Snapshot } from "../assistant/controller";
import { Transcript } from "../components/Transcript";

export function Conversations({ assistant, snapshot }: { assistant: Assistant; snapshot: Snapshot }) {
  const download = () => {
    const text = snapshot.turns
      .map((t) => `[${new Date(t.at).toLocaleString()}] ${t.role === "user" ? "You" : "ARCON"}: ${t.content}`)
      .join("\n\n");
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    Object.assign(document.createElement("a"), { href: url, download: "arcon-conversation.txt" }).click();
    URL.revokeObjectURL(url);
  };
  return (
    <section className="glass flex h-full min-h-0 flex-col">
      <header className="flex flex-wrap items-center gap-3 border-b border-white/10 p-4">
        <div className="mr-auto">
          <h2 className="font-medium">Current conversation</h2>
          <p className="text-xs text-slate-400">Kept until you close or reload this page. Saved history arrives in Phase 2.</p>
        </div>
        <button className="control" onClick={download} disabled={!snapshot.turns.length}><Download size={15} /> Export</button>
        <button className="control" onClick={() => assistant.clear()} disabled={!snapshot.turns.length}><Trash2 size={15} /> Clear</button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        {snapshot.turns.length ? <Transcript turns={snapshot.turns} timestamps /> : <p className="text-sm text-slate-400">Nothing yet.</p>}
      </div>
    </section>
  );
}
