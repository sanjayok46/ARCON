"""Thin async client for the three GroqCloud endpoints ARCON uses."""
import json
from collections.abc import AsyncIterator

import httpx

from .config import Settings

TIMEOUT = httpx.Timeout(45.0, connect=10.0)


class GroqError(Exception):
    def __init__(self, status: int, message: str, retry_after: str | None = None):
        super().__init__(message)
        self.status = status
        self.message = message
        self.retry_after = retry_after


def _client(settings: Settings) -> httpx.AsyncClient:
    if not settings.groq_api_key:
        raise GroqError(503, "GROQ_API_KEY is not configured on the server.")
    return httpx.AsyncClient(
        base_url=settings.base_url,
        headers={"Authorization": f"Bearer {settings.groq_api_key}"},
        timeout=TIMEOUT,
    )


def _error(response: httpx.Response) -> GroqError:
    """Turn an upstream failure into a safe message. Never echoes credentials."""
    try:
        detail = str(response.json()["error"]["message"])[:300]
    except Exception:
        detail = "No further detail."
    status = response.status_code
    if status == 401:
        return GroqError(502, "GroqCloud rejected the server's API key.")
    if status == 429:
        return GroqError(429, f"GroqCloud rate limit reached. {detail}", response.headers.get("retry-after"))
    return GroqError(502, f"GroqCloud error {status}: {detail}")


async def open_chat_stream(settings: Settings, messages: list[dict]) -> AsyncIterator[str]:
    """Connect first (so errors surface as HTTP errors), then yield text deltas."""
    payload = {
        "model": settings.chat_model,
        "messages": messages,
        "stream": True,
        "temperature": 0.6,
        "max_completion_tokens": 1200,
    }
    if "gpt-oss" in settings.chat_model:
        payload |= {"reasoning_effort": "low", "include_reasoning": False}

    client = _client(settings)
    try:
        response = await client.send(client.build_request("POST", "/chat/completions", json=payload), stream=True)
        if response.status_code != 200:
            await response.aread()
            raise _error(response)
    except httpx.HTTPError as exc:
        await client.aclose()
        raise GroqError(502, "Could not reach GroqCloud.") from exc
    except GroqError:
        await client.aclose()
        raise

    async def deltas() -> AsyncIterator[str]:
        try:
            async for line in response.aiter_lines():
                if not line.startswith("data:"):
                    continue
                data = line[5:].strip()
                if data == "[DONE]":
                    return
                chunk = json.loads(data)
                if "error" in chunk:
                    raise GroqError(502, "GroqCloud reported an error mid-reply.")
                choices = chunk.get("choices") or [{}]
                text = choices[0].get("delta", {}).get("content")
                if text:
                    yield text
            raise GroqError(502, "The reply from GroqCloud was cut off.")
        except (httpx.HTTPError, json.JSONDecodeError) as exc:
            raise GroqError(502, "The connection to GroqCloud dropped mid-reply.") from exc
        finally:
            await response.aclose()
            await client.aclose()

    return deltas()


async def transcribe(settings: Settings, audio: bytes) -> str:
    data = {
        "model": settings.stt_model,
        "response_format": "verbose_json",
        "language": "en",
        "temperature": "0",
        "prompt": "ARCON,",
    }
    try:
        async with _client(settings) as client:
            response = await client.post(
                "/audio/transcriptions", data=data, files={"file": ("speech.wav", audio, "audio/wav")}
            )
    except httpx.HTTPError as exc:
        raise GroqError(502, "Could not reach GroqCloud.") from exc
    if response.status_code != 200:
        raise _error(response)
    return clean_transcript(response.json())


def clean_transcript(result: dict) -> str:
    """Drop segments Whisper itself marks as probably not speech (it invents text on noise)."""
    segments = result.get("segments")
    if not segments:
        return str(result.get("text", "")).strip()
    kept = [
        s["text"]
        for s in segments
        if not (s.get("no_speech_prob", 0) > 0.6 and s.get("avg_logprob", 0) < -0.5)
    ]
    return "".join(kept).strip()


async def synthesize(settings: Settings, text: str, voice: str) -> bytes:
    payload = {"model": settings.tts_model, "input": text, "voice": voice, "response_format": "wav"}
    try:
        async with _client(settings) as client:
            response = await client.post("/audio/speech", json=payload)
    except httpx.HTTPError as exc:
        raise GroqError(502, "Could not reach GroqCloud.") from exc
    if response.status_code != 200:
        raise _error(response)
    return response.content
