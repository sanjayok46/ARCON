import { motion } from "framer-motion";
import type { Turn } from "../assistant/controller";

export function Transcript({ turns, timestamps = false }: { turns: Turn[]; timestamps?: boolean }) {
  return (
    <ol className="space-y-4">
      {turns.map((turn) => (
        <motion.li key={turn.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
          <p className={`text-[11px] tracking-[0.2em] uppercase ${turn.role === "user" ? "text-slate-500" : "text-cyan-400"}`}>
            {turn.role === "user" ? "You" : "Arcon"}
            {timestamps && <span className="ml-2 tracking-normal normal-case text-slate-600">{new Date(turn.at).toLocaleTimeString()}</span>}
            {turn.interrupted && <span className="ml-2 text-amber-400">interrupted</span>}
            {turn.failed && <span className="ml-2 text-rose-400">failed</span>}
          </p>
          <p className="mt-1 text-sm leading-relaxed whitespace-pre-wrap break-words text-slate-200">{turn.content || "…"}</p>
        </motion.li>
      ))}
    </ol>
  );
}
