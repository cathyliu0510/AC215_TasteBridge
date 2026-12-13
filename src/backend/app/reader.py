"""Client for the two-tower reader service (src/models/twotower/twotower/serve.py).

When READER_URL is set, the backend serves the M1 two-tower model: the reader service turns a
reader's favourites into interest vectors u_1..u_L, and the backend scores every book with
`tau * logsumexp_j (u_j . z_i / tau)` over the item vectors z it already loads. Without
READER_URL nothing changes: the backend keeps the mean-of-favourites cosine (B2 ALS).
"""

import json
import math
import urllib.error
import urllib.request
from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np

TIMEOUT_S = 5.0


class ReaderUnavailable(RuntimeError):
    """The reader service could not answer, or answered with something unusable."""


@dataclass(frozen=True)
class Taste:
    model_version: str
    tau: float
    interests: np.ndarray  # (L, d) unit rows, one per favourite


class ReaderClient:
    def __init__(self, base_url: str, timeout: float = TIMEOUT_S) -> None:
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout

    def taste(self, favorites: Sequence[str]) -> Taste:
        request = urllib.request.Request(
            f"{self.base_url}/taste",
            data=json.dumps({"favorites": list(favorites)}).encode(),
            headers={"Content-Type": "application/json", "Accept": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as reply:
                body = json.load(reply)
        except urllib.error.HTTPError as exc:
            raise ReaderUnavailable(f"reader service returned HTTP {exc.code}") from exc
        except (urllib.error.URLError, TimeoutError, OSError, ValueError) as exc:
            raise ReaderUnavailable(f"reader service unreachable: {exc}") from exc
        return parse_taste(body)


def parse_taste(body: object) -> Taste:
    """Validate a /taste reply; anything malformed is treated as an unavailable reader."""
    if not isinstance(body, dict):
        raise ReaderUnavailable("reader reply is not a JSON object")
    version, tau, interests = body.get("model_version"), body.get("tau"), body.get("interests")
    if not isinstance(version, str) or not version:
        raise ReaderUnavailable("reader reply has no model_version")
    if not isinstance(tau, (int, float)) or not math.isfinite(tau) or tau <= 0:
        raise ReaderUnavailable("reader reply has an invalid tau")
    try:
        u = np.asarray(interests, dtype=np.float64)
    except (TypeError, ValueError) as exc:
        raise ReaderUnavailable("reader interests are not a numeric matrix") from exc
    if u.ndim != 2 or u.shape[0] == 0 or not np.all(np.isfinite(u)):
        raise ReaderUnavailable("reader interests must be a non-empty finite (L, d) matrix")
    return Taste(model_version=version, tau=float(tau), interests=u)
