"""Commands: setup, serve, baseline."""

from __future__ import annotations

import argparse
import getpass
import os

from .config import data_dir, settings


def write_key(key: str | None) -> None:
    path = data_dir() / "server.env"
    if path.exists():
        print(f"Kept the existing private settings in {path}")
        return
    key = key or os.environ.get("AAARI_DEMO_KEY") or getpass.getpass("Demo API key (kept on this computer only): ")
    if not key:
        raise SystemExit("A key is required.")
    path.parent.mkdir(parents=True, exist_ok=True)
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf-8") as fh:
        fh.write(f"AAARI_DEMO_KEY={key}\n")
    print(f"Saved private settings in {path}")


def main() -> None:
    p = argparse.ArgumentParser(prog="atlas")
    sub = p.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("setup", help="Create the synthetic database and private settings")
    s.add_argument("--size", choices=("full", "small"), default="full")
    s.add_argument("--data-only", action="store_true", help="Skip the key and certificate")
    sub.add_parser("serve", help="Start the site")
    sub.add_parser("baseline", help="Check the engine against the supplied v3 fixture")
    a = p.parse_args()
    if a.cmd == "setup":
        from .build import build

        if not a.data_only:
            from .certificate import ensure_certificate

            write_key(None)
            ensure_certificate(data_dir())
        build(data_dir(), a.size)
    elif a.cmd == "serve":
        from .launch import serve

        serve(settings())
    else:
        from .baseline import check

        raise SystemExit(0 if check() else 1)


if __name__ == "__main__":
    main()
