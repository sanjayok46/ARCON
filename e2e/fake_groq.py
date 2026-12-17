"""TEST DOUBLE ONLY: stands in for GroqCloud so the browser test can run offline."""
import io
import json
import math
import struct
import wave

from fastapi import FastAPI, Request
from fastapi.responses import Response, StreamingResponse

app = FastAPI()


@app.post("/audio/transcriptions")
async def transcriptions(_: Request):
    return {"text": "ARCON, what is the capital of France?"}


@app.post("/chat/completions")
async def chat():
    def events():
        for part in ["Certainly, sir. ", "The capital of France is Paris."]:
            yield f"data: {json.dumps({'choices': [{'delta': {'content': part}}]})}\n\n"
        yield "data: [DONE]\n\n"

    return StreamingResponse(events(), media_type="text/event-stream")


@app.post("/audio/speech")
async def speech():
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setparams((1, 2, 24000, 0, "NONE", ""))
        w.writeframes(b"".join(
            struct.pack("<h", int(12000 * math.sin(i * 0.06) * abs(math.sin(i / 2000)))) for i in range(24000 * 3)
        ))
    return Response(out.getvalue(), media_type="audio/wav")
