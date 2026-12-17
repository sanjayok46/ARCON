"""Request guards. These protect the Groq quota behind the public endpoints."""
import hmac

from fastapi import Header, HTTPException

from .config import get_settings


def require_client(
    x_arcon_client: str = Header(default=""),
    x_arcon_access: str = Header(default=""),
) -> None:
    # A custom header forces a CORS preflight, and no CORS headers are sent,
    # so other websites cannot call these endpoints from your browser.
    if x_arcon_client != "web":
        raise HTTPException(403, "Request did not come from the ARCON interface.")
    settings = get_settings()
    if not settings.access_code:
        if settings.on_vercel:
            raise HTTPException(503, "Set ARCON_ACCESS_CODE in Vercel before using a public deployment.")
        return
    if not hmac.compare_digest(x_arcon_access.encode(), settings.access_code.encode()):
        raise HTTPException(401, "Incorrect access code.")
