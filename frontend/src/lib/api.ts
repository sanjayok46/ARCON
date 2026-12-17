export interface Message {
  role: "user" | "assistant";
  content: string;
}

export interface Health {
  groq_configured: boolean;
  auth_required: boolean;
  access_code_missing: boolean;
  chat_model: string;
}

const KEY = "arcon.access";

export function getAccessCode() {
  try {
    return sessionStorage.getItem(KEY) ?? localStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
}

export function setAccessCode(code: string, remember: boolean) {
  try {
    sessionStorage.setItem(KEY, code);
    if (remember) localStorage.setItem(KEY, code);
    else localStorage.removeItem(KEY);
  } catch {
    /* storage blocked */
  }
}

async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("X-Arcon-Client", "web");
  const code = getAccessCode();
  // Header values must be Latin-1; codes are restricted to printable ASCII in the UI.
  if (code) headers.set("X-Arcon-Access", code);
  let response: Response;
  try {
    response = await fetch(path, { ...init, headers });
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new Error("The ARCON server could not be reached.");
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(typeof body?.detail === "string" ? body.detail : `Request failed (${response.status}).`);
  }
  return response;
}

const json = (body: unknown, signal?: AbortSignal): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
  signal,
});

export const getHealth = async (): Promise<Health> => (await request("/api/health")).json();

export const verifyAccess = async () => void (await request("/api/verify", { method: "POST" }));

export const fetchSpeech = async (text: string, voice: string, signal: AbortSignal) =>
  (await request("/api/speak", json({ text, voice }, signal))).arrayBuffer();

export const transcribe = async (wav: ArrayBuffer): Promise<string> =>
  (
    await (
      await request("/api/transcribe", { method: "POST", headers: { "Content-Type": "audio/wav" }, body: wav })
    ).json()
  ).text;

/** Reads the server-sent event stream; throws if it ends without an explicit "done". */
export async function streamChat(messages: Message[], signal: AbortSignal, onDelta: (text: string) => void) {
  const client_time = new Date().toString().slice(0, 120);
  const response = await request("/api/chat", json({ messages, client_time }, signal));
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const events = buffer.split("\n\n");
    buffer = events.pop()!;
    for (const event of events) {
      if (!event.startsWith("data: ")) continue;
      const data = JSON.parse(event.slice(6));
      if (data.error) throw new Error(data.error);
      if (data.done) return;
      if (data.delta) onDelta(data.delta);
    }
    if (done) throw new Error("The reply was cut off.");
  }
}

export interface MemoryItem { id: string; content: string; category: string; created_at: string; }
export async function getMemories(): Promise<MemoryItem[]> {
  return (await request("/api/memory")).then(r => r.json()).then(v => v.items ?? []);
}
export async function createMemory(content: string, category = "general") {
  return (await request("/api/memory", json({ content, category }))).json();
}
export async function deleteMemory(id: string) {
  await request(`/api/memory/${encodeURIComponent(id)}`, { method: "DELETE" });
}
export async function getGoogleConnectUrl(): Promise<string> {
  const data = await (await request("/api/google/connect")).json(); return data.url;
}
export async function getConnections(): Promise<{google:boolean;providers:string[]}> {
  return (await request("/api/connections")).json();
}
export async function disconnectGoogle() {
  await request("/api/google/disconnect", { method: "DELETE" });
}
export interface SavedConversation { id:string; title:string; created_at:string; updated_at:string; }
export async function getSavedConversations(): Promise<SavedConversation[]> {
  return (await request("/api/conversations")).then(r=>r.json()).then(v=>v.items??[]);
}
export async function getSavedConversation(id:string): Promise<{id:string;title:string;messages:{role:string;content:string;created_at:string}[]}> {
  return (await request(`/api/conversations/${encodeURIComponent(id)}`)).json();
}
