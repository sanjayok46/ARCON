"""Browser end-to-end test: fake microphone -> real UI and backend -> fake GroqCloud.

Run from the project root after `npm run build`:  python e2e/run.py
"""
import math
import os
import random
import struct
import subprocess
import sys
import tempfile
import time
import urllib.request
import wave
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
APP, FAKE = "http://localhost:8765", "http://127.0.0.1:8766"


def make_mic_audio(path: str) -> None:
    """Silence, a phrase at 2 s, then a second phrase at 7 s (the interruption)."""
    rate, rng = 48000, random.Random(1)
    frames = bytearray()
    for i in range(rate * 25):
        t = i / rate
        voiced = 2 <= t < 3.5 or 7 <= t < 8.2
        envelope = abs(math.sin(t * 2 * math.pi * 3)) if voiced else 0
        tone = sum(math.sin(2 * math.pi * f * t) for f in (180, 360, 720, 1100)) / 4
        sample = envelope * (0.6 * tone + 0.4 * rng.uniform(-1, 1))
        frames += struct.pack("<h", int(sample * 20000))
    with wave.open(path, "wb") as w:
        w.setparams((1, 2, rate, 0, "NONE", ""))
        w.writeframes(bytes(frames))


def serve(app: str, port: int, directory: Path, env: dict) -> subprocess.Popen:
    return subprocess.Popen(
        [sys.executable, "-m", "uvicorn", app, "--port", str(port), "--app-dir", str(directory), "--log-level", "warning"],
        env=env,
    )


def wait(url: str) -> None:
    for _ in range(100):
        try:
            urllib.request.urlopen(url, timeout=1)
            return
        except urllib.error.HTTPError:
            return
        except OSError:
            time.sleep(0.1)
    raise RuntimeError(f"{url} did not start")


def main() -> None:
    shots = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(tempfile.mkdtemp())
    mic = str(Path(tempfile.mkdtemp()) / "mic.wav")
    make_mic_audio(mic)
    env = {**os.environ, "GROQ_API_KEY": "fake-key", "GROQ_BASE_URL": FAKE, "ARCON_ACCESS_CODE": "test-code"}
    env.pop("VERCEL", None)
    servers = [serve("fake_groq:app", 8766, ROOT / "e2e", env), serve("arcon.main:app", 8765, ROOT / "backend", env)]
    try:
        wait(FAKE)
        wait(f"{APP}/api/health")
        with sync_playwright() as p:
            browser = p.chromium.launch(args=[
                "--use-fake-ui-for-media-stream",
                "--use-fake-device-for-media-stream",
                f"--use-file-for-fake-audio-capture={mic}%noloop",
                "--autoplay-policy=no-user-gesture-required",
            ])
            page = browser.new_page(viewport={"width": 1366, "height": 768})
            problems: list[str] = []
            page.on("pageerror", lambda e: problems.append(str(e)))
            page.goto(APP)
            page.get_by_label("Access code").fill("wrong")
            page.get_by_role("button", name="Unlock").click()
            page.get_by_text("Incorrect access code.").wait_for()
            page.get_by_label("Access code").fill("test-code")
            page.get_by_role("button", name="Unlock").click()
            page.get_by_role("status").wait_for()
            page.evaluate("""() => {
                window.states = ['idle'];
                new MutationObserver(() => {
                  const s = document.querySelector('[data-state]')?.dataset.state;
                  if (s && states.at(-1) !== s) states.push(s);
                }).observe(document.body, {subtree: true, attributes: true, childList: true});
            }""")
            page.get_by_role("button", name="Start listening").click()
            page.wait_for_selector("[data-state=speaking]", timeout=15000)
            page.wait_for_timeout(700)
            page.screenshot(path=str(shots / "speaking.png"))
            page.wait_for_selector("[data-state=interrupted]", timeout=10000)
            page.wait_for_selector("[data-state=speaking]", timeout=15000)
            page.wait_for_selector("[data-state=idle]", timeout=20000)
            states = page.evaluate("states")
            print("states:", " > ".join(states))
            for state in ("listening", "processing", "speaking", "interrupted"):
                assert state in states, f"never reached {state}"
            assert page.get_by_text("The capital of France is Paris.").count() >= 1
            page.screenshot(path=str(shots / "idle.png"))
            page.get_by_role("button", name="Settings").click()
            page.get_by_label("Speech engine").wait_for()
            page.screenshot(path=str(shots / "settings.png"))
            page.set_viewport_size({"width": 390, "height": 844})
            page.get_by_role("button", name="Command Centre").click()
            page.wait_for_timeout(500)
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "page scrolls sideways on a phone"
            page.screenshot(path=str(shots / "phone.png"))
            assert not problems, problems
            browser.close()
        print("E2E PASSED; screenshots in", shots)
    finally:
        for server in servers:
            server.terminate()


if __name__ == "__main__":
    main()
