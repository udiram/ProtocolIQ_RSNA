"""Shared test setup.

Tests marked ``corpus`` read the licensed source documents (ACR rating pages, the UW/GE protocol manual and the
ACR Manual on Contrast Media). Those are not in the repository, so the tests are skipped where ``corpus/`` is
missing, for example in CI.
"""

import pytest

from protocoliq.config import CORPUS_DIR, UW_MANUAL_PDF

_HAVE_CORPUS = UW_MANUAL_PDF.exists() and (CORPUS_DIR / "acr").is_dir()


def pytest_configure(config):
    config.addinivalue_line("markers", "corpus: needs the licensed source documents in corpus/")


def pytest_collection_modifyitems(config, items):
    if _HAVE_CORPUS:
        return
    skip = pytest.mark.skip(reason="source documents not in corpus/ (see README: Source documents)")
    for item in items:
        if "corpus" in item.keywords:
            item.add_marker(skip)
