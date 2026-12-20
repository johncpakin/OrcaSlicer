# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
import shutil
import sys
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))

FIXTURES = HERE / "fixtures"
TOKEN = "test-token"


@pytest.fixture
def u1_gcode(tmp_path):
    """Trimmed real G-code (non-BBL layout); copied so tests may treat it as an Orca temp file."""
    return Path(shutil.copy(FIXTURES / "u1_bottom.gcode", tmp_path / "plate_1.gcode"))


@pytest.fixture
def x1c_gcode(tmp_path):
    return Path(shutil.copy(FIXTURES / "x1c_top.gcode", tmp_path / "x1c_plate_1.gcode"))


@pytest.fixture(scope="session")
def cli_gcode(tmp_path_factory):
    """A full, untrimmed G-code sliced now by the built OrcaSlicer CLI (skipped if not built)."""
    import make_fixtures
    app = make_fixtures.DEFAULT_APP
    if not (app / "Contents/MacOS/OrcaSlicer").exists():
        pytest.skip("OrcaSlicer.app not built")
    out = tmp_path_factory.mktemp("cli")
    return make_fixtures.slice_cli(app, *make_fixtures.PROFILES["u1_bottom"], out)


@pytest.fixture
def app(tmp_path):
    from orca2d.app import create_app
    application = create_app(tmp_path / "data", TOKEN, web_dir=None)
    yield application


@pytest.fixture
def client(app):
    from starlette.testclient import TestClient
    with TestClient(app, headers={"Authorization": f"Bearer {TOKEN}"}) as c:
        yield c
