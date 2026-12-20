# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
"""PNG previews for library parts, standard library only.

A 3MF already carries a preview its slicer rendered, so that image is extracted as is. STL and OBJ
are drawn here: a flat-shaded isometric view through a small software z-buffer. Pure Python is slow
per triangle, so big meshes are subsampled to MAX_TRIS and oversized files are skipped; a preview is
a convenience and must never make an import slow or fail. Everything else (STEP, Draco) has no
preview. ``make_thumbnail`` returns PNG bytes or None and never raises.
"""

import logging
import math
import mmap
import re
import struct
import zipfile
import zlib
from pathlib import Path

log = logging.getLogger("orca2d.thumbs")

SIZE = 256                    # edge of a rendered preview, px (also the key in the thumbnail table)
SUPERSAMPLE = 2               # render at SIZE*SUPERSAMPLE and average down: smooth silhouette edges
MAX_TRIS = 60_000             # triangles actually drawn; denser meshes are subsampled evenly
MAX_BINARY_BYTES = 512 << 20  # binary STL is memory-mapped and only sampled records are touched
MAX_TEXT_BYTES = 32 << 20     # ASCII STL / OBJ must be read and parsed whole
MAX_EMBEDDED_BYTES = 16 << 20
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"

# Where slicers put a 3MF preview, best first (matched case-insensitively). The package thumbnail
# relationship, when present, is tried before these.
THUMBNAIL_PATHS = (
    "Metadata/plate_1.png", "Metadata/thumbnail.png", "Auxiliaries/.thumbnails/thumbnail_3mf.png",
    "Auxiliaries/.thumbnails/thumbnail_middle.png", "thumbnail/thumbnail.png", "Metadata/top_1.png",
    "Metadata/plate_1_small.png",
)
_RELATIONSHIP = re.compile(rb"<Relationship\b[^>]*>", re.I)
_ATTR = re.compile(rb"(\w+)\s*=\s*(?:\"([^\"]*)\"|'([^']*)')")
_STL_VERTEX = re.compile(rb"vertex\s+(\S+)\s+(\S+)\s+(\S+)")

# View basis for a z-up model seen from the front right, above: screen right, screen up, towards the eye.
_R = (1 / math.sqrt(2), 1 / math.sqrt(2), 0.0)
_U = (-1 / math.sqrt(6), 1 / math.sqrt(6), 2 / math.sqrt(6))
_D = (1 / math.sqrt(3), -1 / math.sqrt(3), 1 / math.sqrt(3))
_LIGHT_VIEW = (-0.40, 0.55, 0.73)   # from the upper left, towards the eye
_n = math.sqrt(sum(c * c for c in _LIGHT_VIEW))
_LIGHT = tuple((_LIGHT_VIEW[0] * _R[i] + _LIGHT_VIEW[1] * _U[i] + _LIGHT_VIEW[2] * _D[i]) / _n for i in range(3))
AMBIENT, GREY = 0.40, 222           # shade = GREY * (AMBIENT + (1 - AMBIENT) * lambert)


def make_thumbnail(path, fmt=None):
    """PNG bytes previewing the model file at ``path``, or None when it has no preview (unsupported
    format, no embedded image, empty or oversized mesh, unreadable file)."""
    try:
        path = Path(path)
        fmt = (fmt or path.suffix.lstrip(".")).lower()
        if fmt == "3mf":
            return extract_3mf_thumbnail(path)
        if fmt == "stl":
            return render_png(*load_stl(path))
        if fmt == "obj":
            return render_png(*load_obj(path))
    except Exception as error:  # noqa: BLE001 - a broken model file just has no preview
        log.debug("no thumbnail for %s: %s", path, error)
    return None


# --- 3MF: the embedded preview --------------------------------------------------------------------

def png_size(data):
    """(width, height) from the IHDR of PNG bytes, or None if they are not a PNG."""
    if len(data) < 24 or data[:8] != PNG_SIGNATURE or data[12:16] != b"IHDR":
        return None
    return struct.unpack(">II", data[16:24])


def extract_3mf_thumbnail(path):
    """The preview image stored in a 3MF: the largest PNG among the package thumbnail relationship
    target and the usual slicer locations (earlier candidates win ties). None if there is none."""
    try:
        with zipfile.ZipFile(path) as archive:
            names = {info.filename.lower().lstrip("/"): info for info in archive.infolist()}

            def read(name):
                info = names.get(name.lower().lstrip("/"))
                if info is None or info.file_size > MAX_EMBEDDED_BYTES:
                    return None
                try:
                    return archive.read(info)
                except Exception:  # noqa: BLE001 - one damaged entry must not hide a good one
                    return None

            candidates = []
            for tag in _RELATIONSHIP.findall(read("_rels/.rels") or b""):
                attrs = {k.lower(): (a or b) for k, a, b in _ATTR.findall(tag)}
                if attrs.get(b"type", b"").lower().endswith(b"/metadata/thumbnail") and attrs.get(b"target"):
                    candidates.append(attrs[b"target"].decode("utf-8", "replace"))
            best, best_area = None, 0
            for name in dict.fromkeys(candidates + list(THUMBNAIL_PATHS)):
                data = read(name)
                size = png_size(data or b"")
                if size and 0 < size[0] <= 4096 and 0 < size[1] <= 4096 and size[0] * size[1] > best_area:
                    best, best_area = data, size[0] * size[1]
            return best
    except (zipfile.BadZipFile, OSError, ValueError, KeyError, RuntimeError, NotImplementedError, EOFError):
        return None


# --- mesh loading ---------------------------------------------------------------------------------

def _sample(count):
    """(indices, stride): which of ``count`` triangles to draw. Above MAX_TRIS one is taken from each
    run of ``stride``, at a scrambled position: a fixed step would alias with the regular ordering of
    generated meshes and draw stripes."""
    stride = max(1, -(-count // MAX_TRIS))
    if stride == 1:
        return range(count), 1
    return [min(i + (i * 2654435761 >> 7) % stride, count - 1) for i in range(0, count, stride)], stride


def load_stl(path):
    """(triangles, stride) for a binary or ASCII STL: triangles are 9-float tuples, every stride-th one."""
    size = Path(path).stat().st_size
    with open(path, "rb") as f:
        head = f.read(84)
        count = struct.unpack_from("<I", head, 80)[0] if len(head) == 84 else 0
        # A binary file may also begin with "solid"; the exact record count decides.
        if len(head) == 84 and (84 + 50 * count == size or not head.lstrip().startswith(b"solid")):
            if size > MAX_BINARY_BYTES:
                return [], 1
            count = min(count, (size - 84) // 50)
            if count == 0:
                return [], 1
            indices, stride = _sample(count)
            unpack = struct.Struct("<9f").unpack_from
            with mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as data:
                return [unpack(data, 96 + 50 * i) for i in indices], stride
        if size > MAX_TEXT_BYTES:
            return [], 1
        f.seek(0)
        vertices = _STL_VERTEX.findall(f.read())
    indices, stride = _sample(len(vertices) // 3)
    triangles = []
    for i in indices:
        a, b, c = vertices[3 * i:3 * i + 3]
        triangles.append((float(a[0]), float(a[1]), float(a[2]), float(b[0]), float(b[1]), float(b[2]),
                          float(c[0]), float(c[1]), float(c[2])))
    return triangles, stride


def load_obj(path):
    """(triangles, stride) for a Wavefront OBJ; polygons are fanned, negative indices are relative."""
    if Path(path).stat().st_size > MAX_TEXT_BYTES:
        return [], 1
    vertices, faces = [], []
    with open(path, "rb") as f:
        for line in f:
            if line.startswith(b"v "):
                parts = line.split()
                vertices.append((float(parts[1]), float(parts[2]), float(parts[3])))
            elif line.startswith(b"f "):
                total = len(vertices)
                index = [int(p.split(b"/", 1)[0]) for p in line.split()[1:]]
                index = [i - 1 if i > 0 else total + i for i in index]
                for k in range(1, len(index) - 1):
                    faces.append((index[0], index[k], index[k + 1]))
    indices, stride = _sample(len(faces))
    triangles, total = [], len(vertices)
    for a, b, c in map(faces.__getitem__, indices):
        if 0 <= a < total and 0 <= b < total and 0 <= c < total:
            triangles.append(vertices[a] + vertices[b] + vertices[c])
    return triangles, stride


# --- rendering ------------------------------------------------------------------------------------

def render_png(triangles, stride=1, size=SIZE):
    """Flat-shaded isometric view of the triangles as a size x size RGBA PNG on a transparent
    background, or None if there is nothing to draw. ``stride`` > 1 says only one triangle in that
    many was kept: each is then drawn enlarged to stand in for the skipped ones, so the surface
    still reads as closed."""
    rx, ry, rz = _R
    ux, uy, uz = _U
    dx, dy, dz = _D
    lx, ly, lz = _LIGHT
    isfinite, sqrt = math.isfinite, math.sqrt
    projected = []   # (x0, y0, z0, x1, y1, z1, x2, y2, z2, shade) in view space
    min_x = min_y = math.inf
    max_x = max_y = -math.inf
    for ax, ay, az, bx, by, bz, cx, cy, cz in triangles:
        if not isfinite(ax + ay + az + bx + by + bz + cx + cy + cz):
            continue
        e1x, e1y, e1z, e2x, e2y, e2z = bx - ax, by - ay, bz - az, cx - ax, cy - ay, cz - az
        nx, ny, nz = e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x
        length = sqrt(nx * nx + ny * ny + nz * nz)
        if length > 0 and isfinite(length):
            # Two-sided: stored winding is unreliable in the wild, so light the side facing the eye.
            lambert = (nx * lx + ny * ly + nz * lz) / length
            if nx * dx + ny * dy + nz * dz < 0:
                lambert = -lambert
            shade = 1 + int((GREY - 1) * (AMBIENT + (1 - AMBIENT) * max(0.0, lambert)))
        else:
            shade = 1 + int((GREY - 1) * AMBIENT)
        x0, y0 = ax * rx + ay * ry + az * rz, ax * ux + ay * uy + az * uz
        x1, y1 = bx * rx + by * ry + bz * rz, bx * ux + by * uy + bz * uz
        x2, y2 = cx * rx + cy * ry + cz * rz, cx * ux + cy * uy + cz * uz
        min_x, max_x = min(min_x, x0, x1, x2), max(max_x, x0, x1, x2)
        min_y, max_y = min(min_y, y0, y1, y2), max(max_y, y0, y1, y2)
        projected.append((x0, y0, ax * dx + ay * dy + az * dz, x1, y1, bx * dx + by * dy + bz * dz,
                          x2, y2, cx * dx + cy * dy + cz * dz, shade))
    if not projected:
        return None

    side = size * SUPERSAMPLE
    extent = max(max_x - min_x, max_y - min_y)
    scale = side * 0.88 / extent if extent > 0 and isfinite(extent) else 1.0
    off_x = side / 2 - scale * (min_x + max_x) / 2
    off_y = side / 2 + scale * (min_y + max_y) / 2      # screen y grows downwards
    splat = SUPERSAMPLE if stride > 1 else 1
    grow = 2.4 * sqrt(stride) if stride > 1 else 1.0    # area x stride, plus overlap for the scatter
    zbuf = [-math.inf] * (side * side)
    shades = bytearray(side * side)                     # 0 = nothing drawn there
    ceil, floor = math.ceil, math.floor

    for x0, y0, z0, x1, y1, z1, x2, y2, z2, shade in projected:
        x0, y0 = off_x + scale * x0, off_y - scale * y0
        x1, y1 = off_x + scale * x1, off_y - scale * y1
        x2, y2 = off_x + scale * x2, off_y - scale * y2
        if stride > 1:
            mx, my, mz = (x0 + x1 + x2) / 3, (y0 + y1 + y2) / 3, (z0 + z1 + z2) / 3
            x0, y0, z0 = mx + grow * (x0 - mx), my + grow * (y0 - my), mz + grow * (z0 - mz)
            x1, y1, z1 = mx + grow * (x1 - mx), my + grow * (y1 - my), mz + grow * (z1 - mz)
            x2, y2, z2 = mx + grow * (x2 - mx), my + grow * (y2 - my), mz + grow * (z2 - mz)
        lo_x, hi_x = min(x0, x1, x2), max(x0, x1, x2)
        lo_y, hi_y = min(y0, y1, y2), max(y0, y1, y2)
        area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)
        if (hi_x - lo_x < splat and hi_y - lo_y < splat) or abs(area) < 1e-9:
            # Smaller than a sample (or edge-on): one splat at the centroid keeps the surface closed.
            z = (z0 + z1 + z2) / 3
            px, py = int((x0 + x1 + x2) / 3), int((y0 + y1 + y2) / 3)
            for yy in range(max(py, 0), min(py + splat, side)):
                row = yy * side
                for i in range(row + max(px, 0), row + min(px + splat, side)):
                    if z > zbuf[i]:
                        zbuf[i] = z
                        shades[i] = shade
            continue
        # Depth is a plane over the screen: z = z0 + zx * (x - x0) + zy * (y - y0).
        zx = ((z1 - z0) * (y2 - y0) - (z2 - z0) * (y1 - y0)) / area
        zy = ((z2 - z0) * (x1 - x0) - (z1 - z0) * (x2 - x0)) / area
        if y1 < y0:
            x0, y0, x1, y1 = x1, y1, x0, y0
            z0 += zx * (x0 - x1) + zy * (y0 - y1)
        if y2 < y0:
            x0, y0, x2, y2 = x2, y2, x0, y0
            z0 += zx * (x0 - x2) + zy * (y0 - y2)
        if y2 < y1:
            x1, y1, x2, y2 = x2, y2, x1, y1
        long_slope = (x2 - x0) / (y2 - y0)
        top_slope = (x1 - x0) / (y1 - y0) if y1 > y0 else 0.0
        low_slope = (x2 - x1) / (y2 - y1) if y2 > y1 else 0.0
        for yy in range(max(ceil(y0 - 0.5), 0), min(floor(y2 - 0.5), side - 1) + 1):
            yc = yy + 0.5
            xa = x0 + long_slope * (yc - y0)
            xb = x0 + top_slope * (yc - y0) if yc < y1 else x1 + low_slope * (yc - y1)
            if xa > xb:
                xa, xb = xb, xa
            first, last = max(ceil(xa - 0.5), 0), min(floor(xb - 0.5), side - 1)
            if first > last:
                continue
            z = z0 + zx * (first + 0.5 - x0) + zy * (yc - y0)
            for i in range(yy * side + first, yy * side + last + 1):
                if z > zbuf[i]:
                    zbuf[i] = z
                    shades[i] = shade
                z += zx
    del zbuf

    # Average each SUPERSAMPLE x SUPERSAMPLE block: grey from the drawn samples, alpha from coverage.
    rows = bytearray()
    samples = SUPERSAMPLE * SUPERSAMPLE
    for y in range(size):
        rows.append(0)   # PNG filter type: none
        block = [shades[(y * SUPERSAMPLE + k) * side:(y * SUPERSAMPLE + k + 1) * side] for k in range(SUPERSAMPLE)]
        if not any(map(any, block)):
            rows += bytes(4 * size)
            continue
        for x in range(0, side, SUPERSAMPLE):
            total = covered = 0
            for line in block:
                for value in line[x:x + SUPERSAMPLE]:
                    if value:
                        total += value
                        covered += 1
            if covered:
                grey = total // covered
                rows += bytes((grey, grey, grey, 255 * covered // samples))
            else:
                rows += b"\0\0\0\0"
    return encode_png(size, size, bytes(rows))


def encode_png(width, height, filtered_rows):
    """An 8-bit RGBA PNG from scanlines that already carry their leading filter byte."""
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    return (PNG_SIGNATURE + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(filtered_rows, 6)) + chunk(b"IEND", b""))
