# ARCON: Phase 1 (Core Assistant)

"Beyond Commands. Into Intelligence."

## What works
- Wake word "ARCON" (alone it answers "Yes, sir?"), follow-up conversation without repeating it
- Push-to-talk (hold Space or the button), typed input, microphone selection
- Voice activity detection; interrupt by voice, Stop button or Esc
- GroqCloud chat (streamed), Whisper transcription, Orpheus speech with browser-voice fallback
- Animated core driven by live microphone and speech audio
- Command Centre, Conversations (this session only), Settings

Not built yet: memory, saved history, documents, images, web research, tools (Phase 2);
PC control and system monitor (Phase 3); reminders, automations (Phase 4).
ARCON is instructed to say so rather than pretend.

## Before you start
1. A GroqCloud API key.
2. In the Groq console, open the `canopylabs/orpheus-v1-english` model and accept its terms.
   Until you do, ARCON falls back to the browser voice.
3. Chrome or Edge.

## Deploy to Vercel
1. Put this folder in a Git repository (`.env` is ignored) and import it in Vercel.
   Leave the root directory as this folder; `vercel.json` supplies the build settings.
2. Project Settings > Environment Variables:
   - `GROQ_API_KEY`: your key
   - `ARCON_ACCESS_CODE`: a long passphrase of your choosing. Without it the deployment refuses
     requests, because anyone with the URL could otherwise spend your Groq quota.
3. Deploy (redeploy after changing variables). Open the URL, enter the access code, press
   **Start listening**, allow the microphone and say "ARCON".

The access code is not rate-limited against guessing, so make it long.

## Run locally on Windows
Needs Python 3.11+ and Node 22+.

    powershell -ExecutionPolicy Bypass -File .\start.ps1

The first run creates `.env` for your key. Then open http://localhost:8000.

## Dependencies
- Server: FastAPI, httpx (plus uvicorn and python-dotenv locally)
- Interface: React, Vite, TypeScript, Tailwind CSS, Framer Motion, Lucide

## Layout
    api/index.py          Vercel entry point
    backend/arcon/        config, security, personality, Groq client, routes
    frontend/src/voice/   mic, voice detection, wake word, speech output
    frontend/src/assistant/ state machine and settings
    frontend/src/components, pages
    e2e/                  browser test with a fake GroqCloud

The Phase 3 desktop agent will be a separate local program; Vercel cannot control your PC.
Phase 1 uses HTTP streaming; WebSockets will come with that agent.

## Tests
    pip install -r requirements-dev.txt
    python -m pytest backend/tests
    npm test --prefix frontend
    npm run build --prefix frontend
    pip install playwright && playwright install chromium && python e2e/run.py

## Privacy and limits
- With the mic on, every detected phrase goes to GroqCloud so the wake word can be found.
- Groq's free plan is small. Published figures at the time of writing (check your console):
  voice about 100 requests a day and 10 a minute; chat 8,000 tokens a minute. Each reply uses
  one or more voice requests. When the voice quota runs out, the browser voice takes over.
- The browser voice gives no audio stream, so the core pulses on word boundaries, where the
  voice reports them, instead of following the waveform.
- On speakers ARCON may hear itself. Use headphones or turn off "Interrupt by voice".
