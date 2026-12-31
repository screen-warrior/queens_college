"""Times the full dataset through the real app and prints the timings, sizes and one total. It checks no answers.
Uses a temporary copy.

python tools/measure.py            (takes about half a minute)
"""

from __future__ import annotations

import json
import os
import platform
import shutil
import sqlite3
import statistics
import subprocess
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from starlette.testclient import TestClient  # noqa: E402

from atlas.config import Settings, data_dir  # noqa: E402
from atlas.main import create_app  # noqa: E402

ORIGIN = "https://127.0.0.1:8443"
WRITE = {"Origin": ORIGIN, "X-Demo-Request": "1"}


def rules(*all_):
    return {"all": list(all_), "any": [], "none": []}


KOREA = {"field": "birth", "op": "eq", "value": "KR"}
AGE = {"field": "age", "op": "between", "value": [20, 25]}
QUESTIONS = {
    "where they live": {"match": rules(KOREA, AGE), "row": "county", "measure": "distribution"},
    "county by age": {"match": rules(KOREA, AGE), "row": "county", "col": "age", "measure": "count"},
    "share of each county": {
        "match": rules({"field": "aapi", "op": "eq", "value": 1}),
        "row": "county",
        "measure": "rate",
    },
    "median earnings": {"row": "county", "measure": "median", "metric": "earnings"},
    "households": {"unit": "households", "row": "county", "measure": "count"},
}


def memory_mb() -> float | None:
    """Peak memory of this process, where the system reports it."""
    if os.name != "nt":
        import resource

        return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024
    out = subprocess.run(
        ["powershell", "-NoProfile", "-Command", f"(Get-Process -Id {os.getpid()}).PeakWorkingSet64"],
        capture_output=True,
        text=True,
    ).stdout.strip()
    return int(out) / 1048576 if out.isdigit() else None


def main() -> None:
    source = data_dir()
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as t:
        folder = Path(t)
        for n in ("atlas.sqlite", "seed.sqlite", "manifest.json"):
            shutil.copy(source / n, folder / n)
        app = create_app(Settings(key="measure-only", origin=ORIGIN, data=folder))
        with TestClient(app, base_url=ORIGIN) as c:
            assert c.post("/api/session", headers={**WRITE, "X-API-Key": "measure-only"}).status_code == 200
            out: dict = {"queries": {}}
            for name, q in QUESTIONS.items():
                spec, times = {"v": 1, "dataset": "expanded", "year": 2024, **q}, []
                for i in range(12):
                    # A new year each time, so a stored answer can't be mistaken for a fast query.
                    spec["year"] = (2014, 2016, 2018, 2020, 2022, 2024)[i % 6]
                    spec["order"] = ("value", "label")[i // 6]
                    s = time.perf_counter()
                    r = c.post("/api/analyze", json=spec, headers=WRITE)
                    times.append(1000 * (time.perf_counter() - s))
                    if r.status_code != 200:
                        raise SystemExit(f"{name}: {r.status_code} {r.text[:300]}")
                out["queries"][name] = {"median_ms": round(statistics.median(times)), "slowest_ms": round(max(times))}
            s = time.perf_counter()
            shown = {"preview": c.post("/api/staff/import/sample", headers=WRITE).json()["batch"]["preview"]}
            for path, body in (("reviewed", {"reviewed": True}), ("publish", {"confirm": True})):
                r = c.post(f"/api/staff/import/{path}", json={**shown, **body}, headers=WRITE)
                assert r.status_code == 200, r.text
            out["import_and_publish_s"] = round(time.perf_counter() - s, 2)
            assert r.json()["release"]["release_no"] == 2
            s = time.perf_counter()
            assert c.post("/api/staff/reset", json={"confirm": True}, headers=WRITE).status_code == 200
            out["reset_s"] = round(time.perf_counter() - s, 2)
            answer = c.post(
                "/api/analyze",
                json={"v": 1, "dataset": "expanded", "year": 2024, **QUESTIONS["where they live"]},
                headers=WRITE,
            ).json()
        db = sqlite3.connect(f"file:{(source / 'atlas.sqlite').as_posix()}?mode=ro", uri=True)
        people = db.execute("SELECT COUNT(*) FROM person").fetchone()[0]
        db.close()
        out["people"], out["check_total"] = people, answer["total"]["matched"]
        out["peak_memory_mb"] = round(memory_mb() or 0) or "not reported"
        out["database_mb"] = round((source / "atlas.sqlite").stat().st_size / 1048576)
        out["machine"] = (
            f"{platform.processor()}, {os.cpu_count()} threads, {platform.system()} {platform.release()}, Python {platform.python_version()}"
        )
    print(json.dumps(out, indent=2))


if __name__ == "__main__":
    main()
