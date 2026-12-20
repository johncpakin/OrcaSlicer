# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
"""Watched folders: stored, listed, removed, and rescanned for new and changed model files."""
import os
import time


def _model(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(f"solid {text}\nendsolid {text}\n".encode())
    return path


def _scan(client, **body):
    job = client.post("/api/v1/watch-folders/scan", json=body)
    assert job.status_code == 202, job.text
    for _ in range(200):
        status = client.get(f"/api/v1/import/{job.json()['id']}").json()
        if status["state"] != "running":
            return status
        time.sleep(0.02)
    raise AssertionError("scan did not finish")


def _counts(status):
    return {k: status[k] for k in ("total", "added", "updated", "existing", "failed")}


def test_add_list_remove(client, tmp_path):
    root = tmp_path / "Models"
    root.mkdir()
    assert client.get("/api/v1/watch-folders").json() == {"items": []}
    r = client.post("/api/v1/watch-folders", json={"path": str(root)})
    assert r.status_code == 201, r.text
    folder = r.json()
    assert folder["path"] == str(root.resolve()) and folder["existing"] is False
    assert (folder["files"], folder["missing"], folder["exists"], folder["last_scan_at"]) == (0, 0, True, None)
    again = client.post("/api/v1/watch-folders", json={"path": str(root)})
    assert again.status_code == 200 and again.json()["existing"] is True and again.json()["id"] == folder["id"]
    assert [f["id"] for f in client.get("/api/v1/watch-folders").json()["items"]] == [folder["id"]]
    assert client.post("/api/v1/watch-folders", json={"path": str(tmp_path / "nope")}).status_code == 400
    assert client.post("/api/v1/watch-folders", json={}).status_code == 400
    assert client.delete(f"/api/v1/watch-folders/{folder['id']}").json() == {"removed": True}
    assert client.delete(f"/api/v1/watch-folders/{folder['id']}").status_code == 404
    assert client.get("/api/v1/watch-folders").json() == {"items": []}


def test_rescan_imports_new_and_changed_files(client, tmp_path):
    root = tmp_path / "Models"
    _model(root / "top.stl", "top")
    car = _model(root / "Toys" / "car.stl", "car")
    _model(root / ".hidden" / "skip.stl", "skip")
    folder = client.post("/api/v1/watch-folders", json={"path": str(root)}).json()

    first = _scan(client)
    assert first["state"] == "done" and first["kind"] == "watch"
    assert _counts(first) == {"total": 2, "added": 2, "updated": 0, "existing": 0, "failed": 0}
    names = {p["name"] for p in client.get("/api/v1/parts").json()["items"]}
    assert names == {"top", "car"}
    listed = client.get("/api/v1/watch-folders").json()["items"][0]
    assert listed["files"] == 2 and listed["missing"] == 0 and listed["last_scan_at"]

    # nothing changed: nothing is imported again
    assert _counts(_scan(client)) == {"total": 2, "added": 0, "updated": 0, "existing": 2, "failed": 0}

    # a new file is imported, a changed file becomes a new version of its part
    _model(root / "Toys" / "boat.stl", "boat")
    car.write_bytes(b"solid car v2\nendsolid car v2\n")
    later = time.time() + 5
    os.utime(car, (later, later))
    third = _scan(client)
    assert _counts(third) == {"total": 3, "added": 1, "updated": 1, "existing": 1, "failed": 0}
    parts = {p["name"]: p for p in client.get("/api/v1/parts").json()["items"]}
    assert set(parts) == {"top", "car", "boat"}
    assert parts["car"]["latest_version"]["version_no"] == 2
    cols = {c["name"]: c for c in client.get("/api/v1/collections").json()["items"]}
    assert parts["boat"]["collection_id"] == cols["Toys"]["id"]

    # a file gone from disk shows as missing; parts stay
    (root / "top.stl").unlink()
    listed = client.get("/api/v1/watch-folders").json()["items"][0]
    assert listed["id"] == folder["id"] and listed["files"] == 3 and listed["missing"] == 1
    assert len(client.get("/api/v1/parts").json()["items"]) == 3


def test_rescan_every_folder_or_some(client, tmp_path):
    a, b = tmp_path / "A", tmp_path / "B"
    _model(a / "one.stl", "one")
    _model(b / "two.stl", "two")
    fa = client.post("/api/v1/watch-folders", json={"path": str(a)}).json()
    client.post("/api/v1/watch-folders", json={"path": str(b)})
    only_a = _scan(client, ids=[fa["id"]])
    assert (only_a["total"], only_a["added"]) == (1, 1)
    both = _scan(client)
    assert (both["total"], both["added"], both["existing"]) == (2, 1, 1)
    assert client.post("/api/v1/watch-folders/scan", json={"ids": "x"}).status_code == 400


def test_rescan_reports_a_missing_folder(client, tmp_path):
    root = tmp_path / "Gone"
    root.mkdir()
    client.post("/api/v1/watch-folders", json={"path": str(root)})
    root.rmdir()
    status = _scan(client)
    assert status["state"] == "done" and status["total"] == 0 and "folder not found" in status["errors"][0]
    assert client.get("/api/v1/watch-folders").json()["items"][0]["exists"] is False


def test_reveal_unknown_watched_folder(client):
    assert client.post("/api/v1/reveal", json={"watch_folder_id": 999}).status_code == 404
    assert client.post("/api/v1/reveal", json={}).status_code == 400


def test_rescan_with_no_watched_folders(client):
    status = _scan(client)
    assert status["state"] == "done" and status["total"] == 0 and status["folders"] == 0


def test_an_imported_folder_is_watched_and_project_subfolders_are_skipped(client, app, tmp_path):
    root = tmp_path / "Models"
    _model(root / "a.stl", "a")
    _model(root / "Chess" / "pawn.stl", "pawn")
    _model(root / "Case" / "stl" / "panel.stl", "panel")
    # a software project inside the folder: its generated output is not a collection
    _model(root / "Case" / "build-tool" / "catalog" / "variant-001.stl", "v1")
    (root / "Case" / "build-tool" / ".venv").mkdir()
    _model(root / "Web" / "node_modules" / "pkg" / "mesh.stl", "dep")
    library = app.state.library
    progress = library.import_folder(root)
    assert (progress["total"], progress["added"]) == (3, 3)
    assert [f["path"] for f in client.get("/api/v1/watch-folders").json()["items"]] == [str(root.resolve())]
    _model(root / "Chess" / "rook.stl", "rook")
    assert _counts(_scan(client)) == {"total": 4, "added": 1, "updated": 0, "existing": 3, "failed": 0}
    # chosen on purpose, the project folder itself is read
    assert library.import_folder(root / "Case" / "build-tool")["added"] == 1


def test_folders_imported_before_are_adopted_once(client, app, tmp_path):
    root = tmp_path / "3D Models"
    _model(root / "a.stl", "a")
    _model(root / "Chess" / "pawn.stl", "pawn")
    library, db = app.state.library, app.state.db
    library.import_folder(root)
    db.execute("DELETE FROM watch_folder")              # as a library imported before folders were watched
    assert library.adopt_imported_folders() == [str(root.resolve())]
    assert [f["path"] for f in client.get("/api/v1/watch-folders").json()["items"]] == [str(root.resolve())]
    db.execute("DELETE FROM watch_folder")              # the user stopped watching it: it is not brought back
    assert library.adopt_imported_folders() == []
    assert client.get("/api/v1/watch-folders").json() == {"items": []}
