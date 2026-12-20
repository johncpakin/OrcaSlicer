# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
"""Command line entry: ``python3 -m orca2d --port 0 --token X`` (or ``--selftest``).

The first line written to stdout is ``ORCA2D_PORT=<port>``; with --port-file (or $ORCA2D_PORT_FILE)
the port is also written to that file, which is how the plugin reads it without a pipe. Everything
else goes to <data-dir>/logs/orca2d.log (JSON lines). The token may also come from $ORCA2D_TOKEN,
which keeps it out of the process arguments (and out of the plugin's process grant).
"""

import argparse
import os
import sys

from . import __version__


def main(argv=None):
    parser = argparse.ArgumentParser(prog="orca2d", description="Orca v2 sidecar")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=0, help="0 picks a free port")
    parser.add_argument("--token", default=os.environ.get("ORCA2D_TOKEN", ""),
                        help="bearer token required on every request (default: $ORCA2D_TOKEN)")
    parser.add_argument("--data-dir", default=os.environ.get("ORCA2D_DATA_DIR", ""),
                        help="orca2 data folder: database, blobs, logs (default: $ORCA2D_DATA_DIR)")
    parser.add_argument("--web-dir", default=os.environ.get("ORCA2D_WEB_DIR", ""),
                        help="built web UI served at /app/ (default: <plugin>/web or orca2/web/dist)")
    parser.add_argument("--parent-pid", type=int, default=int(os.environ.get("ORCA2D_PARENT_PID", "0") or 0),
                        help="exit when this process goes away (default: $ORCA2D_PARENT_PID)")
    parser.add_argument("--port-file", default=os.environ.get("ORCA2D_PORT_FILE", ""),
                        help="also write the bound port to this file (default: $ORCA2D_PORT_FILE)")
    parser.add_argument("--selftest", action="store_true", help="run migrations etc. in a temp dir and exit")
    parser.add_argument("--version", action="version", version=__version__)
    args = parser.parse_args(argv)

    if args.selftest:
        from .selftest import run
        return run()
    if args.host not in ("127.0.0.1", "localhost", "::1"):
        parser.error("orca2d binds loopback only")
    if not args.token:
        parser.error("a token is required (--token or ORCA2D_TOKEN)")
    from .server import serve
    data_dir = args.data_dir or os.path.join(os.getcwd(), "orca2-data")
    return serve(args.host, args.port, args.token, data_dir, args.parent_pid, args.port_file, args.web_dir or None)


if __name__ == "__main__":
    sys.exit(main())
