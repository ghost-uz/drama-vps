"""Pleyer oldindan yuklamasligi (static/js/player-core.js) — Node testi [lazy-load].

Mantiq `jstests/player_core_preload.test.mjs` da Node'ning o'rnatilgan
`node --test` runner'i bilan sinaladi (audio-trek testi bilan bir xil usul:
drama/test_player_audio_js.py). Node topilmasa test SKIP bo'ladi.
"""

import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
JS_TEST = ROOT / "jstests" / "player_core_preload.test.mjs"
NODE = shutil.which("node")


@pytest.mark.skipif(NODE is None, reason="node o'rnatilmagan")
def test_player_core_loads_segments_only_after_play():
    proc = subprocess.run(
        [NODE, "--test", str(JS_TEST)],
        capture_output=True,
        text=True,
        timeout=120,
        cwd=ROOT,
    )
    assert proc.returncode == 0, proc.stdout + proc.stderr
