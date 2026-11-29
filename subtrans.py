#!/usr/bin/env python3
"""Launcher: `python subtrans.py <command> ...` (same as `python -m daosub <command> ...`).
All the code lives in the daosub/ package; see docs/ARCHITECTURE.md for a map."""
from daosub.cli import main

if __name__ == "__main__":
    main()
