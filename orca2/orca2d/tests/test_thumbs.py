# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
import struct
import zipfile
import zlib

from starlette.testclient import TestClient

from conftest import TOKEN
from orca2d import thumbs

# A 30 x 20 x 10 box: twelve triangles, each nine floats.
BOX = [(0, 0, 0, 30, 0, 0, 30, 20, 0), (0, 0, 0, 30, 20, 0, 0, 20, 0), (0, 0, 10, 30, 0, 10, 30, 20, 10),
       (0, 0, 10, 30, 20, 10, 0, 20, 10), (0, 0, 0, 30, 0, 0, 30, 0, 10), (0, 0, 0, 30, 0, 10, 0, 0, 10),
       (30, 0, 0, 30, 20, 0, 30, 20, 10), (30, 0, 0, 30, 20, 10, 30, 0, 10), (0, 20, 0, 30, 20, 0, 30, 20, 10),
       (0, 20, 0, 30, 20, 10, 0, 20, 10), (0, 0, 0, 0, 20, 0, 0, 20, 10), (0, 0, 0, 0, 20, 10, 0, 0, 10)]


def binary_stl(path, triangles=BOX, header=b"binary box"):
    path.write_bytes(header.ljust(80, b"\0") + struct.pack("<I", len(triangles))
                     + b"".join(struct.pack("<12fH", 0, 0, 0, *t, 0) for t in triangles))
    return path


def ascii_stl(path, triangles=BOX):
    facets = "".join("facet normal 0 0 0\n outer loop\n" + "".join(
        f"  vertex {t[i]:e} {t[i + 1]:e} {t[i + 2]:e}\n" for i in (0, 3, 6)) + " endloop\nendfacet\n" for t in triangles)
    path.write_text(f"solid box\n{facets}endsolid box\n")
    return path


def decode(png):
    """(width, height, RGBA rows) of a PNG as thumbs writes them: 8-bit RGBA, filter type 0 only."""
    assert png[:8] == thumbs.PNG_SIGNATURE
    chunks, at = {}, 8
    while at < len(png):
        length, kind = struct.unpack(">I4s", png[at:at + 8])
        data = png[at + 8:at + 8 + length]
        assert struct.unpack(">I", png[at + 8 + length:at + 12 + length])[0] == zlib.crc32(kind + data)
        chunks[kind] = chunks.get(kind, b"") + data
        at += 12 + length
    width, height, depth, colour = struct.unpack(">IIBB", chunks[b"IHDR"][:10])
    assert (depth, colour) == (8, 6) and b"IEND" in chunks
    raw = zlib.decompress(chunks[b"IDAT"])
    stride = 1 + 4 * width
    assert len(raw) == stride * height and all(raw[y * stride] == 0 for y in range(height))
    return width, height, [raw[y * stride + 1:(y + 1) * stride] for y in range(height)]


def assert_box_preview(png):
    width, height, rows = decode(png)
    assert (width, height) == (thumbs.SIZE, thumbs.SIZE) == thumbs.png_size(png)
    alpha = [row[3::4] for row in rows]
    opaque = sum(a == 255 for row in alpha for a in row)
    assert 0.15 * width * height < opaque < 0.75 * width * height       # a solid shape, not the whole frame
    assert alpha[0][0] == 0 and alpha[-1][-1] == 0                         # transparent background
    centre = rows[height // 2][4 * (width // 2):4 * (width // 2) + 4]
    assert centre[3] == 255 and centre[0] == centre[1] == centre[2] > 60   # neutral grey, lit
    assert len({row[4 * x] for row in rows for x in range(width) if row[4 * x + 3] == 255}) >= 3   # three shaded faces


def test_binary_stl_renders(tmp_path):
    assert_box_preview(thumbs.make_thumbnail(binary_stl(tmp_path / "box.stl")))
    # a binary file whose header happens to start with "solid" is still binary
    assert_box_preview(thumbs.make_thumbnail(binary_stl(tmp_path / "solid.stl", header=b"solid exported")))


def test_ascii_stl_and_obj_render(tmp_path):
    assert_box_preview(thumbs.make_thumbnail(ascii_stl(tmp_path / "box.stl")))
    obj = tmp_path / "box.obj"
    corners = [(x, y, z) for z in (0, 10) for y in (0, 20) for x in (0, 30)]
    quads = ["1 2 4 3", "5/1/1 6/2/1 8/3/1 7/4/1", "1 2 6 5", "2 4 8 6", "-6 -5 -1 -2", "1 3 7 5"]
    obj.write_text("".join(f"v {x} {y} {z}\n" for x, y, z in corners) + "".join(f"f {q}\n" for q in quads))
    assert_box_preview(thumbs.make_thumbnail(obj))


def test_large_mesh_is_subsampled(tmp_path):
    cells = 180   # a 180 x 180 grid of quads: 64,800 triangles, over MAX_TRIS
    grid = [t for i in range(cells) for j in range(cells)
            for t in ((i, j, 0, i + 1, j, 0, i + 1, j + 1, 0), (i, j, 0, i + 1, j + 1, 0, i, j + 1, 0))]
    triangles, stride = thumbs.load_stl(binary_stl(tmp_path / "grid.stl", grid))
    assert stride == 2 and len(triangles) == len(grid) // 2
    _, _, rows = decode(thumbs.render_png(triangles, stride))
    middle = rows[thumbs.SIZE // 2][3::4]
    covered = [x for x, a in enumerate(middle) if a]
    inside = range(covered[0] + 2, covered[-1] - 1)
    assert len(inside) > 100 and sum(middle[x] < 255 for x in inside) <= 2        # no gaps where triangles were skipped


def test_no_preview_cases(tmp_path):
    empty = tmp_path / "empty.stl"
    empty.write_bytes(b"solid empty\nendsolid empty\n")
    step = tmp_path / "part.step"
    step.write_text("ISO-10303-21;")
    truncated = tmp_path / "cut.stl"
    truncated.write_bytes(b"\0" * 80 + struct.pack("<I", 1000) + b"\0" * 20)
    nan = binary_stl(tmp_path / "nan.stl", [(float("nan"),) * 9])
    for path in (empty, step, truncated, nan, tmp_path / "missing.stl"):
        assert thumbs.make_thumbnail(path) is None


def test_3mf_embedded_thumbnail(tmp_path):
    small = thumbs.encode_png(2, 2, (b"\0" + b"\x10\x20\x30\xff" * 2) * 2)
    large = thumbs.encode_png(8, 8, (b"\0" + b"\x40\x50\x60\xff" * 8) * 8)
    only = tmp_path / "only.3mf"
    with zipfile.ZipFile(only, "w") as z:
        z.writestr("3D/3dmodel.model", "<model/>")
        z.writestr("metadata/Plate_1.PNG", small)                 # names match case-insensitively
    assert thumbs.make_thumbnail(only) == small

    both = tmp_path / "both.3mf"
    with zipfile.ZipFile(both, "w") as z:
        z.writestr("_rels/.rels", '<Relationships><Relationship Target="/previews/cover.png" Id="rel1" Type='
                   '"http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail"/></Relationships>')
        z.writestr("previews/cover.png", large)                   # found only through the relationship
        z.writestr("Metadata/plate_1_small.png", small)
        z.writestr("Metadata/thumbnail.png", b"not a png")
    assert thumbs.make_thumbnail(both) == large

    bare = tmp_path / "bare.3mf"
    with zipfile.ZipFile(bare, "w") as z:
        z.writestr("3D/3dmodel.model", "<model/>")
    assert thumbs.make_thumbnail(bare) is None


def test_corrupt_3mf(tmp_path):
    garbage = tmp_path / "garbage.3mf"
    garbage.write_bytes(b"PK\x03\x04 this is not a zip archive at all")
    good = tmp_path / "good.3mf"
    with zipfile.ZipFile(good, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("Metadata/plate_1.png", thumbs.encode_png(4, 4, (b"\0" + bytes(range(16))) * 4))
    cut = tmp_path / "cut.3mf"
    cut.write_bytes(good.read_bytes()[:40])
    damaged = bytearray(good.read_bytes())
    damaged[45:55] = b"\xff" * 10                                 # inside the compressed image data
    broken = tmp_path / "broken.3mf"
    broken.write_bytes(bytes(damaged))
    for path in (garbage, cut, broken):
        assert thumbs.make_thumbnail(path) is None


# --- API ------------------------------------------------------------------------------------------

def test_thumbnail_route(app, client, tmp_path):
    part = client.post("/api/v1/parts", json={"path": str(binary_stl(tmp_path / "box.stl"))}).json()
    pid, sha = part["id"], part["thumbnail_sha256"]
    assert sha and client.get("/api/v1/parts").json()["items"][0]["thumbnail_sha256"] == sha

    r = client.get(f"/api/v1/parts/{pid}/thumbnail")
    assert r.status_code == 200 and r.headers["content-type"] == "image/png"
    assert r.headers["cache-control"] == "private, no-cache" and r.headers["etag"] == f'"{sha}"'
    assert_box_preview(r.content)
    assert client.get(f"/api/v1/blobs/{sha}").content == r.content
    assert client.get(f"/api/v1/parts/{pid}/thumbnail", headers={"If-None-Match": r.headers["etag"]}).status_code == 304
    assert "immutable" in client.get(f"/api/v1/parts/{pid}/thumbnail?v={sha}").headers["cache-control"]

    # an <img> cannot send headers: the token may come in the query string instead
    anon = TestClient(app)   # not entered: leaving a second lifespan would close the shared database
    assert anon.get(f"/api/v1/parts/{pid}/thumbnail").status_code == 401
    assert anon.get(f"/api/v1/parts/{pid}/thumbnail?token=wrong").status_code == 401
    ok = anon.get(f"/api/v1/parts/{pid}/thumbnail?token={TOKEN}")
    assert ok.status_code == 200 and ok.content == r.content
    assert anon.get(f"/api/v1/blobs/{sha}?token={TOKEN}").content == r.content
    assert anon.get(f"/api/v1/blobs/{sha}?token=wrong").status_code == 401

    # a new version replaces the preview
    cube = [tuple(10 * c for c in t) for t in BOX[:2]]
    client.post(f"/api/v1/parts/{pid}/versions", json={"path": str(binary_stl(tmp_path / "v2.stl", cube))})
    newer = client.get(f"/api/v1/parts/{pid}").json()["thumbnail_sha256"]
    assert newer and newer != sha
    assert client.get(f"/api/v1/parts/{pid}/thumbnail").headers["etag"] == f'"{newer}"'


def test_thumbnail_missing_and_lazy(app, client, tmp_path):
    step = tmp_path / "part.step"
    step.write_text("ISO-10303-21;")
    part = client.post("/api/v1/parts", json={"path": str(step)})
    assert part.status_code == 201 and part.json()["thumbnail_sha256"] is None   # no preview, import still fine
    r = client.get(f"/api/v1/parts/{part.json()['id']}/thumbnail")
    assert r.status_code == 404 and r.json()["error"] == "not found"
    assert client.get("/api/v1/parts/999/thumbnail").status_code == 404

    # a part imported before previews existed gets one on the first request
    old = client.post("/api/v1/parts", json={"path": str(ascii_stl(tmp_path / "old.stl"))}).json()
    app.state.db.execute("DELETE FROM thumbnail")
    assert client.get(f"/api/v1/parts/{old['id']}").json()["thumbnail_sha256"] is None
    r = client.get(f"/api/v1/parts/{old['id']}/thumbnail")
    assert r.status_code == 200 and r.content[:8] == thumbs.PNG_SIGNATURE
    assert client.get(f"/api/v1/parts/{old['id']}").json()["thumbnail_sha256"] == old["thumbnail_sha256"]


def test_folder_import_and_3mf_upload_get_previews(client, tmp_path):
    png = thumbs.encode_png(4, 4, (b"\0" + b"\x70\x80\x90\xff" * 4) * 4)
    project = tmp_path / "plate.3mf"
    with zipfile.ZipFile(project, "w") as z:
        z.writestr("Metadata/plate_1.png", png)
    up = client.post("/api/v1/parts/upload?filename=plate.3mf", content=project.read_bytes()).json()
    assert client.get(f"/api/v1/parts/{up['id']}/thumbnail").content == png

    folder = tmp_path / "models"
    folder.mkdir()
    binary_stl(folder / "box.stl")
    (folder / "bad.stl").write_bytes(b"\0" * 80 + struct.pack("<I", 7))    # no preview; must not fail the import
    progress = client.app.state.library.import_folder(folder)
    assert progress["added"] == 2 and progress["failed"] == 0
    previews = {p["name"]: p["thumbnail_sha256"] for p in client.get("/api/v1/parts").json()["items"]}
    assert previews["box"] and previews["bad"] is None
