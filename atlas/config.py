"""Server settings. Secrets come from the environment or a private file outside the project."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]


def data_dir() -> Path:
    """Database, key file and certificates live outside the source tree and the web root."""
    if chosen := os.environ.get("ATLAS_DATA"):
        return Path(chosen)
    base = os.environ.get("LOCALAPPDATA") or os.environ.get("XDG_DATA_HOME") or str(Path.home() / ".local" / "share")
    return Path(base) / "aapi-atlas"


def load_private_env() -> None:
    """Read server.env from the data folder. Real environment variables win."""
    path = data_dir() / "server.env"
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        name, sep, value = line.partition("=")
        if sep and not name.lstrip().startswith("#"):
            os.environ.setdefault(name.strip(), value.strip())


@dataclass(frozen=True)
class Settings:
    key: str
    origin: str
    data: Path
    idle: int = 3600
    maximum: int = 43200
    behind_proxy: bool = False
    web: Path = ROOT / "web" / "dist"

    @property
    def db(self) -> Path:
        return self.data / "atlas.sqlite"

    @property
    def seed(self) -> Path:
        return self.data / "seed.sqlite"


def settings() -> Settings:
    load_private_env()
    key = os.environ.get("AAARI_DEMO_KEY", "")
    if not key:
        raise SystemExit("AAARI_DEMO_KEY is missing. Set it on the server. See README.md.")
    port = os.environ.get("ATLAS_PORT", "8443")
    origin = os.environ.get("ATLAS_ORIGIN") or "https://127.0.0.1" + ("" if port == "443" else f":{port}")
    parts = urlsplit(origin)
    if parts.scheme != "https" or not parts.hostname or parts.username or origin != f"https://{parts.netloc}":
        raise SystemExit("ATLAS_ORIGIN must be one exact address, such as https://atlas.example.org")
    return Settings(
        key=key,
        origin=origin,
        data=data_dir(),
        idle=int(os.environ.get("ATLAS_IDLE_SECONDS", "3600")),
        maximum=int(os.environ.get("ATLAS_MAX_SECONDS", "43200")),
        behind_proxy=os.environ.get("ATLAS_BEHIND_PROXY", "") == "1",
    )
