"""Clock helpers and the per-step stopwatch.
  stamp()      current time for log lines, e.g. 14:02:11
  hms(sec)     seconds -> h:mm:ss
  StepTimer    times each step of `run` and keeps totals in work/<video>/timing.json and timing.log
Change this file to alter how time is shown or recorded.
"""

import atexit
import json
import sys
import time
from pathlib import Path
from daosub.utils.files import save_json


# The current clock time like 14:02:11, used in log lines.
def stamp():
    return time.strftime("%H:%M:%S")


# Turns seconds into h:mm:ss, so 3725 becomes 1:02:05.
def hms(sec):
    sec = int(round(sec))
    return f"{sec // 3600}:{sec % 3600 // 60:02d}:{sec % 60:02d}"


# Display names for the steps in the time report.
STEP_NAMES = {"ocr": "1 OCR (local)", "clean": "2 clean + re-read gaps", "brief": "3 series brief (API)",
              "glossary": "4 glossary (API)", "translate": "5 translate (API)", "mux": "6 attach to video"}


# A stopwatch for each step of 'run'. begin(step) starts timing a step and stops the previous one.
class StepTimer:
    """Times each step of a run. Keeps a running total per work folder in timing.json (all runs added up) and a
    readable history in timing.log. The report is written when the run ends, even if it stops early."""

    def __init__(self, work):
        self.work = Path(work)
        self.t0, self.cur, self.cur_t, self.this, self.done = time.time(), None, 0.0, {}, False
        atexit.register(self.finish)

    def begin(self, key):
        self._close()
        self.cur, self.cur_t = key, time.time()

    def _close(self):
        if self.cur:
            self.this[self.cur] = self.this.get(self.cur, 0.0) + time.time() - self.cur_t
            self.cur = None

    # Called when the run ends (even if it crashed or was stopped): adds this run's times to timing.json and
    # prints the table.
    def finish(self):
        if self.done:
            return
        self.done = True
        self._close()
        total = time.time() - self.t0
        path = self.work / "timing.json"
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            data = {}
        steps = data.get("steps", {})
        for k, v in self.this.items():
            steps[k] = round(steps.get(k, 0.0) + v, 1)
        data.update(steps=steps, runs=data.get("runs", 0) + 1,
                    total_seconds=round(data.get("total_seconds", 0.0) + total, 1))
        rows = [f"  {STEP_NAMES.get(k, k):<26} this run {hms(self.this[k]):>8}   all runs {hms(steps[k]):>8}"
                for k in STEP_NAMES if k in self.this]
        report = (f"[{stamp()}] TIME for {self.work.name}\n" + "\n".join(rows)
                  + f"\n  {'total':<26} this run {hms(total):>8}   all runs {hms(data['total_seconds']):>8}"
                  + f"   (run #{data['runs']})")
        print("\n" + report, file=sys.stderr)
        try:
            save_json(path, data)
            with open(self.work / "timing.log", "a", encoding="utf-8") as f:
                f.write(time.strftime("%Y-%m-%d ") + report + "\n\n")
        except OSError:
            pass
