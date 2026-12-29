"""Application factory. Only the guarded application is ever returned."""

from __future__ import annotations

import re
import sqlite3
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response

from .config import Settings
from .gate import Gate
from .routes import analysis_api, archive_api, atlas_api, staff_api
from .routes.common import ResultCache

TYPES = {
    ".js": "text/javascript",
    ".mjs": "text/javascript",
    ".css": "text/css",
    ".svg": "image/svg+xml",
    ".woff2": "font/woff2",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".html": "text/html; charset=utf-8",
}
PAGES = re.compile(
    r"^/(explore|analyze|analyze/saved|analyze/compare|report|archive(/[\w-]+)?|exhibits(/[\w-]+)?|search|connections/[\w:-]+|directory(/[\w-]+)?|methods|staff(/[a-z]+)?)?$"
)


def create_app(settings: Settings) -> Gate:
    if not settings.db.exists() or not settings.seed.exists():
        raise SystemExit(f"No database in {settings.data}. Run: python -m atlas setup")
    api = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, redirect_slashes=False)
    api.state.settings, api.state.cache = settings, ResultCache()

    @api.exception_handler(RequestValidationError)
    async def invalid(_: Request, e: RequestValidationError) -> JSONResponse:
        # Only our own messages are repeated. Submitted values never are.
        ours = [m["msg"].removeprefix("Value error, ") for m in e.errors() if m["type"] == "value_error"]
        return JSONResponse({"error": ours[0] if ours else "Check the values and try again."}, 422)

    @api.exception_handler(404)
    async def not_found(request: Request, e: Exception) -> Response:
        if request.url.path.startswith("/api"):
            return JSONResponse({"error": getattr(e, "detail", "Not found")}, 404)
        return shell(404)

    from starlette.exceptions import HTTPException

    @api.exception_handler(HTTPException)
    async def known(_: Request, e: HTTPException) -> JSONResponse:
        return JSONResponse({"error": e.detail}, e.status_code, headers=e.headers)

    @api.exception_handler(sqlite3.OperationalError)
    async def busy(_: Request, e: sqlite3.OperationalError) -> JSONResponse:
        slow = "interrupt" in str(e)
        return JSONResponse(
            {
                "error": "This question took too long. Try one county or fewer conditions."
                if slow
                else "The data is busy. Try again."
            },
            503,
        )

    for r in (atlas_api, archive_api, analysis_api, staff_api):
        api.include_router(r.router)

    # Only files that exist in the finished build are served, by exact path. Source maps are never included.
    # The list is read again when the build changes, so a rebuild needs no restart.
    dist = settings.web
    index: Path = dist / "index.html"
    build: dict = {"stamp": None, "files": {}}

    def files() -> dict[str, Path]:
        stamp = index.stat().st_mtime_ns if index.exists() else None
        if stamp != build["stamp"]:
            found = (p for p in dist.rglob("*") if p.is_file() and p.suffix in TYPES and p.name != "index.html")
            build.update(stamp=stamp, files={"/" + p.relative_to(dist).as_posix(): p for p in found})
        return build["files"]

    def shell(status: int = 200) -> Response:
        if not index.exists():
            return HTMLResponse(
                "<!doctype html><title>Build needed</title><p>Run npm run build in the web folder.</p>", 503
            )
        return HTMLResponse(index.read_text(encoding="utf-8"), status)

    @api.get("/{path:path}")
    def site(path: str) -> Response:
        if path.startswith("api/") or path == "api":
            return JSONResponse({"error": "Not found"}, 404)
        if found := files().get("/" + path):
            return FileResponse(found, media_type=TYPES[found.suffix])
        return shell(200 if PAGES.match("/" + path) else 404)

    return Gate(
        api,
        origin=settings.origin,
        key=settings.key,
        idle=settings.idle,
        maximum=settings.maximum,
        behind_proxy=settings.behind_proxy,
    )
