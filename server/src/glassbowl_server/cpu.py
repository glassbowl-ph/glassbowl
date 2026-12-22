"""CPU-heavy work runs off the event loop, so one event's 20,000-entry import or a replay after a
restart doesn't stall every other request on the instance (``/health`` included).

- :func:`in_process`: big, self-contained jobs (reading and hashing an upload, a list's pool root)
  go to one worker process. Python-bound hashing in a thread would
  hold the GIL, and the event loop would then wait for it after every database round trip. The
  worker is started with the app (:func:`warm_up`) and imports only what its jobs need (about
  45 MB); one is enough on an instance with a fraction of a CPU and 512 MB, and jobs queue for
  it.
- :func:`in_thread`: jobs that need state kept in this process go to a thread, which costs no
  copying: replays (the Rust engine releases the GIL while it hashes and replays, so even one from
  scratch doesn't hold up the loop).
"""

import asyncio
import functools
import multiprocessing
from collections.abc import Callable
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from concurrent.futures.process import BrokenProcessPool

from glassbowl_server.errors import WorkerUnavailableError

_threads = ThreadPoolExecutor(max_workers=2, thread_name_prefix="glassbowl-cpu")
_processes: ProcessPoolExecutor | None = None


def _pool() -> ProcessPoolExecutor:
    global _processes  # noqa: PLW0603 - one worker for the whole process, started on first use
    if _processes is None:
        # spawn, not fork: forking a process with an event loop and threads can deadlock.
        context = multiprocessing.get_context("spawn")
        _processes = ProcessPoolExecutor(max_workers=1, mp_context=context)
    return _processes


def warm_up() -> None:
    """Start the worker now, in the background, so the first upload doesn't wait for it."""
    _pool().submit(int)


async def in_process[**P, T](fn: Callable[P, T], *args: P.args, **kwargs: P.kwargs) -> T:
    """Run ``fn`` (a module-level function; arguments and result are pickled) in the worker
    process.

    If the worker died (killed for memory, say), the job fails with ``WorkerUnavailableError``
    and the next job starts a new worker. The job isn't retried: it's likely what killed it."""
    global _processes  # noqa: PLW0603
    pool = _pool()
    try:
        return await asyncio.get_running_loop().run_in_executor(
            pool, functools.partial(fn, *args, **kwargs)
        )
    except BrokenProcessPool:
        if _processes is pool:  # every caller of the dead pool lands here; replace it once
            _processes = None
        raise WorkerUnavailableError(
            "the server ran out of room for this job; try again, or with a smaller file"
        ) from None


async def in_thread[**P, T](fn: Callable[P, T], *args: P.args, **kwargs: P.kwargs) -> T:
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(_threads, functools.partial(fn, *args, **kwargs))
