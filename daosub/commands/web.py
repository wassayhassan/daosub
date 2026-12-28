"""Command `web`: launch the FastAPI backend server for the daosub web studio."""

import os
import sys
from pathlib import Path


def cmd_web(a):
    """Start the FastAPI backend server for the daosub web UI."""
    try:
        import uvicorn
    except ImportError:
        sys.exit("Web dependencies are not installed. Run: pip install -r requirements-web.txt")

    os.environ["DAOSUB_WORK_ROOT"] = str(Path(a.work_root).resolve())
    os.environ["DAOSUB_MODELS_FILE"] = str(Path(a.models_file).resolve())
    if a.no_local_paths:
        os.environ["DAOSUB_ALLOW_LOCAL_PATHS"] = "0"

    print(f"Starting daosub Studio API on http://{a.host}:{a.port}")
    print(f"  work root   : {os.environ['DAOSUB_WORK_ROOT']}")
    print(f"  models file : {os.environ['DAOSUB_MODELS_FILE']}")
    print("  Next.js UI  : cd web && npm run dev  -> http://localhost:3000")

    uvicorn.run(
        "daosub.web.app:app",
        host=a.host,
        port=a.port,
        reload=a.reload,
        log_level="info",
    )
