import subprocess
import sys

import glassbowl_draw


def test_algorithm_identifier() -> None:
    assert glassbowl_draw.ALGORITHM == "glassbowl-draw/v1"


def test_the_public_engine_needs_no_dev_dependency() -> None:
    """The API image installs glassbowl-draw without the dev group, so the public modules must not
    import rfc8785, which only the Python reference (glassbowl_draw._reference) encodes with."""
    modules = "canonical, drand, merkle, raffle, sampling, seed"
    code = f"import sys; from glassbowl_draw import {modules}; print('rfc8785' in sys.modules)"
    result = subprocess.run(
        [sys.executable, "-c", code], capture_output=True, text=True, check=True
    )
    assert result.stdout.strip() == "False"
