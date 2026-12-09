import logging
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status

from app.artifacts import ModelArtifacts
from app.dependencies import get_artifacts, get_reader
from app.reader import ReaderClient, ReaderUnavailable
from app.recommend_service import UnknownBooksError, recommend
from app.schemas import RecommendRequest, RecommendResponse

logger = logging.getLogger("tastebridge.recommend")

router = APIRouter(tags=["recommend"])


@router.post("/recommend", response_model=RecommendResponse)
def post_recommend(
    request: RecommendRequest,
    artifacts: Annotated[ModelArtifacts, Depends(get_artifacts)],
    reader: Annotated[ReaderClient | None, Depends(get_reader)],
) -> RecommendResponse:
    try:
        return recommend(artifacts, request, reader)
    except ReaderUnavailable as exc:
        logger.error("Reader service failed: %s", exc)
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Recommendations are temporarily unavailable. Please try again shortly.",
        ) from exc
    except UnknownBooksError as exc:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            detail={"message": "Unknown book_id values", "unknown_ids": exc.unknown_ids},
        ) from exc
