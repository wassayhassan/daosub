"""Background job runner for daosub CLI commands with live SSE log streaming and cancellation."""

import asyncio
import os
import re
import signal
import sys
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional

from daosub.web.config import REPO_ROOT, build_subprocess_env

STEP_BANNER_RE = re.compile(r"STEP\s+(\d)/(\d):\s*(.+)")
REQ_RE = re.compile(r"request\s+#(\d+):")
SEG_RE = re.compile(r"segment\s+(\d+)/(\d+)\s+done")
BATCH_RE = re.compile(r"translated\s+(\d+)/(\d+)", re.I)


@dataclass
class Job:
    id: str
    project_id: str
    command: str
    args: List[str]
    status: str = "queued"  # queued | running | completed | failed | cancelled
    current_step: Optional[str] = None
    step_index: int = 0
    step_total: int = 0
    created_at: float = field(default_factory=time.time)
    started_at: Optional[float] = None
    finished_at: Optional[float] = None
    exit_code: Optional[int] = None
    error: Optional[str] = None
    logs: List[str] = field(default_factory=list)
    _proc: Optional[asyncio.subprocess.Process] = field(default=None, repr=False)
    _subscribers: List[asyncio.Queue] = field(default_factory=list, repr=False)
    _task: Optional[asyncio.Task] = field(default=None, repr=False)

    def to_dict(self, include_logs: bool = False) -> Dict[str, Any]:
        data: Dict[str, Any] = {
            "id": self.id,
            "project_id": self.project_id,
            "command": self.command,
            "args": self.args,
            "status": self.status,
            "current_step": self.current_step,
            "step_index": self.step_index,
            "step_total": self.step_total,
            "created_at": self.created_at,
            "started_at": self.started_at,
            "finished_at": self.finished_at,
            "exit_code": self.exit_code,
            "error": self.error,
            "log_count": len(self.logs),
        }
        if include_logs:
            data["logs"] = self.logs[-1000:]
        return data

    def _broadcast(self, event: str, payload: Dict[str, Any]):
        for q in list(self._subscribers):
            try:
                q.put_nowait((event, payload))
            except asyncio.QueueFull:
                pass

    def _parse_line(self, line: str):
        m = STEP_BANNER_RE.search(line)
        if m:
            self.step_index = int(m.group(1))
            self.step_total = int(m.group(2))
            self.current_step = m.group(3).strip()
            self._broadcast("status", self.to_dict())
            return
        if "quota or credit is used up" in line.lower() or "quota" in line.lower() and "429" in line:
            self.error = line.strip()


class JobManager:
    """Manages async daosub subprocess jobs and live log subscribers."""

    def __init__(self, max_jobs: int = 100):
        self.jobs: Dict[str, Job] = {}
        self.max_jobs = max_jobs

    def list_jobs(self, project_id: Optional[str] = None) -> List[Dict[str, Any]]:
        items = list(self.jobs.values())
        if project_id:
            items = [j for j in items if j.project_id == project_id]
        items.sort(key=lambda j: j.created_at, reverse=True)
        return [j.to_dict() for j in items]

    def get_job(self, job_id: str) -> Optional[Job]:
        return self.jobs.get(job_id)

    def active_project_job(self, project_id: str) -> Optional[Job]:
        for j in self.jobs.values():
            if j.project_id == project_id and j.status in ("queued", "running"):
                return j
        return None

    async def start_job(
        self,
        project_id: str,
        command: str,
        cli_args: List[str],
        extra_keys: Optional[Dict[str, str]] = None,
        cwd: Optional[Path] = None,
    ) -> Job:
        job_id = uuid.uuid4().hex[:12]
        job = Job(
            id=job_id,
            project_id=project_id,
            command=command,
            args=cli_args,
            current_step=command,
            step_total=6 if command == "run" else 1,
            step_index=0,
        )
        self.jobs[job_id] = job
        self._prune_old()

        env = build_subprocess_env(extra_keys)
        work_cwd = str(cwd or REPO_ROOT)
        job._task = asyncio.create_task(self._run_subprocess(job, cli_args, env, work_cwd))
        return job

    async def _run_subprocess(self, job: Job, cli_args: List[str], env: Dict[str, str], cwd: str):
        job.status = "running"
        job.started_at = time.time()
        job._broadcast("status", job.to_dict())

        cmd = [sys.executable, "-m", "daosub", *cli_args]
        try:
            proc = await asyncio.create_subprocess_exec(
                *cmd,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.STDOUT,
                env=env,
                cwd=cwd,
                start_new_session=True,
            )
            job._proc = proc
            assert proc.stdout is not None
            while True:
                raw = await proc.stdout.readline()
                if not raw:
                    break
                line = raw.decode("utf-8", errors="replace").rstrip("\r\n")
                job.logs.append(line)
                if len(job.logs) > 5000:
                    job.logs = job.logs[-4000:]
                job._parse_line(line)
                job._broadcast("log", {"line": line, "index": len(job.logs)})
            rc = await proc.wait()
            job.exit_code = rc
            if job.status != "cancelled":
                if rc == 0:
                    job.status = "completed"
                    if job.step_total:
                        job.step_index = job.step_total
                else:
                    job.status = "failed"
                    if not job.error and job.logs:
                        # Pick last non-empty line as concise error summary
                        for tail in reversed(job.logs[-10:]):
                            if tail.strip():
                                job.error = tail.strip()
                                break
        except asyncio.CancelledError:
            job.status = "cancelled"
        except Exception as exc:
            job.status = "failed"
            job.error = str(exc)
            job.logs.append(f"[web-runner error] {exc}")
            job._broadcast("log", {"line": f"[web-runner error] {exc}", "index": len(job.logs)})
        finally:
            job.finished_at = time.time()
            job._proc = None
            job._broadcast("status", job.to_dict())
            job._broadcast("done", job.to_dict())

    async def cancel_job(self, job_id: str) -> Optional[Job]:
        job = self.jobs.get(job_id)
        if not job:
            return None
        if job.status not in ("queued", "running"):
            return job
        job.status = "cancelled"
        job.logs.append("[web-runner] Cancellation requested — stopping process (saved checkpoints preserved).")
        job._broadcast("log", {"line": job.logs[-1], "index": len(job.logs)})
        if job._proc and job._proc.returncode is None:
            try:
                os.killpg(os.getpgid(job._proc.pid), signal.SIGTERM)
            except Exception:
                try:
                    job._proc.terminate()
                except Exception:
                    pass
        job._broadcast("status", job.to_dict())
        return job

    def subscribe(self, job: Job) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(maxsize=500)
        job._subscribers.append(q)
        return q

    def unsubscribe(self, job: Job, q: asyncio.Queue):
        try:
            job._subscribers.remove(q)
        except ValueError:
            pass

    def _prune_old(self):
        if len(self.jobs) <= self.max_jobs:
            return
        finished = sorted(
            [j for j in self.jobs.values() if j.status not in ("queued", "running")],
            key=lambda j: j.created_at,
        )
        for j in finished[: len(self.jobs) - self.max_jobs]:
            self.jobs.pop(j.id, None)
