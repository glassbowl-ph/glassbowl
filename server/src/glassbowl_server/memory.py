"""How much memory the instance is using, for the log line after each change (``api/memory_log.py``
and the resolver). Render's free instance allows 512 MB and its dashboard shows no memory graph,
so these lines are how a draw's memory is measured (#28).

The container's own figures (cgroup v2 ``memory.current`` and ``memory.peak``) are what the limit
is enforced against: the API process, the worker process (``cpu.py``) and the page cache together.
The processes' own peaks come from ``/proc`` (``VmHWM``). Where neither exists (running on macOS,
say), the line says only what it can.
"""

import logging
import multiprocessing
import resource
import sys
from dataclasses import dataclass
from pathlib import Path

logger = logging.getLogger(__name__)

CGROUP = Path("/sys/fs/cgroup")
PROC = Path("/proc")
MB = 1024 * 1024
_RSS_UNIT = 1 if sys.platform == "darwin" else 1024
"""``ru_maxrss`` is in bytes on macOS and in kilobytes on Linux."""


@dataclass(frozen=True)
class Memory:
    container: int | None
    """Bytes the container uses now (``memory.current``), or None without a cgroup."""
    container_peak: int | None
    """The container's most since it started (``memory.peak``)."""
    api_peak: int
    """This process's peak resident memory."""
    worker_peak: int | None
    """The running worker process's peak resident memory, or None without one (or ``/proc``)."""

    def describe(self) -> str:
        parts = []
        if self.container is not None:
            peak = "" if self.container_peak is None else f" (peak {_mb(self.container_peak)})"
            parts.append(f"container {_mb(self.container)}{peak}")
        parts.append(f"API peak {_mb(self.api_peak)}")
        if self.worker_peak is not None:
            parts.append(f"worker peak {_mb(self.worker_peak)}")
        return "; ".join(parts)


def _mb(size: int) -> str:
    return f"{size // MB} MB"


def _read_bytes(path: Path) -> int | None:
    try:
        return int(path.read_text().split()[0])
    except (OSError, ValueError, IndexError):
        return None


def _peak_resident(pid: int, proc: Path) -> int | None:
    """``VmHWM`` from ``/proc/<pid>/status``, in bytes."""
    try:
        lines = (proc / str(pid) / "status").read_text().splitlines()
    except OSError:
        return None
    for line in lines:
        if line.startswith("VmHWM:"):
            kilobytes = line.split()[1]
            return int(kilobytes) * 1024 if kilobytes.isdigit() else None
    return None


def measure(cgroup: Path = CGROUP, proc: Path = PROC) -> Memory:
    workers = [
        peak
        for child in multiprocessing.active_children()
        if child.pid is not None and (peak := _peak_resident(child.pid, proc)) is not None
    ]
    return Memory(
        container=_read_bytes(cgroup / "memory.current"),
        container_peak=_read_bytes(cgroup / "memory.peak"),
        api_peak=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * _RSS_UNIT,
        worker_peak=max(workers, default=None),
    )


def log_memory(after: str) -> None:
    """Log the memory in use ``after`` a step (``POST /events/{event_id}/entries/import``,
    ``a reveal``). Never fails the step it follows."""
    try:
        logger.info("memory after %s: %s", after, measure().describe())
    except Exception:  # a log line must never break a request or the resolver
        logger.debug("couldn't measure memory", exc_info=True)
