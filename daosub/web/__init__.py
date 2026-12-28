"""Web backend package for daosub (FastAPI).
Provides a REST + SSE API around the existing daosub pipeline and feature modules.
"""

from daosub.web.app import create_app

__all__ = ["create_app"]
