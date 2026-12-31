from __future__ import annotations

import os
import shutil
import sqlite3
from pathlib import Path

import pytest
from starlette.testclient import TestClient

from atlas.build import build
from atlas.config import Settings
from atlas.main import create_app

KEY, ORIGIN = "test-Key-1", "https://127.0.0.1:8443"
WRITE = {"Origin": ORIGIN, "X-Demo-Request": "1"}
STAFF = "/api/staff/import"


@pytest.fixture(scope="session")
def small(tmp_path_factory) -> Path:
    """The deterministic small edition. Set ATLAS_TEST_DATA to reuse one that is already built."""
    if ready := os.environ.get("ATLAS_TEST_DATA"):
        return Path(ready)
    folder = tmp_path_factory.mktemp("small")
    build(folder, "small", log=lambda *_: None)
    return folder


@pytest.fixture(scope="session")
def db(small):
    c = sqlite3.connect(f"file:{(small / 'atlas.sqlite').as_posix()}?mode=ro", uri=True)
    c.row_factory = sqlite3.Row
    yield c
    c.close()


@pytest.fixture
def make(small, tmp_path):
    """A private copy per test, so publishing and reset never leak between tests."""

    def _make(**kw):
        for n in ("atlas.sqlite", "seed.sqlite"):
            shutil.copy(small / n, tmp_path / n)
        web = tmp_path / "web"
        (web / "assets").mkdir(parents=True, exist_ok=True)
        (web / "index.html").write_text("<!doctype html><title>shell</title><div id=root></div>")
        (web / "assets" / "app.js").write_text("console.log('protected bundle')")
        (web / "assets" / "app.js.map").write_text("{}")
        return create_app(Settings(key=KEY, origin=ORIGIN, data=tmp_path, web=web, **kw))

    return _make


def client(app) -> TestClient:
    return TestClient(app, base_url=ORIGIN, raise_server_exceptions=False)


def sign_in(c: TestClient) -> TestClient:
    r = c.post("/api/session", headers={**WRITE, "X-API-Key": KEY})
    assert r.status_code == 200, r.text
    return c


@pytest.fixture
def app(make):
    return make()


@pytest.fixture
def web(app):
    return sign_in(client(app))


@pytest.fixture
def ask(web):
    def _ask(path="/api/analyze", ok=200, **spec):
        r = web.post(path, json=spec, headers=WRITE)
        assert r.status_code == ok, r.text
        return r.json()

    return _ask


def post(web, url, body=None, method="POST"):
    return web.request(method, url, json=body, headers=WRITE)


def shown(web):
    """The name of the current preview, as a window that is up to date would send it."""
    return web.get(STAFF).json()["batch"]["preview"]


def review(web, on=True):
    return post(web, f"{STAFF}/reviewed", {"preview": shown(web), "reviewed": on})


def confirm(web):
    return post(web, f"{STAFF}/publish", {"confirm": True, "preview": shown(web)})


def publish(web):
    post(web, f"{STAFF}/sample")
    review(web)
    return confirm(web)
