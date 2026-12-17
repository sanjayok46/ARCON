import { Brain, Plus, Trash2, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { createMemory, deleteMemory, getMemories, type MemoryItem } from "../lib/api";

export function Memory() {
  const [items,setItems]=useState<MemoryItem[]>([]); const [content,setContent]=useState(""); const [category,setCategory]=useState("general"); const [error,setError]=useState(""); const [busy,setBusy]=useState(false);
  const refresh=async()=>{setBusy(true);try{setItems(await getMemories());setError("");}catch(e){setError((e as Error).message);}finally{setBusy(false);}};
  useEffect(()=>{void refresh();},[]);
  const add=async()=>{if(!content.trim())return;try{await createMemory(content.trim(),category);setContent("");await refresh();}catch(e){setError((e as Error).message);}};
  const remove=async(id:string)=>{try{await deleteMemory(id);setItems(v=>v.filter(x=>x.id!==id));}catch(e){setError((e as Error).message);}};
  return <section className="glass h-full overflow-y-auto p-5">
    <header className="mb-5 flex items-center gap-3"><Brain className="text-cyan-300"/><div><h2 className="font-medium">Persistent memory</h2><p className="text-xs text-slate-400">Facts you explicitly save are available to ARCON in future conversations.</p></div><button className="control ml-auto" onClick={()=>void refresh()}><RefreshCw size={14}/> Refresh</button></header>
    <div className="grid gap-2 rounded-xl border border-white/10 bg-white/[0.03] p-4">
      <label className="text-sm">Add a memory</label><textarea className="field min-h-24" value={content} onChange={e=>setContent(e.target.value)} placeholder="Example: My main project is ARCON, a Windows personal assistant." maxLength={2000}/>
      <div className="flex flex-wrap gap-2"><select className="field" value={category} onChange={e=>setCategory(e.target.value)}><option value="general">General</option><option value="project">Project</option><option value="preference">Preference</option><option value="study">Study</option></select><button className="control" onClick={()=>void add()} disabled={!content.trim()}><Plus size={15}/> Save memory</button></div>
    </div>
    {error&&<p role="alert" className="mt-3 text-sm text-rose-300">{error}</p>}
    <div className="mt-5 space-y-2">{items.map(item=><article key={item.id} className="flex items-start gap-3 rounded-lg border border-white/10 p-3"><div className="min-w-0 flex-1"><span className="text-[10px] uppercase tracking-wider text-cyan-300">{item.category}</span><p className="mt-1 whitespace-pre-wrap text-sm">{item.content}</p></div><button className="control" aria-label="Delete memory" onClick={()=>void remove(item.id)}><Trash2 size={14}/></button></article>)}{!busy&&!items.length&&<p className="text-sm text-slate-400">No saved memories yet. Add details you want ARCON to remember.</p>}</div>
    <p className="mt-5 text-xs text-slate-500">Conversation history and explicit memories are stored in the local SQLite database. Do not save passwords, API keys or authentication codes here.</p>
  </section>;
}
