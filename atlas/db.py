"""Short-lived SQLite connections. Reads are query-only and time-limited; writes are one transaction."""

from __future__ import annotations

import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from time import monotonic


def connect(path: Path, *, write: bool = False) -> sqlite3.Connection:
    db = sqlite3.connect(path, timeout=20, isolation_level=None, check_same_thread=False)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    db.execute("PRAGMA cache_size=-65536")
    db.execute("PRAGMA mmap_size=1073741824")
    if not write:
        db.execute("PRAGMA query_only=ON")
    return db


@contextmanager
def reading(path: Path, limit: float = 30) -> Iterator[sqlite3.Connection]:
    db = connect(path)
    end = monotonic() + limit
    db.set_progress_handler(lambda: monotonic() > end, 200_000)
    try:
        db.execute("BEGIN")  # one consistent release for every statement in the request
        yield db
    finally:
        db.close()


@contextmanager
def writing(path: Path) -> Iterator[sqlite3.Connection]:
    db = connect(path, write=True)
    try:
        db.execute("BEGIN IMMEDIATE")
        yield db
        db.execute("COMMIT")
    except BaseException:
        if db.in_transaction:
            db.execute("ROLLBACK")
        raise
    finally:
        db.close()


def release(db: sqlite3.Connection) -> dict:
    return dict(db.execute("SELECT release_no,revision,archive_revision FROM release_info").fetchone())
