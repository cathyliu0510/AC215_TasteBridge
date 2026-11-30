"""Paired bootstrap CIs for Min-Recall@10 differences on the Goodreads test run.

Every model scores the same 300 test pairs, so differences are compared pair by
pair. That is tighter and more appropriate than checking whether two models'
separate 95% intervals overlap.

Usage (from the repo root, after `make tune-hybrid` or its PowerShell equivalent):
    python docs/ms3/hybrid/goodreads-run/paired_bootstrap.py \
        src/evaluation/results/hybrid-goodreads-20261130-test/per_pair.csv
"""
import sys

import numpy as np
import pandas as pd

COMPARISONS = [  # (candidate, baseline) as (model, aggregation)
    (("hybrid", "average"), ("item_knn", "average")),
    (("als_foldin", "average"), ("als", "average")),
    (("als", "average"), ("als", "least_misery")),
    (("hybrid", "least_misery"), ("item_knn", "least_misery")),
    (("als_foldin", "least_misery"), ("als", "least_misery")),
]


def main(path: str, n_boot: int = 10_000, seed: int = 42) -> None:
    d = pd.read_csv(path)
    d = d[d["n_favorites"] == 5]                        # primary setting only
    # One row per pair, one column per (model, aggregation)
    w = d.pivot_table(index="pair_index", columns=["model", "aggregation"], values="min_recall")
    rng = np.random.default_rng(seed)
    for a, b in COMPARISONS:
        diff = (w[a] - w[b]).to_numpy()
        # Resample whole pairs so each bootstrap draw keeps the pairing intact
        boots = rng.choice(diff, (n_boot, diff.size)).mean(axis=1)
        lo, hi = np.percentile(boots, [2.5, 97.5])
        print(f"{'/'.join(a):>24} - {'/'.join(b):<22} {diff.mean():+.4f} [{lo:+.4f}, {hi:+.4f}]  "
              f"wins/ties/losses {(diff > 0).sum()}/{(diff == 0).sum()}/{(diff < 0).sum()}")


if __name__ == "__main__":
    main(sys.argv[1])
