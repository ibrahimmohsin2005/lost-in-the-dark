from pathlib import Path

import pytest

LAB = Path(__file__).resolve().parents[1]
REPO = LAB.parent


@pytest.fixture(scope="session")
def maps() -> Path:
    """The authors' maze folders. Skips only when lab/vendor was never fetched."""
    if not (LAB / "vendor").exists():
        pytest.skip("lab/vendor is absent: run lab/scripts/fetch_vendor.sh")
    return LAB / "vendor" / "ariadne" / "DungeonMaps"
