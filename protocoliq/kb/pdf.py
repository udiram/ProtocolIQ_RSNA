"""One lock for every PyMuPDF call.

MuPDF is not thread-safe, even across separate documents, and the app reads PDFs from request
threads (evidence pages, the image viewer's PDF reports) and from background workers (recommendation,
chat, scanner programs). Take LOCK around any use of a pymupdf Document or Page.
"""

from __future__ import annotations

import threading

LOCK = threading.RLock()
