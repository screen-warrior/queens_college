"""Run one process. Locally it serves HTTPS on loopback; on a server it sits behind the TLS proxy."""

from __future__ import annotations

import os
from urllib.parse import urlsplit

import uvicorn

from .config import Settings
from .main import create_app


def serve(settings: Settings) -> None:
    app = create_app(settings)
    common = {
        "workers": 1,
        "access_log": False,
        "proxy_headers": False,
        "server_header": False,
        "ws": "none",
        "log_level": "warning",
    }
    print(f"New York AAPI Atlas & Archive: {settings.origin}", flush=True)
    if settings.behind_proxy:
        uvicorn.run(
            app,
            host=os.environ.get("ATLAS_BIND", "127.0.0.1"),
            port=int(os.environ.get("ATLAS_PORT", "8000")),
            **common,
        )
        return
    from .certificate import ensure_certificate

    cert, key = ensure_certificate(settings.data)
    uvicorn.run(
        app,
        host="127.0.0.1",
        port=urlsplit(settings.origin).port or 443,
        ssl_certfile=str(cert),
        ssl_keyfile=str(key),
        **common,
    )
