# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
"""Moonraker client and the history backfill: a printer's past jobs become journal prints.

A journal started today knows nothing about the prints that came before it, but Moonraker keeps its
own job history (``/server/history/list``) and usually still holds the G-code. Each job becomes one
``print`` row keyed on (printer, job_id), so a backfill can be re-run at any time: finished rows are
left alone, a job that was still running last time is brought up to date. When the G-code is still
on the printer it is downloaded and captured through the same path a slice event takes, so the print
gets the full resolved settings; otherwise the history row and its metadata are all there is. A job
still printing is never downloaded (a multi-MB read competes with the print for the printer's CPU):
it gets a metadata-only slice, replaced by the real one on the first run after it has ended.

stdlib ``urllib`` only: the sidecar ships without extra dependencies.
"""

import json
import posixpath
import re
import shutil
import tempfile
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote, urlencode, urlparse

from .gcode import GcodeParseError
from .journal import STATE_MAP

PAGE = 50
TIMEOUT = 30
# Snapmaker's firmware names uploads "<name>_<filament>_<estimate>": "Bracket_PLA_1h42m.gcode"
_U1_SUFFIX = re.compile(r"_[A-Za-z0-9+\-]+_(?=\d)(?:\d+d)?(?:\d+h)?(?:\d+m)?(?:\d+s)?$")


def normalize_base_url(base_url):
    """'192.168.0.5:7125' / 'http://host:7125/' -> 'http://host:7125'. The printer row is keyed on it."""
    text = str(base_url or "").strip().rstrip("/")
    if not text:
        raise ValueError("base_url is required")
    if "://" not in text:
        text = "http://" + text
    parsed = urlparse(text)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError(f"base_url must be an http(s) URL, got {base_url!r}")
    return f"{parsed.scheme}://{parsed.netloc}{parsed.path.rstrip('/')}"


def title_for(filename):
    """Human title of a job: no folder, no .gcode, no U1 filament/estimate suffix."""
    stem = posixpath.basename(filename or "")
    if stem.lower().endswith(".gcode"):
        stem = stem[:-6]
    return _U1_SUFFIX.sub("", stem) or stem


def iso(ts):
    if ts in (None, 0, 0.0):
        return None
    return datetime.fromtimestamp(float(ts), timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def map_state(job):
    """Moonraker job status -> print.state. Unknown statuses of a job that has ended count as interrupted."""
    state = STATE_MAP.get(str(job.get("status") or "").lower())
    if state is None or state == "uploaded":
        state = "interrupted" if job.get("end_time") else "printing"
    return state


def largest_thumbnail(metadata):
    thumbs = [t for t in (metadata or {}).get("thumbnails") or () if t.get("relative_path")]
    return max(thumbs, key=lambda t: (t.get("width") or 0) * (t.get("height") or 0), default=None)


class Moonraker:
    def __init__(self, base_url, api_key=None, timeout=TIMEOUT):
        self.base_url = normalize_base_url(base_url)
        self.api_key = api_key or None
        self.timeout = timeout

    def open(self, path, params=None):
        url = self.base_url + path + ("?" + urlencode(params) if params else "")
        headers = {"Accept": "application/json", "User-Agent": "orca2d"}
        if self.api_key:
            headers["X-Api-Key"] = self.api_key
        return urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=self.timeout)

    def get_json(self, path, params=None):
        with self.open(path, params) as response:
            return json.load(response)

    def history(self, page=None, since=None):
        """Every job in the history, oldest first. Paged newest-first so a job finishing mid-read
        shifts pages by one at most; duplicates from that shift are dropped by job_id.

        ``since`` (epoch seconds) makes it incremental: only jobs that started after it, and paging stops
        at the first page that reaches back past it (Moonraker's own ``since`` filter is passed too, but a
        printer that ignores it still costs one page, not the whole history)."""
        jobs, seen, start, page = [], set(), 0, page or PAGE
        while True:
            params = {"limit": page, "start": start, "order": "desc"}
            if since is not None:
                params["since"] = since
            result = self.get_json("/server/history/list", params)["result"]
            batch = result.get("jobs") or []
            reached = False
            for job in batch:
                if since is not None and (job.get("start_time") or 0) <= since:
                    reached = True
                    continue
                if job.get("job_id") not in seen:
                    seen.add(job.get("job_id"))
                    jobs.append(job)
            start += len(batch)
            if reached or not batch or start >= int(result.get("count") or 0):
                break
        return sorted(jobs, key=lambda j: (j.get("start_time") or 0, str(j.get("job_id"))))

    def file_path(self, relative):
        return "/server/files/gcodes/" + quote(relative.lstrip("/"))

    def download(self, relative, dest):
        with self.open(self.file_path(relative)) as response, open(dest, "wb") as out:
            shutil.copyfileobj(response, out, 1 << 20)
        return dest

    def read(self, relative):
        with self.open(self.file_path(relative)) as response:
            return response.read()

    def camera_files(self):
        """{filename: modified} of the 'camera' file root (U1 timelapses), {} when the printer has none."""
        try:
            listing = self.get_json("/server/files/list", {"root": "camera"}).get("result") or []
        except (OSError, ValueError):
            return {}
        return {f.get("path"): f.get("modified") for f in listing if isinstance(f, dict) and f.get("path")}


_TIMELAPSE_STAMP = r"_\d{14}\.mp4"


def match_timelapse(filename, start, end, camera_files):
    """The timelapse of one job in a camera-root listing, or None. U1 writes '<gcode stem>_<YYYYmmddHHMMSS>.mp4'
    when the job ends (so: modified between the start and an hour after the end). The newest match wins."""
    stem = posixpath.basename(filename or "")
    stem = stem[:-6] if stem.lower().endswith(".gcode") else stem
    if not stem or not camera_files:
        return None
    pattern = re.compile(re.escape(stem) + _TIMELAPSE_STAMP)
    lo, hi = (start or 0) - 60, (end or start or 0) + 3600
    hits = [(m or 0, name) for name, m in camera_files.items()
            if pattern.fullmatch(posixpath.basename(name or "")) and lo <= (m or 0) <= hi]
    return max(hits)[1] if hits else None


def _job_fields(job):
    """The print row of one history job, before slice/printer/thumbnail are known."""
    meta = job.get("metadata") or {}
    used_mm = job.get("filament_used")
    total_mm, total_g = meta.get("filament_total"), meta.get("filament_weight_total")
    grams = None
    if used_mm is not None and total_mm and total_g:
        grams = round(float(total_g) * min(float(used_mm) / float(total_mm), 1.0), 2)
    filename = job.get("filename") or ""
    return {
        "source": "moonraker", "state": map_state(job), "title": title_for(filename),
        "remote_filename": filename, "upload_name": posixpath.basename(filename) or None,
        "started_at": iso(job.get("start_time")), "finished_at": iso(job.get("end_time")),
        "print_duration_s": job.get("print_duration"), "total_duration_s": job.get("total_duration"),
        "filament_used_mm": used_mm, "filament_used_g": grams,
        "metadata_json": json.dumps(meta, ensure_ascii=False, sort_keys=True) if meta else None,
    }


def _stub_fields(job, gcode_url):
    meta = job.get("metadata") or {}
    total_mm = meta.get("filament_total")
    return {"created_at": iso(meta.get("modified") or job.get("start_time")), "gcode_path": gcode_url,
            "est_time_s": meta.get("estimated_time"), "filament_used_g": meta.get("filament_weight_total"),
            "filament_used_m": round(float(total_mm) / 1000, 4) if total_mm else None}


def backfill(journal, client, progress=None, name=None, since=None, timelapses=True):
    """Import ``client``'s history into ``journal`` (all of it, or only jobs started after ``since``).
    ``progress`` (a dict, polled by the API) is updated in place: total, done, added, existing, updated,
    failed, current, errors[], timelapses (prints newly linked to a timelapse video)."""
    progress = progress if progress is not None else {}
    progress.update(total=0, done=0, added=0, existing=0, updated=0, failed=0, current=None, errors=[], timelapses=0)
    printer_id = journal.printer_for_host(client.base_url, name)
    progress["printer_id"] = printer_id
    jobs = client.history(since=since)
    progress["total"] = len(jobs)
    slices = {}   # (filename, modified) -> slice_id: a file printed several times is fetched once
    for job in jobs:
        job_id, filename = str(job.get("job_id")), job.get("filename") or ""
        progress["current"] = filename
        try:
            existing = journal.remote_print(printer_id, job_id)
            if existing and existing["state"] in ("complete", "cancelled", "error", "interrupted"):
                progress["existing"] += 1
                continue
            fields = _job_fields(job)
            ended = fields["state"] != "printing"
            old_slice = (existing or {}).get("slice_id")
            if old_slice and (not ended or journal.has_gcode(old_slice)):
                fields["slice_id"] = old_slice
            else:
                fields["slice_id"] = _slice_for_job(journal, client, job, slices, progress, download=ended)
            fields["thumbnail_blob_sha256"] = _thumbnail(journal, client, job, progress)
            event_id = journal.record_event("moonraker_job", {"printer_id": printer_id, "base_url": client.base_url, **job})
            print_id, outcome = journal.record_remote_print(printer_id, job_id, fields)
            journal._finish_event(event_id, fields["slice_id"], print_id)
            if old_slice and old_slice != fields["slice_id"]:
                journal.drop_orphan_stub(old_slice)
            progress[outcome] += 1
        except Exception as error:  # noqa: BLE001 - one bad job must not stop the rest
            progress["failed"] += 1
            progress["errors"].append({"job_id": job_id, "filename": filename, "error": f"{type(error).__name__}: {error}"})
        finally:
            progress["done"] += 1
    progress["current"] = None
    if timelapses:
        progress["timelapses"] = link_timelapses(journal, client, printer_id)
    journal.reconcile_uploads()
    return progress


def link_timelapses(journal, client, printer_id, days=30):
    """Attach the printer's timelapse videos to its finished prints of the last ``days`` that have none yet.
    One listing of the camera root; nothing is downloaded (the video is streamed on demand). Returns the count."""
    rows = journal.prints_without_timelapse(printer_id, days)
    if not rows:
        return 0
    files = client.camera_files()
    linked = 0
    for row in rows:
        name = match_timelapse(row["remote_filename"] or row["upload_name"], _epoch(row["started_at"]),
                               _epoch(row["finished_at"]), files)
        if name:
            journal.set_timelapse(row["id"], name)
            linked += 1
    return linked


def _epoch(text):
    if not text:
        return None
    try:
        return datetime.fromisoformat(str(text).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def _slice_for_job(journal, client, job, cache, progress, download=True):
    filename = job.get("filename") or ""
    meta = job.get("metadata") or {}
    key = (filename, meta.get("modified"), meta.get("uuid"))
    if key in cache:
        return cache[key]
    gcode_url = client.base_url + "/server/files/gcodes/" + filename
    stub = _stub_fields(job, gcode_url)
    slice_id = None
    if download and job.get("exists") and filename:
        with tempfile.TemporaryDirectory(prefix="orca2d-moonraker-") as tmp:
            try:
                path = client.download(filename, Path(tmp) / (posixpath.basename(filename) or "job.gcode"))
                slice_id, _ = journal.slice_for_gcode(path, created_at=stub["created_at"], gcode_path=gcode_url)
            except (OSError, GcodeParseError) as error:   # gone since the listing, or not an Orca G-code
                progress["errors"].append({"job_id": str(job.get("job_id")), "filename": filename,
                                           "warning": f"G-code not captured: {type(error).__name__}: {error}"})
    if slice_id is None:
        slice_id = journal.stub_slice(**{k: v for k, v in stub.items() if v is not None})
    if download:   # a running job's stub must not stand in for a later, finished print of the same file
        cache[key] = slice_id
    return slice_id


def _thumbnail(journal, client, job, progress):
    thumb = largest_thumbnail(job.get("metadata"))
    if not (thumb and job.get("exists")):
        return None
    relative = posixpath.join(posixpath.dirname(job.get("filename") or ""), thumb["relative_path"])
    try:
        sha, _ = journal.blobs.put_bytes(client.read(relative), mime="image/png")
        return sha
    except OSError as error:
        progress["errors"].append({"job_id": str(job.get("job_id")), "filename": job.get("filename"),
                                   "warning": f"thumbnail not fetched: {error}"})
        return None
