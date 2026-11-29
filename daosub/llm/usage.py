"""Counts how many requests and tokens the run used, and prints the total when the program ends.
  USAGE  the running totals (updated by llm/client.py)
"""

import atexit
import sys
from daosub.utils.timing import stamp


# Running totals of requests and tokens (APIs bill by tokens). Printed when the program ends.
USAGE = {"requests": 0, "in": 0, "out": 0}


# Prints the request and token totals.
def _print_usage():
    if USAGE["requests"]:
        print(f"\n[{stamp()}] API usage this run: {USAGE['requests']} requests, "
              f"{USAGE['in']:,} input + {USAGE['out']:,} output tokens", file=sys.stderr)


# atexit: run this function automatically when the program ends, even after an error.
atexit.register(_print_usage)
