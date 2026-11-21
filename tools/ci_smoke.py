"""Check the actual local API and frontend relay with the bundled 52-book toy fixture."""

import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from tools.verify_local_integration import available_port, sha256, stop_owned, wait_for_service

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / "src/backend/sample_artifacts"


def run() -> None:
    node = shutil.which("node")
    if not node:
        raise RuntimeError("Node 24 is required; run make ci from the repository root")
    if not (ROOT / "frontend/prototype/dist/a/index.html").is_file():
        raise RuntimeError("Build the frontend first: make ci-frontend")
    books = json.loads((FIXTURE / "books.json").read_text())
    meta = json.loads((FIXTURE / "meta.json").read_text())
    if len(books) != 52 or meta["model_version"] != "sample-shelf-toy-v1":
        raise RuntimeError("CI expects the committed 52-book toy fixture")
    release = {
        "num_books": 52,
        "model_version": meta["model_version"],
        "data_version": meta["data_version"],
        "tag": "ms4-ci-toy-fixture",
        "artifact_sha256": {
            name: sha256(FIXTURE / name)
            for name in ("books.json", "meta.json", "item_embeddings.npy", "coords_2d.npy")
        },
    }
    spec = importlib.util.spec_from_file_location("app_contract_smoke", ROOT / "deploy/cloud-run/smoke.py")
    smoke = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(smoke)

    api_port, ui_port = available_port(), available_port()
    while api_port == ui_port:
        ui_port = available_port()
    api_base, ui_base = (f"http://127.0.0.1:{port}" for port in (api_port, ui_port))
    children, handles = [], []
    with tempfile.TemporaryDirectory(prefix="tastebridge-ci-") as directory:
        feedback_path = Path(directory) / "feedback.jsonl"
        services = [
            (
                "backend",
                [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(api_port)],
                ROOT / "src/backend",
                {"ARTIFACT_DIR": str(FIXTURE), "FEEDBACK_PATH": str(feedback_path), "CORS_ORIGINS": ui_base},
            ),
            (
                "frontend",
                [node, "scripts/serve.mjs"],
                ROOT / "frontend/prototype",
                {"PORT": str(ui_port), "TASTEBRIDGE_HOST": "127.0.0.1", "API_BASE_URL": api_base},
            ),
        ]
        try:
            for name, command, cwd, overrides in services:
                handle = (Path(directory) / f"{name}.log").open("w")
                handles.append(handle)
                children.append(subprocess.Popen(
                    command, cwd=cwd, env={**os.environ, **overrides},
                    stdout=handle, stderr=subprocess.STDOUT,
                ))
            wait_for_service(children[0], api_base + "/health")
            wait_for_service(children[1], ui_base + "/healthz")
            result = smoke.check(ui_base, release, feedback=True)

            # Exercise the UI's full five-favorites-per-reader request through the real relay.
            seeds = [[f"w_{prefix}{index:03d}" for index in range(1, 6)] for prefix in (1, 2)]
            for mode in ("least_misery", "average"):
                response = smoke.read_json(ui_base, "/api/recommend", {
                    "reader_a": seeds[0], "reader_b": seeds[1], "k": 5, "aggregation": mode,
                })
                ids = [item["book"]["book_id"] for item in response["recommendations"]]
                smoke.require(len(ids) == len(set(ids)) == 5, "Full-shelf request needs five unique results")
                smoke.require(not set(ids).intersection(set(seeds[0]) | set(seeds[1])),
                              "Full-shelf results include a favorite")
                smoke.require(response["aggregation"] == mode, "Full-shelf ranking mode mismatch")
                smoke.require(response["artifact_fingerprint"] == result["health"]["artifact_fingerprint"],
                              "Full-shelf artifact identity mismatch")

            events = [json.loads(line) for line in feedback_path.read_text().splitlines()]
            smoke.require(len(events) == 1 and all(
                events[0].get(key) == value for key, value in result["feedback_event"].items()
            ), "Expected exactly one matching feedback event in this run's temporary file")
            print("PASS: 52-book toy-fixture HTTP smoke; real API + frontend relay; "
                  "search, details, both ranking modes, full shelves, reasons, identity and feedback")
        except Exception:
            for name, *_ in services:
                log = Path(directory) / f"{name}.log"
                if log.exists():
                    print(f"{name} startup/output:\n{log.read_text()[-6000:]}", file=sys.stderr)
            raise
        finally:
            for child in reversed(children):
                stop_owned(child)
            for handle in handles:
                handle.close()


if __name__ == "__main__":
    run()
