from __future__ import annotations

import asyncio
import logging
import os
import re
import shutil
import subprocess

import pytest
from conftest import KEY, ORIGIN, WRITE, client, sign_in
from fastapi.routing import APIRoute
from starlette.testclient import TestClient

from atlas.config import ROOT, Settings, settings
from atlas.gate import COOKIE, Gate

FILL = {
    "county": "36081",
    "item_id": "DEMO-001",
    "exhibit_id": "EX01",
    "node_id": "county:36081",
    "org_id": "ORG-001",
    "analysis_id": "1",
    "household_id": "1",
    "key": "1",
    "name": "rent",
    "path": "explore",
}
HTML = {"Accept": "text/html"}


def inventory(app):
    for r in app.app.routes:
        if isinstance(r, APIRoute):
            url = r.path.replace("{path:path}", "explore")
            for k, v in FILL.items():
                url = url.replace("{" + k + "}", v)
            assert "{" not in url, url
            for m in r.methods:
                yield m, url


def test_every_route_is_locked_without_a_session(app):
    c = client(app)
    routes = list(inventory(app))
    assert len(routes) > 50
    stale = {"Cookie": f"{COOKIE}=not-a-real-session"}
    for method, url in [
        *routes,
        ("GET", "/assets/app.js"),
        ("GET", "/assets/app.js.map"),
        ("GET", "/favicon.svg"),
        ("GET", "/docs"),
        ("GET", "/openapi.json"),
    ]:
        for verb in {method, "HEAD"}:
            for extra in ({}, stale, {"Range": "bytes=0-10"}, {"If-None-Match": "*"}):
                r = c.request(verb, url, headers={**WRITE, **extra, "Accept": "application/json"})
                assert r.status_code == 401, (verb, url, r.status_code)
                assert "protected" not in r.text and "county" not in r.text.lower()
                assert r.headers["cache-control"] == "private, no-store"


def test_every_route_answers_with_a_session_and_locks_again_after_sign_out(app):
    c = sign_in(client(app))
    routes = list(inventory(app))
    for method, url in routes:
        if method == "GET":
            assert c.get(url).status_code in (200, 409, 422), url  # 409 and 422 mean the route itself answered
    old = c.cookies[COOKIE]
    assert c.delete("/api/session", headers=WRITE).status_code == 200
    for method, url in routes:
        r = client(app).request(
            method, url, headers={**WRITE, "Cookie": f"{COOKIE}={old}", "Accept": "application/json"}
        )
        assert r.status_code == 401, (method, url)


def test_new_routes_inherit_protection(app):
    app.app.router.routes.insert(0, APIRoute("/api/added-later", lambda: {"secret": "protected"}, methods=["GET"]))
    assert client(app).get("/api/added-later").status_code == 401
    assert sign_in(client(app)).get("/api/added-later").status_code == 200


def test_locked_page_reveals_nothing(app):
    r = client(app).get("/explore?county=36081&compare=36047", headers=HTML)
    assert r.status_code == 401 and "Demo API key" in r.text and 'type="password"' in r.text
    for leak in (KEY, "/assets/", "Queens County", "prefetch", "36081", "app.js"):
        assert leak not in r.text
    assert "default-src 'none'" in r.headers["content-security-policy"]


def test_sign_in_cookie_and_rotation(app):
    c = client(app)
    r = c.post("/api/session", headers={**WRITE, "X-API-Key": KEY})
    cookie = r.headers["set-cookie"]
    assert cookie.startswith(COOKIE + "=") and all(
        x in cookie for x in ("HttpOnly", "Secure", "Path=/", "SameSite=Strict")
    )
    assert not any(x.lower() in cookie.lower() for x in ("domain", "expires", "max-age"))
    first = c.cookies[COOKIE]
    assert first not in r.text and KEY not in r.text and len(first) >= 43
    sign_in(c)
    assert c.cookies[COOKIE] != first
    assert client(app).get("/api/health", headers={"Cookie": f"{COOKIE}={first}"}).status_code == 401
    assert "Max-Age=0" in c.delete("/api/session", headers=WRITE).headers["set-cookie"]


@pytest.mark.parametrize("bad", ["", "wrong", KEY.lower(), KEY.upper(), KEY + " ", "x" * 300])
def test_wrong_keys_fail(app, bad):
    r = client(app).post("/api/session", headers={**WRITE, "X-API-Key": bad})
    assert r.status_code == 401 and "set-cookie" not in r.headers


def test_throttle_covers_both_key_paths(app):
    c = client(app)
    for i in range(5):
        r = (
            c.post("/api/session", headers={**WRITE, "X-API-Key": "no"})
            if i % 2
            else c.get("/api/health", headers={"X-API-Key": "no"})
        )
        assert r.status_code == 401
    for r in (
        c.post("/api/session", headers={**WRITE, "X-API-Key": KEY}),
        c.get("/api/health", headers={"X-API-Key": KEY}),
    ):
        assert r.status_code == 429 and 0 < int(r.headers["retry-after"]) <= 61


def test_idle_and_absolute_limits(app):
    t = [0.0]
    app.clock = lambda: t[0]
    c = sign_in(client(app))
    t[0] = 3000
    assert c.get("/api/session").json()["remainingMs"] == 600_000
    assert c.get("/api/health", headers={"X-Passive": "1"}).status_code == 200  # a passive read doesn't extend
    assert c.get("/api/session").json()["remainingMs"] == 600_000
    assert c.post("/api/activity", headers=WRITE).status_code == 200
    assert c.get("/api/session").json()["remainingMs"] == 3_600_000
    t[0] = 6601
    assert c.get("/api/session").status_code == 401
    c = sign_in(client(app))
    start = t[0]
    while t[0] < start + 43000:
        t[0] += 3000
        c.post("/api/activity", headers=WRITE)
    assert c.get("/api/session").status_code == 401


def test_writes_need_the_exact_origin_and_header(app):
    c = sign_in(client(app))
    for h in (
        {},
        {"Origin": ORIGIN},
        {"X-Demo-Request": "1"},
        {"Origin": "https://evil.example", "X-Demo-Request": "1"},
        {"Origin": "null", "X-Demo-Request": "1"},
    ):
        assert c.post("/api/activity", headers=h).status_code == 403
    assert (
        c.options(
            "/api/analyze", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "POST"}
        ).status_code
        == 403
    )
    assert c.get("/api/health", headers={"Host": "evil.example"}).status_code == 400
    assert c.get("/api/health?api_key=x").status_code == 400
    assert (
        c.get("/api/health", headers={"Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "no-cors"}).status_code == 403
    )


def test_large_requests_are_refused_after_the_lock(app):
    c, locked = sign_in(client(app)), client(app)
    room, file = 65_536, "/api/staff/import/upload"
    ask = {**WRITE, "Content-Type": "application/json"}
    fits = b"{}" + b" " * (room - 2)  # a question of exactly the allowed size
    assert c.post("/api/analyze", content=fits, headers=ask).status_code == 200
    for body, said in (
        (fits + b" ", {}),
        (iter([fits, b" "]), {}),  # sent in parts, without a length
        (fits + b" ", {"Content-Length": "10"}),
        (b"{}", {"Content-Length": str(room + 1)}),
        (b"{}", {"Content-Length": "9" * 5000}),
    ):
        r = c.post("/api/analyze", content=body, headers={**ask, **said})
        assert r.status_code == 413 and r.json() == {"error": "This request is too large."}
    # The route refuses files a little over 1 MB itself. The person reads the same words either way.
    for size in (1_000_001, 1_048_576, 1_048_577, 3_000_000):
        r = c.post(file, content=b"x" * size, headers={**WRITE, "Content-Type": "text/csv"})
        assert r.status_code == 413 and r.json() == {"error": "The file is larger than 1 MB."}, size
    # Exactly the allowed size reaches the route, which here answers about the type.
    for size, code in ((1_048_576, 415), (1_048_577, 413)):
        assert c.post(file, content=b"x" * size, headers={**WRITE, "Content-Type": "image/png"}).status_code == code
    for url in ("/api/analyze", file):
        assert locked.post(url, content=b"x" * 3_000_000, headers=WRITE).status_code == 401


@pytest.mark.parametrize(("said", "parts"), [("", 7), ("1", 7), ("65536", 7), ("65537", 0)])
def test_the_gate_stops_reading_a_request_that_never_ends(said, parts):
    read, sent = [], []

    async def receive():
        read.append(1)
        return {"type": "http.request", "body": b"x" * 10_000, "more_body": True}

    async def send(message):
        sent.append(message)

    async def behind(*_):
        raise AssertionError("A request that is too large reached the app.")

    head = {"host": ORIGIN.removeprefix("https://"), "x-api-key": KEY} | ({"content-length": said} if said else {})
    scope = {"type": "http", "method": "POST", "scheme": "https", "path": "/api/analyze", "query_string": b""}
    scope |= {"client": ("127.0.0.1", 1), "headers": [(k.encode(), v.encode()) for k, v in head.items()]}
    asyncio.run(Gate(behind, origin=ORIGIN, key=KEY)(scope, receive, send))
    assert sent[0]["status"] == 413 and len(read) == parts


def test_direct_api_clients_send_the_key_each_time(app):
    c = client(app)
    r = c.get("/api/health", headers={"X-API-Key": KEY})
    assert r.status_code == 200 and "set-cookie" not in r.headers
    assert c.get("/api/health").status_code == 401
    assert c.post("/api/analyze", json={}, headers={"X-API-Key": KEY}).status_code == 200
    assert sign_in(c).get("/api/health", headers={"X-API-Key": KEY}).status_code == 403  # two credentials at once


def test_proxy_mode_needs_https_from_the_proxy_and_counts_each_visitor(make):
    app = make(behind_proxy=True)
    c = client(app)
    assert c.get("/api/health").status_code == 400
    via = lambda ip: {"X-Forwarded-Proto": "https", "X-Forwarded-For": f"9.9.9.9, {ip}"}  # noqa: E731
    for _ in range(5):
        c.get("/api/health", headers={**via("1.1.1.1"), "X-API-Key": "no"})
    assert c.get("/api/health", headers={**via("1.1.1.1"), "X-API-Key": KEY}).status_code == 429
    assert c.get("/api/health", headers={**via("2.2.2.2"), "X-API-Key": KEY}).status_code == 200


def test_missing_key_stops_startup(monkeypatch, tmp_path):
    monkeypatch.setenv("ATLAS_DATA", str(tmp_path))
    monkeypatch.delenv("AAARI_DEMO_KEY", raising=False)
    with pytest.raises(SystemExit):
        settings()
    with pytest.raises(ValueError):
        Gate(None, origin=ORIGIN, key="")


def test_only_connections_a_browser_closed_stay_out_of_the_service_window(monkeypatch, tmp_path, caplog):
    """Windows prints an error for each of them. Every other error must still appear, also one of the same type."""
    from atlas import launch

    def _call_connection_lost(error):  # the event loop's own name for this step
        raise error

    def another_step(error):
        raise error

    def run(*_, **__):
        loop = asyncio.new_event_loop()
        for error in (ConnectionResetError("closed"), ConnectionAbortedError("closed"), OSError("a real fault")):
            loop.call_soon(_call_connection_lost, error)
        loop.call_soon(another_step, ConnectionResetError("another step"))
        deaf = {"message": "Accept failed on a socket", "exception": ConnectionResetError("no longer listening")}
        loop.call_soon(loop.call_exception_handler, deaf)
        loop.call_soon(loop.stop)
        loop.run_forever()
        loop.close()

    for name in ("atlas.sqlite", "seed.sqlite"):
        (tmp_path / name).touch()
    monkeypatch.setattr(logging.getLogger("asyncio"), "filters", [])
    monkeypatch.setattr(launch.uvicorn, "run", run)
    launch.serve(Settings(key=KEY, origin=ORIGIN, data=tmp_path, web=tmp_path, behind_proxy=True))
    assert [str(r.exc_info[1]) for r in caplog.records] == ["a real fault", "another step", "no longer listening"]


def test_private_files_are_never_served(app):
    c = sign_in(client(app))
    for path in (
        "/atlas.sqlite",
        "/server.env",
        "/assets/app.js.map",
        "/..%2fatlas.sqlite",
        "/assets/../../atlas.sqlite",
        "/docs/master.md",
        "/aaari-brief/fixtures/acceptance.json",
        "/openapi.json",
        "/pyproject.toml",
    ):
        r = c.get(path)
        assert r.status_code in (400, 404) and "SQLite" not in r.text[:40], path
    assert c.get("/assets/app.js").status_code == 200
    assert c.get("/api/nope").json() == {"error": "Not found"}


def test_private_notes_stay_out_of_git_and_off_the_server():
    notes = [
        "docs/master.md",
        "docs/master_prompt_v2.md",
        "docs/Master.txt",
        "MASTER-PROMPT.md",
        "web/My-Master-Prompt.md",
    ]
    if (ROOT / ".git").exists() and shutil.which("git"):
        ask = ["git", "-c", "core.ignorecase=false", "check-ignore", "--no-index", "--stdin"]
        names = "\n".join([*notes, "docs/census-handoff.md", "atlas/main.py"]).encode()
        assert subprocess.run(ask, cwd=ROOT, input=names, capture_output=True).stdout.decode().split() == notes
    # The hosting guide names the few things to copy, and the image is built from nothing else.
    step = (ROOT / "deploy" / "README.md").read_text(encoding="utf-8").split("\n2. ")[1].split("Copy nothing else")[0]
    copied = set(re.findall(r"`([^`/]+)/?`", step)) - {"node_modules"}
    image = (ROOT / "deploy" / "Dockerfile").read_text(encoding="utf-8")
    used = {p.split("/")[0] for line in re.findall(r"^COPY (?!--)(.+) \S+$", image, re.M) for p in line.split()}
    assert used and used <= copied and "docs" not in copied


def test_websockets_are_closed(app):
    from starlette.websockets import WebSocketDisconnect

    with pytest.raises(WebSocketDisconnect), sign_in(client(app)).websocket_connect("/ws"):
        pass


def test_a_new_build_is_served_without_a_restart(make, tmp_path):
    c = sign_in(client(make()))
    web = tmp_path / "web"
    assert c.get("/assets/app.js").status_code == 200
    (web / "assets" / "app.js").unlink()
    (web / "assets" / "next.js").write_text("1")
    (web / "index.html").write_text("<!doctype html><title>next</title>")
    os.utime(web / "index.html", ns=(1, 1))
    assert c.get("/assets/next.js").status_code == 200
    assert c.get("/assets/app.js").status_code == 404


def test_behind_the_proxy_only_forwarded_https_on_the_right_host_gets_in(make):
    app = make(behind_proxy=True)
    c = TestClient(app, base_url=ORIGIN.replace("https", "http"), raise_server_exceptions=False)
    ahead = {"X-Forwarded-Proto": "https", "X-Forwarded-For": "203.0.113.9"}
    assert c.get("/", headers={"Accept": "text/html"}).status_code == 400
    assert c.get("/", headers={**ahead, "Host": "other.example"}).status_code == 400
    assert c.get("/", headers={**ahead, "Accept": "text/html"}).status_code == 401
    bad = {**ahead, **WRITE, "X-API-Key": "wrong"}
    assert [c.post("/api/session", headers=bad).status_code for _ in range(6)] == [401] * 5 + [429]
    # One visitor's mistakes don't lock out another, and a forged first hop is ignored.
    other = {**ahead, **WRITE, "X-API-Key": KEY, "X-Forwarded-For": "203.0.113.9, 198.51.100.4"}
    assert c.post("/api/session", headers=other).status_code == 200
