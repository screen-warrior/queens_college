from __future__ import annotations

import csv
import io
from collections import OrderedDict
from collections.abc import Callable, Iterable
from threading import Lock
from typing import Any

from fastapi import HTTPException, Request
from fastapi.responses import Response

from ..config import Settings

DISCLOSURE = "Synthetic data. Every observation, person and result is fictional."


def cfg(request: Request) -> Settings:
    return request.app.state.settings


class ResultCache:
    """Recent results, keyed by release revision, so a publication can never serve an old answer."""

    def __init__(self, size: int = 400):
        self.size, self.items, self.lock = size, OrderedDict(), Lock()

    def get(self, key: tuple, make: Callable[[], Any]) -> Any:
        with self.lock:
            if key in self.items:
                self.items.move_to_end(key)
                return self.items[key]
        value = make()
        with self.lock:
            self.items[key] = value
            while len(self.items) > self.size:
                self.items.popitem(last=False)
        return value


def safe_cell(v: object) -> object:
    """Stop spreadsheet programs from running text that looks like a formula."""
    return (
        "'" + v
        if isinstance(v, str) and v[:1] in "=+@\t\r" or isinstance(v, str) and v[:1] == "-" and not v[1:2].isdigit()
        else v
    )


def csv_file(name: str, rows: Iterable[Iterable[object]]) -> Response:
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\r\n")
    writer.writerows([safe_cell(c) for c in r] for r in rows)
    return Response(
        "\ufeff" + out.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{name}"'},
    )


def missing(what: str) -> HTTPException:
    return HTTPException(404, f"That {what} isn’t in this demo.")
