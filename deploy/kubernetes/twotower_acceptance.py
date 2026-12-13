"""Acceptance check: does the deployed two-tower path score readers exactly like the offline model?

Runs the team evaluator (src/evaluation, unchanged) on the TEST split for two models over the
same pairs:

  two_tower         the published model loaded offline (TwoTower.load): the gate's number
  served_two_tower  every reader goes through the deployed reader service (POST /taste), and
                    books are scored by the backend's own code (app.recommender.multi_interest_fit
                    over app.artifacts.load_artifacts), exactly as /api/recommend does

It passes when both give the same Min-Recall@10 for both ranking rules and, if --api-url is
given, when /api/recommend returns the evaluator's top 10 for a sample of TEST pairs.

    kubectl -n NS port-forward svc/reader 9100:9100 &   # and svc/backend 9000:9000 for --api-url
    PYTHONPATH=src/backend:src/evaluation uv run --project src/models/twotower \\
        python deploy/kubernetes/twotower_acceptance.py --model-dir MODEL --data-dir DATA \\
        --reader-url http://localhost:9100 --api-url http://localhost:9000 --out OUT

OUT/acceptance.json holds the result. The evaluator's per_pair.csv contains reader ids: keep it
out of git.
"""

from __future__ import annotations

import argparse
import json
import logging
import sys
import urllib.request
from collections.abc import Sequence
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from app.artifacts import ModelArtifacts, load_artifacts
from app.reader import ReaderClient
from app.recommender import multi_interest_fit
from evaluation.aggregate import recommend_pair
from evaluation.data import likes, load_books, load_interactions
from evaluation.pairs import sample_pairs
from evaluation.split import make_eval_readers, split_users
from twotower.data import DataPaths
from twotower.evaluate import evaluate
from twotower.recommender import TwoTower

from evaluation import models as team_models

log = logging.getLogger("twotower_acceptance")
K = 10
SEED = 42
MAX_FAVORITES = 5
AGGREGATIONS = ("least_misery", "average")
TOLERANCE = 1e-9  # same pairs, same lists: the scores must match, not merely come close


class ServedTwoTower:
    """The evaluator's Recommender protocol, backed by the deployed reader and the backend code."""

    name = "served_two_tower"

    def __init__(self, artifacts: ModelArtifacts, reader: ReaderClient) -> None:
        self.artifacts = artifacts
        self.reader = reader
        self.items = tuple(book.book_id for book in artifacts.books)
        self.calls = 0

    def fit(self, _train: pd.DataFrame) -> ServedTwoTower:
        return self

    def known(self, favorites: Sequence[str]) -> list[str]:
        """Same rule as TwoTower.score: unknown favourites are ignored, at most five are used."""
        return [f for f in dict.fromkeys(favorites) if f in self.artifacts.index][
            :MAX_FAVORITES
        ]

    def score(self, favorites: Sequence[str]) -> np.ndarray:
        known = self.known(favorites)
        if not known:
            return np.zeros(len(self.items))
        taste = self.reader.taste(known)
        self.calls += 1
        if taste.model_version != self.artifacts.model_version:
            raise RuntimeError(
                f"reader serves {taste.model_version}, artifacts are {self.artifacts.model_version}"
            )
        return multi_interest_fit(self.artifacts.embeddings, taste.interests, taste.tau)


def compare_metrics(metrics: dict[str, Any]) -> list[dict[str, Any]]:
    rows = []
    for aggregation in AGGREGATIONS:
        offline = metrics["models"]["two_tower"][aggregation]["min_recall"]
        served = metrics["models"]["served_two_tower"][aggregation]["min_recall"]
        rows.append(
            {
                "aggregation": aggregation,
                "offline_min_recall": offline,
                "served_min_recall": served,
                "match": abs(offline - served) <= TOLERANCE,
            }
        )
    return rows


def api_top_k(
    api_url: str, reader_a: list[str], reader_b: list[str], aggregation: str
) -> list[str]:
    body = json.dumps(
        {"reader_a": reader_a, "reader_b": reader_b, "k": K, "aggregation": aggregation}
    ).encode()
    request = urllib.request.Request(
        f"{api_url.rstrip('/')}/recommend", body, {"Content-Type": "application/json"}
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        payload = json.load(response)
    return [item["book"]["book_id"] for item in payload["recommendations"]]


def test_pairs(data_dir: Path, n_pairs: int) -> list[Any]:
    """The evaluator's TEST pairs, built the same way team_run builds them."""
    data = DataPaths(data_dir)
    inter = load_interactions(data.interactions)
    books = load_books(data.books)
    split = split_users(inter["user_id"], seed=SEED)
    catalogue = set(likes(inter[inter["user_id"].isin(split.train)])["work_id"])
    readers = make_eval_readers(inter, split.test, catalogue, seed=SEED)
    genres = dict(zip(books["work_id"], books["genres"], strict=True))
    return sample_pairs(readers, genres, n_pairs, seed=SEED)


def check_api(
    api_url: str, served: ServedTwoTower, pairs: list[Any], limit: int
) -> dict[str, Any]:
    """Compare /api/recommend with the evaluator's list on pairs whose favourites are all known."""
    checked, mismatches = 0, []
    for pair in pairs:
        fav_a, fav_b = served.known(pair.a.favorites), served.known(pair.b.favorites)
        if (len(fav_a), len(fav_b)) != (len(pair.a.favorites), len(pair.b.favorites)):
            continue
        for aggregation in AGGREGATIONS:
            expected = recommend_pair(served, fav_a, fav_b, K, aggregation)
            got = api_top_k(api_url, fav_a, fav_b, aggregation)
            if got != expected:
                mismatches.append(
                    {"aggregation": aggregation, "expected": expected, "got": got}
                )
        checked += 1
        if checked >= limit:
            break
    return {
        "pairs_checked": checked,
        "lists_compared": checked * len(AGGREGATIONS),
        "mismatches": len(mismatches),
        "first_mismatches": mismatches[:3],
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("--model-dir", required=True, help="the published model folder")
    ap.add_argument(
        "--data-dir", required=True, help="folder with processed/ (the DVC data)"
    )
    ap.add_argument("--reader-url", required=True)
    ap.add_argument("--api-url", help="backend base URL, e.g. http://localhost:9000")
    ap.add_argument("--api-pairs", type=int, default=50)
    ap.add_argument("--n-pairs", type=int, default=300)
    ap.add_argument("--out", required=True)
    a = ap.parse_args(argv)
    logging.basicConfig(
        level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s"
    )

    artifacts = load_artifacts(a.model_dir)
    served = ServedTwoTower(artifacts, ReaderClient(a.reader_url, timeout=30.0))
    team_models.MODELS["served_two_tower"] = lambda: served
    offline = TwoTower.load(a.model_dir, device="cpu")

    out = Path(a.out)
    metrics = evaluate(
        offline,
        DataPaths(Path(a.data_dir)),
        out,
        models="two_tower,served_two_tower",
        n_pairs=a.n_pairs,
    )
    result: dict[str, Any] = {
        "model_version": artifacts.model_version,
        "artifact_fingerprint": artifacts.artifact_fingerprint,
        "split": "test",
        "k": K,
        "n_pairs": a.n_pairs,
        "reader_calls": served.calls,
        "min_recall": compare_metrics(metrics),
    }
    if a.api_url:
        result["api"] = check_api(
            a.api_url, served, test_pairs(Path(a.data_dir), a.n_pairs), a.api_pairs
        )
    api_ok = result.get("api", {}).get("mismatches", 0) == 0
    result["passed"] = all(row["match"] for row in result["min_recall"]) and api_ok
    (out / "acceptance.json").write_text(json.dumps(result, indent=2))
    print(json.dumps(result, indent=2))
    return 0 if result["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
