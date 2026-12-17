"""HTTP API: health, verify, chat (server-sent events), transcribe, speak."""
import json
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, Field

from . import groq_client
from .config import GROQ_VOICES, get_settings
from .personality import system_message
from .security import require_client
from . import storage

MAX_AUDIO_BYTES = 4_000_000  # Vercel caps request bodies at about 4.5 MB
MAX_HISTORY_CHARS = 12_000  # keeps requests inside free-plan token limits

router = APIRouter(prefix="/api")
guard = [Depends(require_client)]


class Message(BaseModel):
    role: Literal["user", "assistant"]  # clients may not inject system messages
    content: str = Field(min_length=1, max_length=8000)


class ChatRequest(BaseModel):
    messages: list[Message] = Field(min_length=1, max_length=40)
    client_time: str | None = Field(default=None, max_length=120)


class SpeakRequest(BaseModel):
    text: str = Field(min_length=1, max_length=200)
    voice: str = "daniel"


def trim_history(messages: list[Message]) -> list[dict]:
    kept: list[dict] = []
    total = 0
    for message in reversed(messages):
        total += len(message.content)
        if kept and total > MAX_HISTORY_CHARS:
            break
        kept.append(message.model_dump())
    return kept[::-1]


@router.get("/health")
def health() -> dict:
    settings = get_settings()
    return {
        "groq_configured": bool(settings.groq_api_key),
        "auth_required": bool(settings.access_code) or settings.on_vercel,
        "access_code_missing": settings.on_vercel and not settings.access_code,
        "chat_model": settings.chat_model,
    }


@router.post("/verify", dependencies=guard)
def verify() -> dict:
    return {"ok": True}


def _event(payload: dict) -> str:
    return f"data: {json.dumps(payload)}\n\n"


@router.post("/chat", dependencies=guard)
async def chat(body: ChatRequest) -> StreamingResponse:
    memories = storage.recent_memories()
    prior = storage.recent_messages(24)
    messages = [system_message(body.client_time, memories, prior), *trim_history(body.messages)]
    deltas = await groq_client.open_chat_stream(get_settings(), messages)

    async def events():
        answer = []
        try:
            async for text in deltas:
                answer.append(text)
                yield _event({"delta": text})
            latest_user = next((m.content for m in reversed(body.messages) if m.role == "user"), "")
            if latest_user and answer:
                storage.save_turns([{"role": "user", "content": latest_user}, {"role": "assistant", "content": "".join(answer)}])
            yield _event({"done": True})
        except groq_client.GroqError as exc:
            yield _event({"error": exc.message})

    return StreamingResponse(events(), media_type="text/event-stream", headers={"Cache-Control": "no-store"})


@router.post("/transcribe", dependencies=guard)
async def transcribe(request: Request) -> dict:
    audio = bytearray()
    async for chunk in request.stream():
        audio.extend(chunk)
        if len(audio) > MAX_AUDIO_BYTES:
            raise HTTPException(413, "That recording is too long.")
    if len(audio) < 44 or audio[:4] != b"RIFF":
        raise HTTPException(400, "Expected WAV audio.")
    return {"text": await groq_client.transcribe(get_settings(), bytes(audio))}


@router.post("/speak", dependencies=guard)
async def speak(body: SpeakRequest) -> Response:
    if body.voice not in GROQ_VOICES:
        raise HTTPException(422, "Unknown voice.")
    audio = await groq_client.synthesize(get_settings(), body.text, body.voice)
    return Response(audio, media_type="audio/wav", headers={"Cache-Control": "no-store"})


async def groq_error_handler(_: Request, exc: groq_client.GroqError) -> JSONResponse:
    headers = {"Retry-After": exc.retry_after} if exc.retry_after else None
    return JSONResponse({"detail": exc.message}, status_code=exc.status, headers=headers)


class MemoryRequest(BaseModel):
    content: str = Field(min_length=1, max_length=2000)
    category: str = Field(default="general", max_length=40)

@router.get("/memory", dependencies=guard)
def list_memory() -> dict:
    return {"items": storage.recent_memories(200)}

@router.post("/memory", dependencies=guard)
def create_memory(body: MemoryRequest) -> dict:
    mid = storage.add_memory(body.content.strip(), body.category.strip() or "general")
    return {"id": mid, "content": body.content.strip(), "category": body.category}

@router.delete("/memory/{memory_id}", dependencies=guard)
def delete_memory(memory_id: str) -> dict:
    import uuid
    try: uuid.UUID(memory_id)
    except ValueError: raise HTTPException(400, "Invalid memory id.")
    from .storage import db
    with db() as c:
        cur = c.execute("DELETE FROM memories WHERE id=?", (memory_id,))
    if not cur.rowcount: raise HTTPException(404, "Memory not found.")
    return {"ok": True}

@router.get("/conversations", dependencies=guard)
def list_conversations() -> dict:
    from .storage import db
    with db() as c:
        rows = c.execute("SELECT id,title,created_at,updated_at FROM conversations ORDER BY updated_at DESC LIMIT 100").fetchall()
    return {"items": [dict(r) for r in rows]}

@router.get("/conversations/{conversation_id}", dependencies=guard)
def get_conversation(conversation_id: str) -> dict:
    from .storage import db
    with db() as c:
        rows = c.execute("SELECT role,content,created_at FROM messages WHERE conversation_id=? ORDER BY id", (conversation_id,)).fetchall()
        title = c.execute("SELECT title FROM conversations WHERE id=?", (conversation_id,)).fetchone()
    if not title: raise HTTPException(404, "Conversation not found.")
    return {"id": conversation_id, "title": title["title"], "messages": [dict(r) for r in rows]}

# Google OAuth foundation. Tokens are encrypted at rest; scopes are read-only by default.
import os, time, hmac, hashlib, base64, secrets
from urllib.parse import urlencode
import httpx
from cryptography.fernet import Fernet, InvalidToken
from fastapi.responses import RedirectResponse

GOOGLE_SCOPES = [
    "openid", "email", "profile",
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/calendar.events.readonly",
    "https://www.googleapis.com/auth/drive.readonly",
    "https://www.googleapis.com/auth/youtube.readonly",
]

def _fernet():
    key = os.getenv("ARCON_TOKEN_ENCRYPTION_KEY", "").strip()
    if not key: raise HTTPException(503, "Set ARCON_TOKEN_ENCRYPTION_KEY before connecting Google.")
    try: return Fernet(key.encode())
    except Exception: raise HTTPException(503, "ARCON_TOKEN_ENCRYPTION_KEY is invalid.")

def _google_config():
    cid=os.getenv("GOOGLE_CLIENT_ID", "").strip(); secret=os.getenv("GOOGLE_CLIENT_SECRET", "").strip()
    redirect=os.getenv("GOOGLE_REDIRECT_URI", "").strip()
    if not (cid and secret and redirect): raise HTTPException(503, "Google OAuth is not configured on the ARCON server.")
    return cid, secret, redirect

def _state_sign(value: str) -> str:
    secret=os.getenv("ARCON_ACCESS_CODE", "local-arcon-state-key").encode()
    sig=hmac.new(secret,value.encode(),hashlib.sha256).digest()
    return base64.urlsafe_b64encode(value.encode()+b"."+sig).decode().rstrip("=")

def _state_check(token: str) -> bool:
    try:
        raw=base64.urlsafe_b64decode(token + "="*((4-len(token)%4)%4)); value,sig=raw.rsplit(b".",1)
        secret=os.getenv("ARCON_ACCESS_CODE", "local-arcon-state-key").encode()
        return hmac.compare_digest(sig,hmac.new(secret,value,hashlib.sha256).digest()) and int(value.decode().split(":",1)[0]) > int(time.time())-600
    except Exception: return False

@router.get("/google/connect", dependencies=guard)
def google_connect():
    cid,_,redirect=_google_config(); _fernet()
    state=_state_sign(f"{int(time.time())+600}:{secrets.token_urlsafe(20)}")
    storage.put_secret("google_oauth_state", state)
    params={"client_id":cid,"redirect_uri":redirect,"response_type":"code","scope":" ".join(GOOGLE_SCOPES),"access_type":"offline","prompt":"consent","include_granted_scopes":"true","state":state}
    return {"url":"https://accounts.google.com/o/oauth2/v2/auth?"+urlencode(params)}

@router.get("/google/callback")
async def google_callback(code: str, state: str, error: str | None = None):
    if error: return RedirectResponse("/?google=denied")
    expected=storage.get_secret("google_oauth_state")
    if not expected or not hmac.compare_digest(expected,state) or not _state_check(state): raise HTTPException(400,"Google authorization state is invalid or expired.")
    cid,secret,redirect=_google_config()
    async with httpx.AsyncClient(timeout=25) as client:
        r=await client.post("https://oauth2.googleapis.com/token",data={"code":code,"client_id":cid,"client_secret":secret,"redirect_uri":redirect,"grant_type":"authorization_code"})
    if r.status_code>=400: raise HTTPException(502,"Google token exchange failed.")
    token=r.json(); token["expires_at"]=time.time()+token.get("expires_in",3600); encrypted=_fernet().encrypt(json.dumps(token).encode()).decode()
    storage.put_secret("google_tokens",encrypted); storage.delete_secret("google_oauth_state")
    return RedirectResponse("/?google=connected")

@router.get("/connections", dependencies=guard)
def connections_status():
    return {"google": bool(storage.get_secret("google_tokens")), "providers": ["gmail","calendar","drive","youtube"]}

@router.delete("/google/disconnect", dependencies=guard)
def google_disconnect():
    storage.delete_secret("google_tokens")
    return {"ok":True}

async def _google_access_token() -> str:
    encrypted=storage.get_secret("google_tokens")
    if not encrypted: raise HTTPException(401,"Connect Google in ARCON Settings first.")
    try: token=json.loads(_fernet().decrypt(encrypted.encode()))
    except (InvalidToken, ValueError): raise HTTPException(500,"Stored Google credentials could not be decrypted. Reconnect Google.")
    if token.get("expires_at",0) > time.time()+60 and token.get("access_token"): return token["access_token"]
    refresh=token.get("refresh_token")
    if not refresh: raise HTTPException(401,"Google session expired. Reconnect Google.")
    cid,secret,_=_google_config()
    async with httpx.AsyncClient(timeout=25) as client:
        r=await client.post("https://oauth2.googleapis.com/token",data={"client_id":cid,"client_secret":secret,"refresh_token":refresh,"grant_type":"refresh_token"})
    if r.status_code>=400: raise HTTPException(401,"Google session expired. Reconnect Google.")
    fresh=r.json(); token.update(fresh); token["expires_at"]=time.time()+fresh.get("expires_in",3600)
    storage.put_secret("google_tokens",_fernet().encrypt(json.dumps(token).encode()).decode())
    return token["access_token"]

@router.get("/google/gmail", dependencies=guard)
async def google_gmail(q: str = "is:unread", max_results: int = 10):
    access=await _google_access_token(); headers={"Authorization":f"Bearer {access}"}
    async with httpx.AsyncClient(timeout=25) as client:
        r=await client.get("https://gmail.googleapis.com/gmail/v1/users/me/messages",headers=headers,params={"q":q,"maxResults":max(1,min(max_results,25))})
    if r.status_code>=400: raise HTTPException(r.status_code,"Gmail request failed.")
    return r.json()

@router.get("/google/calendar", dependencies=guard)
async def google_calendar(max_results: int = 10):
    access=await _google_access_token(); headers={"Authorization":f"Bearer {access}"}
    async with httpx.AsyncClient(timeout=25) as client:
        r=await client.get("https://www.googleapis.com/calendar/v3/calendars/primary/events",headers=headers,params={"maxResults":max(1,min(max_results,50)),"orderBy":"startTime","singleEvents":"true","timeMin":time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime())})
    if r.status_code>=400: raise HTTPException(r.status_code,"Calendar request failed.")
    return r.json()

@router.get("/google/drive", dependencies=guard)
async def google_drive(q: str = "", max_results: int = 10):
    access=await _google_access_token(); headers={"Authorization":f"Bearer {access}"}
    params={"pageSize":max(1,min(max_results,50)),"fields":"files(id,name,mimeType,modifiedTime,webViewLink)"}
    if q: params["q"]=f"name contains '{q.replace(chr(39), '')}' and trashed=false"
    async with httpx.AsyncClient(timeout=25) as client: r=await client.get("https://www.googleapis.com/drive/v3/files",headers=headers,params=params)
    if r.status_code>=400: raise HTTPException(r.status_code,"Drive request failed.")
    return r.json()

@router.get("/google/youtube", dependencies=guard)
async def google_youtube(q: str, max_results: int = 10):
    access=await _google_access_token(); headers={"Authorization":f"Bearer {access}"}
    async with httpx.AsyncClient(timeout=25) as client: r=await client.get("https://www.googleapis.com/youtube/v3/search",headers=headers,params={"part":"snippet","type":"video","q":q,"maxResults":max(1,min(max_results,25))})
    if r.status_code>=400: raise HTTPException(r.status_code,"YouTube request failed.")
    return r.json()
