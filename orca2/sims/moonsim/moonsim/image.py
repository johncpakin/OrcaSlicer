"""Generate a webcam frame without any imaging dependency.

Pillow (optional extra `jpeg`) yields a real JPEG so MJPEG consumers that insist on
image/jpeg work. Without it we emit a PNG via zlib and advertise image/png parts;
browsers and most MJPEG viewers accept that, Orca's MediaPlayCtrl may not.
"""
from __future__ import annotations

import struct
import zlib

try:  # optional
    from PIL import Image, ImageDraw  # type: ignore
    _HAVE_PIL = True
except Exception:  # pragma: no cover
    _HAVE_PIL = False

W, H = 320, 240


def frame(progress: float, state: str, layer: int, hostname: str) -> tuple[bytes, str]:
    """Returns (bytes, content_type). The picture is a bed with a growing block."""
    if _HAVE_PIL:
        return _jpeg(progress, state, layer, hostname), "image/jpeg"
    return _png(progress, state, layer), "image/png"


def _scene_pixel(x: int, y: int, progress: float, state: str) -> tuple[int, int, int]:
    # bed
    if 200 <= y < 220 and 40 <= x < 280:
        return (60, 60, 70)
    # block growing with progress on the bed
    top = 200 - int(140 * progress)
    if top <= y < 200 and 110 <= x < 210:
        if state == "error":
            return (200, 50, 50)
        if state == "paused":
            return (220, 170, 40)
        return (60, 160, 90)
    # status bar
    if y < 12:
        return (30, 30, 36) if x > int(W * progress) else (90, 180, 255)
    return (20, 22, 28)


def _png(progress: float, state: str, layer: int) -> bytes:
    raw = bytearray()
    for y in range(H):
        raw.append(0)
        for x in range(W):
            raw.extend(_scene_pixel(x, y, progress, state))

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", W, H, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(raw), 6)) + chunk(b"IEND", b"")


def _jpeg(progress: float, state: str, layer: int, hostname: str) -> bytes:  # pragma: no cover
    import io
    img = Image.new("RGB", (W, H), (20, 22, 28))
    d = ImageDraw.Draw(img)
    d.rectangle([40, 200, 280, 220], fill=(60, 60, 70))
    top = 200 - int(140 * progress)
    color = {"error": (200, 50, 50), "paused": (220, 170, 40)}.get(state, (60, 160, 90))
    if progress > 0:
        d.rectangle([110, top, 210, 200], fill=color)
    d.rectangle([0, 0, int(W * progress), 12], fill=(90, 180, 255))
    d.text((6, 16), f"{hostname}  {state}  layer {layer}  {progress * 100:.0f}%", fill=(230, 230, 230))
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=70)
    return buf.getvalue()
