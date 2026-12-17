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
    messages = [system_message(body.client_time), *trim_history(body.messages)]
    deltas = await groq_client.open_chat_stream(get_settings(), messages)

    async def events():
        try:
            async for text in deltas:
                yield _event({"delta": text})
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
