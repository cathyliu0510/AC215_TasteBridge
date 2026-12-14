"""Promote a published model to the live app: the step between "passed the gate" and "deployed".

    retrain.yml: pipeline gate passed -> publish to gs://tastebridge-twotower/models/<version>/
                 -> promote.py (this file): check the files, build a model image, rewrite
                    deploy/kubernetes/model.env, open a pull request
                 -> a person reviews and merges -> App CI -> Deploy to GKE (deploy-gke.yml)

The live app's model is whatever deploy/kubernetes/model.env names, so every model that reaches
users is a reviewed commit, deploy.sh checks the served fingerprint after the rollout, and a
rollback is a revert. A model that fails the gate is never published, so no pull request opens.

    uv run python promote.py inspect MODEL_DIR [--run-id ID]      # JSON summary; checks the files
    uv run python promote.py stage MODEL_DIR CONTEXT_DIR          # docker build context for the model image
    uv run python promote.py update MODEL_DIR --image REF@sha256:... --env-file ../kubernetes/model.env \
        --body-out pr.md [--reader-manifest ../kubernetes/manifests/reader.yaml] [--pipeline-job NAME]

Only the standard library is used, so the step runs in this folder's small environment.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import sys
from dataclasses import asdict, dataclass
from pathlib import Path

# The backend's four-file contract (src/backend/app/artifacts.py, ARTIFACT_FILES).
CONTRACT_FILES = ("books.json", "item_embeddings.npy", "coords_2d.npy", "meta.json")
# What the two-tower reader service needs on top (src/models/twotower/twotower/export.py, M1_FILES).
READER_FILES = ("two_tower.pt", "items.json", "params.json")
# The keys deploy.sh reads from model.env; update() rewrites all of them.
ENV_KEYS = ("MODEL_IMAGE", "MODEL_VERSION", "MODEL_KIND", "EXPECTED_FINGERPRINT", "EXPECTED_BOOKS")
_ENV_LINE = re.compile(r"^([A-Z_][A-Z0-9_]*)=(.*)$")


@dataclass(frozen=True)
class Candidate:
    """A published model folder, described the way the live app will report it."""

    model_version: str
    kind: str  # "twotower" (needs the reader service) or "als" (served by the backend alone)
    fingerprint: str  # what GET /api/health reports as artifact_fingerprint
    num_books: int  # what GET /api/health reports as num_books
    data_version: str | None
    run_id: str | None


def fingerprint_of_hashes(hashes: dict[str, str]) -> str:
    """SHA-256 of the sorted {file name: SHA-256} map, as the backend computes it.

    Same rule as src/backend/app/artifacts.py::_artifact_fingerprint and deploy/cloud-run.
    """
    return hashlib.sha256(json.dumps(hashes, sort_keys=True).encode("utf-8")).hexdigest()


def artifact_fingerprint(model_dir: str | Path) -> str:
    model_dir = Path(model_dir)
    hashes = {name: hashlib.sha256((model_dir / name).read_bytes()).hexdigest() for name in CONTRACT_FILES}
    return fingerprint_of_hashes(hashes)


def inspect(model_dir: str | Path, run_id: str | None = None) -> Candidate:
    """Check a published folder is complete and describe it. Raises ValueError listing every problem."""
    model_dir = Path(model_dir)
    problems = [f"missing {name}" for name in CONTRACT_FILES if not (model_dir / name).is_file()]
    if problems:
        raise ValueError(f"{model_dir} is not a model folder: {', '.join(problems)}")

    meta = json.loads((model_dir / "meta.json").read_text(encoding="utf-8"))
    books = json.loads((model_dir / "books.json").read_text(encoding="utf-8"))
    version = meta.get("model_version")
    if not isinstance(version, str) or not version:
        problems.append("meta.json has no model_version")
    if not isinstance(books, list) or not books:
        problems.append("books.json is not a non-empty list")
    reader = [name for name in READER_FILES if (model_dir / name).is_file()]
    if reader and len(reader) != len(READER_FILES):
        missing = sorted(set(READER_FILES) - set(reader))
        problems.append(f"two-tower folder is missing {', '.join(missing)}")
    if run_id is not None and meta.get("run_id") != run_id:
        problems.append(f"meta.json run_id {meta.get('run_id')!r} is not the pipeline run {run_id!r}")
    if problems:
        raise ValueError(f"{model_dir}: {'; '.join(problems)}")

    return Candidate(
        model_version=version,
        kind="twotower" if reader else "als",
        fingerprint=artifact_fingerprint(model_dir),
        num_books=len(books),
        data_version=meta.get("data_version"),
        run_id=meta.get("run_id"),
    )


def stage(model_dir: str | Path, context: str | Path) -> Candidate:
    """Write a docker build context for the model image.

    The image holds only files: /artifacts/current/ (the backend's four files, copied by
    deploy/kubernetes/Dockerfile.backend) and, for a two-tower model, /artifacts/reader/ (the
    reader service's model folder). It is used only as a `COPY --from` source.
    """
    model_dir, context = Path(model_dir), Path(context)
    candidate = inspect(model_dir)
    if context.exists():
        shutil.rmtree(context)
    lines = ["# Model files only; built by deploy/twotower/promote.py", "FROM scratch"]
    _copy(model_dir, context / "current", CONTRACT_FILES)
    lines.append("COPY current/ /artifacts/current/")
    if candidate.kind == "twotower":
        _copy(model_dir, context / "reader", (*READER_FILES, "meta.json"))
        lines.append("COPY reader/ /artifacts/reader/")
    (context / "Dockerfile").write_text("\n".join(lines) + "\n", encoding="utf-8")
    return candidate


def _copy(source: Path, target: Path, names: tuple[str, ...]) -> None:
    target.mkdir(parents=True, exist_ok=True)
    for name in names:
        shutil.copyfile(source / name, target / name)


def read_env(text: str) -> dict[str, str]:
    return {m[1]: m[2] for line in text.splitlines() if (m := _ENV_LINE.match(line.strip()))}


def render_env(text: str, updates: dict[str, str]) -> str:
    """Replace the values of existing KEY=value lines, keeping comments and order."""
    unknown = sorted(set(updates) - set(read_env(text)))
    if unknown:
        raise ValueError(f"model.env has no {', '.join(unknown)} line")
    for key, value in updates.items():
        if not re.fullmatch(r"[A-Za-z0-9._:/@+-]+", value):
            raise ValueError(f"unsafe value for {key}: {value!r}")
    out = []
    for line in text.splitlines():
        m = _ENV_LINE.match(line.strip())
        out.append(f"{m[1]}={updates[m[1]]}" if m and m[1] in updates else line)
    return "\n".join(out) + "\n"


def env_updates(candidate: Candidate, image: str) -> dict[str, str]:
    if "@sha256:" not in image:
        raise ValueError(f"pin the model image by digest (…@sha256:…), got {image}")
    return {
        "MODEL_IMAGE": image,
        "MODEL_VERSION": candidate.model_version,
        "MODEL_KIND": candidate.kind,
        "EXPECTED_FINGERPRINT": candidate.fingerprint,
        "EXPECTED_BOOKS": str(candidate.num_books),
    }


def pr_body(candidate: Candidate, old: dict[str, str], image: str, *, servable: bool, pipeline_job: str | None) -> str:
    rows = [
        ("Model version", old.get("MODEL_VERSION", "?"), candidate.model_version),
        ("Kind", old.get("MODEL_KIND", "?"), candidate.kind),
        ("Books", old.get("EXPECTED_BOOKS", "?"), str(candidate.num_books)),
        ("Fingerprint", old.get("EXPECTED_FINGERPRINT", "?")[:12], candidate.fingerprint[:12]),
    ]
    lines = [
        "A retraining run passed the gate (least-misery Min-Recall@10 ≥ 0.042, "
        "[docs/ms5/model-validation.md](docs/ms5/model-validation.md)) and was published. "
        "This pull request points the live app at it by changing only `deploy/kubernetes/model.env`.",
        "",
        "| | Live now | This PR |",
        "| --- | --- | --- |",
        *[f"| {name} | `{before}` | `{after}` |" for name, before, after in rows],
        "",
        f"- Model image: `{image}`",
    ]
    if pipeline_job:
        lines.append(f"- Vertex AI pipeline run: `{pipeline_job}`")
    lines += [
        "- Checked before opening: the four files are complete, and a backend container built with this "
        "model image reported the fingerprint and book count above on `/health`.",
        "",
        "**Merging redeploys the live app** (App CI → Deploy to GKE, which verifies the fingerprint after "
        "the rollout). Say so in the team chat first. To roll back, revert this pull request.",
        "",
        "App CI and Pipeline CI wait for a maintainer's approval on pull requests opened by the bot: "
        "approve the waiting workflow runs on this pull request and let both pass before merging.",
    ]
    if not servable:
        lines += [
            "",
            "> [!WARNING]",
            "> **Draft: the cluster cannot serve this model yet.** A two-tower model needs the reader "
            "service (`src/models/twotower/twotower/serve.py`) running next to the backend, and "
            "`deploy/kubernetes/manifests/reader.yaml` does not exist on `main`. `deploy.sh` refuses to "
            "deploy it until then. Merge the reader deployment first, then update this branch.",
        ]
    lines += ["", "Opened automatically by `retrain.yml` (`deploy/twotower/promote.py`)."]
    return "\n".join(lines) + "\n"


def update(
    model_dir: str | Path,
    image: str,
    env_file: str | Path,
    body_out: str | Path,
    reader_manifest: str | Path | None = None,
    pipeline_job: str | None = None,
) -> dict[str, object]:
    env_file = Path(env_file)
    candidate = inspect(model_dir)
    text = env_file.read_text(encoding="utf-8")
    old = read_env(text)
    env_file.write_text(render_env(text, env_updates(candidate, image)), encoding="utf-8")
    servable = candidate.kind == "als" or (reader_manifest is not None and Path(reader_manifest).is_file())
    Path(body_out).write_text(
        pr_body(candidate, old, image, servable=servable, pipeline_job=pipeline_job), encoding="utf-8"
    )
    return {**asdict(candidate), "servable": servable, "changed": old.get("MODEL_VERSION") != candidate.model_version}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="command", required=True)
    p = sub.add_parser("inspect", help="check a published model folder and print its identity")
    p.add_argument("model_dir")
    p.add_argument("--run-id", help="fail unless meta.json comes from this pipeline run")
    p = sub.add_parser("stage", help="write the model image's docker build context")
    p.add_argument("model_dir")
    p.add_argument("context")
    p = sub.add_parser("update", help="rewrite model.env and write the pull request text")
    p.add_argument("model_dir")
    p.add_argument("--image", required=True, help="pushed model image, pinned by digest")
    p.add_argument("--env-file", required=True)
    p.add_argument("--body-out", required=True)
    p.add_argument("--reader-manifest", help="the reader Deployment; a two-tower model is servable only if it exists")
    p.add_argument("--pipeline-job", help="Vertex pipeline job name, for the pull request text")
    a = ap.parse_args(argv)

    try:
        if a.command == "inspect":
            result: object = asdict(inspect(a.model_dir, a.run_id))
        elif a.command == "stage":
            result = asdict(stage(a.model_dir, a.context))
        else:
            result = update(a.model_dir, a.image, a.env_file, a.body_out, a.reader_manifest, a.pipeline_job)
    except ValueError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
