"""What deploy/kubernetes/deploy.sh applies for each MODEL_KIND (`deploy.sh render`, kubectl only).

An ALS model must deploy exactly the frontend and backend, with no reader and no READER_URL. A
two-tower model must add the reader Deployment, Service and autoscaler in the app's namespace, pin
the reader image, and point the backend at it, or the backend would rank two-tower vectors with
the averaging rule, which scores below the gate.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

import pytest
import yaml

DEPLOY_SH = Path(__file__).resolve().parents[2] / "kubernetes" / "deploy.sh"
READER_IMAGE = "registry.example/reader@sha256:" + "1" * 64


def render(**env: str) -> subprocess.CompletedProcess[str]:
    bash, kubectl = shutil.which("bash"), shutil.which("kubectl")
    if not (bash and kubectl):
        if os.environ.get("CI"):
            pytest.fail("bash and kubectl are needed to render the manifests")
        pytest.skip("bash and kubectl are needed to render the manifests")
    return subprocess.run(
        [bash, str(DEPLOY_SH), "render"],
        env={**os.environ, **env},
        capture_output=True,
        text=True,
        check=False,
    )


def objects(**env: str) -> dict[tuple[str, str], dict]:
    result = render(**env)
    assert result.returncode == 0, result.stderr
    docs = [doc for doc in yaml.safe_load_all(result.stdout) if doc]
    return {(doc["kind"], doc["metadata"]["name"]): doc for doc in docs}


def backend_env(objs: dict[tuple[str, str], dict]) -> dict[str, str]:
    container = objs[("Deployment", "backend")]["spec"]["template"]["spec"]["containers"][0]
    return {item["name"]: item.get("value") for item in container["env"]}


def test_an_als_model_deploys_no_reader():
    objs = objects(MODEL_KIND="als")
    assert not [key for key in objs if key[1] == "reader"]
    assert "READER_URL" not in backend_env(objs)
    assert {("Deployment", "backend"), ("Deployment", "frontend")} <= set(objs)


def test_a_two_tower_model_deploys_the_reader_and_points_the_backend_at_it():
    objs = objects(MODEL_KIND="twotower", READER_IMAGE=READER_IMAGE)
    for kind in ("Deployment", "Service", "HorizontalPodAutoscaler"):
        assert objs[(kind, "reader")]["metadata"]["namespace"] == "tastebridge"
    reader = objs[("Deployment", "reader")]["spec"]["template"]["spec"]["containers"][0]
    assert reader["image"] == READER_IMAGE
    assert objs[("Service", "reader")]["spec"]["type"] == "ClusterIP"
    port = objs[("Service", "reader")]["spec"]["ports"][0]["port"]
    assert backend_env(objs)["READER_URL"] == f"http://reader:{port}"


def test_the_reader_and_backend_read_their_halves_of_the_model_image():
    objs = objects(MODEL_KIND="twotower", READER_IMAGE=READER_IMAGE)
    reader = objs[("Deployment", "reader")]["spec"]["template"]["spec"]["containers"][0]
    assert {item["name"]: item["value"] for item in reader["env"]}["MODEL_DIR"] == "/artifacts/reader"
    assert backend_env(objs)["ARTIFACT_DIR"] == "/artifacts/current"
    dockerfile = (DEPLOY_SH.parent / "Dockerfile.reader").read_text(encoding="utf-8")
    assert "COPY --from=model --chown=0:0 /artifacts/reader /artifacts/reader" in dockerfile


def test_an_unknown_model_kind_is_refused():
    result = render(MODEL_KIND="bogus")
    assert result.returncode != 0 and "unknown MODEL_KIND" in result.stderr
