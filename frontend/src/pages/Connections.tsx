import { useEffect, useState } from "react";
import { Cloud, Mail, CalendarDays, Youtube, HardDrive, Github, ExternalLink, Unplug } from "lucide-react";
import { disconnectGoogle, getConnections, getGoogleConnectUrl } from "../lib/api";
const services=[{name:"Gmail",desc:"Search and read email",icon:Mail},{name:"Google Calendar",desc:"View upcoming events",icon:CalendarDays},{name:"Google Drive",desc:"Find and inspect files",icon:HardDrive},{name:"YouTube",desc:"Search videos",icon:Youtube}];
export function Connections(){
 const [connected,setConnected]=useState(false);const [error,setError]=useState("");const [loading,setLoading]=useState(false);
 const refresh=async()=>{try{setConnected((await getConnections()).google);setError("");}catch(e){setError((e as Error).message);}};
 useEffect(()=>{void refresh();const params=new URLSearchParams(location.search);if(params.get("google")==="connected"||params.get("google")==="denied"){history.replaceState({},"",location.pathname);void refresh();}},[]);
 const connect=async()=>{setLoading(true);try{location.href=await getGoogleConnectUrl();}catch(e){setError((e as Error).message);setLoading(false);}};
 const disconnect=async()=>{setLoading(true);try{await disconnectGoogle();setConnected(false);}catch(e){setError((e as Error).message);}finally{setLoading(false);}};
 return <section className="glass h-full overflow-y-auto p-5"><header className="mb-5 flex items-center gap-3"><Cloud className="text-cyan-300"/><div><h2 className="font-medium">Connections</h2><p className="text-xs text-slate-400">Authorize external accounts through their official sign-in pages.</p></div></header>
 <article className="rounded-xl border border-white/10 p-4"><div className="flex items-center gap-3"><Cloud className="text-cyan-300"/><div className="min-w-0 flex-1"><h3 className="font-medium">Google account</h3><p className="text-xs text-slate-400">Gmail, Calendar, Drive and YouTube read access</p></div><span className={`text-xs ${connected?"text-emerald-300":"text-slate-400"}`}>{connected?"Connected":"Not connected"}</span></div>
 <div className="mt-4 grid gap-2 sm:grid-cols-2">{services.map(s=><div key={s.name} className="flex items-center gap-2 rounded-lg bg-white/[0.03] p-3"><s.icon size={17} className="text-slate-300"/><div><p className="text-sm">{s.name}</p><p className="text-xs text-slate-500">{s.desc}</p></div></div>)}</div>
 <div className="mt-4 flex gap-2">{connected?<button className="control" onClick={()=>void disconnect()} disabled={loading}><Unplug size={14}/> Disconnect Google</button>:<button className="control" onClick={()=>void connect()} disabled={loading}><ExternalLink size={14}/>{loading?"Connecting…":"Connect Google"}</button>}</div></article>
 <article className="mt-3 rounded-xl border border-white/10 p-4"><div className="flex items-center gap-3"><Github/><div><h3 className="font-medium">GitHub</h3><p className="text-xs text-slate-400">Repository and issue access — integration planned.</p></div></div></article>
 {error&&<p role="alert" className="mt-3 text-sm text-rose-300">{error}</p>}
 <p className="mt-5 text-xs text-slate-500">Google integration currently requests read-only scopes. Account credentials stay on the ARCON server and OAuth tokens are encrypted at rest. Sending email, editing events and modifying files will require additional permissions and explicit confirmation.</p>
 </section>;
}
