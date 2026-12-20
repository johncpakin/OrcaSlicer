# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
"""Content-addressed blob store: ``<root>/<sha[:2]>/<sha256>``, written atomically, deduplicated."""

import hashlib
import mimetypes
import os
import re
import shutil
import tempfile
from pathlib import Path

from .db import utcnow

SHA_RE = re.compile(r"^[0-9a-f]{64}$")
CHUNK = 1 << 20


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(CHUNK), b""):
            digest.update(chunk)
    return digest.hexdigest()


class BlobStore:
    def __init__(self, root, db=None):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self.db = db

    def path_for(self, sha):
        if not SHA_RE.match(sha or ""):
            raise ValueError("not a sha256 hex digest")
        return self.root / sha[:2] / sha

    def exists(self, sha):
        return self.path_for(sha).is_file()

    def put_file(self, src, mime=None):
        """Copy ``src`` into the store (hashing while copying). Returns (sha256, size)."""
        src = Path(src)
        digest = hashlib.sha256()
        fd, tmp = tempfile.mkstemp(dir=self.root, prefix=".incoming-")
        try:
            with os.fdopen(fd, "wb") as out, open(src, "rb") as f:
                for chunk in iter(lambda: f.read(CHUNK), b""):
                    digest.update(chunk)
                    out.write(chunk)
            return self._commit(tmp, digest.hexdigest(), mime or mimetypes.guess_type(src.name)[0])
        except BaseException:
            Path(tmp).unlink(missing_ok=True)
            raise

    def put_bytes(self, data, mime=None):
        sha = hashlib.sha256(data).hexdigest()
        if self.exists(sha):
            self._record(sha, len(data), mime)
            return sha, len(data)
        fd, tmp = tempfile.mkstemp(dir=self.root, prefix=".incoming-")
        with os.fdopen(fd, "wb") as out:
            out.write(data)
        return self._commit(tmp, sha, mime)

    def _commit(self, tmp, sha, mime):
        target = self.path_for(sha)
        size = Path(tmp).stat().st_size
        if target.exists():
            Path(tmp).unlink()
        else:
            target.parent.mkdir(exist_ok=True)
            os.chmod(tmp, 0o444)
            os.replace(tmp, target)
        self._record(sha, size, mime)
        return sha, size

    def _record(self, sha, size, mime):
        if self.db is not None:
            self.db.execute("INSERT OR IGNORE INTO blob(sha256, size, mime, created_at) VALUES (?, ?, ?, ?)",
                            (sha, size, mime, utcnow()))

    def copy_out(self, sha, dest):
        shutil.copyfile(self.path_for(sha), dest)
