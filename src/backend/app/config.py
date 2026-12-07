"""Runtime settings, read once from environment variables."""

import os
from dataclasses import dataclass
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_ARTIFACT_DIR = BACKEND_ROOT / "sample_artifacts"
DEFAULT_FEEDBACK_PATH = BACKEND_ROOT / "feedback" / "feedback.jsonl"


@dataclass(frozen=True)
class Settings:
    artifact_dir: str
    feedback_path: Path
    cors_origins: tuple[str, ...]

    session_database_url: str | None = None
    require_shared_sessions: bool = False

    @classmethod
    def from_env(cls) -> "Settings":
        raw_origins = os.getenv("CORS_ORIGINS", "*")
        origins = tuple(o.strip() for o in raw_origins.split(",") if o.strip())
        if not origins:
            raise ValueError(
                "CORS_ORIGINS is set but empty; use '*' or a comma-separated list of origins"
            )
        session_database_url = os.getenv("SESSION_DATABASE_URL")
        if (os.getenv("K_SERVICE") or os.getenv("KUBERNETES_SERVICE_HOST")) and session_database_url and not session_database_url.startswith(("postgresql://", "postgres://")):
            raise ValueError("Cloud shared sessions require a PostgreSQL SESSION_DATABASE_URL; SQLite is local-only")
        require_shared_sessions = os.getenv("REQUIRE_SHARED_SESSIONS", "0") == "1"
        if require_shared_sessions and not session_database_url:
            raise ValueError("REQUIRE_SHARED_SESSIONS needs a PostgreSQL SESSION_DATABASE_URL")
        return cls(
            session_database_url=session_database_url,
            require_shared_sessions=require_shared_sessions,
            artifact_dir=os.getenv("ARTIFACT_DIR", str(DEFAULT_ARTIFACT_DIR)),
            feedback_path=Path(os.getenv("FEEDBACK_PATH", str(DEFAULT_FEEDBACK_PATH))),
            cors_origins=origins,
        )
