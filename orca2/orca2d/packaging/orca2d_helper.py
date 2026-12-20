# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
"""Entry point of the frozen orca2d helper (scripts/build_helper.sh). The host runs it with no arguments and
configures it through ORCA2D_TOKEN, ORCA2D_DATA_DIR, ORCA2D_PARENT_PID, ORCA2D_PORT_FILE and ORCA2D_WEB_DIR."""
import sys

from orca2d.__main__ import main

if __name__ == "__main__":
    sys.exit(main())
