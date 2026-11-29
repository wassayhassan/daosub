"""Errors and helpers for failures when calling the AI service.
  QuotaExhausted  'free quota / credit used up' (the program stops cleanly with progress saved)
  error_text()    readable text of an API error
  retry_delay()   how long the service asks us to wait
"""

import json
import re


# A custom error meaning 'the free quota or credit is used up'. It lets the program stop cleanly with progress
# saved.
class QuotaExhausted(Exception):
    """The API's daily free quota is used up. Progress is saved; rerun later and it resumes."""


# Builds a readable text from an API error, including extra details some services attach.
def error_text(e):
    """The error message plus the API's details (Gemini puts the quota name and the retry delay there)."""
    body = getattr(e, "body", None)
    try:
        extra = json.dumps(body) if body is not None else ""
    except (TypeError, ValueError):
        extra = str(body)
    return f"{e} {extra}"


# If the API says 'try again in N seconds', find that number so we can wait exactly that long.
def retry_delay(e):
    """Seconds the API asks us to wait (Retry-After header, Gemini's retryDelay or "retry in Ns"), else None."""
    try:
        h = getattr(getattr(e, "response", None), "headers", None) or {}
        if h.get("retry-after"):
            return float(h["retry-after"])
    except (TypeError, ValueError):
        pass
    text = error_text(e)
    m = (re.search(r"retryDelay['\"]?\s*:\s*['\"]?(\d+(?:\.\d+)?)s", text)
         or re.search(r"retry in (\d+(?:\.\d+)?)\s*s", text, re.I))
    return float(m.group(1)) if m else None
