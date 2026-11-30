"""Entry point.

Works both ways a host may start it:
    python main.py                 # reads $PORT (default 8000)
    uvicorn main:app --port $PORT  # what Railway's builder runs for FastAPI projects
"""

import os

from protocoliq.server import app  # noqa: F401  (exported for `uvicorn main:app`)

if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("PORT", "8000")),
                proxy_headers=True, forwarded_allow_ips="*", log_level="info")
