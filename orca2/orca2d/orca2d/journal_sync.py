# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
"""Automatic printer-history sync for the journal.

Every Moonraker printer orca2d knows (a printer row whose host is an http(s) URL) has its job history read
into the journal in the background: once when orca2d starts, then every ``interval`` seconds (an hour), and
whenever the Journal screen asks and the last sync is older than ``max_age`` (a few minutes). Each run is
incremental: only jobs that started after the newest job already recorded (or after the oldest one still
open) are read, so a sync with nothing new costs one history page per printer.

It lives in orca2d rather than in the web page so it runs while the Journal is closed (and while the app is
on another screen) and so two open windows never pull the same history twice: one lock, one status.
"""

import asyncio
import contextlib
import logging
import time
from datetime import datetime

import anyio

from .moonraker import Moonraker, backfill

log = logging.getLogger("orca2d.journal_sync")

INTERVAL = 3600.0       # background sync period
STARTUP_DELAY = 5.0     # let the app finish starting before the first read
MARGIN = 60.0           # seconds of overlap with the newest recorded job (start_time is stored to the ms)
FINAL = ("complete", "cancelled", "error", "interrupted")


def _epoch(text):
    try:
        return datetime.fromisoformat(str(text).replace("Z", "+00:00")).timestamp()
    except (TypeError, ValueError):
        return None


def _iso(ts):
    if ts is None:
        return None
    return datetime.fromtimestamp(ts).astimezone().isoformat(timespec="seconds")


class JournalSync:
    def __init__(self, journal, interval=INTERVAL, client_factory=Moonraker, clock=time.time):
        self.journal, self.db = journal, journal.db
        self.interval = interval
        self.client_factory = client_factory
        self.clock = clock
        self._lock = asyncio.Lock()
        self._task = None
        self.status_ = {"state": "idle", "started_at": None, "finished_at": None, "last_ok_at": None,
                        "added": 0, "updated": 0, "timelapses": 0, "error": None, "printers": []}

    # --- which printers, from where -------------------------------------------------------------------------

    def printers(self):
        return self.db.query("SELECT id, name, host FROM printer WHERE host LIKE 'http://%' OR host LIKE 'https://%' "
                             "ORDER BY id")

    def cursor(self, printer_id):
        """Epoch seconds to read the history from: just before the oldest job still open on this printer (it
        must be brought up to date), else just before the newest one recorded; None = read everything."""
        row = self.db.one(
            "SELECT MIN(started_at) AS t FROM print WHERE printer_id=? AND source='moonraker' "
            f"AND state NOT IN ({', '.join('?' * len(FINAL))})", (printer_id, *FINAL))
        if not (row and row["t"]):
            row = self.db.one("SELECT MAX(started_at) AS t FROM print WHERE printer_id=? AND source='moonraker'",
                              (printer_id,))
        at = _epoch(row["t"]) if row and row["t"] else None
        return None if at is None else at - MARGIN

    # --- one run (blocking; called in a worker thread) ------------------------------------------------------

    def sync_now(self):
        results, added, updated, linked = [], 0, 0, 0
        for printer in self.printers():
            entry = {"printer_id": printer["id"], "name": printer["name"], "added": 0, "error": None}
            try:
                since = self.cursor(printer["id"])
                progress = backfill(self.journal, self.client_factory(printer["host"]), {}, since=since)
                entry.update(added=progress["added"], updated=progress["updated"], failed=progress["failed"],
                             timelapses=progress.get("timelapses", 0), incremental=since is not None)
                added, updated = added + progress["added"], updated + progress["updated"]
                linked += progress.get("timelapses", 0)
            except Exception as error:  # noqa: BLE001 - an offline printer is normal; report and carry on
                log.info("journal sync of printer %s failed: %s", printer["id"], error)
                entry["error"] = _reason(error)
            results.append(entry)
        return {"printers": results, "added": added, "updated": updated, "timelapses": linked}

    # --- scheduling -----------------------------------------------------------------------------------------

    def status(self):
        s = dict(self.status_)
        s["printers"] = list(s["printers"])
        s["interval_s"] = self.interval
        s["age_s"] = None if s["last_ok_at"] is None else max(0.0, self.clock() - s["last_ok_at"])
        for key in ("started_at", "finished_at", "last_ok_at"):
            s[key] = _iso(s[key])
        return s

    def is_stale(self, max_age):
        last = self.status_["last_ok_at"]
        return last is None or self.clock() - last > max_age

    async def run(self, hub=None, force=False, max_age=300.0):
        """Sync unless one is running or the last good one is younger than ``max_age``. Returns the status."""
        if self._lock.locked() or not (force or self.is_stale(max_age)):
            return self.status()
        async with self._lock:
            self.status_.update(state="syncing", started_at=self.clock(), error=None)
            if hub:
                await hub.publish("journal.sync", **self.status())
            try:
                result = await anyio.to_thread.run_sync(self.sync_now)
                errors = [p for p in result["printers"] if p["error"]]
                ok = len(errors) < len(result["printers"]) or not result["printers"]
                self.status_.update(state="idle" if ok else "error", finished_at=self.clock(),
                                    added=result["added"], updated=result["updated"], timelapses=result["timelapses"],
                                    printers=result["printers"], error=errors[0]["error"] if errors else None)
                if ok:
                    self.status_["last_ok_at"] = self.clock()
            except Exception as error:  # noqa: BLE001
                log.exception("journal sync failed")
                self.status_.update(state="error", finished_at=self.clock(), error=_reason(error))
            if hub:
                await hub.publish("journal.sync", **self.status())
        return self.status()

    def trigger(self, hub=None, force=False, max_age=300.0):
        """Start a run in the background (the API returns at once); the task is kept so it is not collected."""
        if self._lock.locked() or not (force or self.is_stale(max_age)):
            return False
        self._task = asyncio.create_task(self.run(hub, force=True))
        return True

    async def loop(self, hub=None, startup_delay=STARTUP_DELAY):
        await asyncio.sleep(startup_delay)
        while True:
            try:
                await self.run(hub, force=True)
            except asyncio.CancelledError:
                raise
            except Exception:  # noqa: BLE001 - the loop must outlive any one bad run
                log.exception("journal sync loop")
            await asyncio.sleep(self.interval)

    async def stop(self):
        for task in (self._task,):
            if task and not task.done():
                task.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await task


def _reason(error):
    text = str(getattr(error, "reason", None) or error)
    if "timed out" in text or "refused" in text or "unreachable" in text.lower() or "No route" in text:
        return "Printer not reachable"
    return f"{type(error).__name__}: {text}"[:200]
