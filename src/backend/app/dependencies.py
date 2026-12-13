"""Shared objects created at startup, handed to routes via Depends()."""

from fastapi import Request

from app.artifacts import ModelArtifacts
from app.feedback import FeedbackStore
from app.reader import ReaderClient


def get_artifacts(request: Request) -> ModelArtifacts:
    return request.app.state.artifacts


def get_feedback_store(request: Request) -> FeedbackStore:
    return request.app.state.feedback_store


def get_reader(request: Request) -> ReaderClient | None:
    """The two-tower reader client, or None when the backend serves the cosine model."""
    return getattr(request.app.state, "reader", None)
