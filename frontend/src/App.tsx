import { AnimatePresence, motion } from "framer-motion";
import { Activity, Brain, LayoutDashboard, Lock, MessagesSquare, Settings as Cog, Workflow, X, Plug } from "lucide-react";
import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import { Assistant } from "./assistant/controller";
import { getAccessCode, getHealth, setAccessCode, verifyAccess, type Health } from "./lib/api";
import { CommandCentre } from "./pages/CommandCentre";
import { Conversations } from "./pages/Conversations";
import { Settings } from "./pages/Settings";
import { Memory } from "./pages/Memory";
import { Connections } from "./pages/Connections";

const assistant = new Assistant();

const NAV = [
  { id: "command", label: "Command Centre", icon: LayoutDashboard },
  { id: "conversations", label: "Conversations", icon: MessagesSquare },
  { id: "memory", label: "Memory", icon: Brain },
  { id: "connections", label: "Connections", icon: Plug },
  { id: "automations", label: "Automations", icon: Workflow, phase: 4 },
  { id: "monitor", label: "System Monitor", icon: Activity, phase: 3 },
  { id: "settings", label: "Settings", icon: Cog },
] as const;

function Gate({ health, onPass }: { health: Health; onPass: () => void }) {
  const [code, setCode] = useState("");
  const [remember, setRemember] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!/^[\x20-\x7e]+$/.test(code)) return setError("Use letters, numbers and ordinary punctuation.");
    setAccessCode(code.trim(), remember);
    try {
      await verifyAccess();
      onPass();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <main className="grid min-h-dvh place-items-center p-4">
      <form onSubmit={submit} className="glass w-full max-w-sm space-y-4 p-6">
        <Lock className="text-cyan-300" />
        <h1 className="text-lg">ARCON is locked</h1>
        {health.access_code_missing ? (
          <p className="text-sm text-amber-300">Add an ARCON_ACCESS_CODE environment variable in Vercel, then redeploy.</p>
        ) : (
          <>
            <input type="password" autoFocus value={code} onChange={(e) => setCode(e.target.value)} placeholder="Access code" aria-label="Access code" className="field w-full" />
            <label className="flex gap-2 text-sm text-slate-400">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Remember on this computer
            </label>
            <button className="control w-full justify-center" disabled={!code}>Unlock</button>
          </>
        )}
        {error && <p role="alert" className="text-sm text-rose-400">{error}</p>}
      </form>
    </main>
  );
}

export default function App() {
  const snapshot = useSyncExternalStore(assistant.subscribe, assistant.getSnapshot);
  const [page, setPage] = useState<"command" | "conversations" | "memory" | "connections" | "settings">("command");
  const [health, setHealth] = useState<Health | null>(null);
  const [locked, setLocked] = useState(true);
  const [offline, setOffline] = useState("");

  useEffect(() => {
    getHealth()
      .then(async (h) => {
        setHealth(h);
        if (!h.auth_required) return setLocked(false);
        if (getAccessCode()) await verifyAccess().then(() => setLocked(false), () => {});
      })
      .catch((e) => setOffline((e as Error).message));
  }, []);

  useEffect(() => {
    if (locked) return;
    const typing = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest("input, textarea, select, button");
    const down = (e: KeyboardEvent) => {
      if (e.code === "Escape") assistant.cancel();
      // A button left focused by a mouse click shouldn't swallow push-to-talk.
      const clicked = e.target instanceof HTMLButtonElement && !e.target.matches(":focus-visible");
      if (e.code === "Space" && (clicked || !typing(e.target))) {
        e.preventDefault();
        if (clicked) (e.target as HTMLElement).blur();
        if (!e.repeat) void assistant.holdStart();
      }
    };
    const up = (e: KeyboardEvent) => e.code === "Space" && assistant.holdEnd();
    const blur = () => assistant.holdEnd();
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, [locked]);

  if (offline) return <main className="grid min-h-dvh place-items-center p-4 text-rose-300">{offline} Start the backend and reload.</main>;
  if (!health) return <main className="grid min-h-dvh place-items-center text-slate-400">Starting ARCON…</main>;
  if (locked) return <Gate health={health} onPass={() => setLocked(false)} />;

  const Page = { command: CommandCentre, conversations: Conversations, memory: Memory, connections: Connections, settings: Settings }[page];
  const banner = !health.groq_configured ? "GROQ_API_KEY is not set on the server, so ARCON cannot reply." : snapshot.error;

  return (
    <div className="flex h-dvh flex-col gap-3 p-3 md:flex-row">
      <nav className="glass flex shrink-0 gap-1 overflow-x-auto p-2 md:w-56 md:flex-col md:p-3">
        <div className="hidden px-2 pt-1 pb-5 md:block">
          <h1 className="text-xl font-semibold tracking-[0.4em] text-cyan-300">ARCON</h1>
          <p className="mt-1 text-[11px] text-slate-500">Beyond Commands. Into Intelligence.</p>
        </div>
        {NAV.map((item) => {
          const soon = "phase" in item;
          return (
            <button
              key={item.id}
              disabled={soon}
              aria-current={page === item.id}
              onClick={() => !soon && setPage(item.id as typeof page)}
              title={soon ? `Arrives in Phase ${item.phase}` : item.label}
              className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm whitespace-nowrap text-slate-300 transition enabled:cursor-pointer enabled:hover:bg-white/5 disabled:text-slate-600 aria-[current=true]:bg-cyan-400/10 aria-[current=true]:text-cyan-200"
            >
              <item.icon size={17} />
              <span className="max-md:sr-only">{item.label}</span>
              {soon && <span className="ml-auto text-[10px] max-md:hidden">Phase {item.phase}</span>}
            </button>
          );
        })}
      </nav>
      <main className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
        {banner && <p role="alert" className="rounded-lg border border-rose-400/30 bg-rose-500/10 px-4 py-2 text-sm text-rose-200">{banner}</p>}
        {snapshot.notice && (
          <p className="flex items-start gap-2 rounded-lg border border-amber-400/30 bg-amber-500/10 px-4 py-2 text-sm text-amber-200">
            <span className="flex-1">{snapshot.notice}</span>
            <button aria-label="Dismiss" onClick={() => assistant.dismissNotice()}><X size={15} /></button>
          </p>
        )}
        <AnimatePresence mode="wait">
          <motion.div key={page} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} className="min-h-0 flex-1 overflow-y-auto">
            <Page assistant={assistant} snapshot={snapshot} />
          </motion.div>
        </AnimatePresence>
      </main>
    </div>
  );
}
