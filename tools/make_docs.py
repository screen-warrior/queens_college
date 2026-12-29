"""Writes the data dictionary and the access-control matrix from the code, so neither can drift.

python tools/make_docs.py
"""

from __future__ import annotations

import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from fastapi.routing import APIRoute  # noqa: E402

from atlas import fields as F  # noqa: E402
from atlas.config import Settings  # noqa: E402
from atlas.main import create_app  # noqa: E402


def cell(x: object) -> str:
    return str(x).replace("|", "/").replace("\n", " ")


def dictionary() -> str:
    rows = F.public_dictionary()
    out = [
        "# Data dictionary",
        "",
        f"All {len(rows)} fields. Every value is synthetic. Made by `tools/make_docs.py`.",
        "",
        "| Field | Label | Group | Describes | Type | Meaning | Covers | Values |",
        "|---|---|---|---|---|---|---|---|",
    ]
    for f in rows:
        codes = f.get("codes") or []
        values = f"{f['lo']} to {f['hi']}" if f["kind"] == "number" else ", ".join(str(c["label"]) for c in codes[:14])
        values += f" and {len(codes) - 14} more" if len(codes) > 14 else ""
        out.append(
            "| "
            + " | ".join(
                cell(x)
                for x in (
                    f"`{f['key']}`",
                    f["label"],
                    f["group"],
                    f["unit"],
                    f["kind"],
                    f["help"],
                    f["coverage"],
                    values,
                )
            )
            + " |"
        )
    return "\n".join(out) + "\n"


def matrix() -> str:
    with tempfile.TemporaryDirectory() as t:
        for n in ("atlas.sqlite", "seed.sqlite"):
            (Path(t) / n).touch()
        app = create_app(Settings(key="docs-only", origin="https://127.0.0.1:8443", data=Path(t)))
    lines = [
        "# Who can reach each address",
        "",
        "One gate wraps the whole app, so a new address is locked by default. Made by `tools/make_docs.py`.",
        "",
        "- **Locked out** gets the key page (status 401) for a page, or a plain 401 for data and files.",
        "- **Changes** also need the exact site address as `Origin` and the header `X-Demo-Request: 1`. Otherwise the answer is 403.",
        "- **Everyone who is signed in is equal.** The staff area is a simulation with no separate role.",
        "- A program outside a browser may send the key in `X-API-Key` with each data request. No session is made.",
        "",
        "| Method | Address | No session | Signed in |",
        "|---|---|---|---|",
        "| POST | `/api/session` | Checks the key. Five wrong tries a minute, then 429 | Replaces the session |",
        "| GET, DELETE | `/api/session` | 401 | Time left, or signs out |",
        "| POST | `/api/activity` | 401 | Extends the idle limit |",
        "| GET | every page, script, style, font and image file | 401 | Yes |",
    ]
    for r in app.app.routes:
        if isinstance(r, APIRoute) and r.path != "/{path:path}":
            verb = ", ".join(sorted(r.methods))
            lines.append(f"| {verb} | `{r.path}` | 401 | {'Yes' if verb == 'GET' else 'Yes, with the change checks'} |")
    lines += [
        "",
        "Any other method, WebSocket, wrong host or key placed in an address is refused.",
        "",
        "## Time limits",
        "",
        "| Setting | Default | Meaning |",
        "|---|---|---|",
        "| `ATLAS_IDLE_SECONDS` | 3600 | Ends after an hour with no real use. Background checks don't count |",
        "| `ATLAS_MAX_SECONDS` | 43200 | Ends after 12 hours in any case |",
        "",
        "Restarting the service or changing the key ends every session.",
    ]
    return "\n".join(lines) + "\n"


(ROOT / "docs" / "data-dictionary.md").write_text(dictionary(), encoding="utf-8", newline="\n")
(ROOT / "docs" / "access.md").write_text(matrix(), encoding="utf-8", newline="\n")
print("Wrote docs/data-dictionary.md and docs/access.md")
