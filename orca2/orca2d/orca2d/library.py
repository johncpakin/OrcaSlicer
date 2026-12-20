# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
"""Part library: parts, versions (content-addressed files), tags, collections and watched folders."""

import os
import logging
import threading
from datetime import datetime
from pathlib import Path

from . import thumbs
from .db import utcnow
from .journal import NotFound

log = logging.getLogger("orca2d.library")

PART_FORMATS = {".stl": "stl", ".3mf": "3mf", ".step": "step", ".stp": "step", ".obj": "obj", ".drc": "drc"}
VERSION_KINDS = ("imported", "design", "ai_generated", "edited")
PART_MIME = {"stl": "model/stl", "3mf": "model/3mf", "step": "model/step", "obj": "model/obj", "drc": "model/x-draco"}


# A subfolder holding one of these is a software project (a virtual environment, a repository, a package), and
# these folder names are build output or dependencies: neither is read as part of a watched or imported folder.
PROJECT_MARKERS = (".venv", "venv", ".git", "node_modules", "package.json", "pyproject.toml")
PROJECT_DIRS = frozenset({"node_modules", "__pycache__", "site-packages", "venv"})


def _model_file(path):
    if not path:
        raise ValueError("path is required")
    path = Path(path).expanduser()
    fmt = PART_FORMATS.get(path.suffix.lower())
    if fmt is None:
        raise ValueError(f"unsupported file type {path.suffix!r}; expected one of {sorted(PART_FORMATS)}")
    if not path.is_file():
        raise ValueError(f"file not found: {path}")
    return path.resolve(), fmt


class Library:
    def __init__(self, db, blobs):
        self.db = db
        self.blobs = blobs
        self._thumb_lock = threading.Lock()   # one render at a time: they are CPU-bound under the GIL
        self._no_thumb = set()                # blobs that gave no preview; not retried until restart
        self._scan_lock = threading.Lock()    # one watched-folder scan at a time

    # --- parts --------------------------------------------------------------------------------

    def create_part(self, path, name=None, description="", tags=(), collection_ids=(), allow_duplicate=False,
                    keep_source=True):
        """Import a file as a new part (version 1, kind=imported). If the same bytes are already in
        the library and allow_duplicate is false, returns that part with ``existing: true``.
        keep_source=False is for uploads: the path is a temp file, so no source_path is recorded."""
        path, fmt = _model_file(path)
        sha, size = self.blobs.put_file(path, mime=PART_MIME.get(fmt))
        if not allow_duplicate:
            dup = self.db.one("SELECT part_id FROM part_version WHERE blob_sha256=? ORDER BY id LIMIT 1", (sha,))
            if dup:
                return dict(self.get_part(dup["part_id"]), existing=True)
        now = utcnow()
        with self.db.transaction() as conn:
            part_id = conn.execute(
                "INSERT INTO part(name, description, created_at, updated_at) VALUES (?, ?, ?, ?)",
                (name or path.stem, description or "", now, now)).lastrowid
            conn.execute(
                "INSERT INTO part_version(part_id, version_no, kind, blob_sha256, file_name, format, file_size, "
                "source_path, created_at) VALUES (?, 1, 'imported', ?, ?, ?, ?, ?, ?)",
                (part_id, sha, path.name, fmt, size, str(path) if keep_source else None, now))
        self.ensure_thumbnail(sha, fmt)
        if tags:
            self.set_tags(part_id, tags)
        for collection_id in collection_ids or ():
            self.add_to_collection(collection_id, part_id)
        return dict(self.get_part(part_id), existing=False)

    def list_parts(self, q=None, tag=None, collection_id=None, include_archived=False, limit=100, offset=0):
        where, params = [], []
        if not include_archived:
            where.append("p.archived=0")
        if q:
            like = f"%{q}%"
            where.append("(p.name LIKE ? OR p.description LIKE ? OR EXISTS (SELECT 1 FROM part_version v "
                         "WHERE v.part_id=p.id AND (v.file_name LIKE ? OR v.notes LIKE ?)) OR EXISTS (SELECT 1 "
                         "FROM part_tag pt JOIN tag t ON t.id=pt.tag_id WHERE pt.part_id=p.id AND t.name LIKE ?))")
            params += [like] * 5
        if tag:
            where.append("EXISTS (SELECT 1 FROM part_tag pt JOIN tag t ON t.id=pt.tag_id WHERE pt.part_id=p.id AND t.name=?)")
            params.append(tag)
        if collection_id is not None:
            where.append("EXISTS (SELECT 1 FROM collection_part cp WHERE cp.part_id=p.id AND cp.collection_id=?)")
            params.append(int(collection_id))
        clause = ("WHERE " + " AND ".join(where)) if where else ""
        rows = self.db.query(f"SELECT p.* FROM part p {clause} ORDER BY p.updated_at DESC, p.id DESC LIMIT ? OFFSET ?",
                             (*params, int(limit), int(offset)))
        total = self.db.one(f"SELECT COUNT(*) AS n FROM part p {clause}", tuple(params))["n"]
        # One query for the page, not one per row: a library listing can be thousands of parts.
        thumbnails = {t["blob_sha256"]: t["png_blob_sha256"] for t in self.db.query(
            "SELECT blob_sha256, png_blob_sha256 FROM thumbnail WHERE size=?", (thumbs.SIZE,))} if rows else {}
        for row in rows:
            row["archived"] = bool(row["archived"])
            row["favorite"] = bool(row.get("favorite"))
            row["latest_version"] = self.db.one(
                "SELECT * FROM part_version WHERE part_id=? ORDER BY version_no DESC LIMIT 1", (row["id"],))
            row["thumbnail_sha256"] = thumbnails.get((row["latest_version"] or {}).get("blob_sha256"))
            row["tags"] = self._tags(row["id"])
            filed = self.db.one("SELECT MAX(collection_id) AS id FROM collection_part WHERE part_id=?", (row["id"],))
            row["collection_id"] = filed["id"] if filed else None
        return {"items": rows, "total": total, "limit": int(limit), "offset": int(offset)}

    def get_part(self, part_id):
        part = self.db.one("SELECT * FROM part WHERE id=?", (int(part_id),))
        if part is None:
            raise NotFound(f"part {part_id}")
        part["archived"] = bool(part["archived"])
        part["favorite"] = bool(part.get("favorite"))
        part["versions"] = self.db.query("SELECT * FROM part_version WHERE part_id=? ORDER BY version_no", (part["id"],))
        part["thumbnail_sha256"] = self._stored_thumbnail(part["versions"][-1]["blob_sha256"]) if part["versions"] else None
        part["tags"] = self._tags(part["id"])
        part["collections"] = self.db.query(
            "SELECT c.* FROM collection c JOIN collection_part cp ON cp.collection_id=c.id WHERE cp.part_id=? ORDER BY c.name",
            (part["id"],))
        part["slices"] = self.db.query(
            "SELECT s.id, s.created_at, s.trigger, sp.part_version_id FROM slice_part sp JOIN slice s ON s.id=sp.slice_id "
            "JOIN part_version v ON v.id=sp.part_version_id WHERE v.part_id=? ORDER BY s.id DESC", (part["id"],))
        return part

    def update_part(self, part_id, changes):
        allowed = {k: changes[k] for k in ("name", "description", "archived", "cover_blob", "favorite") if k in changes}
        if "name" in allowed and not str(allowed["name"] or "").strip():
            raise ValueError("name cannot be empty")
        for flag in ("archived", "favorite"):
            if flag in allowed:
                allowed[flag] = int(bool(allowed[flag]))
        self.get_part(part_id)
        if not allowed and "tags" not in changes:
            return self.get_part(part_id)
        if set(allowed) - {"favorite"} or "tags" in changes:   # starring a part is not an edit: it keeps its place in "Recently updated"
            allowed["updated_at"] = utcnow()
        self.db.execute(f"UPDATE part SET {', '.join(f'{k}=?' for k in allowed)} WHERE id=?",
                        (*allowed.values(), int(part_id)))
        if "tags" in changes:
            self.set_tags(part_id, changes["tags"])
        return self.get_part(part_id)

    def delete_part(self, part_id, hard=False):
        """Archive by default; ``hard`` removes the rows (blobs stay; they may be shared)."""
        self.get_part(part_id)
        if hard:
            self.db.execute("DELETE FROM part WHERE id=?", (int(part_id),))
            return {"deleted": True}
        self.db.execute("UPDATE part SET archived=1, updated_at=? WHERE id=?", (utcnow(), int(part_id)))
        return {"archived": True}

    # --- versions -----------------------------------------------------------------------------

    def add_version(self, part_id, path, kind="edited", notes="", parent_version_id=None,
                    cad_recipe_json=None, gen_prompt=None):
        if kind not in VERSION_KINDS:
            raise ValueError(f"kind must be one of {VERSION_KINDS}")
        self.get_part(part_id)
        path, fmt = _model_file(path)
        sha, size = self.blobs.put_file(path, mime=PART_MIME.get(fmt))
        now = utcnow()
        with self.db.transaction() as conn:
            row = conn.execute("SELECT MAX(version_no), MAX(id) FROM part_version WHERE part_id=?",
                               (int(part_id),)).fetchone()
            version_no = (row[0] or 0) + 1
            parent = parent_version_id if parent_version_id is not None else row[1]
            version_id = conn.execute(
                "INSERT INTO part_version(part_id, version_no, kind, blob_sha256, file_name, format, file_size, "
                "parent_version_id, source_path, notes, created_at, cad_recipe_json, gen_prompt) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (int(part_id), version_no, kind, sha, path.name, fmt, size, parent, str(path), notes or "", now,
                 cad_recipe_json, gen_prompt)).lastrowid
            conn.execute("UPDATE part SET updated_at=? WHERE id=?", (now, int(part_id)))
        self.ensure_thumbnail(sha, fmt)
        return self.db.one("SELECT * FROM part_version WHERE id=?", (version_id,))

    # --- thumbnails ---------------------------------------------------------------------------

    def _stored_thumbnail(self, blob_sha):
        row = self.db.one("SELECT png_blob_sha256 FROM thumbnail WHERE blob_sha256=? AND size=?",
                          (blob_sha, thumbs.SIZE)) if blob_sha else None
        return row["png_blob_sha256"] if row else None

    def ensure_thumbnail(self, blob_sha, fmt):
        """The sha256 of the PNG preview of a model blob, made and stored on first use; None if the
        file has no preview. Keyed by content, so versions and parts sharing bytes share the image.
        Never raises: a preview must not fail an import."""
        try:
            found = self._stored_thumbnail(blob_sha)
            if found or not blob_sha or blob_sha in self._no_thumb:
                return found
            with self._thumb_lock:
                found = self._stored_thumbnail(blob_sha)   # another request may have just made it
                if found:
                    return found
                png = thumbs.make_thumbnail(self.blobs.path_for(blob_sha), fmt)
                if png is None:
                    self._no_thumb.add(blob_sha)
                    return None
                png_sha, _ = self.blobs.put_bytes(png, mime="image/png")
                self.db.execute("INSERT OR REPLACE INTO thumbnail(blob_sha256, size, png_blob_sha256) VALUES (?, ?, ?)",
                                (blob_sha, thumbs.SIZE, png_sha))
                return png_sha
        except Exception:  # noqa: BLE001
            log.exception("thumbnail for blob %s failed", blob_sha)
            return None

    def part_thumbnail(self, part_id):
        """The preview PNG blob of a part's latest version. Parts imported before previews existed
        get theirs here, on first request. Raises NotFound when there is none."""
        latest = self.db.one("SELECT blob_sha256, format FROM part_version WHERE part_id=? ORDER BY version_no DESC LIMIT 1",
                             (int(part_id),))
        sha = self.ensure_thumbnail(latest["blob_sha256"], latest["format"]) if latest else None
        if sha is None:
            raise NotFound(f"thumbnail for part {part_id}")
        return sha

    # --- tags ---------------------------------------------------------------------------------

    def _tags(self, part_id):
        return [r["name"] for r in self.db.query(
            "SELECT t.name FROM tag t JOIN part_tag pt ON pt.tag_id=t.id WHERE pt.part_id=? ORDER BY t.name", (part_id,))]

    def set_tags(self, part_id, names):
        names = sorted({str(n).strip() for n in names or () if str(n).strip()}, key=str.lower)
        self.get_part(part_id)
        with self.db.transaction() as conn:
            conn.execute("DELETE FROM part_tag WHERE part_id=?", (int(part_id),))
            for name in names:
                conn.execute("INSERT OR IGNORE INTO tag(name) VALUES (?)", (name,))
                tag_id = conn.execute("SELECT id FROM tag WHERE name=?", (name,)).fetchone()[0]
                conn.execute("INSERT OR IGNORE INTO part_tag(part_id, tag_id) VALUES (?, ?)", (int(part_id), tag_id))
        return self._tags(int(part_id))

    def list_tags(self):
        return self.db.query(
            "SELECT t.id, t.name, COUNT(pt.part_id) AS part_count FROM tag t LEFT JOIN part_tag pt ON pt.tag_id=t.id "
            "GROUP BY t.id ORDER BY t.name")

    # --- collections --------------------------------------------------------------------------

    def create_collection(self, name, parent_id=None):
        if not str(name or "").strip():
            raise ValueError("name is required")
        if parent_id is not None and self.db.one("SELECT id FROM collection WHERE id=?", (int(parent_id),)) is None:
            raise NotFound(f"collection {parent_id}")
        cur = self.db.execute("INSERT INTO collection(name, parent_id) VALUES (?, ?)", (name.strip(), parent_id))
        return self.db.one("SELECT * FROM collection WHERE id=?", (cur.lastrowid,))

    def ensure_collection(self, name, parent_id=None):
        """The collection with this name under this parent, created if missing."""
        found = self.db.one("SELECT * FROM collection WHERE name=? AND parent_id IS ?", (name.strip(), parent_id))
        return found or self.create_collection(name, parent_id)

    def collection_for_path(self, folders):
        """Nested collections for a folder path such as ("Models", "Toys", "Dragons"); returns the innermost id."""
        parent = None
        for name in folders:
            parent = self.ensure_collection(name, parent)["id"]
        return parent

    @staticmethod
    def _model_files(root):
        """Every model file under ``root``, skipping hidden files and folders, and skipping subfolders that are a
        software project (see PROJECT_MARKERS): those hold generated output, not a collection someone curated.
        ``root`` itself is always read, so such a folder can still be imported by choosing it."""
        found = []
        for folder, dirs, names in os.walk(root):
            here = Path(folder)
            dirs[:] = sorted(d for d in dirs if not d.startswith(".") and d not in PROJECT_DIRS
                             and not any((here / d / marker).exists() for marker in PROJECT_MARKERS))
            found.extend(here / n for n in names if not n.startswith(".") and Path(n).suffix.lower() in PART_FORMATS)
        return sorted(p for p in found if p.is_file())

    def _known_source(self, path):
        """The newest version imported from this file path (archived parts included), or None."""
        return self.db.one("SELECT part_id, blob_sha256, file_size, created_at FROM part_version WHERE source_path=? "
                           "ORDER BY id DESC LIMIT 1", (str(path),))

    def import_folder(self, root, progress=None):
        """Import every model file under ``root``. The folder tree becomes nested collections (the root folder is
        the top one) and each new part is filed in its own folder's collection. A file whose bytes are already in
        the library is not imported again; that part is filed in the folder as well. A file imported before from
        the same path whose bytes have since changed becomes a new version of its part; one that has not changed
        is left alone. ``progress`` (a dict) is kept up to date for polling: total, done, added, updated,
        existing, failed, current."""
        root = Path(root).expanduser().resolve()
        if not root.is_dir():
            raise ValueError(f"folder not found: {root}")
        progress = progress if progress is not None else {}
        # an imported folder is a watched folder: what is added to it later comes in by itself
        self.db.execute("INSERT OR IGNORE INTO watch_folder(path) VALUES (?)", (str(root),))
        files = self._model_files(root)
        progress.update(total=len(files), done=0, added=0, updated=0, existing=0, failed=0, errors=[], root=str(root))
        self._import_files(root, files, progress)
        progress.pop("current", None)
        return progress

    def _import_files(self, root, files, progress):
        folders = {}
        for path in files:
            progress["current"] = path.name
            try:
                progress[self._import_file(root, path, folders)] += 1
            except Exception as error:  # noqa: BLE001 - one unreadable file must not stop a mass import
                progress["failed"] += 1
                progress["errors"] = (progress["errors"] + [f"{path.name}: {error}"])[:20]
            progress["done"] += 1

    def _import_file(self, root, path, folders):
        """Import one file found under ``root``; returns "added", "updated" or "existing"."""
        known = self._known_source(path)
        if known:
            stat = path.stat()
            imported_at = datetime.fromisoformat(known["created_at"].replace("Z", "+00:00")).timestamp()
            if known["file_size"] == stat.st_size and stat.st_mtime <= imported_at:
                return "existing"   # same size and not touched since it was imported: not read again
            fmt = PART_FORMATS[path.suffix.lower()]
            sha, _ = self.blobs.put_file(path, mime=PART_MIME.get(fmt))
            if sha == known["blob_sha256"]:
                return "existing"
            self.add_version(known["part_id"], path, kind="imported", notes="The file changed in its folder")
            return "updated"
        rel = (root.name, *path.relative_to(root).parts[:-1])
        if rel not in folders:
            folders[rel] = self.collection_for_path(rel)
        part = self.create_part(path)
        self.add_to_collection(folders[rel], part["id"])
        return "existing" if part["existing"] else "added"

    # --- watched folders ----------------------------------------------------------------------

    def list_watch_folders(self):
        """Watched folders with how many files the library has from each (``files``) and how many of those are
        gone from disk (``missing``)."""
        rows = self.db.query("SELECT * FROM watch_folder ORDER BY path")
        if not rows:
            return rows
        sources = [Path(r["source_path"]) for r in self.db.query(
            "SELECT DISTINCT v.source_path FROM part_version v JOIN part p ON p.id=v.part_id "
            "WHERE v.source_path IS NOT NULL AND p.archived=0")]
        for row in rows:
            root = Path(row["path"])
            mine = [s for s in sources if s.is_relative_to(root)]
            row["recursive"] = bool(row["recursive"])
            row["exists"] = root.is_dir()
            row["files"] = len(mine)
            row["missing"] = sum(1 for s in mine if not s.is_file())
        return rows

    def get_watch_folder(self, folder_id):
        row = next((r for r in self.list_watch_folders() if r["id"] == int(folder_id)), None)
        if row is None:
            raise NotFound(f"watched folder {folder_id}")
        return row

    def add_watch_folder(self, path):
        """Start watching a folder; returns it with ``existing: true`` when it was watched already."""
        if not str(path or "").strip():
            raise ValueError("path is required")
        root = Path(path).expanduser().resolve()
        if not root.is_dir():
            raise ValueError(f"folder not found: {root}")
        found = self.db.one("SELECT id FROM watch_folder WHERE path=?", (str(root),))
        if found:
            return dict(self.get_watch_folder(found["id"]), existing=True)
        folder_id = self.db.execute("INSERT INTO watch_folder(path) VALUES (?)", (str(root),)).lastrowid
        return dict(self.get_watch_folder(folder_id), existing=False)

    def remove_watch_folder(self, folder_id):
        """Stop watching a folder. Parts already imported from it stay."""
        cur = self.db.execute("DELETE FROM watch_folder WHERE id=?", (int(folder_id),))
        if cur.rowcount == 0:
            raise NotFound(f"watched folder {folder_id}")
        return {"removed": True}

    def adopt_imported_folders(self):
        """Once: watch the folders that were imported before importing made a folder watched. Each top-level
        collection is named after the folder it came from, so that folder is the part of an imported file's path
        up to that name. Returns the paths added."""
        if self.db.one("SELECT 1 AS x FROM setting WHERE key='watch_adopted'"):
            return []
        names = {r["name"] for r in self.db.query("SELECT name FROM collection WHERE parent_id IS NULL")}
        roots = set()
        for row in self.db.query("SELECT DISTINCT source_path FROM part_version WHERE source_path IS NOT NULL"):
            parts = Path(row["source_path"]).parts
            hit = next((i for i, name in enumerate(parts[:-1]) if name in names), None)
            if hit is not None:
                roots.add(Path(*parts[:hit + 1]))
        added = []
        for root in sorted(roots):
            if root.is_dir() and self.db.execute("INSERT OR IGNORE INTO watch_folder(path) VALUES (?)", (str(root),)).rowcount:
                added.append(str(root))
        self.db.execute("INSERT OR REPLACE INTO setting(key, value) VALUES ('watch_adopted', '1')")
        return added

    def scan_watch_folders(self, progress=None, ids=None):
        """Import new and changed model files from every watched folder (or only those in ``ids``). One scan
        runs at a time. ``progress`` is kept up to date like import_folder's, plus ``path``: the folder being
        read now."""
        progress = progress if progress is not None else {}
        with self._scan_lock:
            rows = self.db.query("SELECT * FROM watch_folder ORDER BY path")
            if ids is not None:
                wanted = {int(i) for i in ids}
                rows = [r for r in rows if r["id"] in wanted]
            plan, errors = [], []
            for row in rows:
                root = Path(row["path"])
                if root.is_dir():
                    plan.append((row, root, self._model_files(root)))
                else:
                    errors.append(f"{root}: folder not found")
            progress.update(total=sum(len(files) for _, _, files in plan), done=0, added=0, updated=0, existing=0,
                            failed=0, errors=errors, folders=len(rows))
            for row, root, files in plan:
                progress["path"] = str(root)
                self._import_files(root, files, progress)
                self.db.execute("UPDATE watch_folder SET last_scan_at=? WHERE id=?", (utcnow(), row["id"]))
            progress.pop("current", None)
            progress.pop("path", None)
        return progress

    def list_collections(self):
        return self.db.query(
            "SELECT c.*, COUNT(cp.part_id) AS part_count FROM collection c LEFT JOIN collection_part cp "
            "ON cp.collection_id=c.id GROUP BY c.id ORDER BY c.name")

    def add_to_collection(self, collection_id, part_id):
        if self.db.one("SELECT id FROM collection WHERE id=?", (int(collection_id),)) is None:
            raise NotFound(f"collection {collection_id}")
        self.get_part(part_id)
        self.db.execute("INSERT OR IGNORE INTO collection_part(collection_id, part_id) VALUES (?, ?)",
                        (int(collection_id), int(part_id)))
        return {"collection_id": int(collection_id), "part_id": int(part_id)}

    def remove_from_collection(self, collection_id, part_id):
        cur = self.db.execute("DELETE FROM collection_part WHERE collection_id=? AND part_id=?",
                              (int(collection_id), int(part_id)))
        if cur.rowcount == 0:
            raise NotFound(f"part {part_id} in collection {collection_id}")
        return {"removed": True}
