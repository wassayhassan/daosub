"""Cleaning up AI replies.
  strip_think()  drop <think>...</think> reasoning
  parse_json()   pull the JSON out of a reply (empty result if broken, so the caller can retry)
"""

import json


# Some models print their reasoning inside <think>...</think>. We keep only the part after it.
def strip_think(raw):
    """Drop a reasoning block if the model emitted one (also when only the closing tag is present)."""
    raw = raw or ""
    return raw.rsplit("</think>", 1)[1] if "</think>" in raw else raw


# We ask the model to reply in JSON (structured data). This finds the JSON in the reply and converts it into
# Python data. If the reply is broken it returns an empty result and the caller tries again.
def parse_json(raw, kind="object"):
    """Pull the JSON object/array out of a model reply; empty on failure (the caller retries)."""
    raw = strip_think(raw).replace("```json", "").replace("```", "")
    o, c = ("{", "}") if kind == "object" else ("[", "]")
    i, j = raw.find(o), raw.rfind(c)
    empty = {} if kind == "object" else []
    if i < 0 or j <= i:
        return empty
    try:
        return json.loads(raw[i:j + 1])
    except json.JSONDecodeError:
        return empty
