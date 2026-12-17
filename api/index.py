"""Vercel entry point. Exposes the FastAPI app as a Python function."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

from arcon.main import app  # noqa: E402,F401
