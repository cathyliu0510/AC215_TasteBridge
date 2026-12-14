# MS5 model validation: metric, threshold and gate

MS5 requires validation checks so that only models meeting performance thresholds are deployed,
with the metrics and thresholds documented. This page records the rule TasteBridge uses, where
it is enforced, what each model scored, and what the gate does not yet cover.

Scores measured on `main` at `24e076f` (December 6, 2026); deployment status updated on December 13, 2026,
after the two-tower model went live ([PR #34](https://github.com/cathyliu0510/AC215_TasteBridge/pull/34)).
Test coverage is documented separately in [test-coverage.md](test-coverage.md).

## The rule

| Item | Value |
| --- | --- |
| Gate metric | **Least-misery Min-Recall@10** on the TEST split |
| Threshold | **≥ 0.042** |
| Where the threshold comes from | B1 item-kNN's TEST least-misery score, 0.0421: "never publish a model worse than the strongest baseline" |
| When it was fixed | Before any pipeline run (constant `THRESHOLD` in [`deploy/twotower/pipeline.py`](../../deploy/twotower/pipeline.py)) |
| Enforced by | The `gate-least-misery` step (KFP `dsl.If`) in the Vertex AI pipeline. `publish` runs only if the gate passes |
| Also reported, not gated | Average-mode Min-Recall@10, nDCG@10, long-tail share, catalogue coverage |

### What the metric means

- **Evaluation setup** (the team evaluator in [`src/evaluation`](../../src/evaluation)):
  - Readers are split 80/10/10 into TRAIN, TUNE and TEST, with seed 42. Models never see TEST readers.
  - Each TEST reader has at least 15 liked books. Five of them are shown to the model as "favourites", and the rest are hidden.
  - TEST readers are paired into 300 simulated two-reader pairs. Pairing is deterministic with the seed.
- **Recall@10 for one reader** is the share of their hidden likes that appear in the pair's top-10 shortlist.
- **Min-Recall@10 for a pair** is the *lower* of the two readers' recall. A shortlist that serves only one reader scores 0.
- **Least misery** is how the shortlist is built for the gated score. Each book is ranked by its score for the reader it suits less. It is the app's default setting, "Balance both readers".
- **The gate value** is the Min-Recall@10 of the least-misery shortlist, averaged over the 300 pairs.

### Why least misery, and why B1

The product promise is a book that works for *both* readers. Least misery is the rule that
protects the less-served reader, so it is the score that should block a release. B1 item-kNN is
the strongest baseline on this score. A new model that cannot beat it adds cost without adding
quality.

## Results against the gate

All rows use the same TEST split, the same 300 pairs and data version `gr-317756d1a1ad`. ± is a 95% CI.

| Model | Least misery (gated) | Average | Passes 0.042? | Source |
| --- | --- | --- | --- | --- |
| M1 two-tower, pipeline run (**served by the app since December 13**) | **0.0468** | 0.062 | **Yes, published and deployed** | [pipeline run](../../deploy/twotower/README.md#ml-pipeline-vertex-ai-pipelines) |
| M1 two-tower, standalone Vertex T4 run | 0.0476 ± 0.0060 | 0.0642 ± 0.0067 | Yes | [Vertex run record](../../deploy/twotower/README.md) |
| B1 item-kNN (sets the bar) | 0.0421 ± 0.0062 | 0.0706 ± 0.0078 | Bar | same |
| B0 popularity | 0.0378 ± 0.0062 | 0.0378 ± 0.0062 | No | same |
| B2 ALS (served by the app until December 13) | 0.0236 ± 0.0051 | 0.0432 ± 0.0070 | **No, blocked by the gate** | [pipeline run](../../deploy/twotower/README.md#ml-pipeline-vertex-ai-pipelines) |
| ALS fold-in (offline only) | 0.0271 ± 0.0047 | 0.0592 ± 0.0070 | No | [hybrid Goodreads run](../ms3/hybrid/goodreads-run/test/summary.md) |
| kNN + ALS hybrid (offline only) | 0.0379 ± 0.0059 | 0.0738 ± 0.0076 | **No**: best on average, but below the bar on least misery | same |

The two pipeline runs show the gate working both ways. The M1 run finished 5/5 steps and
published `models/m1-tt-gr-317756d1a1ad-tastebridge-train-twotower-20261109172259/`. The ALS
run stopped at the gate (4/5 steps), as intended. Screenshots are in
[`docs/ms3/pipeline/`](../ms3/pipeline/).

## The deployed model matches its gated score

The live app serves the published M1 run named in [`model.env`](../../deploy/kubernetes/model.env).
An acceptance check ([`twotower_acceptance.py`](../../deploy/kubernetes/twotower_acceptance.py))
scored the deployed path on GKE (backend plus reader service) on the same 300 TEST pairs:

| Setting | Offline (gated) | Served on GKE | Match |
| --- | --- | --- | --- |
| Least misery (app default) | 0.04676 | 0.04676 | Yes |
| Average | 0.062 | 0.062 | Yes |

It also compared 100 recommendation lists from the live API against offline scoring and found
0 mismatches ([acceptance record](twotower/acceptance-gke.json)). So the model users get is the
model that passed the gate, not an approximation of it.

## How we know the metric itself is right

The gate is only as good as the evaluator. These unit tests run in
[Evaluation CI](../../.github/workflows/evaluation.yml) on every push that touches `src/evaluation`, and on pull requests to `main`:

| What is checked | Tests (in `src/evaluation/tests/`) |
| --- | --- |
| Recall counts hits in the top K over all hidden likes | `test_metrics.py::test_recall_counts_hits_in_top_k_over_all_hidden_likes` |
| Min-Recall takes the weaker reader; a list serving one reader scores 0 | `test_min_recall_is_the_weaker_reader`, `test_a_list_serving_only_one_reader_scores_zero` |
| Least misery prefers the book both readers tolerate, and ties fall back to the average | `test_models_and_aggregation.py::test_least_misery_prefers_the_work_both_readers_tolerate`, `test_least_misery_ties_at_zero_fall_back_to_average_not_catalogue_order` |
| Favourites are never recommended back | `test_favorites_of_either_reader_are_never_recommended` |
| The split is disjoint, complete, about 80/10/10 and deterministic | `test_split_and_pairs.py::test_split_is_disjoint_complete_and_close_to_80_10_10`, `test_split_is_deterministic_and_ignores_input_order` |
| TEST readers need 15 likes; favourites are not hidden; pairs are deterministic for a seed | `test_readers_need_15_likes_and_favorites_are_not_hidden`, `test_pairs_are_deterministic_given_a_seed` |

The pipeline steps are tested too:
- `src/models/twotower/tests/test_steps.py` covers `check_data`, `evaluate` and `publish`. It runs in [Two-tower CI](../../.github/workflows/twotower.yml).
- `deploy/twotower/tests/test_pipeline.py::test_gate_compares_least_misery_with_the_threshold` compiles the pipeline. It then asserts that the gate compares `min_recall_lm` with `>=`, that the default threshold is 0.042, and that `publish` sits inside the gate. It runs in [Pipeline CI](../../.github/workflows/pipeline-ci.yml) on every push and pull request that touches `deploy/twotower/`, and again before each automatic retraining run.

The pipeline is deterministic. Its baseline scores in both pipeline runs matched the standalone
runs to the last digit.

## Known gaps

- **Deploying a published model needs a reviewed merge.**
  A model that passes the gate is published to `gs://tastebridge-twotower/models/`, and
  `retrain.yml` then opens a pull request that points [`model.env`](../../deploy/kubernetes/model.env)
  at it. Merging that pull request deploys it (for a two-tower model, together with its reader
  service); a model below the gate never gets one. The app serves the gate-approved two-tower run
  from 2026-11-09 (0.0468) until such a pull request is merged.
- **Retraining is triggered through `pipeline.py`, not by every source edit.**
  [Retrain on Vertex AI](../../.github/workflows/retrain.yml) runs when `deploy/twotower/pipeline.py`
  changes on `main`. That file pins the training image (code), the data snapshot and the threshold.
  A change to `src/models/twotower` or a new DVC snapshot is picked up once the image is rebuilt
  or the snapshot is uploaded and its digest or path is updated in `pipeline.py`. Rebuilding the
  image and uploading the snapshot are still manual.
- **The gate scores TEST, which is also used for reporting.** The threshold and gate were fixed
  before any pipeline run, and models were tuned on TUNE. Still, repeated gated runs on the
  same TEST pairs slowly turn TEST into a tuning set. A fresh holdout would be needed before
  making stronger claims.
- **ALS is scored as a refit.** For the ALS branch, the evaluator refits ALS on TRAIN readers
  with the same settings, rather than scoring the exported file, which was fitted on all readers.
  See the [pipeline README](../../deploy/twotower/README.md#ml-pipeline-vertex-ai-pipelines).
- **The hybrid is not in the pipeline, and it would not pass the gate.** It has no pipeline branch. It
  leads on the average score (0.0738) but scores 0.0379 on least misery, below 0.042. Its blend
  weight was tuned for the average setting, so a least-misery-tuned version may do better.
- **Simulated pairs.** All scores come from simulated pairs of real Goodreads readers, not from
  real pairs choosing a book together.

## Reproduce

To re-run the gate from `deploy/twotower/`, follow the
[pipeline README](../../deploy/twotower/README.md#ml-pipeline-vertex-ai-pipelines). You need
Vertex AI access, plus `gcloud auth application-default login` once.

```bash
uv run python pipeline.py --run
uv run python pipeline.py --threshold 0.042 --run
uv run pytest tests/test_pipeline.py -k gate
```

The second command sets the threshold explicitly; 0.042 is the default.
