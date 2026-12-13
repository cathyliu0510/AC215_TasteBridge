from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request

from app.artifacts import ModelArtifacts
from app.dependencies import get_artifacts
from app.schemas import HealthResponse

router = APIRouter(tags=["health"])


@router.get("/health", response_model=HealthResponse)
def health(artifacts: Annotated[ModelArtifacts, Depends(get_artifacts)]) -> HealthResponse:
    return HealthResponse(
        model_version=artifacts.model_version,
        artifact_fingerprint=artifacts.artifact_fingerprint,
        data_version=artifacts.data_version,
        num_books=len(artifacts.books),
    )


@router.get("/ready")
def ready(request: Request):
    """Readiness depends on shared storage; liveness /health never does."""
    store = request.app.state.session_store
    if store is None:
        if request.app.state.require_shared_sessions:
            raise HTTPException(503, "Shared session storage is not configured")
        return {"status": "ok", "sessions": "disabled"}
    with store.connection() as db:
        store.sql(db, "SELECT owner FROM reading_sessions LIMIT 1")
    return {"status": "ok", "sessions": "postgresql" if store.pg else "sqlite"}
