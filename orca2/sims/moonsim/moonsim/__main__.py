"""CLI: python -m moonsim --profile u1 --port 7125 --time-scale 60"""
from __future__ import annotations

import argparse
import logging

from aiohttp import web

from .engine import Engine, Faults
from .profiles import PROFILES
from .server import build_app


def parse_args(argv=None) -> argparse.Namespace:
    ap = argparse.ArgumentParser(prog="moonsim", description="Moonraker-compatible printer simulator")
    ap.add_argument("--profile", choices=sorted(PROFILES), default="voron")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=7125)
    ap.add_argument("--hostname", default=None, help="printer.info hostname (default from profile)")
    ap.add_argument("--api-key", default=None, help="require X-Api-Key on HTTP/WS")
    ap.add_argument("--time-scale", type=float, default=60.0, help="sim seconds per real second")
    ap.add_argument("--webcam-base", default=None, help="URL base advertised in server.webcams.list")
    ap.add_argument("--error-at-layer", type=int, default=None)
    ap.add_argument("--klippy-shutdown-at-layer", type=int, default=None)
    ap.add_argument("--pause-at-layer", type=int, default=None)
    ap.add_argument("--disconnect-at-layer", type=int, default=None)
    ap.add_argument("--reject-uploads", action="store_true")
    ap.add_argument("-v", "--verbose", action="store_true")
    return ap.parse_args(argv)


def main(argv=None) -> None:
    a = parse_args(argv)
    logging.basicConfig(level=logging.DEBUG if a.verbose else logging.INFO,
                        format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    faults = Faults(error_at_layer=a.error_at_layer, klippy_shutdown_at_layer=a.klippy_shutdown_at_layer,
                    pause_at_layer=a.pause_at_layer, disconnect_at_layer=a.disconnect_at_layer,
                    reject_uploads=a.reject_uploads)
    engine = Engine(a.profile, a.time_scale, faults)
    hostname = a.hostname or PROFILES[a.profile]["hostname"]
    app = build_app(engine, hostname, a.port, a.api_key, a.webcam_base)
    logging.getLogger("moonsim").info("moonsim profile=%s on http://%s:%d (time-scale %gx)", a.profile, a.host, a.port, a.time_scale)
    web.run_app(app, host=a.host, port=a.port, print=None, access_log=logging.getLogger("moonsim.access") if a.verbose else None)


if __name__ == "__main__":
    main()
