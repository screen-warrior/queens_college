"""The outer access boundary. It wraps the whole application, so a new route is locked by default.

One shared key opens the demo. The browser sends it once, then holds only an opaque session cookie.
Sessions live in this process: restarting the server or changing the key signs everyone out.
"""

from __future__ import annotations

import secrets
from dataclasses import dataclass, field
from hashlib import sha256
from pathlib import Path
from time import monotonic
from urllib.parse import urlsplit

from starlette.datastructures import Headers, MutableHeaders
from starlette.requests import Request
from starlette.responses import HTMLResponse, JSONResponse, Response
from starlette.types import ASGIApp, Message, Receive, Scope, Send

COOKIE = "__Host-aaari_demo"
UNLOCK = Path(__file__).with_name("unlock.html").read_text(encoding="utf-8")
SECRET_PARAMS = {"api_key", "apikey", "api-key", "key", "session", "session_id", "token", "access_token"}
FAILURES, WINDOW, MAX_SESSIONS = 5, 60.0, 1000
FILE_PATH, MAX_FILE, MAX_BODY = "/api/staff/import/upload", 1_048_576, 65_536  # bytes in one request
APP_CSP = (
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; "
    "worker-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
)
SAFETY = {
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Strict-Transport-Security": "max-age=86400",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "X-Robots-Tag": "noindex, nofollow",
}


@dataclass
class Session:
    created: float
    last: float


@dataclass
class Gate:
    app: ASGIApp
    origin: str
    key: str
    idle: float = 3600
    maximum: float = 43200
    behind_proxy: bool = False
    clock: object = monotonic
    sessions: dict[str, Session] = field(default_factory=dict)
    failures: dict[str, tuple[int, float]] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if (
            not self.key
            or not self.key.isascii()
            or not self.key.isprintable()
            or self.key != self.key.strip()
            or len(self.key) > 256
        ):
            raise ValueError("Set AAARI_DEMO_KEY on the server.")
        if not 0 < self.idle <= self.maximum:
            raise ValueError("Session limits are not valid.")
        self.host = urlsplit(self.origin).netloc
        self._expected = sha256(self.key.encode()).digest()

    # ----- helpers -----

    def _ends(self, s: Session) -> float:
        return min(s.created + self.maximum, s.last + self.idle)

    def _sweep(self, now: float) -> None:
        for sid in [k for k, s in self.sessions.items() if self._ends(s) <= now]:
            del self.sessions[sid]
        for ip in [k for k, (_, until) in self.failures.items() if until <= now]:
            del self.failures[ip]

    def _client(self, req: Request) -> str:
        if self.behind_proxy and (hops := req.headers.get("x-forwarded-for")):
            return hops.split(",")[-1].strip()[:64]  # the entry our own proxy added
        return req.client.host if req.client else "local"

    def _key_ok(self, supplied: list[str]) -> bool:
        value = supplied[0] if len(supplied) == 1 and len(supplied[0]) <= 256 else ""
        return secrets.compare_digest(sha256(value.encode()).digest(), self._expected) and bool(value)

    @staticmethod
    def _deny(status: int = 403) -> Response:
        return JSONResponse(
            {
                "error": {400: "Request not accepted", 401: "Authentication required", 405: "Method not allowed"}.get(
                    status, "Request denied"
                )
            },
            status,
        )

    # ----- decision -----

    def check(self, req: Request) -> Response | None:
        """Return a response to stop here, or None to let the request through."""
        h, verb, path = req.headers, req.method, req.scope["path"]
        now = self.clock()  # type: ignore[operator]
        self._sweep(now)
        secure = h.get("x-forwarded-proto") == "https" if self.behind_proxy else req.scope["scheme"] == "https"
        if not secure or h.getlist("host") != [self.host] or any(k.lower() in SECRET_PARAMS for k in req.query_params):
            return self._deny(400)
        if (
            "authorization" in h
            or "upgrade" in h
            or verb in ("OPTIONS", "CONNECT", "TRACE")
            or h.getlist("origin") not in ([], [self.origin])
        ):
            return self._deny()
        api = path == "/api" or path.startswith("/api/")
        lifecycle = path in ("/api/session", "/api/activity")
        write = verb not in ("GET", "HEAD")
        supplied = h.getlist("x-api-key")
        browser = any(k in h for k in ("origin", "cookie", "sec-fetch-site", "sec-fetch-mode"))
        direct = api and not lifecycle and bool(supplied) and not browser
        if write and not direct and (h.get("origin") != self.origin or h.getlist("x-demo-request") != ["1"]):
            return self._deny()
        site = h.get("sec-fetch-site", "none")
        if site not in ("same-origin", "none") and (write or api or h.get("sec-fetch-mode") != "navigate"):
            return self._deny()
        cookies = [
            p.strip().split("=", 1)[1]
            for line in h.getlist("cookie")
            for p in line.split(";")
            if p.strip().startswith(COOKIE + "=")
        ]
        if len(cookies) > 1:
            return self._deny()
        sid = cookies[0] if cookies else ""

        signing = path == "/api/session" and verb == "POST"
        if signing or direct:
            ip = self._client(req)
            count, until = self.failures.get(ip, (0, now + WINDOW))
            if count >= FAILURES:
                return JSONResponse(
                    {"error": "Please retry later"}, 429, headers={"Retry-After": str(max(1, int(until - now) + 1))}
                )
            if not self._key_ok(supplied):
                self.failures[ip] = (count + 1, until)
                return self._deny(401)
            req.scope["headers"] = [(k, v) for k, v in req.scope["headers"] if k.lower() != b"x-api-key"]
            return self._sign_in(sid, now) if signing else None
        if supplied:
            return self._deny()

        session = self.sessions.get(sid)
        if session is None:
            page = (
                not api
                and verb == "GET"
                and "text/html" in h.get("accept", "")
                and h.get("sec-fetch-dest", "document") == "document"
            )
            return self._locked_page() if page else self._deny(401)
        if path == "/api/session":
            if verb == "DELETE":
                del self.sessions[sid]
                done = JSONResponse({"authenticated": False})
                done.delete_cookie(COOKIE, path="/", secure=True, httponly=True, samesite="Strict")
                return done
            if verb != "GET":
                return self._deny(405)
            return JSONResponse({"authenticated": True, "remainingMs": max(1, int((self._ends(session) - now) * 1000))})
        if path == "/api/activity" and verb != "POST":
            return self._deny(405)
        # A passive check marks itself, so timers and background refreshes never keep a session alive.
        if h.get("x-passive") != "1":
            session.last = now
        return JSONResponse({"active": True}) if path == "/api/activity" else None

    def _sign_in(self, old: str, now: float) -> Response:
        self.sessions.pop(old, None)
        if len(self.sessions) >= MAX_SESSIONS:
            return self._deny(503)
        sid = secrets.token_urlsafe(32)
        self.sessions[sid] = Session(now, now)
        reply = JSONResponse({"authenticated": True, "remainingMs": int(min(self.idle, self.maximum) * 1000)})
        reply.set_cookie(COOKIE, sid, secure=True, httponly=True, samesite="Strict", path="/")
        return reply

    @staticmethod
    def _locked_page() -> Response:
        nonce = secrets.token_urlsafe(24)
        csp = f"default-src 'none'; script-src 'nonce-{nonce}'; style-src 'nonce-{nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
        return HTMLResponse(UNLOCK.replace("%%NONCE%%", nonce), 401, headers={"Content-Security-Policy": csp})

    @staticmethod
    async def _take_body(scope: Scope, receive: Receive) -> tuple[Response | None, Receive]:
        """Read the body for the app, and stop as soon as it is known to be too large."""
        most = MAX_FILE if scope["path"] == FILE_PATH else MAX_BODY
        said = Headers(scope=scope).get("content-length", "")[:12]
        size, body, part = int(said) if said.isdecimal() else 0, bytearray(), {"more_body": True}
        # The length header can be missing or wrong, so what arrives is counted too.
        while size <= most and part.get("more_body"):
            part = await receive()
            body += part.get("body", b"")
            size = max(size, len(body))
        if size > most:
            what = "The file is larger than 1 MB." if most == MAX_FILE else "This request is too large."
            return JSONResponse({"error": what}, 413), receive
        ready = [part if part["type"] == "http.disconnect" else {**part, "body": bytes(body)}]

        async def again() -> Message:
            return ready.pop() if ready else await receive()

        return None, again

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "websocket":
            await send({"type": "websocket.close", "code": 1008})
            return
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def guarded(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                headers.update(SAFETY)
                headers.setdefault("Content-Security-Policy", APP_CSP)
                for name in (
                    "access-control-allow-origin",
                    "access-control-allow-credentials",
                    "etag",
                    "last-modified",
                ):
                    if name in headers:
                        del headers[name]
            await send(message)

        reply = self.check(Request(scope))
        if reply is None:
            reply, receive = await self._take_body(scope, receive)
        await (reply or self.app)(scope, receive, guarded)
